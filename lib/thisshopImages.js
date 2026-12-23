// รูปสินค้าในออเดอร์ ThisShop — API ของ ThisShop ไม่ส่งรูปมากับออเดอร์ (imageUrl ว่างทุกใบ)
// ใช้รูปของ SKU เดียวกันจากร้านอื่นแทน (os_listing_skus ที่ดึงรายการสินค้าไว้แล้ว ไม่ต้องยิง API เพิ่ม)
// ลำดับตามที่ Mos ขอ (ธ.ค. 2569): Shopee ก่อน ถ้า Shopee ไม่มีรูปค่อยเอา TikTok · ร้านอื่นไม่ใช้
import { skuImages } from './itemLookup.js';

export const THISSHOP_IMG_PREF = ['shopee:SOLID', 'shopee:REAL', 'shopee:MVP', 'shopee', 'tiktok:SOLID', 'tiktok:MVP', 'tiktok'];

const lookup = (sb, codes) => skuImages(sb, codes, { pref: THISSHOP_IMG_PREF, only: true });

// เติมรูปให้ records ก่อนบันทึก (แก้ใน records ตรงๆ) — ค้นครั้งเดียวทั้งรอบ ไม่ใช่ทีละใบ
export async function fillThisShopImages(sb, records) {
  const need = records.flatMap((r) => r.items).filter((it) => !it.image_url && it.sku);
  if (!need.length) return 0;
  const imgs = await lookup(sb, need.map((it) => it.sku));
  let n = 0;
  for (const it of need) {
    const url = imgs[String(it.sku).trim().toLowerCase()];
    if (url) { it.image_url = url; n++; }
  }
  return n;
}

// ใบเก่าที่บันทึกไปแล้วยังไม่มีรูป — เติมทีละไม่เกิน limit แถวต่อรอบดึง (ใหม่สุดก่อน)
// SKU ที่ร้านอื่นไม่มีรูปจะค้างอยู่ในกองนี้ แต่แค่ค้น 2 ครั้งต่อรอบ ไม่หนัก
export async function backfillThisShopImages(sb, limit = 300) {
  const { data, error } = await sb.from('os_order_items')
    .select('id, sku, os_orders!inner(platform)')
    .eq('os_orders.platform', 'thisshop')
    .is('image_url', null)
    .not('sku', 'is', null)
    .order('id', { ascending: false })
    .limit(limit);
  if (error) throw new Error('อ่านรายการที่ยังไม่มีรูปไม่สำเร็จ: ' + error.message);
  if (!data?.length) return 0;
  const imgs = await lookup(sb, data.map((r) => r.sku));
  const byUrl = new Map();
  for (const r of data) {
    const url = imgs[String(r.sku).trim().toLowerCase()];
    if (!url) continue;
    if (!byUrl.has(url)) byUrl.set(url, []);
    byUrl.get(url).push(r.id);
  }
  const jobs = [...byUrl.entries()];
  let n = 0;
  for (let i = 0; i < jobs.length; i += 10) {
    const res = await Promise.all(jobs.slice(i, i + 10).map(([url, ids]) =>
      sb.from('os_order_items').update({ image_url: url }).in('id', ids)));
    for (let j = 0; j < res.length; j++) {
      if (res[j].error) throw new Error('บันทึกรูปไม่สำเร็จ: ' + res[j].error.message);
      n += jobs[i + j][1].length;
    }
  }
  return n;
}
