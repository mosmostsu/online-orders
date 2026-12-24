// หน้า /scan — ยิงบาร์โค้ด/รหัส เทียบกับของที่ต้องจัดในรอบ (ตรรกะล้วน ไม่แตะเบราว์เซอร์/ฐานข้อมูล)
import { normCode } from './returns.js';
import { normSku } from './rounds.js';

// แถวจากไฟล์กลาง BC + ST → [[รหัส, ชื่อ, ราคาป้าย, [บาร์โค้ด…]]]
// ชื่อ/ราคายึด ST (อัปเดตทุกรอบตัด) · BC ไว้เอาบาร์โค้ด · หัวคอลัมน์สองไฟล์ตัวพิมพ์ไม่เหมือนกัน
export function buildCatalog(bc = [], st = []) {
  const m = new Map();
  const low = (r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]));
  const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  const get = (r) => {
    const id = String(r.cf_itemid ?? '').trim();
    if (!id) return null;
    if (!m.has(id)) m.set(id, [id, '', null, []]);
    const x = m.get(id);
    x[1] = String(r.cf_itemname || x[1]).trim();
    x[2] = num(r.cf_itempricelevel_price) ?? x[2];
    return x;
  };
  for (const r0 of bc) {
    const r = low(r0), x = get(r), b = String(r.cf_barcode ?? '').trim();
    if (x && b && b !== x[0]) x[3].push(b);
  }
  for (const r of st) get(low(r));
  return [...m.values()];
}

// ตัวค้นหา: บาร์โค้ดมาก่อนรหัส · ไม่สนตัวพิมพ์/ช่องว่าง · แป้นค้างไทยแปลงให้ (normCode)
export function makeIndex(items) {
  const code = new Map(), sku = new Map();
  items.forEach((x, i) => { for (const b of x[3]) code.set(normCode(b), i); });
  items.forEach((x, i) => { if (!code.has(normCode(x[0]))) code.set(normCode(x[0]), i); sku.set(normSku(x[0]), i); });
  const hay = items.map((x) => `${x[0]} ${x[1]}`.toUpperCase());

  const find = (raw) => {
    const k = normCode(raw);
    if (!k) return null;
    let i = code.get(k);
    // UPC 12 หลัก = EAN 13 หลักที่ขึ้นต้นด้วย 0 — ปืนแต่ละรุ่นส่งมาไม่เหมือนกัน
    if (i === undefined && /^\d{12}$/.test(k)) i = code.get('0' + k);
    if (i === undefined && /^0\d{12}$/.test(k)) i = code.get(k.slice(1));
    return i === undefined ? null : items[i];
  };
  // พิมพ์รหัสไม่ครบ/ชื่อ → รายการให้เลือก
  const search = (raw, max = 40) => {
    for (const v of new Set([String(raw).toUpperCase(), normCode(raw)])) {
      const w = v.split(/\s+/).filter(Boolean);
      if (w.join('').length < 3) continue;
      const out = [];
      for (let i = 0; i < hay.length && out.length < max; i++) if (w.every((x) => hay[i].includes(x))) out.push(items[i]);
      if (out.length) return out;
    }
    return [];
  };
  // "5*รหัส" = 5 ชิ้น
  const parse = (raw) => {
    const s = String(raw).trim(), m = /^(\d{1,3})\s*\*\s*(.+)$/.exec(s);
    return m && Number(m[1]) > 0 && !find(s) ? { qty: Number(m[1]), code: m[2].trim() } : { qty: 1, code: s };
  };
  const bySku = (s) => { const i = sku.get(normSku(s)); return i === undefined ? null : items[i]; };
  return { find, search, parse, bySku };
}

// ของที่ต้องจัดของร้านในรอบ จากออเดอร์ — นับทุกใบเหมือนหน้า /round (รวมใบที่ยกเลิกทีหลัง) แล้วบอกจำนวนที่ยกเลิกแยก
export function needOf(orders) {
  const m = new Map();
  for (const o of orders || []) {
    for (const it of o.os_order_items || []) {
      const k = it.sku ? normSku(it.sku) : `name:${it.product_name || ''}|${it.variant || ''}`;
      const r = m.get(k) || { k, sku: it.sku || '', name: [it.product_name, it.variant].filter(Boolean).join(' · '), qty: 0, cancelled: 0 };
      const q = Number(it.qty) || 0;
      r.qty += q;
      if (o.status === 'cancelled') r.cancelled += q;
      m.set(k, r);
    }
  }
  return [...m.values()];
}

// ยิงชิ้นนี้ได้ไหม: null = ได้ · 'over' = เกินที่ต้องจัด · 'wrong' = ไม่มีในใบจัด
export function verdict(need, have, qty) {
  if (!need) return 'wrong';
  return have + qty > need ? 'over' : null;
}

export function progress(need, rows) {
  const got = new Map(rows.map((r) => [normSku(r.code), r.q]));
  const total = need.reduce((s, n) => s + n.qty, 0);
  const ok = need.reduce((s, n) => s + Math.min(n.qty, got.get(n.k) || 0), 0);
  return { total, ok, left: total - ok, extra: rows.reduce((s, r) => s + r.q, 0) - ok };
}

// ของที่ยิงแล้วแต่ยังไม่ลง Seniorsoft = ยิงแล้ว − ที่ลงแล้วตาม R02.102 (snsQty: Map normSku → ชิ้น) กันตัดสต็อกซ้ำ
export function toBook(rows, snsQty = new Map()) {
  return rows.filter((r) => !r.bad).map((r) => ({ ...r, q: r.q - (snsQty.get(normSku(r.code)) || 0) })).filter((r) => r.q > 0);
}

// นับที่ลง Seniorsoft แล้วเป็นยิงแล้ว (ไม่เกินที่ต้องจัด ไม่ลดของที่ยิงไว้) — จะได้ยิงแค่ตัวที่ยังขาด
export function fillBooked(rows, need, snsQty, nameOf = () => null) {
  const out = [...rows];
  for (const n of need) {
    const got = Math.min(n.qty, snsQty.get(n.k) || 0);
    const i = out.findIndex((r) => normSku(r.code) === n.k);
    if (!n.sku || got <= (i < 0 ? 0 : out[i].q)) continue;
    if (i >= 0) out[i] = { ...out[i], q: got };
    else { const it = nameOf(n.sku); out.push({ code: it?.[0] || n.sku, name: it?.[1] || n.name, price: it?.[2] ?? null, bad: false, q: got }); }
  }
  return out;
}
