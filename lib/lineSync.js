// ดึงออเดอร์ / รายการสินค้า / ตั้งคลัง LINE SHOPPING — ใช้ร่วมกันโดย webhook, รอบตั้งเวลา และหน้า /product
import { db } from './supabase.js';
import * as line from './lineShop.js';
import { normalizeOrder } from './lineOrder.js';
import { TEST_TAG, OLD_TAG } from './lineModel.js';
import { saveListings, storedListings, removeListings } from './listings.js';
import { stockWant } from './stockWant.js';
import { pool } from './cloneCommon.js';

export const lineShops = () => line.LINE_SHOPS.filter(line.lineReady).map((shop) => ({ platform: 'line', shop }));

// ── ออเดอร์ ──
export async function fetchRecords(shop, orderNos) {
  const out = [];
  await pool(orderNos, 5, async (no) => { out.push(normalizeOrder(await line.getOrder(shop, no), shop)); });
  // สินค้าไม่มีตัวเลือก LINE อาจไม่ส่งรหัสมากับออเดอร์ → หาจากรายการสินค้าที่เก็บไว้ ไม่มีรหัส = ไม่ถูกหักคลัง
  const blank = out.flatMap((r) => r.items).filter((i) => !i.sku && i.platform_sku_id);
  if (blank.length) {
    const { data, error } = await db().from('os_listing_skus').select('sku_id, seller_sku')
      .eq('platform', 'line').eq('shop', shop).in('sku_id', blank.map((i) => i.platform_sku_id));
    if (error) throw new Error(error.message);
    const by = new Map((data || []).map((r) => [String(r.sku_id), r.seller_sku]));
    for (const i of blank) i.sku = by.get(i.platform_sku_id) || '';
  }
  return out;
}

// ── รายการสินค้า ──
// เลขสินค้า LINE ที่โคลนมา (os_clone_log เส้นทาง "shopee:<ต้นทาง>>line:<ร้าน>" — ดู lib/cloneLine.js)
export async function clonedIds(shop) {
  const out = new Set();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from('os_clone_log').select('thisshop_spu_id')
      .like('shopee_shop', `%>line:${shop}`).eq('status', 'ok').order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of data || []) out.add(String(r.thisshop_spu_id));
    if (!data || data.length < 1000) return out;
  }
}

const isTagged = (p) => [TEST_TAG, OLD_TAG].some((t) => String(p.name || '').startsWith(t));
// ดูแลเฉพาะตัวที่โคลนมา หรือที่วางขายอยู่ — ของเก่าที่ซ่อนไว้และตัวทดสอบ ห้ามแตะ
export const managed = (products, cloned) => products.filter((p) => !isTagged(p) && (cloned.has(String(p.id)) || p.isDisplay));

export const skuOf = (p, v) => String(v.sku || (p.variants?.length === 1 ? p.code : '') || '').trim();

export function normalizeListing(p, shop) {
  const key = { platform: 'line', shop, product_id: String(p.id) };
  return {
    listing: {
      ...key, title: p.name || null, thumb_url: p.imageUrls?.[0] || null,
      status: p.isDisplay ? 'NORMAL' : 'UNLIST', item_sku: p.code || null,
      remote_updated_at: null, remote_created_at: null,
    },
    skus: (p.variants || []).map((v, i) => ({
      ...key, sku_id: String(v.id), seller_sku: skuOf(p, v) || null,
      variant: (v.options || []).map((o) => o.value).filter(Boolean).join(' / ') || null,
      price: v.price ?? null,
      promo_price: Number(v.discountedPrice) > 0 && v.discountedPrice < v.price ? v.discountedPrice : null,
      stock: v.availableNumber ?? null, image_url: v.imageUrl || null, sort: i,
    })),
  };
}

async function managedLive(shop) {
  const [all, cloned] = await Promise.all([line.listProducts(shop), clonedIds(shop)]);
  return managed(all, cloned);
}
async function save(shop, products) {
  let saved = 0;
  for (let i = 0; i < products.length; i += 100) saved += await saveListings(products.slice(i, i + 100).map((p) => normalizeListing(p, shop)));
  return saved;
}

export async function syncLineListings(shop) {
  const products = await managedLive(shop);
  const alive = new Set(products.map((p) => String(p.id)));
  const gone = (await storedListings('line', shop)).map((r) => String(r.product_id)).filter((id) => !alive.has(id));
  const saved = await save(shop, products);
  const removed = await removeListings('line', shop, gone);
  return { total: products.length, saved, removed, left: 0 };
}

// ── คลังจาก ST ──
const MAX_ST_AGE_H = 48;
const TIME_BUDGET_MS = 15000;   // Netlify ตัดที่ ~26 วินาที — ทำไม่หมดรอบหน้าต่อเอง (เทียบกับเลขสดทุกครั้ง)
const MAX_PER_RUN = 800;        // LINE จำกัด 1,000 ครั้ง/นาที เผื่อให้ webhook ตัดคลัง

export const stockLive = () => process.env.LINE_STOCK === 'on';

export async function syncLineStock(shop, { dry = false, force = false, onlyId = null } = {}) {
  const t0 = Date.now();
  let products = await managedLive(shop);
  if (onlyId) products = products.filter((p) => String(p.id) === String(onlyId));
  const rows = products.flatMap((p) => (p.variants || []).map((v) => ({ p, v, sku: skuOf(p, v) }))).filter((r) => r.sku);
  if (!rows.length) return { shop, total: 0, not_in_st: 0, changed: 0, updated: 0, failed: [], left: 0, changes: [] };

  const { qty, stFileAt } = await stockWant(db(), [...new Set(rows.map((r) => r.sku))]);
  const ageH = (Date.now() - new Date(stFileAt).getTime()) / 3600000;
  if (!(ageH <= MAX_ST_AGE_H)) throw new Error(`ไฟล์ ST เก่า ${Math.round(ageH)} ชม. (เกิน ${MAX_ST_AGE_H}) — ไม่อัปเดต`);

  const known = rows.map((r) => ({ ...r, old: Number(r.v.availableNumber) || 0, want: qty[r.sku] })).filter((r) => r.want !== null && r.want !== undefined);
  // ลดก่อนเพิ่ม — เวลาไม่พอ ของที่ขายเกินได้ต้องถูกตัดก่อน
  const changes = known.filter((r) => r.old !== r.want).sort((a, b) => (a.want - a.old) - (b.want - b.old));
  const base = { shop, total: rows.length, not_in_st: rows.length - known.length, changed: changes.length, st_file_at: stFileAt };
  if (dry) return { ...base, dry: true, sample: changes.slice(0, 20).map((r) => [r.sku, r.old, r.want]) };
  const inStock = known.filter((r) => r.old > 0).length;
  const toZero = changes.filter((r) => r.want === 0).length;
  if (!force && inStock >= 10 && toZero > inStock / 2) throw new Error(`จะตั้งเป็น 0 ถึง ${toZero} จาก ${inStock} ตัวที่มีของ เยอะผิดปกติ — ไม่อัปเดต ตรวจไฟล์ ST ก่อน`);

  const done = [], failed = [];
  await pool(changes.slice(0, MAX_PER_RUN), 12, async (r) => {
    if (Date.now() - t0 > TIME_BUDGET_MS) return;
    try {
      r.v.availableNumber = await line.setAvailable(shop, r.v.inventoryId, r.want);
      done.push(r);
    } catch (e) { failed.push({ sku: r.sku, error: String(e.message || e).slice(0, 300) }); }
  });
  // บันทึกเฉพาะตัวที่เปลี่ยน (ทั้งร้านใช้หลายวินาที รอบดึงรายการสินค้าบันทึกให้ทุกชั่วโมงอยู่แล้ว)
  const touched = new Set(done.map((r) => r.p));
  if (touched.size) await save(shop, [...touched]);
  return { ...base, updated: done.length, failed, left: changes.length - done.length - failed.length, changes: done.map((r) => [r.sku, r.old, r.want]) };
}
