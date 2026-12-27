// ราคาจากไฟล์ DC กลาง (central/DC.json ที่ Colab อัปทุกรอบ) — ใช้ร่วมกัน: /api/thaimart/price และ MyShop (/api/sync/myshop, lib/cloneMyshop.js)
//   CF_LEVELNO 0 = ราคาเต็ม (CF_PRICE)   ·   CF_LEVELNO 1 = ราคาลด (CF_FMLPRICE อาจเป็นสตริง "1,080.00")
// ไฟล์บีบอัดแล้ว ~1.6MB (~93,000 แถว) · เก็บในหน่วยความจำระหว่าง lambda ยังอุ่น (ไฟล์ไม่เปลี่ยน = ไม่โหลดใหม่)
import { fetchCentralMeta, fetchCentralRows } from './central.js';

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

let cache = null;   // { updated, fileAt, prices: Map(sku → { full, sale }) }

export async function loadPrices() {
  const meta = await fetchCentralMeta('DC');
  if (cache && cache.updated === meta.updated) return cache;
  const rows = await fetchCentralRows('DC', meta);
  // หัวคอลัมน์ของ DC เป็นตัวใหญ่ (ST เป็นตัวเล็ก) — รับทั้งสองแบบเผื่อ Colab เปลี่ยน
  const get = (r, k) => r[k] ?? r[k.toLowerCase()];
  const prices = new Map();
  for (const r of rows) {
    if (!r) continue;
    const sku = String(get(r, 'CF_ITEMID') ?? '').trim();
    if (!sku) continue;
    let e = prices.get(sku);
    if (!e) { e = { full: null, sale: null }; prices.set(sku, e); }
    const level = Number(get(r, 'CF_LEVELNO'));
    if (level === 0) {
      const p = num(get(r, 'CF_PRICE')) || num(get(r, 'CF_ITEMPRICELEVEL_PRICE'));
      if (p > 0) e.full = p;
    } else if (level === 1) {
      const s = num(get(r, 'CF_FMLPRICE'));
      if (s > 0) e.sale = s;
    }
    // แถวระดับอื่น (เจอ 2 แถวแปลกๆ ในไฟล์) ไม่ใช้
  }
  cache = { updated: meta.updated, fileAt: meta.fileModified ? new Date(meta.fileModified).toISOString() : meta.updated, prices };
  return cache;
}
