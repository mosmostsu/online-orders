// ลงสินค้า Shopee <ร้าน> → LINE MyShop <ร้านชื่อเดียวกัน> (REAL → REAL, SOLID → SOLID)
//
// กฎเดียวกับโคลนร้านอื่น: ลงเฉพาะตะกร้าที่ MyShop ยังไม่มี SKU ไหนเลย · กันกดซ้ำด้วย os_clone_log
// ตะกร้าใหม่ของ MyShop "ซ่อน" เสมอ (isDisplay = false ตามค่าเริ่มต้นของ API) — ตรวจแล้วค่อยกดเปิดขาย (setDisplay)
// ราคา = ราคาป้ายใน DC หักส่วนลด MYSHOP_DISCOUNT_PCT · คลัง = สูตรเดียวกับรอบซิงก์ (lib/stockWant.js)
import { db } from './supabase.js';
import * as shopee from './shopee.js';
import * as myshop from './myshop.js';
import { buildProduct, normalizeListing, guessCategory, isPriceHeld, CATEGORIES } from './myshopRules.js';
import { fromShopee } from './productModel.js';
import { saveListings } from './listings.js';
import { stockWant } from './stockWant.js';
import { loadPrices } from './dcPrices.js';
import { low, shopToken, candidates, blockedIds } from './cloneCommon.js';

const logKey = (shop) => `shopee:${shop}>myshop:${shop}`;

export async function planMyshop(shop) {
  const cand = await candidates({ srcPlatform: 'shopee', dstPlatform: 'myshop', shop });
  const blocked = await blockedIds(logKey(shop), cand.map((c) => c.id));
  const { data: hidden, error } = await db().from('os_listings').select('product_id, title')
    .eq('platform', 'myshop').eq('shop', shop).eq('status', 'UNLIST').order('title').limit(300);
  if (error) throw new Error(error.message);
  return {
    hidden: (hidden || []).map((h) => ({ id: h.product_id, title: h.title })),
    hasKey: Boolean(myshop.keyOf(shop)), stockOn: myshop.stockLive(shop), pct: Number(process.env.MYSHOP_DISCOUNT_PCT) || 0, categories: CATEGORIES,
    items: cand.map((c) => ({
      ...c, categoryId: guessCategory(c.title),
      problem: isPriceHeld(c.title) ? 'พักราคาออนไลน์ยี่ห้อนี้ไว้ก่อน' : blocked.has(c.id) ? 'ลงแล้วหรือกำลังลง — รอรอบซิงก์' : null,
    })).sort((a, b) => String(a.title).localeCompare(String(b.title), 'th')),
  };
}

// preview: true = คืนก้อนที่จะส่งอย่างเดียว ไม่ยิงเข้า MyShop และไม่จองใน os_clone_log
export async function cloneToMyshop({ id, shop, categoryId = null, preview = false }) {
  id = String(id || '');
  if (!/^\d+$/.test(id)) throw new Error('เลขตะกร้า Shopee ไม่ถูกต้อง');
  const src = (await candidates({ srcPlatform: 'shopee', dstPlatform: 'myshop', shop })).find((c) => c.id === id);
  if (!src) throw new Error(`MyShop ${shop} มี SKU ของตะกร้านี้แล้ว หรือตะกร้าไม่ได้ขายอยู่ใน Shopee ${shop} — ไม่ลงซ้ำ`);
  if (isPriceHeld(src.title)) throw new Error('พักราคาออนไลน์ยี่ห้อนี้ไว้ก่อน');

  const t = await shopToken('shopee', shop);
  const auth = { accessToken: t.access_token, shopId: t.shop_id, partner: t };
  const [base] = await shopee.getItemBaseInfo({ ...auth, itemIds: [id] });
  if (!base) throw new Error(`ไม่พบตะกร้านี้ใน Shopee ${shop}`);
  const m = fromShopee(base, base.has_model ? await shopee.getModelList({ ...auth, itemId: id }) : null, shop);
  const skus = m.variants.map((v) => v.sku).filter(Boolean);
  const [{ prices }, { qty }] = await Promise.all([loadPrices(), stockWant(db(), skus)]);
  const body = buildProduct(m, {
    categoryId: categoryId || guessCategory(m.title),
    label: new Map(skus.map((s) => [low(s), prices.get(s)?.full])),
    stock: new Map(skus.map((s) => [low(s), qty[s] ?? 0])),
    pct: Number(process.env.MYSHOP_DISCOUNT_PCT) || 0,
  });
  if (preview) return { preview: true, body };

  const b = (await blockedIds(logKey(shop), [id])).get(id);
  if (b) throw new Error(b.status === 'ok' ? `ลงไปแล้ว (MyShop ${b.thisshop_spu_id})` : 'กำลังลงตะกร้านี้อยู่');
  const sb = db();
  const { data: log, error } = await sb.from('os_clone_log')
    .insert({ shopee_shop: logKey(shop), shopee_product_id: id, status: 'pending', title: body.name }).select('id').single();
  if (error) throw new Error(error.message);
  const finish = (patch) => sb.from('os_clone_log').update(patch).eq('id', log.id).then(() => null, () => null);
  let p;
  try {
    p = await myshop.createProduct(shop, body);
    if (!p?.id) throw new Error('MyShop ไม่คืนเลขสินค้า — เช็คในหลังร้านก่อนกดซ้ำ');
  } catch (e) {
    await finish({ status: 'failed', error: String(e.message || e).slice(0, 500) });
    throw e;
  }
  await finish({ status: 'ok', thisshop_spu_id: String(p.id), title: body.name, sku_n: body.variants.length });
  const warnings = [];
  if ((p.variants || []).length !== body.variants.length) warnings.push(`ตัวเลือกใน MyShop ${(p.variants || []).length} ≠ ที่ส่งไป ${body.variants.length}`);
  if (p.isDisplay) warnings.push('MyShop เปิดขายทันที ทั้งที่ควรซ่อน — เช็คหน้าร้าน');
  await saveListings([normalizeListing(p, shop)]).catch(() => null);   // รอบซิงก์จะตามมาเอง
  return { id: String(p.id), name: p.name, display: Boolean(p.isDisplay), models: (p.variants || []).length, warnings };
}
