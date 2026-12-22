// อัปเดตคลังร้าน Shopee ที่ไม่มี API (กดปุ่มเอง) — ทำงานใน Chrome โปรไฟล์ที่ล็อกอิน Seller Center ของร้านนั้นไว้
//
// เมื่อกดปุ่ม (ไม่มีรอบอัตโนมัติ) ทำวงจรเดียวกับที่คนทำด้วยมือ แต่ผ่านคำขอเบื้องหลังของหน้า Seller Center:
//   1. สั่งสร้างไฟล์ "แก้ไขสินค้า"  POST /api/mass/mpsku/generate_template
//   2. รอเสร็จ + เช็คว่าเป็นร้านเดิม  GET  /api/tool/mass_product/get_mass_record_list
//   3. ดาวน์โหลด                       GET  /api/tool/mass_product/download_record_file
//   4. ขอคลังจากเว็บ order-sync (ST − ออเดอร์รอส่ง) แล้วเขียนลงคอลัมน์คลัง
//   5. อัปโหลดกลับ                     POST /api/mass/mpsku/upload_edit_template
// คำขอพวกนี้ Shopee ไม่ได้เปิดให้คนนอกใช้ — ถ้าหน้า Seller Center เปลี่ยน ส่วนขยายจะพังและแจ้งเตือน
//
// กันพลาด: ร้านต้องอยู่ใน SHOPS และเป็นร้านเดิมทุกขั้น · ไฟล์ ST เก่าเกิน 48 ชม. ไม่ทำ · เปลี่ยนเกินครึ่งหนึ่งของแถวไม่ทำ
// ร้านที่ทำได้ — เลือกจาก shop_id ที่ล็อกอินอยู่ ร้านอื่นไม่แตะ · shop ต้องตรงกับ SHOPEE_NO_API ใน lib/shopGroups.js
const SHOPS = {
  1423805168: { shop: 'MVP', label: 'Shopee MVP' },       // mvp.sport2023
  1935942975: { shop: 'PACE', label: 'Shopee PACE' },     // PACEsports
};
const MVP_SHOP_ID = 1423805168;   // โคลน TikTok MVP → Shopee MVP ทำได้เฉพาะร้านนี้
const DEFAULT_API = 'https://order-sync-solid.netlify.app';
const SC_URL = 'https://seller.shopee.co.th/portal/product-mass/mass-update/download';
const MAX_ST_AGE_H = 48;
const MAX_CHANGE_RATIO = 0.5;
const UPLOAD_WAIT_MS = 5 * 60000;

// ── อัปเดตคลัง: กดเองอย่างเดียว ไม่ตั้งเวลา (ผู้ใช้เลือก 2026-10-09) ─────────────────────
// รุ่นก่อนเคยตั้งนาฬิกา 'daily' ไว้ — ล้างทิ้งตอนติดตั้ง/รีโหลด/เปิด Chrome ไม่ให้รอบอัตโนมัติค้างทำงาน
// ── ดึงออเดอร์: เช็คคำขอจากหน้า /round ทุก 2 นาที (1.4 — ให้เครื่องอื่นกดขอดึงได้ ไม่ต้องมาที่เครื่องนี้)
//   แค่ถามเว็บว่ามีคำขอไหม ไม่มีก็จบ ไม่เปิด Seller Center · มีคำขอค่อยดึง (อ่านอย่างเดียว ไม่แก้คลัง)
const QUEUE_ALARM = 'mvp-queue';
const QUEUE_EVERY_MIN = 2;
const QUEUE_HOURS = [7, 21];   // ถามเฉพาะ 07:00-20:59 ตามนาฬิกาเครื่อง — คำขอนอกช่วงรอดึงตอนเช้า
const setupAlarms = () => {
  chrome.alarms.clear('daily');
  chrome.alarms.create(QUEUE_ALARM, { periodInMinutes: QUEUE_EVERY_MIN });
};
chrome.runtime.onInstalled.addListener(setupAlarms);
chrome.runtime.onStartup.addListener(setupAlarms);
chrome.alarms.get(QUEUE_ALARM, (a) => { if (!a) setupAlarms(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === QUEUE_ALARM) queueCheck().catch(() => {}); });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'run') { run('manual').then(reply); return true; }
  // ดึงออเดอร์เข้าหน้ารอบจัดส่ง — จากปุ่มในหน้าต่างส่วนขยาย หรือปุ่มในหน้า /round (content-bridge.js)
  if (msg?.type === 'orders') { ordersRun().then(reply); return true; }
  // โคลนตะกร้า TikTok MVP → Shopee MVP — สั่งจากหน้า /compare ของ order-sync ผ่าน content-bridge.js
  if (msg?.type === 'clone') { cloneRun(msg).then(reply); return true; }
  return false;
});

// ── ขั้นที่ทำในหน้า Seller Center (ฉีดเข้าแท็บ) ─────────────────────────
// ฟังก์ชันพวกนี้ถูกคัดลอกไปรันในแท็บ ใช้ตัวแปรข้างนอกไม่ได้ — ทุกอย่างต้องมากับ args
async function pageShopInfo() {
  const cds = (document.cookie.match(/(?:^|;\s*)SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่ได้ล็อกอิน Seller Center (ไม่มีคุกกี้ SPC_CDS) — เข้าระบบร้านใหม่' };
  const j = await fetch(`/api/selleraccount/shop_info/?SPC_CDS=${cds}&SPC_CDS_VER=2`, { credentials: 'include' }).then((r) => r.json()).catch(() => null);
  if (!j?.data?.shop_id) return { error: 'อ่านข้อมูลร้านไม่ได้ — อาจหลุดการล็อกอิน' };
  return { shopId: j.data.shop_id, name: j.data.name };
}

async function pageDownload(shopId) {
  const X = globalThis.MVPXLSX;
  const cds = (document.cookie.match(/SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่ได้ล็อกอิน Seller Center (ไม่มีคุกกี้ SPC_CDS) — เข้าระบบร้านใหม่' };
  const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`;
  const getJson = async (url, opt) => {
    const res = await fetch(url, opt);
    const j = await res.json().catch(() => null);
    if (!j) throw new Error(`Shopee ตอบไม่ใช่ JSON (${res.status}) — อาจหลุดการล็อกอิน`);
    return j;
  };
  const list = async (op) => {
    const j = await getJson(`/api/tool/mass_product/get_mass_record_list/?${q}&page_number=1&page_size=10&operation_type=${op}`);
    if (j.code !== 0) throw new Error('get_mass_record_list: ' + (j.user_message || j.message || j.code));
    return j.data?.list || [];
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const before = await list(3);
  const prevMax = Math.max(0, ...before.map((x) => x.id));
  const g = await getJson(`/api/mass/mpsku/generate_template?${q}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ is_query: false, template_type: 1, search_condition: {} }),
  });
  if (g.code !== 0) return { error: 'สั่งสร้างไฟล์ไม่สำเร็จ: ' + (g.user_message || g.message || g.code) };

  let rec = null;
  for (let i = 0; i < 300 && !rec; i++) {
    await sleep(2000);
    rec = (await list(3)).find((x) => x.id > prevMax && x.file_type === 'sales_info' && x.record_status === 1 && x.total_count > 0) || null;
  }
  if (!rec) return { error: 'รอไฟล์จาก Shopee เกิน 10 นาที' };
  if (rec.shop_id !== shopId) return { error: `ร้านไม่ตรง: ได้ shop_id ${rec.shop_id} (ต้องเป็น ${shopId}) — โปรไฟล์นี้ล็อกอินร้านอื่นอยู่` };

  const res = await fetch(`/api/tool/mass_product/download_record_file/?${q}&record_id=${rec.id}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf[0] !== 0x50) return { error: 'ดาวน์โหลดไฟล์ไม่สำเร็จ: ' + new TextDecoder().decode(buf.slice(0, 200)) };
  const zip = X.readZip(buf);
  const sheetName = 'xl/worksheets/sheet1.xml';
  const sheet = await zip.text(sheetName);
  const rows = X.parseSheet(sheet, await zip.text('xl/sharedStrings.xml'));
  // หัวตารางภาษาไทยอยู่แถว 3 — ยืนยันว่าคอลัมน์ยังเป็น F = เลข SKU, I = คลัง ก่อนแตะอะไร
  const head = rows.find((r) => r.r === 3)?.c || {};
  if (head.F !== 'เลข SKU' || head.I !== 'คลัง') {
    return { error: `แบบฟอร์ม Shopee เปลี่ยน (F="${head.F}", I="${head.I}") — ต้องแก้ส่วนขยาย` };
  }
  // B ชื่อสินค้า · D ชื่อตัวเลือก — ไว้โชว์ในหน้าต่างส่วนขยายและ Telegram
  const data = rows.filter((r) => r.r >= 7 && r.c.F).map((r) => ({
    r: r.r, sku: String(r.c.F).trim(), cur: Number(r.c.I) || 0,
    name: String(r.c.B || '').slice(0, 60), variant: String(r.c.D || ''),
  }));
  globalThis.__mvp = { zip, sheetName, sheet, data, cds };
  // รายการสินค้าทั้งร้านจากไฟล์เดียวกัน — ส่งเข้า order-sync ให้หน้า /product และ /allsite (ดู /api/mvp/listings)
  // A รหัสสินค้า · B ชื่อ · C รหัสตัวเลือก · D ชื่อตัวเลือก · E Parent SKU · F เลข SKU · G ราคา · I คลัง
  const listing = rows.filter((r) => r.r >= 7 && r.c.A).map((r) => ({
    product_id: r.c.A, title: r.c.B, variation_id: r.c.C, variant: r.c.D,
    parent_sku: r.c.E, sku: String(r.c.F || '').trim(), price: r.c.G, stock: Number(r.c.I) || 0,
  }));
  return { recordId: rec.id, rows: data.length, skus: [...new Set(data.map((d) => d.sku))], listing };
}

// รูปสินค้า — ไฟล์ "แก้ไขสินค้า" ไม่มีรูป ต้องสร้างแบบฟอร์ม "ข้อมูลรูปภาพ" (template_type 5) อีกไฟล์
// แถวละหนึ่งตะกร้า: A รหัสสินค้า · E ภาพปก · ตัวเลือกชั้นแรก (มักเป็นสี) เป็นคู่ ชื่อ/รูป เริ่มที่ Q/R, S/T, ... 12 คู่
// คืน { cover: {รหัสสินค้า: url}, opt: {รหัสสินค้า: {ชื่อตัวเลือก: url}} }
async function pageImages(shopId) {
  const X = globalThis.MVPXLSX;
  const cds = (document.cookie.match(/SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่ได้ล็อกอิน' };
  const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`;
  const list = async () => {
    const j = await fetch(`/api/tool/mass_product/get_mass_record_list/?${q}&page_number=1&page_size=10&operation_type=3`).then((r) => r.json());
    return j.data?.list || [];
  };
  const prevMax = Math.max(0, ...(await list()).map((x) => x.id));
  const g = await fetch(`/api/mass/mpsku/generate_template?${q}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ is_query: false, template_type: 5, search_condition: {} }),
  }).then((r) => r.json()).catch(() => null);
  if (!g || g.code !== 0) return { error: 'สร้างไฟล์รูปไม่สำเร็จ: ' + (g?.user_message || g?.message || '') };
  let rec = null;
  for (let i = 0; i < 150 && !rec; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    rec = (await list()).find((x) => x.id > prevMax && x.file_type === 'media_info' && x.record_status === 1 && x.total_count > 0) || null;
  }
  if (!rec) return { error: 'รอไฟล์รูปเกิน 5 นาที' };
  if (rec.shop_id !== shopId) return { error: `ไฟล์รูปเป็นของร้าน ${rec.shop_id}` };
  const buf = new Uint8Array(await (await fetch(`/api/tool/mass_product/download_record_file/?${q}&record_id=${rec.id}`)).arrayBuffer());
  const zip = X.readZip(buf);
  const rows = X.parseSheet(await zip.text('xl/worksheets/sheet1.xml'), await zip.text('xl/sharedStrings.xml'));
  const head = rows.find((r) => r.r === 3)?.c || {};
  if (head.A !== 'รหัสสินค้า' || head.E !== 'ภาพปก') return { error: `แบบฟอร์มรูปเปลี่ยน (A="${head.A}", E="${head.E}")` };
  const col = (n) => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const Q = 16;   // ตำแหน่งคอลัมน์ Q (นับจาก A = 0)
  const cover = {}, opt = {};
  for (const r of rows) {
    if (r.r < 7 || !r.c.A) continue;
    const pid = String(r.c.A).trim();
    if (r.c.E) cover[pid] = r.c.E;
    for (let k = 0; k < 12; k++) {
      const name = String(r.c[col(Q + 2 * k)] || '').trim();
      const url = r.c[col(Q + 2 * k + 1)];
      if (name && url) (opt[pid] = opt[pid] || {})[name] = url;
    }
  }
  return { cover, opt };
}

async function pageUpload(shopId, qty, maxRatio) {
  const X = globalThis.MVPXLSX;
  const st = globalThis.__mvp;
  if (!st) return { error: 'ไม่มีไฟล์จากขั้นดาวน์โหลด (หน้าถูกรีเฟรชระหว่างทำงาน)' };
  const want = {};
  // รายการที่เปลี่ยน [sku, เดิม, ใหม่] — รายงานแบบเดียวกับ Colab (ข้อความ 10 ตัวแรก + ไฟล์ CSV เต็ม)
  // และ SKU ที่ไม่มีใน ST แต่บน MVP ยังมีคลัง [sku, คลังบน MVP] ไว้ตามแก้รหัสที่ลงผิด
  const changes = [];
  const missingList = [];
  let up = 0, down = 0, missing = 0, missingWithStock = 0;
  for (const d of st.data) {
    const v = qty[d.sku];
    if (v === null || v === undefined) {
      missing++;
      if (d.cur > 0) { missingWithStock++; missingList.push([d.sku, d.cur]); }
      continue;
    }
    if (v !== d.cur) { want[d.r] = v; changes.push([d.sku, d.cur, v, d.name, d.variant]); if (v > d.cur) up++; else down++; }
  }
  const changed = up + down;
  const base = { rows: st.data.length, changed, up, down, missing, missingWithStock, changes, missingList };
  if (!changed) return { ok: true, ...base };
  if (changed > st.data.length * maxRatio) {
    return { ...base, error: `จะเปลี่ยน ${changed} จาก ${st.data.length} แถว เยอะผิดปกติ — ไม่อัปโหลด ตรวจไฟล์ ST ก่อน` };
  }

  const { xml, n } = X.setNumbers(st.sheet, 'I', want);
  if (n !== changed) return { ...base, error: `เขียนคลังได้ ${n} แถว ไม่ครบ ${changed} — ไม่อัปโหลด` };
  const files = [];
  for (const e of st.zip.entries) {
    files.push({ nameB: e.nameB, data: e.name === st.sheetName ? new TextEncoder().encode(xml) : await st.zip.data(e) });
  }
  const blob = X.writeZipStored(files);
  if (blob.size > 3 * 1024 * 1024) return { ...base, error: `ไฟล์ใหญ่ ${Math.round(blob.size / 1024)} KB เกินเพดาน 3 MB` };

  const q = `SPC_CDS=${st.cds}&SPC_CDS_VER=2`;
  // รอไฟล์ได้หลายนาที ระหว่างนั้นโปรไฟล์นี้อาจสลับไปล็อกอินอีกร้าน — เช็คซ้ำก่อนอัปโหลดจริง
  const now = await fetch(`/api/selleraccount/shop_info/?${q}`, { credentials: 'include' }).then((r) => r.json()).catch(() => null);
  if (now?.data?.shop_id !== shopId) return { ...base, error: `ร้านเปลี่ยนระหว่างทำงาน: ตอนนี้ ${now?.data?.shop_id} (เริ่มที่ ${shopId}) — ไม่อัปโหลด` };
  const list = async () => {
    const j = await fetch(`/api/tool/mass_product/get_mass_record_list/?${q}&page_number=1&page_size=10&operation_type=4`).then((r) => r.json());
    if (j.code !== 0) throw new Error('get_mass_record_list: ' + (j.user_message || j.message || j.code));
    return j.data?.list || [];
  };
  const prevMax = Math.max(0, ...(await list()).map((x) => x.id));
  const stamp = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 16).replace(/\D/g, '');
  const fd = new FormData();
  fd.append('file', new File([blob], `mass_update_sales_info_${shopId}_auto_${stamp}.xlsx`, { type: blob.type }));
  const res = await fetch(`/api/mass/mpsku/upload_edit_template/?${q}&timestamp=${Date.now()}`, { method: 'POST', body: fd });
  const text = await res.text();
  let u = null;
  try { u = JSON.parse(text); } catch { /* ด้านล่างรายงานสิ่งที่ได้จริง */ }
  if (!u) return { ...base, error: `อัปโหลดไม่สำเร็จ: Shopee ตอบ ${res.status} ไม่ใช่ JSON — ${text.replace(/\s+/g, ' ').slice(0, 120)}` };
  if (u.code !== 0) return { ...base, error: 'อัปโหลดไม่สำเร็จ: ' + (u.user_message || u.message || u.code) };
  globalThis.__mvp = null;
  // Shopee รับไฟล์แล้ว แต่อาจรอคิวนาน — ไม่รอในฟังก์ชันนี้ ให้ waitUpload ถามทีละครั้ง
  // (เจอจริง 2026-10-30 ร้าน PACE: คิวเกิน 4 นาที ตัวเรียกได้ผลว่างกลับมา ทั้งที่ไฟล์เข้าระบบแล้ว รายงานว่าพัง)
  return { ...base, ok: true, uploadAfter: prevMax };
}

// ถามสถานะไฟล์อัปโหลดหนึ่งครั้ง — ใบแรกที่ใหม่กว่า afterId
async function pageUploadStatus(afterId) {
  const cds = (document.cookie.match(/(?:^|;\s*)SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่ได้ล็อกอิน' };
  const j = await fetch(`/api/tool/mass_product/get_mass_record_list/?SPC_CDS=${cds}&SPC_CDS_VER=2&page_number=1&page_size=10&operation_type=4`).then((r) => r.json()).catch(() => null);
  if (j?.code !== 0) return { error: j?.user_message || j?.message || 'อ่านสถานะไม่ได้' };
  const rec = (j.data?.list || []).find((x) => x.id > afterId && x.record_status === 1 && x.handled_count >= x.total_count && x.total_count > 0);
  return { rec: rec ? { id: rec.id, shop_id: rec.shop_id, total: rec.total_count, success: rec.success_count } : null };
}

// รอผลจากฝั่งส่วนขยาย ถามสั้น ๆ เป็นรอบ — หมดเวลา = ยังรอคิว ไม่ใช่พัง
async function waitUpload(tabId, afterId, shopId) {
  const deadline = Date.now() + UPLOAD_WAIT_MS;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const st = await inTab(tabId, pageUploadStatus, [afterId]).catch(() => null);
    if (!st?.rec) continue;
    if (st.rec.shop_id !== shopId) return { error: `ผลอัปโหลดเป็นของร้าน ${st.rec.shop_id} ไม่ใช่ ${shopId}` };
    return { upload: { id: st.rec.id, total: st.rec.total, success: st.rec.success } };
  }
  return { warn: `อัปโหลดแล้ว แต่ Shopee ยังรอคิวเกิน ${UPLOAD_WAIT_MS / 60000} นาที ไม่ต้องกดซ้ำ — ดูผลที่หน้าแก้ไขข้อมูลสินค้าแบบชุด` };
}

// ── ดึงออเดอร์เข้าหน้ารอบจัดส่ง (กดเอง วันละครั้งหลังกดส่ง — ร้านนี้กดส่งวันละรอบ) ─────────────
// อ่านหน้า "คำสั่งซื้อของฉัน" ผ่านคำขอเบื้องหลังเดียวกับหน้าเว็บ (อ่านอย่างเดียว ไม่กดอะไรบนร้าน):
//   POST /api/v3/order/search_order_list_index   รายการเลขออเดอร์ตามแท็บ
//        order_list_tab 300 = ที่ต้องจัดส่ง (order_to_ship_status 1 ยังไม่จัดการ · 2 จัดการแล้ว = กดส่ง/ปริ้นแล้ว)
//        400 = กำลังจัดส่ง · 500 = สำเร็จ · 600 = ยกเลิก (เรียงใหม่ไปเก่า)
//   GET  /api/v3/order/get_one_order?order_id=     SKU / จำนวน / สถานะ (4 สำเร็จ · 5 ยกเลิก)
//   GET  /api/v3/order/get_forder_logistics?order_id=   ctime = เวลากดจัดส่ง · actual_pickup_time = ขนส่งรับ
// (พิสูจน์ 2026-11-26 ร้าน MVP: ctime ของใบที่กดส่งพร้อมกันเท่ากันทุกใบ 12:12 — ตรงกับรอบที่กดจริง)
// ส่งเข้า POST /api/mvp/orders ของ order-sync → os_orders ตารางเดียวกับร้านที่มี API
const ORDERS_MAX_AGE_D = 15;  // แท็บกำลังส่ง/สำเร็จ/ยกเลิก เอาแค่ใบที่สั่งไม่เกิน 15 วัน (ไว้ปิดสถานะใบเก่าในระบบ)
const ORDERS_RECENT_MAX_PAGES = 10;   // แท็บพวกนั้นอ่านต่อหน้าละ 40 ใบ จนเจอหน้าที่ทุกใบเก่าเกินกำหนด (ไม่เกิน 10 หน้า)

async function pageOrders(shopId, maxAgeDays, recentMaxPages) {
  const cds = (document.cookie.match(/(?:^|;\s*)SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่พบคุกกี้ SPC_CDS — ล็อกอิน Seller Center ใหม่' };
  const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`;
  const getJ = (u) => fetch(`${u}${u.includes('?') ? '&' : '?'}${q}`, { credentials: 'include' }).then((r) => r.json());
  const post = (u, b) => fetch(`${u}?${q}`, {
    method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b),
  }).then((r) => r.json());
  try {
    const shop = await getJ('/api/selleraccount/shop_info/');
    if (Number(shop?.data?.shop_id) !== Number(shopId)) return { error: 'ร้านที่ล็อกอินเปลี่ยนระหว่างทำงาน — ไม่ทำ' };

    // เก็บผล get_one_order ไว้ — แท็บที่เอาเฉพาะใบใหม่ต้องอ่านก่อนเพื่อรู้ว่าจะอ่านหน้าถัดไปไหม ไม่อ่านซ้ำ
    const detail = new Map();
    const getOrder = (id) => {
      if (!detail.has(id)) detail.set(id, getJ(`/api/v3/order/get_one_order?order_id=${id}`).then((r) => r?.data));
      return detail.get(id);
    };
    async function getMany(list) {
      const out = [];
      for (let i = 0; i < list.length; i += 4) out.push(...await Promise.all(list.slice(i, i + 4).map(getOrder)));
      return out;
    }
    const minCreate = Date.now() / 1000 - maxAgeDays * 86400;

    // stopWhenOld: อ่านหน้าถัดไปเฉพาะเมื่อหน้านี้ยังมีใบที่สั่งไม่เกิน maxAgeDays
    async function ids(tab, extra, maxPages, stopWhenOld) {
      const out = [];
      for (let p = 1; p <= maxPages; p++) {
        const j = await post('/api/v3/order/search_order_list_index', {
          order_list_tab: tab, entity_type: 1,
          pagination: { from_page_number: 1, page_number: p, page_size: 40 },
          filter: { fulfillment_type: 0, is_drop_off: 0, action_filter: 0, fulfillment_source: 0, ...extra },
          sort: { sort_type: 1, ascending: false },
          current_time: Math.floor(Date.now() / 1000),
        });
        if (j?.code !== 0) throw new Error(`อ่านรายการออเดอร์ไม่ได้ (แท็บ ${tab}): ${j?.message || 'Seller Center ไม่ตอบ'}`);
        const list = j.data?.index_list || [];
        const pageIds = [];
        for (const x of list) if (!x.shop_id || Number(x.shop_id) === Number(shopId)) pageIds.push(String(x.order_id));
        out.push(...pageIds);
        if (list.length < 40) break;
        if (stopWhenOld) {
          const os = await getMany(pageIds);
          if (os.every((o) => o?.create_time && Number(o.create_time) < minCreate)) break;
        }
      }
      return out;
    }
    const tabs = [
      ['toship', 300, { order_to_ship_status: 1 }, 25, false],
      ['processed', 300, { order_to_ship_status: 2 }, 25, false],
      ['shipping', 400, {}, recentMaxPages, true],
      ['done', 500, {}, recentMaxPages, true],
      ['cancelled', 600, {}, recentMaxPages, true],
    ];
    const want = new Map();   // order_id → [แท็บ, เอาเฉพาะใบใหม่]
    for (const [list, tab, extra, pages, recentOnly] of tabs) {
      for (const id of await ids(tab, extra, pages, recentOnly)) if (!want.has(id)) want.set(id, [list, recentOnly]);
    }

    const orders = [];
    const counts = {};
    let old = 0;
    async function one([id, [list, recentOnly]]) {
      const o = await getOrder(id);
      if (!o?.order_sn) throw new Error(`อ่านออเดอร์ ${id} ไม่ได้`);
      if (recentOnly && Number(o.create_time) < minCreate) { old++; return; }
      const f = (await getJ(`/api/v3/order/get_forder_logistics?order_id=${id}`))?.data?.list?.[0] || {};
      const items = [];
      for (const it of o.order_items || []) {
        // ชุดสินค้า (bundle) อาจมีรายการย่อยใน item_list — มีก็ใช้รายการย่อยแทน
        for (const s of it.item_list?.length ? it.item_list : [it]) {
          items.push({
            item_id: s.item_id, model_id: s.model_id,
            sku: s.item_model?.sku || s.model_sku || '',
            name: s.product?.name || s.item_name || null,
            variant: s.item_model?.name || s.model_name || null,
            qty: Number(s.amount) || 1,
            price: s.order_price ?? s.item_model?.price ?? null,
            image: (s.product?.images || [])[0] || null,
          });
        }
      }
      counts[list] = (counts[list] || 0) + 1;
      orders.push({
        order_sn: o.order_sn, list, status: o.status,
        create_time: o.create_time, arrange_time: f.ctime || 0, pickup_time: f.actual_pickup_time || 0,
        logistics_mtime: f.mtime || 0, ship_by_date: o.ship_by_date, total_price: o.total_price,
        carrier: o.actual_carrier || null, items,
      });
    }
    // ทีละ 4 ใบ — ไม่ยิงถี่จนหน้าเว็บโดนจำกัด
    const todo = [...want.entries()];
    for (let i = 0; i < todo.length; i += 4) await Promise.all(todo.slice(i, i + 4).map(one));
    return { orders, counts, old };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

let ordersRunning = false;
async function ordersRun() {
  if (ordersRunning) return { ok: false, error: 'กำลังดึงออเดอร์อยู่แล้ว' };
  ordersRunning = true;
  const started = new Date().toISOString();
  let tab = null;
  let shop = null;
  let result;
  try {
    const cfg = await settings();
    if (!cfg.key) throw new Error('ยังไม่ได้ใส่กุญแจ (MVP_STOCK_KEY) ในหน้าตั้งค่าของส่วนขยาย');
    tab = await sellerTab();
    const info = await inTab(tab.id, pageShopInfo, []);
    if (!info || info.error) throw new Error(info?.error || 'อ่านข้อมูลร้านไม่ตอบ');
    shop = SHOPS[info.shopId] || null;
    if (!shop) throw new Error(`ร้านที่ล็อกอินอยู่ (${info.name} ${info.shopId}) ไม่ได้ตั้งไว้ในส่วนขยาย — ไม่ทำ`);
    const got = await inTab(tab.id, pageOrders, [info.shopId, ORDERS_MAX_AGE_D, ORDERS_RECENT_MAX_PAGES]);
    if (!got || got.error) throw new Error(got?.error || 'อ่านออเดอร์ไม่ตอบ');
    const res = await fetch(`${cfg.base}/api/mvp/orders`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-key': cfg.key },
      body: JSON.stringify({ shop: shop.shop, orders: got.orders }),
    });
    const j = await res.json().catch(() => ({ ok: false, error: `เว็บ order-sync ตอบ ${res.status}` }));
    if (!j.ok) throw new Error('ส่งเข้า order-sync ไม่สำเร็จ: ' + j.error);
    result = { ok: true, started, finished: new Date().toISOString(), sent: j.saved, counts: got.counts };
  } catch (e) {
    result = { ok: false, started, finished: new Date().toISOString(), error: String(e.message || e) };
  }
  result.label = shop?.label || 'Shopee (ยังไม่รู้ร้าน)';
  result.shop = shop?.shop || null;
  ordersRunning = false;
  // จำร้านที่ล็อกอินไว้ — รอบเช็คคำขอถามเฉพาะร้านนี้ (และบอกเว็บว่าเครื่องร้านนี้เปิดอยู่)
  if (shop) await chrome.storage.local.set({ lastShop: shop.shop });
  if (tab?.opened) chrome.tabs.remove(tab.id).catch(() => {});
  await chrome.storage.local.set({ lastOrders: result });
  return result;
}

// คำขอที่หน้า /round ฝากไว้ (GET/POST /api/mvp/queue, ตาราง os_mvp_pull — supabase/070)
// ดึงไม่ได้ (หลุดล็อกอิน / ล็อกอินร้านอื่น) → บอกกลับให้หน้าเว็บ + แจ้ง Telegram ห้องเดียวกับผลอัปเดตคลัง
async function queueCheck() {
  const h = new Date().getHours();
  if (h < QUEUE_HOURS[0] || h >= QUEUE_HOURS[1] || ordersRunning) return;
  const cfg = await settings();
  if (!cfg.key) return;
  const { lastShop } = await chrome.storage.local.get('lastShop');
  const hdr = { 'content-type': 'application/json', 'x-key': cfg.key };
  const q = await fetch(`${cfg.base}/api/mvp/queue?shop=${encodeURIComponent(lastShop || '')}`, { headers: hdr })
    .then((r) => r.json()).catch(() => null);
  for (const want of q?.pending || []) {
    const r = await ordersRun();
    const ok = r.ok && r.shop === want;
    let message = r.ok ? `ได้ ${r.sent} ใบ` : r.error;
    if (r.ok && r.shop !== want) message = `Chrome เครื่องนี้ล็อกอิน ${r.label} อยู่ ไม่ใช่ร้าน ${want} — ไม่ได้ดึงของร้าน ${want}`;
    if (!r.ok && /ไม่ได้ตั้งไว้ในส่วนขยาย/.test(r.error || '')) {
      message = `Chrome เครื่องนี้ล็อกอินร้านอื่นอยู่ ไม่ใช่ร้าน ${want} — ไม่ได้ดึง (${r.error})`;
    } else if (!r.ok && /ล็อกอิน|SPC_CDS|อ่านข้อมูลร้าน/.test(r.error || '')) {
      message = `Chrome เครื่องร้าน ${want} หลุดล็อกอิน Seller Center — ให้คนที่เครื่องนั้นล็อกอินใหม่ (${r.error})`;
    }
    await fetch(`${cfg.base}/api/mvp/queue`, { method: 'POST', headers: hdr, body: JSON.stringify({ shop: want, ok, message }) }).catch(() => {});
    if (!ok) await report(cfg, { ok: false, trigger: 'orders', label: `Shopee ${want} · ดึงออเดอร์ (คำขอจากหน้า /round)`, started: r.started, finished: r.finished, error: message });
  }
}

// ── หาแท็บ Seller Center (เปิดใหม่ในพื้นหลังถ้าไม่มี) ─────────────────────
async function sellerTab() {
  const tabs = await chrome.tabs.query({ url: 'https://seller.shopee.co.th/*' });
  const ready = tabs.find((t) => t.status === 'complete' && !t.discarded);
  if (ready) return { id: ready.id, opened: false };
  const t = await chrome.tabs.create({ url: SC_URL, active: false });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(on); reject(new Error('เปิด Seller Center ไม่ขึ้นใน 60 วินาที')); }, 60000);
    function on(id, info) {
      if (id === t.id && info.status === 'complete') { clearTimeout(timer); chrome.tabs.onUpdated.removeListener(on); resolve(); }
    }
    chrome.tabs.onUpdated.addListener(on);
  });
  return { id: t.id, opened: true };
}

// รันในโลกเดียวกับหน้าเว็บ (MAIN) ไม่ใช่โลกแยกของส่วนขยาย — หน้า Seller Center ห่อ fetch/XHR ไว้
// แล้วแนบ header กันบอทให้คำขอบางตัว รันจากโลกแยกแล้วการอัปโหลดโดนกัน ได้คำตอบที่ไม่ใช่ JSON
// (เจอจริงรอบแรก 2026-10-09: สร้างไฟล์/ดาวน์โหลดผ่าน แต่อัปโหลดพัง · ยิงจากโลกหน้าเว็บได้ JSON ปกติ)
async function inTab(tabId, func, args) {
  await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', files: ['xlsx.js'] });
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: 'MAIN', func, args });
  return res?.result;
}

async function settings() {
  const s = await chrome.storage.local.get(['apiKey', 'apiBase']);
  return { key: s.apiKey || '', base: (s.apiBase || DEFAULT_API).replace(/\/+$/, '') };
}

async function report(cfg, result) {
  if (!cfg.key) return;
  try {
    await fetch(`${cfg.base}/api/mvp/report`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-key': cfg.key }, body: JSON.stringify(result),
    });
  } catch { /* แจ้งไม่ได้ก็ยังเห็นผลในหน้าต่างส่วนขยาย */ }
}

let running = false;
async function run(trigger) {
  if (running) return { ok: false, error: 'กำลังทำงานอยู่แล้ว' };
  running = true;
  // รอไฟล์จาก Shopee ได้หลายนาที (เจอจริง: สร้างไฟล์ใช้ 3 นาที 47 วิ) กัน service worker หลับกลางทาง
  const keepAlive = setInterval(() => chrome.runtime.getPlatformInfo(() => {}), 20000);
  chrome.action.setBadgeText({ text: '…' });
  const started = new Date().toISOString();
  let result;
  let tab = null;
  let dl = null;
  let newQty = null;
  let shopId = null;
  let shop = null;
  const cfg = await settings();
  try {
    if (!cfg.key) throw new Error('ยังไม่ได้ใส่กุญแจ (MVP_STOCK_KEY) ในหน้าตั้งค่าของส่วนขยาย');
    tab = await sellerTab();
    const info = await inTab(tab.id, pageShopInfo, []);
    if (!info || info.error) throw new Error(info?.error || 'อ่านข้อมูลร้านไม่ตอบ');
    shopId = info.shopId;
    shop = SHOPS[shopId] || null;
    if (!shop) throw new Error(`ร้านที่ล็อกอินอยู่ (${info.name} ${shopId}) ไม่ได้ตั้งไว้ในส่วนขยาย — ไม่ทำ`);
    dl = await inTab(tab.id, pageDownload, [shopId]);
    if (!dl || dl.error) throw new Error(dl?.error || 'ขั้นดาวน์โหลดไม่ตอบ');

    const res = await fetch(`${cfg.base}/api/mvp/stock`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-key': cfg.key }, body: JSON.stringify({ skus: dl.skus }),
    });
    const stock = await res.json().catch(() => ({ ok: false, error: `เว็บ order-sync ตอบ ${res.status}` }));
    if (!stock.ok) throw new Error('ขอคลังไม่สำเร็จ: ' + stock.error);
    if (!stock.st_file_at) throw new Error('ไม่รู้ว่าไฟล์ ST เป็นของเมื่อไหร่ — ไม่อัปโหลด');
    const ageH = (Date.now() - new Date(stock.st_file_at).getTime()) / 3600000;
    if (ageH > MAX_ST_AGE_H) throw new Error(`ไฟล์ ST เก่า ${Math.round(ageH)} ชม. (เกิน ${MAX_ST_AGE_H}) — ไม่อัปโหลด`);

    const up = await inTab(tab.id, pageUpload, [shopId, stock.qty, MAX_CHANGE_RATIO]);
    if (!up || up.error) throw Object.assign(new Error(up?.error || 'ขั้นอัปโหลดไม่ตอบ'), { detail: up });
    newQty = stock.qty;   // อัปโหลดผ่านแล้ว รายการสินค้าที่ส่งเข้า order-sync ใช้คลังใหม่
    const { uploadAfter, ...upDone } = up;
    const waited = uploadAfter === undefined ? {} : await waitUpload(tab.id, uploadAfter, shopId);
    if (waited.error) throw Object.assign(new Error(waited.error), { detail: upDone });
    result = { ok: true, trigger, started, finished: new Date().toISOString(), stFileAt: stock.st_file_at, counts: stock.counts, ...upDone, ...waited };
  } catch (e) {
    result = { ok: false, trigger, started, finished: new Date().toISOString(), error: String(e.message || e), ...(e.detail || {}) };
  }
  // ชื่อร้านในรายงาน Telegram/หน้าต่างส่วนขยาย — ยังไม่รู้ร้าน (พังก่อนอ่านร้าน) ห้ามปล่อยว่าง ไม่งั้นเว็บขึ้นเป็น Shopee MVP
  result.label = shop?.label || 'Shopee (ยังไม่รู้ร้าน)';
  result.shop = shop?.shop || null;
  // ปิดแท็บที่เปิดเองหลังขั้นรูป/รายการสินค้า (ด้านล่างยังต้องใช้แท็บโหลดไฟล์รูป)
  // ส่งรายการสินค้าเข้า order-sync — ทำแม้อัปเดตคลังไม่ผ่าน (ไฟล์ที่โหลดมาเป็นของสดอยู่แล้ว ใช้คลังเดิมในไฟล์)
  // พังก็ไม่ให้รอบนี้นับว่าพัง แค่บันทึกไว้ในผล
  if (dl?.listing?.length && cfg.key) {
    try {
      // รูปมาจากอีกไฟล์ — พังก็ส่งรายการสินค้าไปแบบไม่มีรูป ไม่ให้ทั้งขั้นพัง
      let img = null;
      try {
        if (tab) img = await inTab(tab.id, pageImages, [shopId]);
      } catch (e) { img = { error: String(e.message || e) }; }
      if (img?.error) result.imagesError = img.error;
      const rows = dl.listing.map((x) => {
        const v = newQty?.[x.sku];
        const pid = String(x.product_id).trim();
        // ชื่อตัวเลือกในไฟล์ขาย เช่น "342173-กรม,2XL" — ส่วนก่อนคอมมาคือตัวเลือกชั้นแรกที่มีรูป
        const first = String(x.variant || '').split(',')[0].trim();
        return {
          ...x,
          ...(v === null || v === undefined ? {} : { stock: v }),
          cover: img?.cover?.[pid] || null,
          image: img?.opt?.[pid]?.[first] || null,
        };
      });
      const res = await fetch(`${cfg.base}/api/mvp/listings`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-key': cfg.key }, body: JSON.stringify({ shop: shop.shop, rows }),
      });
      const j = await res.json().catch(() => ({ ok: false, error: `เว็บ order-sync ตอบ ${res.status}` }));
      result.listings = j.ok ? { saved: j.listings, removed: j.removed } : { error: j.error };
    } catch (e) {
      result.listings = { error: String(e.message || e) };
    }
  }
  clearInterval(keepAlive);
  running = false;
  if (tab?.opened) chrome.tabs.remove(tab.id).catch(() => {});
  chrome.action.setBadgeText({ text: result.ok ? '' : '!' });
  chrome.action.setBadgeBackgroundColor({ color: '#d93025' });
  await chrome.storage.local.set({ lastRun: result });
  await report(cfg, result);
  return result;
}


// ── โคลน TikTok MVP → Shopee MVP (สร้างตะกร้าใหม่ — ไม่แตะตะกร้าที่มีอยู่แล้ว) ─────────────────
// order-sync เตรียม product_info (POST /api/mvp/clone-shopee) ทีละตะกร้า → ส่วนขยายส่งจากแท็บ Seller Center:
//   POST /api/v3/product/create_product_info { product_info, is_draft: false }   (คำขอเดียวกับปุ่มบันทึกในหน้าเพิ่มสินค้า)
// ช่องขนส่ง + รหัสคลัง (location) อ่านจากตะกร้าที่มีอยู่แล้วในร้าน (templateId) — อ่านอย่างเดียว
// ทดสอบ (test): [TEST] + SKU -TEST + จำนวน 0 + ซ่อน (unlisted) → ลบด้วย pageShopeeDeleteTest
async function pageShopeeCreate(shopId, info, templateId, kg, dims) {
  const cds = (document.cookie.match(/(?:^|;\s*)SPC_CDS=([^;]+)/) || [])[1];
  if (!cds) return { error: 'ไม่ได้ล็อกอิน Seller Center' };
  const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`;
  const get = (u) => fetch(`${u}${u.includes('?') ? '&' : '?'}${q}`, { credentials: 'include' }).then((r) => r.json());
  const shop = await get('/api/selleraccount/shop_info/').catch(() => null);
  if (shop?.data?.shop_id !== shopId) return { error: `ร้านไม่ตรง: ได้ ${shop?.data?.shop_id} (ต้องเป็น ${shopId}) — โปรไฟล์นี้ล็อกอินร้านอื่นอยู่` };
  const tpl = (await get(`/api/v3/product/get_product_info?product_id=${templateId}&is_draft=false`))?.data?.product_info;
  const location = tpl?.model_list?.[0]?.stock_detail?.seller_stock_info?.[0]?.location_id;
  if (!location) return { error: 'อ่านรหัสคลังของร้านไม่ได้' };
  const ch = (await get(`/api/v3/product/get_product_channel_info?product_id=${templateId}&is_draft=false`))?.data?.list || [];
  const fits = (c) => {
    const L = c.limits || {};
    if (L.item_max_weight?.value && kg > L.item_max_weight.value) return false;
    if (L.item_min_weight?.value && kg < L.item_min_weight.value) return false;
    const md = L.item_max_dimension || {};
    const side = Math.max(md.width || 0, md.length || 0, md.height || 0);
    if (side && Math.max(dims.l, dims.w, dims.h) > side) return false;
    if (L.dimension_sum && dims.l + dims.w + dims.h > L.dimension_sum) return false;
    return true;
  };
  const logistics_channels = ch.filter((c) => c.enabled && fits(c))
    .map((c) => ({ channelid: c.channel_id, enabled: true, sizeid: c.size_id || 0, size: c.size || 0, price: c.price, cover_shipping_fee: !!c.cover_shipping_fee }));
  if (!logistics_channels.length) return { error: `ไม่มีช่องขนส่งที่รับน้ำหนัก ${kg} kg / ขนาด ${dims.l}×${dims.w}×${dims.h} cm` };
  const product_info = JSON.parse(JSON.stringify(info).split('__LOCATION__').join(location));
  product_info.logistics_channels = logistics_channels;
  const r = await fetch(`/api/v3/product/create_product_info?${q}`, {
    method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ product_info, is_draft: false }),
  });
  const j = await r.json().catch(() => null);
  if (j?.code !== 0) return { error: j?.user_message || j?.message || `Seller Center ตอบ ${r.status}` };
  return { ok: true, productId: j.data?.product_id, models: (j.data?.model_basic_list || []).length };
}

// ลบสินค้าทดสอบ — เฉพาะชื่อขึ้นต้น [TEST] และทุก SKU ลงท้าย -TEST
async function pageShopeeDeleteTest(productId) {
  const cds = (document.cookie.match(/(?:^|;\s*)SPC_CDS=([^;]+)/) || [])[1];
  const q = `SPC_CDS=${cds}&SPC_CDS_VER=2`;
  const p = (await fetch(`/api/v3/product/get_product_info?${q}&product_id=${productId}&is_draft=false`, { credentials: 'include' }).then((r) => r.json()))?.data?.product_info;
  if (!p) return { error: 'ไม่พบสินค้า' };
  if (!String(p.name).startsWith('[TEST]') || !(p.model_list || []).every((m) => String(m.sku || '').endsWith('-TEST'))) return { error: 'ไม่ใช่สินค้าทดสอบ — ไม่ลบ' };
  const j = await fetch(`/api/v3/product/delete_product/?version=3.1.0&${q}`, {
    method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ product_id_list: [Number(productId)] }),
  }).then((r) => r.json()).catch(() => null);
  return j?.code === 0 ? { ok: true } : { error: j?.user_message || 'ลบไม่สำเร็จ' };
}

async function cloneRun({ ids = [], test = false, base = null, categoryIds = {} }) {
  if (cloneRunning) return { ok: false, error: 'กำลังโคลนอยู่แล้ว — รอให้เสร็จก่อน' };
  cloneRunning = true;
  const started = new Date().toISOString();
  const cfg = await settings();
  const api = (base || cfg.base).replace(/\/+$/, '');
  const step = (text, prog) => chrome.storage.local.set({ cloneProgress: { text, ...prog, started } }).catch(() => {});
  const result = { ok: false, test, started, created: [], failed: [] };
  let tab = null;
  try {
    ids = [...new Set(ids.map(String))].filter((x) => /^\d+$/.test(x));
    if (!ids.length) throw new Error('ยังไม่ได้เลือกตะกร้า');
    step('เปิดหน้า Seller Center');
    tab = await sellerTab();
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      step(`โคลน ${i + 1}/${ids.length}`, { done: i, total: ids.length });
      try {
        const res = await fetch(`${api}/api/mvp/clone-shopee`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id, test, categoryId: categoryIds[id] || null }),
        });
        const b = await res.json().catch(() => ({ ok: false, error: `order-sync ตอบ ${res.status}` }));
        if (!b.ok) throw new Error(b.error);
        if (!b.templateId) throw new Error('ไม่มีตะกร้าตัวอย่างของร้าน MVP ให้อ่านช่องขนส่ง');
        const r = await inTab(tab.id, pageShopeeCreate, [MVP_SHOP_ID, b.product_info, b.templateId, b.weightKg, b.dims]);
        if (!r?.ok) throw new Error(r?.error || 'Seller Center ไม่ตอบ');
        result.created.push({ id, productId: r.productId, models: r.models, title: b.title, warnings: b.warnings });
      } catch (e) {
        result.failed.push({ id, error: String(e.message || e) });
      }
    }
    result.ok = true;
  } catch (e) {
    result.error = String(e.message || e);
  } finally {
    cloneRunning = false;
    if (tab?.opened) chrome.tabs.remove(tab.id).catch(() => {});
    await chrome.storage.local.remove('cloneProgress');
    result.finished = new Date().toISOString();
    await chrome.storage.local.set({ lastClone: result });
  }
  return result;
}
let cloneRunning = false;
