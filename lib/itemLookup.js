// รหัส/บาร์โค้ดที่ยิง → สินค้าใน Seniorsoft { sku, name, qty, price } — ใช้ที่หน้าของคืนรอเข้า (/returns/manual)
// 1) ตรงรหัสใน os_st (สำเนา ST) เลย  2) ไม่ตรง = บาร์โค้ด → ไฟล์กลาง BC (cf_itemid ↔ cf_barcode) แล้วค่อยหา os_st
// ดัชนีบาร์โค้ดจำไว้ในเครื่อง lambda 1 ชม. (BC ~45,000 แถว โหลดครั้งแรก ~2–3 วินาที)
// เลข 0 นำหน้าเกิน/ขาด (EAN-13 กับ UPC-A) ลองหลายรูปแบบ — กติกาเดียวกับหน้าสแกน sc2004stock (scan/lib/lookup.js)
import { fetchCentralRows } from './central';

let bcCache = null;   // { at, map: Map<barcodeKey, sku> }
const TTL = 3600e3;

export function barcodeKeys(code) {
  const raw = String(code ?? '').trim().toUpperCase();
  if (!raw) return [];
  const keys = new Set([raw]);
  if (/^\d+$/.test(raw)) {
    const stripped = raw.replace(/^0+/, '');
    if (stripped) keys.add(stripped);
    if (raw.length < 13) keys.add(raw.padStart(13, '0'));
    if (stripped && stripped.length < 13) keys.add(stripped.padStart(13, '0'));
  }
  return [...keys];
}

async function barcodeMap() {
  if (bcCache && Date.now() - bcCache.at < TTL) return bcCache.map;
  const rows = await fetchCentralRows('BC');
  const list = Array.isArray(rows) ? rows : rows?.rows || [];
  const map = new Map();
  if (list.length) {
    const keys = Object.keys(list[0]);
    const K = (n) => keys.find((k) => k.toLowerCase() === n) || n;
    const kItem = K('cf_itemid'), kBc = K('cf_barcode');
    for (const r of list) {
      const sku = String(r[kItem] ?? '').trim();
      const bc = String(r[kBc] ?? '').trim();
      if (!sku || !bc) continue;
      for (const k of barcodeKeys(bc)) if (!map.has(k)) map.set(k, sku);
    }
  }
  bcCache = { at: Date.now(), map };
  return map;
}

async function stRow(sb, sku) {
  const { data, error } = await sb.from('os_st').select('sku, name, qty, price').ilike('sku', sku).limit(1);
  if (error) throw new Error(error.message);
  return data?.[0] || null;
}

// คืน { sku, name, qty, price, via:'sku'|'barcode' } หรือ null
export async function lookupItem(sb, code) {
  const c = String(code || '').trim();
  if (!c) return null;
  const direct = await stRow(sb, c.replace(/[%_]/g, ''));
  if (direct) return { ...direct, via: 'sku' };
  let map;
  try { map = await barcodeMap(); } catch { return null; }   // ไฟล์กลางล่ม = ไม่รู้ข้อมูล แต่ยังเพิ่มได้
  for (const k of barcodeKeys(c)) {
    const sku = map.get(k);
    if (!sku) continue;
    const r = await stRow(sb, sku);
    return { ...(r || { sku, name: null, qty: null, price: null }), via: 'barcode' };
  }
  return null;
}

// รูปสินค้าจากตะกร้าที่ลงขาย (os_listing_skus.image_url) — เลือกร้านตามลำดับเดียวกับหน้าเติมรูปของเว็บ samchai
// TikTok SOLID → Shopee REAL → TikTok MVP → ร้านไหนก็ได้ · คืน { [รหัสตัวเล็ก]: url }
// opts.pref = ลำดับร้านเอง ใส่ได้ทั้ง 'shopee:SOLID' (ร้านเดียว) และ 'shopee' (ร้านไหนก็ได้ของแพลตฟอร์มนั้น)
// opts.only = true → ไม่เอารูปจากร้านที่ไม่อยู่ใน pref เลย
const IMG_PREF = ['tiktok:SOLID', 'shopee:REAL', 'tiktok:MVP'];
export async function skuImages(sb, codes, opts = {}) {
  const pref = opts.pref || IMG_PREF;
  const want = [...new Set(codes.filter(Boolean).map((c) => String(c).trim()).filter(Boolean))];
  const vars = [...new Set(want.flatMap((c) => [c, c.toLowerCase(), c.toUpperCase()]))];
  const best = {};
  const rank = (r) => {
    let i = pref.indexOf(`${r.platform}:${String(r.shop).toUpperCase()}`);
    if (i < 0) i = pref.indexOf(r.platform);
    return i < 0 ? 99 : i;
  };
  for (let i = 0; i < vars.length; i += 200) {
    const { data, error } = await sb.from('os_listing_skus').select('platform, shop, seller_sku, image_url')
      .in('seller_sku', vars.slice(i, i + 200)).not('image_url', 'is', null);
    if (error) throw new Error(error.message);
    for (const r of data || []) {
      const rk = rank(r);
      if (opts.only && rk === 99) continue;
      const k = String(r.seller_sku).trim().toLowerCase();
      if (!best[k] || rk < best[k].rank) best[k] = { rank: rk, url: r.image_url };
    }
  }
  return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.url]));
}
