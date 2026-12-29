'use client';
import { Fragment, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import BasketImages from './BasketImages';
import BasketInfo from './BasketInfo';
import BasketMore from './BasketMore';

// หน้าแก้ไขสินค้า Shopee / Lazada / TikTok (หน้าตาตาม BigSeller) — /product/<platform>/[shop]/[id]/edit · บันทึกที่ /api/basket/<platform>
//   แถบบน: ← กลับ · สถานะ · ปุ่ม "อัปเดต"
//   ตัวเลือกสินค้า: กล่องละชั้น (สี / ไซส์) ตัวเลือกเดิมล็อกไว้ เพิ่มตัวใหม่ได้ · สีใหม่เลือกรูปได้ (Shopee บังคับถ้าสีเดิมมีรูป)
//   กด "อัปเดต" ครั้งเดียว: เพิ่มสี + สีใหม่ขึ้นเป็นสีแรก (ติ๊กไว้เป็นค่าเริ่มต้น) + รูปที่แก้ค้างในส่วนรูปสินค้า (ปก ฯลฯ)
//   ข้อมูลสินค้า: app/product/BasketInfo.js (ชื่อ/รายละเอียด/หมวด — ปุ่ม "บันทึกข้อมูล")
//   รูปสินค้า: app/product/BasketImages.js (บันทึกแยก — ปุ่ม "บันทึกรูป")
//   การขายและจัดส่ง + ยี่ห้อและคุณสมบัติ: app/product/BasketMore.js (โหลดแยก บันทึกแยก)
//   จัดการตัวเลือกเดิม: เรียง / เปลี่ยนชื่อ / ลบตัวเลือก / ลบ SKU — บันทึกแยก (action 'structure') ลบต้องพิมพ์ยืนยัน
//   SKU, สต็อกและราคา: SKU เดิมแก้รหัส SKU / ราคา / คลังได้
//     คลังของรหัสที่ยังไม่มีใน ST ซิงก์กับตัดคลังอัตโนมัติไม่แตะ · รหัสที่มีใน ST ซิงก์รอบถัดไปตั้งเลขจาก ST ทับ
//     ใส่คลังของตามบิลที่ยังไม่ลง Seniorsoft ให้รหัสที่มีใน ST ต้องเพิ่มใน lib/incoming.js ด้วย ไม่งั้นตัดคลังอัตโนมัติตั้ง 0
//     ร้านอื่นลงตัวเลือกเดียวกันด้วยรหัสอื่น (เช่น b511NBJ ↔ b511NBJL) → ปุ่ม "ใช้ <รหัส>" ใต้ช่อง SKU
//     แถวเหลือง = SKU ใหม่ แก้รหัส/คลัง/ราคาได้ · แก้เป็นชุดได้ · ปุ่ม "อัปเดต" บันทึกทั้งของที่แก้และของใหม่
//   children = ส่วนราคาพิเศษ (โปรส่วนลด — app/product/ItemPromo.js) วางต่อจากตาราง
//   "ร้านอื่นมี แต่ตะกร้านี้ยังไม่มี" (plan.siblings — lib/basket.js siblingSuggest): กดแล้วเพิ่มตัวเลือกใหม่ลงแบบร่าง
//     SKU ใช้รหัสที่ร้านอื่นลงไว้ · ราคา: ST ก่อน แล้วค่อยราคาร้านอื่น · ยังไม่เขียนลงร้านจนกด "อัปเดต"
// ตรวจซ้ำกับตะกร้าสดที่เซิร์ฟเวอร์ทุกอย่าง (lib/basket.js) (lib/basket.js, /api/basket/shopee)
// SKU ใหม่ = รหัสสี + ไซส์ ต่อกันตรงๆ แบบรหัส Seniorsoft (062541000 + S) · รหัสสีเดาจาก SKU เดิมของตะกร้า
const up = (s) => String(s ?? '').trim().toUpperCase();
const sizeKey = (t) => String(t ?? '').split('/')[0].trim().replace(/^(EU|US|UK)\s*(?=\d)/i, '');   // ต้องตรงกับ sizeKey ใน lib/basket.js
const BUFFER = 0;   // คลังเริ่มต้น = ST ตรงๆ แบบที่ Colab ซิงก์ (ต้องตรงกับ ST_BUFFER ใน lib/basket.js)
const baht = (n) => (n === null || n === undefined || n === '' ? '—' : '฿' + Number(n).toLocaleString('en-US', { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 }));

const LABEL = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok' };

// เมนูข้างซ้ายแบบหลังร้าน TikTok / Shopee — กดแล้วเลื่อนไปส่วนนั้น (id ของแต่ละ section)
const SECTIONS = [['images', 'รูปสินค้า'], ['info', 'ข้อมูลสินค้า'], ['attrs', 'ยี่ห้อและคุณสมบัติ'], ['sales', 'ข้อมูลการขาย'], ['promo', 'ราคาพิเศษ'], ['ship', 'การขายและจัดส่ง']];

export default function BasketEditor({ shop, itemId, plan, promoOf = {}, back, statusLabel, statusTone, children, platform = 'shopee', sellerUrl = null, head = null }) {
  const label = LABEL[platform] || platform;
  const canUpload = plan.canUpload !== false;   // Lazada / TikTok: เลือกรูปที่ตะกร้ามีอยู่แล้วเท่านั้น
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [add, setAdd] = useState([[], []]);     // ตัวเลือกใหม่ต่อชั้น [{ text, code, image_id, image_url }]
  const [draft, setDraft] = useState(['', '']); // ช่องพิมพ์ต่อชั้น
  const [draftCode, setDraftCode] = useState('');
  const [st, setSt] = useState(() => new Map(plan.st.map((r) => [up(r.sku), r])));   // SKU ตัวใหญ่ → { qty, price }
  const [ovr, setOvr] = useState({});           // แก้เองในตาราง key → { sku, price, stock }
  const [bulk, setBulk] = useState({ price: '', stock: '', group: '' });
  const [edit, setEdit] = useState({});         // SKU เดิมที่แก้ model_id → { sku?, price?, stock? }
  const skuEditable = plan.skuEditable !== false;
  // โหมดจัดการตัวเลือกเดิม (เรียง/เปลี่ยนชื่อ/ลบ) — null = ปิด · ระหว่างนี้เพิ่มตัวเลือกใหม่/แก้ราคาไม่ได้ (บันทึกแยก)
  const [shape, setShape] = useState(null);     // { tiers: [{ name, options: [{ from, text, del }] }], del: [model_id] }
  // สีใหม่ขึ้นเป็นสีแรก (กฎร้าน) — ส่งไปพร้อมการเพิ่มสี เรียงในคำสั่งเดียวกัน ไม่ต้องกดจัดการตัวเลือกอีกรอบ
  const [newFirst, setNewFirst] = useState(true);
  // รูปที่แก้ค้างในส่วนรูปสินค้า (BasketImages onPending) — ส่งไปพร้อมสีใหม่ในการกดอัปเดตครั้งเดียว
  const [imgPending, setImgPending] = useState(null);

  const tiers = plan.tiers;
  const sizeTier = plan.sizeTier;
  const colorTier = tiers.length === 2 && sizeTier >= 0 ? 1 - sizeTier : (tiers.length === 2 ? 0 : -1);
  const all = tiers.map((t, ti) => [
    ...t.options.map((o) => ({ text: o.text, old: true, image_url: o.image_url, code: ti === colorTier ? plan.codes[o.text] : undefined })),
    ...add[ti],
  ]);
  const oneCode = tiers.length === 1 ? plan.codes[''] : undefined;
  // ร้านอื่นมีคู่นี้แล้ว → ใช้เลข SKU / ราคาของร้านนั้นเป็นค่าเริ่มต้น (คีย์ = ข้อความตัวเลือกทุกชั้นตัวพิมพ์ใหญ่)
  const sibKey = (opts) => opts.map((t) => up(t)).join('\u0001');
  const sibOf = new Map((plan.siblings || []).map((x) => [sibKey(x.opts), x]));
  const have = new Set(plan.models.map((m) => m.tier_index.join(',')));
  const prices = plan.models.map((m) => Number(m.price)).filter((p) => p > 0);

  // ทุกคู่ที่มีตัวเลือกใหม่อย่างน้อย 1 ตัว
  const combos = (ti, acc) => (ti === tiers.length ? [acc] : all[ti].flatMap((_, i) => combos(ti + 1, [...acc, i])));
  const rows = combos(0, []).filter((ix) => ix.some((i, ti) => !all[ti][i].old) && !have.has(ix.join(','))).map((ix) => {
    const opts = ix.map((i, ti) => all[ti][i]);
    const key = opts.map((o) => o.text).join('\u0001');
    const size = sizeTier >= 0 ? opts[sizeTier].text : '';
    const code = colorTier >= 0 ? opts[colorTier].code : oneCode;
    // ไซส์แบบ "6L/5XL" → รหัสใช้ส่วนแรก (b516B + 6L) ตรงกับที่ร้านอื่นลงไว้ · "EU39/24.5cm" → pf15ajAW + 39
    const auto = code && size ? `${code}${sizeKey(size)}` : '';
    const o = ovr[key] || {};
    const sib = sibOf.get(sibKey(opts.map((x) => x.text)));
    const sku = o.sku ?? sib?.sku ?? auto;
    const s = st.get(up(sku));
    // ราคาเริ่มต้น: ST → ตัวเลือกเดิมไซส์เดียวกัน → ราคาสูงสุดของตะกร้า
    const sameSize = sizeTier >= 0 ? plan.models.find((m) => up(tiers[sizeTier].options[m.tier_index[sizeTier]]?.text) === up(size)) : null;
    const price = o.price ?? (s?.price || sib?.price || sameSize?.price || (prices.length ? Math.max(...prices) : ''));
    const stock = o.stock ?? (s ? Math.max(0, s.qty - BUFFER) : 0);
    return { key, opts, sku, s, price, stock, sib };
  });

  const api = (q) => `/api/basket/${platform}?${new URLSearchParams({ shop, itemId, ...q })}`;
  const setO = (key, f, v) => setOvr((x) => ({ ...x, [key]: { ...(x[key] || {}), [f]: v } }));
  // แก้เป็นชุดแบบ TikTok: เลือกสี (หรือทั้งหมด) → ราคาใช้กับทั้ง SKU เดิมและใหม่ · สต็อกใช้กับแถวใหม่เท่านั้น (SKU เดิมให้ระบบซิงก์ดูแล)
  const inGroup = (texts) => !bulk.group || colorTier < 0 || texts[colorTier] === bulk.group;
  const applyBulk = () => {
    setOvr((x) => {
      const n = { ...x };
      for (const r of rows) {
        if (!inGroup(r.opts.map((o) => o.text))) continue;
        n[r.key] = { ...(n[r.key] || {}), ...(bulk.price !== '' ? { price: bulk.price } : {}), ...(bulk.stock !== '' ? { stock: bulk.stock } : {}) };
      }
      return n;
    });
    if (bulk.price !== '') {
      setEdit((x) => {
        const n = { ...x };
        for (const m of plan.models) {
          if (inGroup(tiers.map((_, ti) => tiers[ti].options[m.tier_index[ti]]?.text))) n[m.model_id] = { ...(n[m.model_id] || {}), price: bulk.price };
        }
        return n;
      });
    }
  };
  const addOpt = (ti, text, code) => {
    const t = String(text || '').trim();
    if (!t) return;
    if (all[ti].some((o) => up(o.text) === up(t))) { setMsg({ ok: false, text: `"${t}" มีอยู่แล้ว` }); return; }
    if (t.length > 20) { setMsg({ ok: false, text: `"${t}" ยาวเกิน 20 ตัวอักษร` }); return; }
    setMsg(null);
    setAdd((a) => a.map((l, i) => (i === ti ? [...l, { text: t, code: code ? String(code).trim() : undefined }] : l)));
    // รหัสสีที่พิมพ์เองไม่ได้ขึ้นต้นด้วยคำนำหน้าเดิม → ถาม ST เพิ่ม
    if (code && !(plan.prefixes || []).some((p) => up(code).startsWith(up(p)))) {
      fetch(api({ st: code })).then((r) => r.json()).then((j) => {
        if (j.ok) setSt((m) => { const n = new Map(m); for (const r of j.st) n.set(up(r.sku), r); return n; });
      }).catch(() => {});
    }
  };
  // ข้อเสนอจากร้านอื่น จัดกลุ่มตามตัวเลือกใหม่ (ชั้น + ข้อความ) — ตัวที่ใช้ตัวเลือกเดิมทุกชั้น (คู่ที่ขาด) เพิ่มจากหน้านี้ไม่ได้ ข้าม
  const sibGroups = (() => {
    const g = new Map();
    for (const x of plan.siblings || []) {
      const ti = x.opts.findIndex((t, i) => !tiers[i].options.some((o) => up(o.text) === up(t)));
      if (ti < 0) continue;
      const k = `${ti}\u0001${up(x.opts[ti])}`;
      if (!g.has(k)) g.set(k, { ti, text: x.opts[ti], skus: [], from: new Set(), image_url: null });
      g.get(k).skus.push(x.sku);
      if (!g.get(k).image_url && x.image_url) g.get(k).image_url = x.image_url;
      x.from.forEach((f) => g.get(k).from.add(f));
    }
    return [...g.values()].filter((x) => !all[x.ti].some((o) => up(o.text) === up(x.text)));
  })();
  const addSib = (list) => {
    setAdd((a) => a.map((l, i) => {
      const more = list.filter((x) => x.ti === i && !l.some((o) => up(o.text) === up(x.text)) && !tiers[i].options.some((o) => up(o.text) === up(x.text)));
      return more.length ? [...l, ...more.map((x) => ({ text: x.text, sib_img: x.ti === 0 ? x.image_url : null }))] : l;
    }));
    fetchSt(list.flatMap((x) => x.skus));
    // สีใหม่ที่ร้านอื่นมีรูป → ใช้รูปนั้นเลย (เปลี่ยนเองได้ในแถวรูปด้านล่าง)
    if (plan.needImage && canUpload) {
      for (const x of list) if (x.ti === 0 && x.image_url && !add[0].some((o) => up(o.text) === up(x.text))) uploadUrl(x.text, x.image_url);
    }
  };
  // ถาม ST ของรหัสที่ยังไม่มีในหน้า — เซิร์ฟเวอร์ถามได้ครั้งละ 10 รหัส (stForCodes) → แบ่งยิง
  const fetchSt = (codes) => {
    const skus = [...new Set(codes.map((k) => String(k || '').trim()).filter((k) => k && !st.has(up(k))))];
    for (let i = 0; i < skus.length; i += 10) {
      fetch(api({ st: skus.slice(i, i + 10).join(',') })).then((r) => r.json()).then((j) => {
        if (j.ok) setSt((m) => { const n = new Map(m); for (const r of j.st) n.set(up(r.sku), r); return n; });
      }).catch(() => {});
    }
  };
  const delOpt = (ti, text) => setAdd((a) => a.map((l, i) => (i === ti ? l.filter((o) => o.text !== text) : l)));
  const setImg = (text, img) => setAdd((a) => a.map((l, i) => (i === 0 ? l.map((o) => (o.text === text ? { ...o, ...img } : o)) : l)));
  // รูปจากเครื่อง → อัปโหลดเข้าคลังสื่อ Shopee ได้ image_id (ยังไม่ผูกตะกร้าจนกดอัปเดต)
  async function upload(text, file) {
    if (!file) return;
    if (!/^image\/(jpeg|png)$/.test(file.type)) { setMsg({ ok: false, text: 'รูปต้องเป็น JPG หรือ PNG' }); return; }
    if (file.size > 4 * 1024 * 1024) { setMsg({ ok: false, text: 'รูปใหญ่เกิน 4MB' }); return; }
    setBusy(true); setMsg(null);
    try {
      const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(file); });
      const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'upload', shop, data, type: file.type, use: 'option' }) });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) throw new Error(j.error);
      setImg(text, { image_id: j.image_id, image_url: /^https:/.test(j.image_id) ? j.image_id : URL.createObjectURL(file) });
    } catch (e) { setMsg({ ok: false, text: `อัปโหลดรูปไม่สำเร็จ: ${e.message}` }); }
    finally { setBusy(false); }
  }
  // รูปของร้านอื่น → เซิร์ฟเวอร์โหลดแล้วอัปเข้าร้านนี้ (action 'upload' + url)
  async function uploadUrl(text, url) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'upload', shop, url, use: 'option' }) });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) throw new Error(j.error);
      setImg(text, { image_id: j.image_id, image_url: url });
    } catch (e) { setMsg({ ok: false, text: `ใช้รูปจากร้านอื่นไม่สำเร็จ: ${e.message} — เลือกรูปเองด้านล่าง` }); }
    finally { setBusy(false); }
  }

  const noImg = plan.needImage ? add[0].filter((o) => !o.image_id).length : 0;
  const badRows = rows.filter((r) => !(Number(r.price) > 0) || r.stock === '' || !Number.isInteger(Number(r.stock)) || Number(r.stock) < 0).length;
  const nNewOpt = add.reduce((n, l) => n + l.length, 0);
  // ใส่คลังเองได้ทุกรหัส — รหัสที่มีใน ST ซิงก์รอบถัดไปตั้งเลขจาก ST ทับ (ของตามบิลที่ยังไม่ลง Promax ดู lib/incoming.js)
  const stockEditable = (m, sku) => plan.hasModel && Boolean(sku.trim());
  // SKU เดิมที่แก้จริง (ค่าไม่เท่าของเดิม)
  const byModel = new Map(plan.models.map((m) => [m.model_id, m]));
  const edits = Object.entries(edit).map(([id, e]) => {
    const m = byModel.get(id);
    if (!m) return null;
    const sku = e.sku !== undefined && e.sku.trim() !== (m.sku || '') ? e.sku.trim() : undefined;
    const price = e.price !== undefined && Number(e.price) !== Number(m.price) ? e.price : undefined;
    const stock = e.stock !== undefined && stockEditable(m, e.sku ?? (m.sku || '')) && (e.stock === '' || Number(e.stock) !== Number(m.stock)) ? e.stock : undefined;
    return sku === undefined && price === undefined && stock === undefined ? null : { model_id: id, sku, price, stock, m };
  }).filter(Boolean);
  const badEdits = edits.filter((x) => (x.price !== undefined && !(Number(x.price) > 0)) || (x.sku !== undefined && !x.sku)
    || (x.stock !== undefined && (x.stock === '' || Number(x.stock) > 99999))).length;
  const setE = (id, f, v) => setEdit((x) => ({ ...x, [id]: { ...(x[id] || {}), [f]: v } }));

  // ชั้นที่ให้ตัวเลือกใหม่ขึ้นก่อน · รูปค้างที่ส่งรวม (TikTok ส่งรวมได้แค่รูปสินค้า — รูปตัวเลือกสีเดิมต้องบันทึกแยก)
  const newTier = colorTier >= 0 ? colorTier : (tiers.length === 1 && sizeTier < 0 ? 0 : -1);   // ชั้นสี (ตะกร้ามีแต่สี = ชั้นเดียว)
  const firstTiers = newFirst && newTier >= 0 && add[newTier]?.length && tiers[newTier]?.options.length ? [newTier] : [];
  const withImg = imgPending && (platform !== 'tiktok' || !imgPending.options) ? imgPending : null;
  // คลังที่ใส่เอง → action 'stock' (รับจำนวนเดียวต่อคำขอ จึงแยกตามจำนวน) · คืนจำนวนตัวที่ตั้งได้ ไม่ผ่านแม้ตัวเดียว = โยน error
  async function saveStock(list) {
    const byQty = new Map();
    for (const x of list) byQty.set(Number(x.stock), [...(byQty.get(Number(x.stock)) || []), String(x.model_id)]);
    const failed = [];
    for (const [qty, ids] of byQty) {
      for (let i = 0; i < ids.length; i += 200) {   // API รับครั้งละไม่เกิน 200
        const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stock', shop, itemId, skuIds: ids.slice(i, i + 200), qty }) });
        const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
        if (!Array.isArray(j.results)) throw new Error(`ตั้งคลังไม่สำเร็จ: ${j.error || 'ไม่ได้ผลตอบกลับ'}`);
        failed.push(...j.results.filter((r) => r.error));
      }
    }
    if (failed.length) throw new Error(`ตั้งคลังไม่ติด ${failed.length} จาก ${list.length} ตัว: ${failed[0].error}`);
    return list.length;
  }
  async function save() {
    const lines = add.map((l, ti) => (l.length ? `${tiers[ti]?.name}: ${l.map((o) => o.text).join(', ')}` : null)).filter(Boolean);
    const eLines = edits.slice(0, 8).map((x) => `${x.m.sku || x.model_id}: ${x.sku !== undefined ? `รหัส → ${x.sku} ` : ''}${x.price !== undefined ? `ราคา ${baht(x.m.price)} → ${baht(x.price)} ` : ''}${x.stock !== undefined ? `คลัง ${x.m.stock ?? 0} → ${Number(x.stock)}` : ''}`);
    const infoEdits = edits.filter((x) => x.sku !== undefined || x.price !== undefined);
    const stockEdits = edits.filter((x) => x.stock !== undefined);
    if (edits.length > 8) eLines.push(`…และอีก ${edits.length - 8} ตัว`);
    const parts = [
      edits.length && `แก้ SKU เดิม ${edits.length} ตัว:\n${eLines.join('\n')}`,
      stockEdits.length && 'คลังที่ใส่เองรวมทุกร้านอย่าให้เกินของที่มี · รหัสที่มีใน ST ซิงก์รอบถัดไปจะตั้งเลขจาก ST ทับ',
      rows.length && `${lines.join('\n')}\nSKU ใหม่ ${rows.length} ตัว (ตัวเลือกเดิมไม่ถูกแตะ)${firstTiers.length ? `\nสีใหม่ขึ้นเป็นสีแรกใน "${tiers[newTier].name}"` : ''}`,
      rows.length && withImg && `รูป: ${withImg.text}`,
    ].filter(Boolean);
    if (!window.confirm(`อัปเดตตะกร้าจริงใน ${label} ${shop}?\n\n${parts.join('\n\n')}`)) return;
    setBusy(true); setMsg(null);
    const done = [];
    try {
      if (infoEdits.length) {
        const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
          action: 'edit', shop, itemId,
          edits: infoEdits.map((x) => ({ model_id: x.model_id, ...(x.sku !== undefined ? { sku: x.sku } : {}), ...(x.price !== undefined ? { price: Number(x.price) } : {}) })),
        }) });
        const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
        if (!j.ok) throw new Error(j.error);
        done.push(`แก้ SKU เดิม ${j.changed} ตัว${j.warnings?.length ? ' · ' + j.warnings.join(' · ') : ''}`);
        // รหัส/ราคาลงแล้ว เหลือแต่คลังที่ยังไม่ส่ง — คลังไม่ผ่านกดซ้ำได้โดยไม่ส่งรหัส/ราคาอีกรอบ
        setEdit(Object.fromEntries(stockEdits.map((x) => [x.model_id, { stock: x.stock }])));
      }
      if (stockEdits.length) {
        const n = await saveStock(stockEdits);
        done.push(`ตั้งคลัง ${n} ตัว`);
        setEdit({});
      }
      if (!rows.length) {
        setMsg({ ok: true, text: `✓ ${done.join(' · ')}` });
        router.refresh();
        return;
      }
      const body = {
        shop, itemId,
        add: tiers.map((_, ti) => add[ti].map((o) => (ti === 0 && o.image_id ? { text: o.text, image_id: o.image_id } : o.text))),
        models: rows.map((r) => ({ opts: r.opts.map((o) => o.text), sku: r.sku, price: Number(r.price), stock: Number(r.stock) })),
        first: firstTiers,
        ...(withImg ? { main: withImg.main, options: withImg.options } : {}),
      };
      const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) throw new Error(j.error);
      if (withImg) withImg.done();
      setMsg({ ok: true, text: `✓ ${[...done, `เพิ่ม ${j.added.length} SKU แล้ว`, firstTiers.length && 'สีใหม่ขึ้นเป็นสีแรก', withImg && 'บันทึกรูปแล้ว'].filter(Boolean).join(' · ')}${j.warnings?.length ? ' · ' + j.warnings.join(' · ') : ''}` });
      setAdd([[], []]); setOvr({});
      router.refresh();
    } catch (e) {
      setMsg({ ok: false, text: done.length ? `✓ ${done.join(' · ')} — แต่ส่วนที่เหลือไม่สำเร็จ: ${e.message}` : e.message });
      if (done.length) router.refresh();
    }
    finally { setBusy(false); }
  }

  // ── ตั้งคลัง 0 ทั้งตะกร้า — ตะกร้าที่ปิดขายไม่ได้ (ติดแคมเปญ) ใช้แทนการปิด ──
  //   ไฟล์ ST รอบใหม่ Colab ตั้งตัวเลขจริงทับ ต้องกดซ้ำหลังทุกรอบ · ไม่แตะราคา/โปร/รหัส SKU
  //   ตั้ง 0 ทีละสี / ทีละตัวเลือกได้ด้วย (ปุ่มในช่องสีกับช่องคลัง) — ตะกร้าที่รวมหลายสี เช่น ของยังไม่เข้าร้านแค่สีเดียว
  const inStock = (plan.models || []).filter((m) => Number(m.stock) > 0);
  async function zeroStock(list = inStock, what = 'ทั้งตะกร้า') {
    if (!list.length) return;
    const total = list.reduce((n, m) => n + Number(m.stock), 0);
    if (!window.confirm(`ตั้งคลังเป็น 0 (${what}) ใน ${label} ${shop}?\n\n${list.length} ตัวเลือกที่ยังมีของ (รวม ${total} ชิ้น) → 0\nตัวเลือกอื่นในตะกร้าไม่แตะ · ราคา โปร และรหัส SKU ไม่เปลี่ยน\n\nไฟล์ ST รอบใหม่จะตั้งตัวเลขจริงทับ ต้องกดซ้ำหลังทุกรอบ`)) return;
    setBusy(true); setMsg(null);
    const ids = list.map((m) => String(m.model_id));
    const failed = [];
    try {
      for (let i = 0; i < ids.length; i += 200) {   // API รับครั้งละไม่เกิน 200
        const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stock', shop, itemId, skuIds: ids.slice(i, i + 200), qty: 0 }) });
        const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
        if (!Array.isArray(j.results)) throw new Error(j.error || 'ไม่ได้ผลตอบกลับ');
        failed.push(...j.results.filter((r) => r.error));
      }
      setMsg(failed.length
        ? { ok: false, text: `ตั้ง 0 ไม่ติด ${failed.length} จาก ${ids.length} ตัวเลือก: ${failed[0].error}` }
        : { ok: true, text: `✓ ตั้งคลัง 0 แล้ว ${ids.length} ตัวเลือก` });
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: `ตั้งคลัง 0 ไม่สำเร็จ: ${e.message}` }); }
    finally { setBusy(false); }
  }

  // ── ตั้งคลังตาม ST — ตะกร้าที่เพิ่งเปิดกลับมา ไม่ต้องรอ Colab รอบถัดไป ──
  //   คลัง = ST ล่าสุด − ออเดอร์หลังเวลาไฟล์ ST (สูตรเดียวกับตัดคลังอัตโนมัติ) · รหัสที่ไม่อยู่ใน ST ไม่แตะ
  async function stockFromSt() {
    const ms = (plan.models || []).filter((m) => m.model_id);
    if (!ms.length) return;
    if (!window.confirm(`ตั้งคลังทุกตัวเลือกใน ${label} ${shop} ตาม ST ล่าสุด?\n\n${ms.length} ตัวเลือก · คลัง = ST − ออเดอร์หลังเวลาไฟล์ ST\nตัวเลือกที่รหัสไม่อยู่ใน ST ไม่แตะ · ราคา โปร และรหัส SKU ไม่เปลี่ยน`)) return;
    setBusy(true); setMsg(null);
    const failed = []; const notInSt = []; let n = 0;
    try {
      for (let i = 0; i < ms.length; i += 200) {
        const models = ms.slice(i, i + 200).map((m) => ({ model_id: String(m.model_id), sku: m.sku || '' }));
        const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'stock-st', shop, itemId, models }) });
        const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
        if (!Array.isArray(j.results)) throw new Error(j.error || 'ไม่ได้ผลตอบกลับ');
        failed.push(...j.results.filter((r) => r.error));
        notInSt.push(...(j.notInSt || []));
        n += Object.keys(j.set || {}).length;
      }
      const extra = notInSt.length ? ` · ไม่อยู่ใน ST ${notInSt.length} ตัว (ไม่แตะ)` : '';
      setMsg(failed.length
        ? { ok: false, text: `ตั้งคลังตาม ST ไม่ติด ${failed.length} ตัวเลือก: ${failed[0].error}${extra}` }
        : { ok: true, text: `✓ ตั้งคลังตาม ST แล้ว ${n} ตัวเลือก${extra}` });
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: `ตั้งคลังตาม ST ไม่สำเร็จ: ${e.message}` }); }
    finally { setBusy(false); }
  }

  // ── จัดการตัวเลือกเดิม ──
  const startShape = () => {
    setShape({ tiers: tiers.map((t) => ({ name: t.name, options: t.options.map((o, i) => ({ from: i, text: o.text, del: false })) })), del: [] });
    setMsg(null);
  };
  const patchTier = (ti, f) => setShape((s) => ({ ...s, tiers: s.tiers.map((t, i) => (i === ti ? f(t) : t)) }));
  const moveOpt = (ti, i, d) => patchTier(ti, (t) => {
    const n = [...t.options]; const j = i + d;
    if (j < 0 || j >= n.length) return t;
    [n[i], n[j]] = [n[j], n[i]];
    return { ...t, options: n };
  });
  // ลากที่จับ ⠿ — ย้ายตัวเลือกไปตำแหน่ง to ทันทีที่ลากผ่าน (เห็นผลระหว่างลาก) · ลากข้ามชั้นไม่ได้
  const [drag, setDrag] = useState(null);       // { ti, i } ตัวที่กำลังลาก (i = ตำแหน่งปัจจุบัน)
  const dragOver = (ti, to) => (e) => {
    if (!drag || drag.ti !== ti) return;
    e.preventDefault();
    if (drag.i === to) return;
    patchTier(ti, (t) => {
      const n = [...t.options];
      const [x] = n.splice(drag.i, 1);
      n.splice(to, 0, x);
      return { ...t, options: n };
    });
    setDrag({ ti, i: to });
  };
  const setOptText = (ti, i, text) => patchTier(ti, (t) => ({ ...t, options: t.options.map((o, k) => (k === i ? { ...o, text } : o)) }));
  const toggleOptDel = (ti, i) => patchTier(ti, (t) => ({ ...t, options: t.options.map((o, k) => (k === i ? { ...o, del: !o.del } : o)) }));
  const toggleModelDel = (id) => setShape((s) => ({ ...s, del: s.del.includes(id) ? s.del.filter((x) => x !== id) : [...s.del, id] }));
  // ตัวเลือกเดิม (ตามลำดับเดิม) → ข้อความใหม่ / ถูกลบไหม
  const shapeOpt = (ti, from) => shape?.tiers[ti].options.find((o) => o.from === from);
  const dropped = shape ? plan.models.filter((m) => shape.del.includes(m.model_id) || m.tier_index.some((i, ti) => shapeOpt(ti, i)?.del)) : [];
  const shapeDirty = Boolean(shape) && (dropped.length > 0 || shape.tiers.some((t, ti) => t.name.trim() !== tiers[ti].name
    || t.options.some((o, i) => o.from !== i || o.del || o.text.trim() !== tiers[ti].options[o.from].text)));
  const shapeBad = shape ? shape.tiers.reduce((n, t) => {
    const live = t.options.filter((o) => !o.del).map((o) => up(o.text));
    return n + (!t.name.trim() ? 1 : 0) + (!live.length ? 1 : 0) + live.filter((x, i) => !x || live.indexOf(x) !== i).length;
  }, 0) : 0;

  async function saveShape() {
    const ren = shape.tiers.flatMap((t, ti) => t.options.filter((o) => !o.del && o.text.trim() !== tiers[ti].options[o.from].text).map((o) => `${tiers[ti].options[o.from].text} → ${o.text.trim()}`));
    const delOpts = shape.tiers.flatMap((t) => t.options.filter((o) => o.del).map((o) => o.text));
    const lines = [
      ren.length && `เปลี่ยนชื่อ: ${ren.join(', ')}`,
      delOpts.length && `ลบตัวเลือก: ${delOpts.join(', ')}`,
      dropped.length && `ลบ SKU ${dropped.length} ตัว: ${dropped.slice(0, 10).map((m) => m.sku || m.model_id).join(', ')}${dropped.length > 10 ? ' …' : ''}`,
      'เรียงลำดับตัวเลือกตามที่จัดไว้',
    ].filter(Boolean);
    if (!window.confirm(`บันทึกการจัดการตัวเลือกลงตะกร้าจริงใน ${label} ${shop}?\n\n${lines.join('\n')}${platform === 'tiktok' ? '\n\nTikTok ต้องรอตรวจ' : ''}`)) return;
    if (dropped.length) {
      const typed = window.prompt(`ลบ SKU ${dropped.length} ตัว — ลบแล้วกู้คืนไม่ได้ ยอดขายของ SKU นั้นจะไม่ผูกกับตะกร้าอีก\nพิมพ์คำว่า ลบ เพื่อยืนยัน`);
      if ((typed || '').trim() !== 'ลบ') { setMsg({ ok: false, text: 'ยกเลิก — ยังไม่ได้ลบอะไร' }); return; }
    }
    setBusy(true); setMsg(null);
    try {
      const body = {
        action: 'structure', shop, itemId,
        tiers: shape.tiers.map((t) => ({ name: t.name.trim(), options: t.options.filter((o) => !o.del).map((o) => ({ from: o.from, text: o.text.trim() })) })),
        del: shape.del,
      };
      const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) throw new Error(j.error);
      setMsg({ ok: true, text: `✓ บันทึกแล้ว${j.deleted ? ` · ลบ ${j.deleted} SKU` : ''}${j.warnings?.length ? ' · ' + j.warnings.join(' · ') : ''}` });
      setShape(null);
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  const sug = plan.suggest;
  // สีจาก ST ที่ร้านอื่นลงไว้แล้ว → ซ่อน ให้ใช้ปุ่ม "ร้านอื่นมี" แทน (ได้ชื่อตัวเลือกแบบร้านนั้น เช่น AW-สีดำกรม)
  const stColors = sug.colors.filter((c) => !all[colorTier]?.some((o) => up(o.code) === up(c.code))
    && !(plan.siblings || []).some((x) => up(x.sku).startsWith(up(c.code))));
  const optText = (m, ti) => tiers[ti].options[m.tier_index[ti]]?.text ?? '—';
  const canSave = !busy && !shape && (rows.length > 0 || edits.length > 0) && badRows === 0 && badEdits === 0 && noImg === 0
    && !(plan.auditing && (rows.length > 0 || edits.some((x) => x.sku !== undefined)));

  // ตารางจัดกลุ่มตามสีแบบ TikTok: คอลัมน์สีมาก่อน (มีรูป) รวมช่องสีของแถวที่ติดกัน · SKU เดิมเรียงตามลำดับสี (คงลำดับไซส์เดิม)
  const cols = colorTier >= 0 ? [colorTier, ...tiers.map((_, ti) => ti).filter((ti) => ti !== colorTier)] : tiers.map((_, ti) => ti);
  const colorImg = new Map(colorTier === 0 ? all[0].filter((o) => o.image_url).map((o) => [o.text, o.image_url]) : []);
  const oldRows = colorTier >= 0 ? [...plan.models].sort((a, b) => a.tier_index[colorTier] - b.tier_index[colorTier]) : plan.models;
  const newRows = colorTier >= 0 ? [...rows].sort((a, b) => all[colorTier].findIndex((o) => o.text === a.opts[colorTier].text) - all[colorTier].findIndex((o) => o.text === b.opts[colorTier].text)) : rows;
  // จำนวนแถวที่รวมช่องสี (0 = แถวนี้ไม่ต้องวาดช่องสี เพราะอยู่ใต้แถวแรกของสีเดียวกัน)
  const spans = (list, colorOf) => list.map((x, i) => {
    if (colorTier < 0) return 1;
    if (i > 0 && colorOf(list[i - 1]) === colorOf(x)) return 0;
    let n = 1;
    while (i + n < list.length && colorOf(list[i + n]) === colorOf(x)) n++;
    return n;
  });
  const oldSpan = spans(oldRows, (m) => m.tier_index[colorTier]);
  const newSpan = spans(newRows, (r) => r.opts[colorTier].text);
  const colorCell = (text, n, extra = null, action = null) => (
    <td rowSpan={n} className="ecolor">
      <span className="ecolor-in">
        {colorImg.get(text) ? <img src={colorImg.get(text)} alt="" loading="lazy" /> : null}
        <span>{text}{extra}</span>
      </span>
      {action}
    </td>
  );
  // เรียงแบบ Shopee: ลบ? · ชั้นตัวเลือก (สีกว้างกว่า) · ราคา · ราคาพิเศษ · คลัง · ST · เลข SKU (ได้ที่เหลือ)
  const colW = [...(shape ? [40] : []), ...cols.map((ti) => (ti === colorTier ? 120 : 84)), 100, 90, 64, 52, null];
  const colorNames = colorTier >= 0 ? all[colorTier].map((o) => o.text) : [];
  const dirty = nNewOpt > 0 || rows.length > 0 || edits.length > 0;
  // ปุ่มตั้งคลัง 0 เฉพาะสี / เฉพาะตัวเลือก — กดได้ตอนไม่ได้แก้อะไรค้าง (เหมือนปุ่มทั้งตะกร้า)
  const canZero = plan.hasModel && !shape && !busy && !dirty;
  const zeroColorBtn = (m) => {
    if (!canZero || colorTier < 0) return null;
    const list = oldRows.filter((x) => x.tier_index[colorTier] === m.tier_index[colorTier] && Number(x.stock) > 0);
    if (!list.length) return null;
    const name = optText(m, colorTier);
    return (
      <div><button type="button" className="linkbtn link" style={{ fontSize: 12 }} onClick={() => zeroStock(list, `สี ${name}`)}
        title={`ตั้งคลังทุกไซส์ของสี ${name} ที่ยังมีของเป็น 0 สีอื่นไม่แตะ`}>ตั้งคลัง 0 สีนี้</button></div>
    );
  };
  const problems = [
    noImg > 0 && `ยังไม่ได้เลือกรูป ${noImg} สี`,
    badRows > 0 && `ราคา/สต็อกไม่ถูก ${badRows} แถว`,
    badEdits > 0 && `SKU เดิมที่แก้ไม่ถูก ${badEdits} แถว`,
  ].filter(Boolean);

  // เมนูข้าง: ไฮไลต์ส่วนสุดท้ายที่หัวเลื่อนพ้นแถบบนแล้ว — หาใหม่ทุกครั้งที่เลื่อน
  // (ส่วนยี่ห้อ/จัดส่งของ BasketMore ถูกวาดใหม่หลังโหลด ถ้าจับ element ไว้ตั้งแต่แรกจะไม่เห็นตัวใหม่)
  const [active, setActive] = useState('images');
  useEffect(() => {
    const on = () => {
      let cur = SECTIONS[0][0];
      for (const [id] of SECTIONS) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top < 140) cur = id;
      }
      setActive(cur);
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  // ส่วนข้อมูลการขาย — วางกลางหน้า (ระหว่างยี่ห้อกับการจัดส่ง) ผ่าน BasketMore middle
  const salesSec = (
        <section className="pcard esec" id="sales">
          <div className="eimg-head">
            <h2 className="esec-h" style={{ margin: 0 }}>ข้อมูลการขาย</h2>
            <div className="etop-r">
              {msg && <span className={msg.ok ? 'ok-t' : 'danger'}>{msg.text}</span>}
              {!msg && dirty && <span className="sku">{edits.length > 0 && `แก้ ${edits.length} SKU · `}ตัวเลือกใหม่ {nNewOpt} · SKU ใหม่ {rows.length} · ยังไม่ได้อัปเดต</span>}
              {problems.map((p) => <span key={p} className="danger">{p}</span>)}
              {newTier >= 0 && add[newTier]?.length > 0 && (
                <label className="sku" style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }} title="เรียงในคำสั่งเดียวกับที่เพิ่มสี ไม่ต้องกดจัดการตัวเลือกอีกรอบ">
                  <input type="checkbox" checked={newFirst} onChange={(e) => setNewFirst(e.target.checked)} disabled={busy} />สีใหม่ขึ้นเป็นสีแรก
                </label>
              )}
              {rows.length > 0 && withImg && <span className="sku">+ รูปที่ยังไม่บันทึก ({withImg.text}) ส่งไปพร้อมกัน</span>}
              {rows.length > 0 && imgPending && !withImg && <span className="danger">TikTok: บันทึกรูปตัวเลือกสีเดิมแยกก่อน</span>}
              {plan.hasModel && !shape && (
                <button type="button" className="btn" onClick={() => zeroStock()} disabled={busy || dirty || !inStock.length}
                  title={inStock.length ? 'ตั้งคลังทุกตัวเลือกที่ยังมีของเป็น 0 (ใช้แทนปิดขาย เช่น ตะกร้าติดแคมเปญ)' : 'ทุกตัวเลือกคลังเป็น 0 แล้ว'}>ตั้งคลัง 0 ทั้งตะกร้า</button>
              )}
              {plan.hasModel && !shape && (
                <button type="button" className="btn" onClick={stockFromSt} disabled={busy || dirty}
                  title="ตั้งคลังทุกตัวเลือกตาม ST ล่าสุด − ออเดอร์หลังเวลาไฟล์ ST (เช่น ตะกร้าที่เพิ่งเปิดกลับมา) · รหัสที่ไม่อยู่ใน ST ไม่แตะ">ตั้งคลังตาม ST</button>
              )}
              <button type="button" className="btn dark" onClick={save} disabled={!canSave}>{busy ? 'กำลังอัปเดต…' : 'อัปเดตข้อมูลการขาย'}</button>
            </div>
          </div>
          {plan.auditing && <div className="note" style={{ marginBottom: 12 }}>การแก้ไขครั้งก่อนของตะกร้านี้ยังรอ TikTok ตรวจ — เพิ่มได้หลังผ่านตรวจ</div>}
          {platform === 'tiktok' && !plan.auditing && <div className="sub" style={{ margin: '0 0 10px' }}>TikTok: เพิ่มแล้วต้องรอตรวจ SKU ใหม่ขึ้นหลังผ่าน (ตะกร้าเดิมยังขายต่อ)</div>}

          {(!plan.hasModel || !tiers.length) ? (
            <div className="sku">ตะกร้านี้ไม่มีตัวเลือก (หรือตั้งตัวเลือกแบบที่เว็บอ่านไม่ได้) — เพิ่มในหลังร้าน {label}</div>
          ) : (
            <>
              {!shape && (sibGroups.length > 0 || stColors.length > 0 || sug.sizes.length > 0) && (
                <div className="note esug" style={{ marginBottom: 12 }}>
                  <div className="esug-h"><b>เพิ่มเร็ว</b> <span className="sku">— กดเพื่อเพิ่มลงแบบร่าง ยังไม่เขียนลงร้านจนกดอัปเดต</span></div>
              {sibGroups.length > 0 && (
                <div className="esug-row">
                  <span className="esug-l">ร้านอื่นมี<span className="sku"> ({[...new Set(sibGroups.flatMap((x) => [...x.from]))].join(', ')})</span></span>
                  <div className="basket-opts">
                    {sibGroups.map((x) => (
                      <button key={`${x.ti}-${x.text}`} type="button" className="opt sug" onClick={() => addSib([x])}
                        title={`${x.skus.join(', ')} · มีใน ${[...x.from].join(', ')}`}>
                        {x.ti === 0 && x.image_url && <img src={x.image_url} alt="" loading="lazy" style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4, verticalAlign: 'middle', marginRight: 4 }} />}
                        + {tiers[x.ti].name} {x.text} <span className="sku">({x.skus.length} SKU)</span>
                      </button>
                    ))}
                    {sibGroups.length > 1 && <button type="button" className="btn" onClick={() => addSib(sibGroups)}>เพิ่มทั้งหมด</button>}
                  </div>
                </div>
              )}
              {(stColors.length > 0 || sug.sizes.length > 0) && (
                <div className="esug-row">
                  <span className="esug-l">ใน ST มี<span className="sku"> (<span className="mono">{plan.prefix}</span>…)</span></span>
                  <div className="basket-opts">
                    {stColors.map((c) => (
                      <button key={c.code} type="button" className="opt sug" onClick={() => addOpt(colorTier, c.text || c.code, c.code)}
                        title={`${c.n} ไซส์ใน ST · คงเหลือรวม ${c.qty}`}>+ {c.text || '(ไม่มีชื่อ)'} <span className="mono sku">{c.code}</span></button>
                    ))}
                    {sug.sizes.filter((z) => !all[sizeTier]?.some((o) => up(o.text) === up(z.text))).map((z) => (
                      <button key={z.text} type="button" className="opt sug" onClick={() => addOpt(sizeTier, z.text)}
                        title={`${z.n} สีใน ST · คงเหลือรวม ${z.qty}`}>+ ไซส์ {z.text}</button>
                    ))}
                  </div>
                </div>
              )}
                </div>
              )}

              {/* จอกว้าง: ตัวเลือกสินค้าซ้าย ตาราง SKU ขวา (globals.css .esales) */}
              <div className="esales">
              <div className="erow">
                <div className="elabel">ตัวเลือกสินค้า</div>
                <div className="efield">
                  {!shape ? (
                    <div className="bedit-bar" style={{ margin: '0 0 8px' }}>
                      <button type="button" className="btn" onClick={startShape} disabled={busy || plan.auditing || nNewOpt > 0 || rows.length > 0 || edits.length > 0}>
                        จัดการตัวเลือกเดิม (เรียง / เปลี่ยนชื่อ / ลบ)
                      </button>
                      {(nNewOpt > 0 || rows.length > 0 || edits.length > 0) && <span className="sku">อัปเดตของที่ค้างอยู่ก่อน แล้วค่อยจัดการตัวเลือกเดิม</span>}
                    </div>
                  ) : (
                    <div className="note shape-bar">
                      <span><b>จัดการตัวเลือกเดิม</b> <span className="sku">— ลาก ⠿ หรือกด ↑↓ เรียงลำดับ · พิมพ์ทับเพื่อเปลี่ยนชื่อ · 🗑 ลบตัวเลือก (SKU ที่ใช้ตัวเลือกนั้นถูกลบด้วย) · ติ๊ก "ลบ" ในตารางเพื่อลบ SKU รายตัว</span></span>
                      <span className="etop-r">
                        {dropped.length > 0 && <span className="danger">จะลบ {dropped.length} SKU</span>}
                        {shapeBad > 0 && <span className="danger">ชื่อว่าง/ซ้ำ หรือชั้นไม่เหลือตัวเลือก</span>}
                        <button type="button" className="btn" onClick={() => setShape(null)} disabled={busy}>ยกเลิก</button>
                        <button type="button" className="btn dark" onClick={saveShape} disabled={busy || !shapeDirty || shapeBad > 0}>{busy ? 'กำลังบันทึก…' : 'บันทึกการจัดการตัวเลือก'}</button>
                      </span>
                    </div>
                  )}
                  {shape && shape.tiers.map((t, ti) => (
                    <div key={ti} className="etier">
                      <div className="etier-h">
                        <input className={'bin' + (t.name.trim() !== tiers[ti].name ? ' chg' : '')} style={{ width: 160, textAlign: 'left', fontWeight: 600 }} value={t.name}
                          title="ชื่อชั้นตัวเลือก" onChange={(e) => patchTier(ti, (x) => ({ ...x, name: e.target.value }))} />
                        <span className="sku">{t.options.filter((o) => !o.del).length} ตัวเลือก</span>
                      </div>
                      <div className="shape-list">
                        {t.options.map((o, i) => {
                          const old = tiers[ti].options[o.from];
                          const n = plan.models.filter((m) => m.tier_index[ti] === o.from).length;
                          return (
                            <div key={o.from} className={'shape-row' + (o.del ? ' del' : '') + (drag?.ti === ti && drag.i === i ? ' dragging' : '')}
                              onDragOver={dragOver(ti, i)} onDrop={(e) => { e.preventDefault(); setDrag(null); }}>
                              <span className="grip" draggable title="ลากเพื่อเรียงลำดับ"
                                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); e.dataTransfer.setDragImage(e.currentTarget.parentElement, 12, 14); setDrag({ ti, i }); }}
                                onDragEnd={() => setDrag(null)}>⠿</span>
                              <button type="button" onClick={() => moveOpt(ti, i, -1)} disabled={i === 0 || o.del} title="เลื่อนขึ้น">↑</button>
                              <button type="button" onClick={() => moveOpt(ti, i, 1)} disabled={i === t.options.length - 1 || o.del} title="เลื่อนลง">↓</button>
                              {ti === 0 && old.image_url && <img src={old.image_url} alt="" loading="lazy" />}
                              <input className={'bin' + (o.text.trim() !== old.text ? ' chg' : '') + (!o.text.trim() ? ' bad' : '')} style={{ width: 170, textAlign: 'left' }}
                                value={o.text} disabled={o.del} maxLength={20} onChange={(e) => setOptText(ti, i, e.target.value)} />
                              {o.text.trim() !== old.text && <span className="sku">เดิม: {old.text}</span>}
                              <span className="sku">{n} SKU</span>
                              <button type="button" className={o.del ? 'undo' : 'trash'} onClick={() => toggleOptDel(ti, i)} title={o.del ? 'ไม่ลบ' : `ลบ "${old.text}" และ ${n} SKU`}>{o.del ? '↺ ไม่ลบ' : '🗑'}</button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {!shape && tiers.map((t, ti) => (
                    <div key={ti} className="etier">
                      <div className="etier-h"><b>{t.name}</b><span className="sku">{all[ti].length} ตัวเลือก</span></div>
                      <div className="basket-opts">
                        {(newFirst && ti === newTier ? [...all[ti].filter((o) => !o.old), ...all[ti].filter((o) => o.old)] : all[ti]).map((o) => (
                          <span key={o.text} className={'opt ' + (o.old ? '' : 'new')}>
                            {ti === 0 && o.image_url ? <img className="opt-img" src={o.image_url} alt="" loading="lazy" /> : <span className="ck">{o.old ? '☑' : '＋'}</span>}
                            {o.text}{o.code && <span className="mono sku"> {o.code}</span>}
                            {!o.old && <button type="button" className="x" onClick={() => delOpt(ti, o.text)} title="เอาออก">✕</button>}
                          </span>
                        ))}
                      </div>
                      {ti === 0 && plan.needImage && add[0].map((o) => (
                        <div key={o.text} className="basket-img">
                          <span className={o.image_id ? 'sku' : 'danger'}>รูปของ <b>{o.text}</b>{o.image_id ? ' ✓' : ` (${label} บังคับ)`}:</span>
                          {o.sib_img && canUpload && (
                            <button type="button" className={'pick' + (o.image_id && o.image_url === o.sib_img ? ' on' : '')} disabled={busy}
                              onClick={() => uploadUrl(o.text, o.sib_img)} title="ใช้รูปของสีนี้จากร้านอื่น">
                              <img src={o.sib_img} alt="" loading="lazy" />
                            </button>
                          )}
                          {plan.gallery.map((g) => (
                            <button key={g.image_id} type="button" className={'pick' + (o.image_id === g.image_id ? ' on' : '')}
                              onClick={() => setImg(o.text, { image_id: g.image_id, image_url: g.image_url })} title="ใช้รูปนี้">
                              <img src={g.image_url} alt="" loading="lazy" />
                            </button>
                          ))}
                          {canUpload && (
                            <label className="btn" style={{ padding: '4px 10px' }}>อัปโหลด…
                              <input type="file" accept="image/jpeg,image/png" hidden onChange={(e) => { upload(o.text, e.target.files?.[0]); e.target.value = ''; }} />
                            </label>
                          )}
                        </div>
                      ))}
                      <div className="bedit-bar">
                        <input className="bin" style={{ width: 150, textAlign: 'left' }} value={draft[ti]} placeholder={ti === sizeTier ? 'เช่น 3XL หรือ 3XL 4XL' : 'ชื่อตัวเลือก เช่น แดง'}
                          onChange={(e) => setDraft((d) => d.map((x, i) => (i === ti ? e.target.value : x)))} />
                        {ti === colorTier && (
                          <input className="bin" style={{ width: 130, textAlign: 'left' }} value={draftCode} placeholder="รหัสสี (ถ้ามี)" onChange={(e) => setDraftCode(e.target.value)} />
                        )}
                        <button type="button" className="btn" onClick={() => {
                          if (ti === sizeTier) draft[ti].split(/[\s,]+/).forEach((x) => addOpt(ti, x));
                          else addOpt(ti, draft[ti], ti === colorTier ? draftCode : undefined);
                          setDraft((d) => d.map((x, i) => (i === ti ? '' : x))); if (ti === colorTier) setDraftCode('');
                        }}>+ เพิ่มตัวเลือก</button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="erow">
                <div className="elabel">SKU, สต็อกและราคา</div>
                <div className="efield">
                  {!shape && (
                    <div className="bedit-bar ebulk">
                      <span className="sku">แก้เป็นชุด:</span>
                      {colorTier >= 0 && (
                        <select className="bin" style={{ width: 'auto', textAlign: 'left' }} value={bulk.group} onChange={(e) => setBulk((b) => ({ ...b, group: e.target.value }))}>
                          <option value="">ทุก{tiers[colorTier].name}</option>
                          {colorNames.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      )}
                      <input className="bin" placeholder="฿ ราคา" value={bulk.price} inputMode="numeric" onChange={(e) => setBulk((b) => ({ ...b, price: e.target.value.replace(/[^\d.]/g, '') }))} />
                      {rows.length > 0 && <input className="bin" style={{ width: 70 }} placeholder="สต็อก" title="สต็อกใช้กับแถวใหม่เท่านั้น" value={bulk.stock} inputMode="numeric" onChange={(e) => setBulk((b) => ({ ...b, stock: e.target.value.replace(/\D/g, '') }))} />}
                      <button type="button" className="btn" onClick={applyBulk} disabled={bulk.price === '' && bulk.stock === ''}>นำไปใช้</button>
                      {rows.length > 0 && <span className="sku">สต็อกใช้กับแถวใหม่เท่านั้น</span>}
                    </div>
                  )}
                  <div className="skutable-wrap">
                    <table className="dopts etable">
                      {/* ความกว้างคอลัมน์คงที่แบบ Shopee — ทุกแถวเท่ากัน ตารางเต็มกว้าง SKU ได้ที่เหลือ */}
                      <colgroup>{colW.map((w, i) => <col key={i} style={w ? { width: w } : undefined} />)}</colgroup>
                      <thead>
                        <tr>
                          {shape && <th>ลบ</th>}
                          {cols.map((ti) => <th key={ti} className={ti === colorTier ? '' : 'c'}>{tiers[ti].name}</th>)}
                          <th className="r">ราคา</th><th className="r">ราคาพิเศษ</th><th className="r">คลัง</th><th className="r">ST</th><th>เลข SKU</th>
                        </tr>
                      </thead>
                      <tbody>
                        {oldRows.map((m, ri) => {
                          const e = edit[m.model_id] || {};
                          const sku = e.sku ?? (m.sku || '');
                          const price = e.price ?? (m.price ?? '');
                          const skuCh = sku.trim() !== (m.sku || '');
                          const priceCh = Number(price) !== Number(m.price);
                          // ร้านอื่นลงตัวเลือกเดียวกันด้วยรหัสอื่น (เช่น b511NBJ ↔ b511NBJL) → เสนอให้ใช้รหัสนั้น
                          const sib = sibOf.get(sibKey(tiers.map((_, ti) => optText(m, ti))));
                          const fix = skuEditable && !shape && sib && up(sib.sku) !== up(sku.trim()) ? sib : null;
                          const sOk = st.get(up(sku.trim()));
                          const stockIn = !shape && stockEditable(m, sku);
                          const stock = e.stock ?? (m.stock ?? 0);
                          const stockCh = stockIn && (stock === '' || Number(stock) !== Number(m.stock));
                          return (
                            <tr key={m.model_id} title={`SKU ID ${m.model_id}`} className={(skuCh || priceCh || stockCh ? 'bedit' : '') + (dropped.includes(m) ? ' bdel' : '')}>
                              {shape && (
                                <td>
                                  <input type="checkbox" checked={dropped.includes(m)} disabled={m.tier_index.some((i, ti) => shapeOpt(ti, i)?.del)}
                                    title={m.tier_index.some((i, ti) => shapeOpt(ti, i)?.del) ? 'ถูกลบเพราะลบตัวเลือก' : 'ลบ SKU นี้'} onChange={() => toggleModelDel(m.model_id)} />
                                </td>
                              )}
                              {cols.map((ti) => {
                                const so = shape ? shapeOpt(ti, m.tier_index[ti]) : null;
                                const txt = so ? so.text.trim() : optText(m, ti);
                                const was = so && txt !== optText(m, ti) ? <span className="sku"> (เดิม {optText(m, ti)})</span> : null;
                                if (ti === colorTier) return oldSpan[ri] ? <Fragment key={ti}>{colorCell(optText(m, ti), oldSpan[ri], was && <> → {txt}</>, zeroColorBtn(m))}</Fragment> : null;
                                return <td key={ti} className="c">{txt}{was}</td>;
                              })}
                              <td className="num">
                                <input className={'bin ' + (priceCh ? (Number(price) > 0 ? 'chg' : 'bad') : '')} value={price} inputMode="numeric" disabled={Boolean(shape)}
                                  title={priceCh ? `เดิม: ${baht(m.price)}` : ''} onChange={(ev) => setE(m.model_id, 'price', ev.target.value.replace(/[^\d.]/g, ''))} />
                              </td>
                              <td className="num">{promoOf[m.model_id] ? <span className="promo">{baht(promoOf[m.model_id])}</span> : <span className="sku">—</span>}</td>
                              <td className={'num ' + (Number(m.stock) === 0 ? 'danger' : '')}>
                                {stockIn
                                  ? <input className={'bin ' + (stockCh ? (stock === '' || Number(stock) > 99999 ? 'bad' : 'chg') : '')} style={{ width: '100%' }} value={stock} inputMode="numeric" aria-label={`คลัง ${sku}`}
                                      title={`${sOk ? 'ซิงก์รอบถัดไปตั้งเลขจาก ST ทับ' : 'รหัสนี้ยังไม่มีใน ST'} · เดิม: ${m.stock ?? 0}`} onChange={(ev) => setE(m.model_id, 'stock', ev.target.value.replace(/\D/g, ''))} />
                                  : Number(m.stock) === 0 ? 'หมด' : m.stock ?? '—'}
                                {canZero && Number(m.stock) > 0 && (
                                  <div><button type="button" className="linkbtn link" style={{ fontSize: 11 }}
                                    onClick={() => zeroStock([m], `${cols.map((ti) => optText(m, ti)).join(' / ')}`)} title="ตั้งคลังตัวเลือกนี้เป็น 0">ตั้ง 0</button></div>
                                )}
                              </td>
                              <td className="num sku">{sOk ? sOk.qty : skuCh && sku.trim() ? <span className="danger" title="ไม่เจอรหัสนี้ใน ST">✕</span> : '—'}</td>
                              <td>
                                {skuEditable
                                  ? <input className={'bin mono esku ' + (skuCh ? (sku.trim() ? 'chg' : 'bad') : '')} value={sku} disabled={Boolean(shape)}
                                      title={skuCh ? `เดิม: ${m.sku || '(ว่าง)'}` : ''} onChange={(ev) => setE(m.model_id, 'sku', ev.target.value)} onBlur={(ev) => fetchSt([ev.target.value])} />
                                  : <span className="mono" title={`${label} เปลี่ยนรหัส SKU เดิมไม่ได้`}>{m.sku || <span className="sku">—</span>}</span>}
                                {fix && (
                                  <div><button type="button" className="linkbtn link" style={{ fontSize: 12 }} onClick={() => { setE(m.model_id, 'sku', fix.sku); fetchSt([fix.sku]); }}
                                    title={`ร้านอื่นลงตัวเลือกนี้ด้วยรหัส ${fix.sku} (${fix.from.join(', ')})`}>ใช้ {fix.sku}</button></div>
                                )}
                                {skuCh && <div className="sku" style={{ fontSize: 11 }}>เดิม {m.sku || '—'}</div>}
                              </td>
                            </tr>
                          );
                        })}
                        {!shape && newRows.map((r, ri) => (
                          <tr key={r.key} className="bchg">
                            {cols.map((ti) => {
                              if (ti === colorTier) return newSpan[ri] ? <Fragment key={ti}>{colorCell(r.opts[ti].text, newSpan[ri])}</Fragment> : null;
                              return <td key={ti} className="c">{r.opts[ti].text}</td>;
                            })}
                            <td className="num"><input className={'bin ' + (Number(r.price) > 0 ? '' : 'bad')} value={r.price} inputMode="numeric" onChange={(e) => setO(r.key, 'price', e.target.value.replace(/[^\d.]/g, ''))} /></td>
                            <td className="num sku" title="ใส่โปรหลังอัปเดต">—</td>
                            <td className="num"><input className={'bin ' + (r.stock === '' ? 'bad' : '')} value={r.stock} inputMode="numeric" onChange={(e) => setO(r.key, 'stock', e.target.value.replace(/\D/g, ''))} /></td>
                            <td className="num">{r.s ? <span className="ok-t">✓ {r.s.qty}</span> : <span className="danger" title="ไม่เจอรหัสนี้ใน ST">✕</span>}</td>
                            <td><span className="badge warn" style={{ marginRight: 4 }}>ใหม่</span><input className="bin mono esku" value={r.sku} onChange={(e) => setO(r.key, 'sku', e.target.value.trim())} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {edits.some((x) => x.price !== undefined && promoOf[x.model_id]) && <div className="danger" style={{ marginTop: 8 }}>มี SKU ที่อยู่ในโปร — ถ้าราคาปกติต่ำกว่าราคาโปร แพลตฟอร์มอาจไม่ยอม</div>}
                  <details className="ehint">
                    <summary>วิธีใช้ตาราง</summary>
                    <ul>
                      <li>SKU เดิม: แก้{skuEditable ? 'รหัส SKU / ' : ''}ราคา / คลังได้ · รหัสที่มีใน ST ซิงก์รอบถัดไปตั้งคลังจาก ST ทับ{skuEditable ? '' : ` · ${label} เปลี่ยนรหัส SKU เดิมไม่ได้`}</li>
                      {skuEditable && <li>เปลี่ยนรหัส SKU แล้วระบบซิงก์จะจับคู่ ST ด้วยรหัสใหม่{platform === 'tiktok' ? ' · TikTok ต้องรอตรวจ (ราคาไม่ต้อง)' : ''}</li>}
                      <li>แถวเหลือง = SKU ใหม่ · คลังเริ่ม = ST · ไม่อยากขายคู่ไหนให้ใส่คลัง 0</li>
                      <li>ช่องพื้นเหลือง = แก้แล้วยังไม่ได้อัปเดต · ชี้ที่แถวเพื่อดู SKU ID</li>
                    </ul>
                  </details>
                </div>
              </div>
              </div>
            </>
          )}
        </section>
  );

  return (
    <div className="eshell">
      <div className="etop">
        <div className="etop-l">
          <Link className="sub" style={{ margin: 0, fontSize: 18 }} href={back} title="กลับหน้ารายการสินค้า">←</Link>
          {head}
          <span className="shop" data-shop={shop}>{label} · {shop}</span>
          {statusLabel && <span className={'badge ' + (statusTone || '')}>{statusLabel}</span>}
        </div>
      </div>

      <div className="ebody">
        <nav className="enav">
          {SECTIONS.map(([id, name]) => (
            <a key={id} href={`#${id}`} className={active === id ? 'on' : ''} onClick={() => setActive(id)}>
              {name}{id === 'sales' && dirty && <span className="enav-dot" title="มีของยังไม่ได้อัปเดต" />}
            </a>
          ))}
          <div className="sub" style={{ margin: '10px 10px 0' }}>แต่ละส่วนบันทึกแยกกัน ด้วยปุ่มที่หัวส่วนนั้น</div>
        </nav>

        <div className="emain">
      <BasketImages platform={platform} shop={shop} itemId={itemId} plan={plan} onPending={setImgPending} />

      {plan.info && <BasketInfo platform={platform} shop={shop} itemId={itemId} info={plan.info} sellerUrl={sellerUrl} auditing={plan.auditing} />}

      {/* ยี่ห้อและคุณสมบัติ (ซ่อนไว้ก่อน) → ข้อมูลการขาย + ราคาพิเศษ → การขายและจัดส่ง */}
      <BasketMore platform={platform} shop={shop} itemId={itemId} gallery={plan.gallery || []} middle={<>{salesSec}{children}</>} />
        </div>
      </div>
    </div>
  );
}
