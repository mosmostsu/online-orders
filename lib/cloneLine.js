// โคลน Shopee + ThisShop → LINE SHOPPING (เริ่มที่ร้าน REAL)
// เอาเฉพาะตะกร้าที่ขายอยู่และมีสต็อก: Shopee ทั้งหมด + รองเท้าสตั๊ดใน ThisShop ที่ Shopee ไม่มี — ผู้ใช้สั่ง 29 ธ.ค. 2026
//
// สร้างแบบ "ซ่อน + สต็อก 0" เสมอ → ตรวจแล้วค่อยกดเปิดขาย (setOnSale) ซึ่งเปิดได้เมื่อระบบออเดอร์/ตัดคลังพร้อมครบ
// ไม่แตะสินค้าเดิม ยกเว้นงาน "เติมชื่อของเก่า" (renameOld) ที่ผู้ใช้สั่ง 29 ธ.ค. 2026 หลังซ่อนของเดิม 247 ตัว
import { db } from './supabase.js';
import * as shopee from './shopee.js';
import * as thisshop from './thisshop.js';
import * as line from './lineShop.js';
import { fromShopee, fromThisshop } from './productModel.js';
import { toLineProduct, isSameProduct, groupBaskets, combineModels, modelCodes, guessCategory, categoryList, oldName, TEST_TAG, OLD_TAG } from './lineModel.js';
import { clonedIds, stockLive, syncLineListings, syncLineStock } from './lineSync.js';
import { low, shopToken, selectAllFast, blockedIds, pool, titleKey } from './cloneCommon.js';

export const ROUTES = { REAL: 'REAL' };   // ร้าน LINE ปลายทาง → ร้าน Shopee ต้นทาง (SOLID / SAMCHAI รอยืนยันตัวตนร้าน)
const GUIDE = 'PACE';                      // ร้าน Shopee ที่ใช้เป็นแบบว่าสตั๊ดรุ่นไหนอยู่ตะกร้าเดียวกัน (อ่านอย่างเดียว)
const EXTRA = { REAL: 'THISSHOP' };       // ร้าน LINE ปลายทาง → ThisShop ที่เป็นหน้าร้านเดียวกัน
const logKey = (dst, from = 'shopee') => (from === 'thisshop' ? `thisshop:${EXTRA[dst]}>line:${dst}` : `shopee:${ROUTES[dst]}>line:${dst}`);
const need = (dst) => { if (!ROUTES[dst]) throw new Error(`ยังไม่รองรับร้าน LINE ${dst}`); };

const isTest = (p) => String(p.name || '').startsWith(TEST_TAG);
const isOld = (p) => String(p.name || '').startsWith(OLD_TAG);
// ของเก่า/ทดสอบไม่นับว่า "มีแล้ว" — ของใหม่จะมาแทน
const current = (products) => products.filter((p) => !isTest(p) && !isOld(p));

// ของที่ต้องพร้อมก่อนเปิดขาย — ขาดข้อไหนมีโอกาสขายของที่หมดแล้ว
export const readiness = (dst) => [
  { ok: stockLive(), label: 'LINE_STOCK=on (เติมคลังจาก ST)' },
  { ok: process.env.AUTO_ZERO === 'on', label: 'AUTO_ZERO=on (ตัดคลังเมื่อของหมด)' },
  { ok: Boolean((process.env[`LINE_SHOPPING_WEBHOOK_${dst}`] || '').trim()), label: `LINE_SHOPPING_WEBHOOK_${dst} (LINE แจ้งออเดอร์)` },
];

// ของเดิมที่ต้องเติมชื่อ: ซ่อนอยู่ + เราไม่ได้โคลนมา + ยังไม่มีป้าย
const needsOldTag = (products, cloned) => products.filter((p) => p.isDisplay === false && !isTest(p) && !isOld(p) && !cloned.has(String(p.id)));

function onLine(products) {
  const skus = new Set(), titles = new Set();
  for (const p of current(products)) {
    for (const v of p.variants || []) if (v.sku) skus.add(low(v.sku));
    if (p.code) skus.add(low(p.code));
    const k = titleKey(p.name);
    if (k.length >= 12) titles.add(k);
  }
  return { skus, titles };
}

// ตะกร้าที่ขายอยู่ของร้านต้นทาง พร้อมรหัส SKU ทั้งหมด
async function liveBaskets(platform, shop) {
  const [list, skus] = await Promise.all([
    selectAllFast((a, b) => db().from('os_listings').select('product_id, title, status, thumb_url, stock', { count: 'exact' })
      .eq('platform', platform).eq('shop', shop).order('product_id').range(a, b)),
    selectAllFast((a, b) => db().from('os_listing_skus').select('product_id, seller_sku', { count: 'exact' })
      .eq('platform', platform).eq('shop', shop).order('sku_id').range(a, b)),
  ]);
  const by = new Map();
  for (const r of skus) {
    const k = low(r.seller_sku);
    if (!k) continue;
    if (!by.has(r.product_id)) by.set(r.product_id, new Set());
    by.get(r.product_id).add(k);
  }
  return list.filter((l) => ['NORMAL', 'ONSHELF'].includes(l.status) && by.has(l.product_id))
    .map((l) => ({ id: String(l.product_id), title: l.title, thumb: l.thumb_url, stock: Number(l.stock) || 0, skus: by.get(l.product_id) }));
}

const usableTitle = (t) => { const k = titleKey(t); return k.length >= 12 ? k : null; };
const sharesSku = (skus, set) => [...skus].some((k) => set.has(k));

const isStud = (title) => /สตั๊ด|สตั้ด|สตัด|รองเท้าฟุตบอล/.test(String(title || ''));

// ตะกร้า ThisShop ที่ Shopee ไม่มี — รหัสตรงกันแม้ตัวเดียวหรือชื่อเดียวกัน = ถือว่ามีแล้ว
export function notInShopee(ts, sp) {
  const skus = new Set(sp.flatMap((x) => [...x.skus]));
  const titles = new Set(sp.map((x) => usableTitle(x.title)).filter(Boolean));
  return ts.filter((x) => !sharesSku(x.skus, skus) && !titles.has(usableTitle(x.title)));
}

export async function planLine(dst) {
  need(dst);
  const src = ROUTES[dst];
  const [products, sp, tsAll, cloned, guides] = await Promise.all([
    line.listProducts(dst), liveBaskets('shopee', src),
    EXTRA[dst] ? liveBaskets('thisshop', EXTRA[dst]) : [], clonedIds(dst), EXTRA[dst] ? liveBaskets('shopee', GUIDE) : [],
  ]);
  const studs = tsAll.filter((x) => isStud(x.title));
  const groups = groupBaskets(studs, guides);
  const ts = notInShopee(studs, sp);
  const [doneSp, doneTs] = await Promise.all([
    blockedIds(logKey(dst), sp.map((c) => c.id)),
    blockedIds(logKey(dst, 'thisshop'), ts.map((c) => c.id)),
  ]);
  const { skus: lineSkus, titles } = onLine(products);
  const shown = new Set(products.filter((p) => p.isDisplay).map((p) => String(p.id)));
  return {
    src, categories: categoryList(products), ready: readiness(dst),
    counts: { total: products.length, onsale: products.filter((p) => p.isDisplay).length, old: products.filter(isOld).length, untagged: needsOldTag(products, cloned).length },
    tests: products.filter(isTest).map((p) => ({ id: p.id, name: p.name })),
    // ตัวที่โคลนแล้วยังอยู่ในรายการ ไว้กดเปิดขาย/ซ่อน
    items: [...sp.map((c) => [c, 'shopee', doneSp]), ...ts.map((c) => [c, 'thisshop', doneTs])]
      .filter(([c, from, done]) => done.has(c.id) || (c.stock > 0 && (from !== 'thisshop' || groups.get(c.id).main.id === c.id))).map(([{ skus, ...c }, from, done]) => {
      const was = done.get(c.id);
      const dup = !was && (sharesSku(skus, lineSkus) || titles.has(titleKey(c.title)));
      return {
        ...c, from, key: `${from}:${c.id}`, n: skus.size, categoryId: guessCategory(c.title),
        cloned: was?.thisshop_spu_id || null, onSale: shown.has(String(was?.thisshop_spu_id || '')),
        problem: dup ? 'LINE มีสินค้านี้แล้ว (ถ้าเป็นของเก่า ให้เติมชื่อของเก่าก่อน)' : null,
      };
    }).sort((a, b) => String(a.title).localeCompare(String(b.title), 'th')),
  };
}

// อ่านตะกร้าต้นทางสด → { model, promo: ราคาที่ขายอยู่ตอนนี้ต่อ SKU, itemSku, notes }
async function readShopee(src, id) {
  const t = await shopToken('shopee', src);
  const auth = { accessToken: t.access_token, shopId: t.shop_id, partner: t };
  const [base] = await shopee.getItemBaseInfo({ ...auth, itemIds: [id] });
  if (!base) throw new Error(`ไม่พบตะกร้านี้ใน Shopee ${src}`);
  if (base.item_status !== 'NORMAL') throw new Error(`ตะกร้านี้ไม่ได้ขายอยู่ใน Shopee ${src}`);
  const models = base.has_model ? await shopee.getModelList({ ...auth, itemId: id }) : null;
  const promo = new Map((base.has_model ? models?.model || [] : [base]).map((x) => [low(base.has_model ? x.model_sku : x.item_sku), x.price_info?.[0]?.current_price]));
  return { model: fromShopee(base, models, src), promo, itemSku: String(base.item_sku || '').trim(), notes: [] };
}
// ตะกร้าหลักของรุ่นที่ id นี้อยู่ + สีที่ร้าน PACE รวมไว้ในตะกร้าเดียวกันแต่ ThisShop ลงแยก (เทียบจากข้อมูลสดของ ThisShop)
async function readThisshop(dst, id, { anyMember = false } = {}) {
  const [all, sp, guides] = await Promise.all([liveBaskets('thisshop', EXTRA[dst]), liveBaskets('shopee', ROUTES[dst]), liveBaskets('shopee', GUIDE)]);
  const row = all.find((x) => x.id === id);
  if (!row) throw new Error('ตะกร้านี้ไม่ได้ขายอยู่ใน ThisShop');
  if (!isStud(row.title)) throw new Error('จาก ThisShop โคลนเฉพาะรองเท้าสตั๊ด');
  const studs = all.filter((x) => isStud(x.title));
  const { main, guide } = groupBaskets(studs, guides).get(id);
  if (main.id !== id && !anyMember) throw new Error('ตะกร้านี้แยกรหัส — โคลนตะกร้ารวมของรุ่นนี้แทน');
  if (!notInShopee([main], sp).length) throw new Error('Shopee มีสินค้านี้แล้ว — โคลนจาก Shopee แทน');
  const token = await thisshop.getToken();
  const read = async (x) => {
    const d = await thisshop.goodsDetails(token, x);
    if (!d?.skuList?.length || String(d.bolDelete) === 'y') throw new Error('ไม่พบตะกร้านี้ใน ThisShop');
    return fromThisshop(d, EXTRA[dst]);
  };
  const models = [await read(main.id)];
  const have = modelCodes(models[0].variants.map((v) => v.sku));
  for (const code of guide ? modelCodes(guide.skus) : []) {
    if (have.has(code)) continue;
    // เอาเฉพาะตะกร้าที่มีรหัสนี้รหัสเดียว — ตะกร้ารวมของรุ่นอื่นห้ามดึงมาปน
    const from = studs.find((x) => { const c = modelCodes(x.skus); return c.size === 1 && c.has(code); });
    if (!from) continue;
    models.push(await read(from.id));
    have.add(code);
  }
  const model = combineModels(models, models.length > 1 ? guide.title : null);
  const notes = models.length > 1 ? [`รวม ${models.length} ตะกร้าของ ThisShop ตามร้าน ${GUIDE}`] : [];
  return { model, promo: new Map(model.variants.map((v) => [low(v.sku), v.sale])), itemSku: '', notes };
}

export async function cloneToLine({ id, dst, from = 'shopee', categoryId, test = false }) {
  need(dst);
  if (from !== 'shopee' && !(from === 'thisshop' && EXTRA[dst])) throw new Error('ไม่รู้จักร้านต้นทาง');
  id = String(id || '');
  if (!/^\d+$/.test(id)) throw new Error('เลขตะกร้าไม่ถูกต้อง');
  if (!/^\d+$/.test(String(categoryId || ''))) throw new Error('ยังไม่ได้เลือกหมวดของ LINE');
  const key = logKey(dst, from);
  if (!test) {
    const b = (await blockedIds(key, [id])).get(id);
    if (b) throw new Error(b.status === 'ok' ? `โคลนไปแล้ว (LINE ${b.thisshop_spu_id})` : 'กำลังโคลนตะกร้านี้อยู่');
  }
  const [{ model, promo, itemSku, notes }, products] = await Promise.all([
    from === 'thisshop' ? readThisshop(dst, id) : readShopee(ROUTES[dst], id), line.listProducts(dst),
  ]);

  const { body, warnings } = toLineProduct(model, { categoryId, itemSku, promo, test });
  warnings.push(...notes);
  // LINE บางครั้งตอบ 404 ทั้งที่สร้างสินค้าแล้ว (เจอ 29 ธ.ค. 2026) → ตัวที่ซ่อนอยู่ รหัสครบตรงกันทุกตัว และเรายังไม่รู้จัก = ตัวนั้น รับเข้าระบบแทนการสร้างซ้ำ
  const orphan = async (list) => {
    if (test) return null;
    const hit = list.filter((p) => isSameProduct(p, body));
    if (!hit.length) return null;
    const known = await clonedIds(dst);
    return hit.find((p) => !known.has(String(p.id))) || null;
  };
  const found = await orphan(products);

  if (!test && !found) {
    const has = onLine(products);
    const hit = model.variants.find((v) => has.skus.has(low(v.sku)));
    if (hit) throw new Error(`LINE มีรหัส ${hit.sku} แล้ว — ไม่โคลนซ้ำ`);
    if (has.titles.has(titleKey(model.title))) throw new Error('LINE มีสินค้าชื่อเดียวกันแล้ว — ไม่โคลนซ้ำ');
  }
  let logId = null;
  if (!test) {
    const { data, error } = await db().from('os_clone_log').insert({ shopee_shop: key, shopee_product_id: id, status: 'pending', title: body.name }).select('id').single();
    if (error) throw new Error(error.message);
    logId = data.id;
  }
  const finish = async (patch) => {
    if (!logId) return;
    const { error } = await db().from('os_clone_log').update(patch).eq('id', logId);
    if (error) warnings.push(`บันทึกประวัติโคลนไม่สำเร็จ: ${error.message}`);
  };
  let made = null;
  let mine = false;   // ตัวที่สร้างในรอบนี้และ LINE ยืนยันเลขแล้วเท่านั้นที่ลบได้เมื่อพลาด
  try {
    if (found) made = found;
    else {
      try { made = await line.createProduct(dst, body); mine = Boolean(made?.id); } catch (e) {
        if (e.status !== 404) throw e;
        for (let i = 0; i < 3 && !made; i += 1) {
          await new Promise((ok) => setTimeout(ok, 2500));
          made = await orphan(await line.listProducts(dst));
        }
        if (!made) throw e;
      }
    }
    if (!made?.id) throw new Error('LINE ไม่คืนเลขสินค้า — เช็คใน MyShop ว่าสร้างไปแล้วหรือยังก่อนลองใหม่');
    await line.setDisplay(dst, made.id, false);
    const got = await line.getProduct(dst, made.id);
    if (!got) warnings.push('อ่านสินค้าที่สร้างกลับมาตรวจไม่ได้');
    else {
      if (got.isDisplay) throw new Error('สั่งซ่อนแล้วแต่ LINE ยังแสดงสินค้าอยู่');
      if ((got.variants || []).length !== body.variants.length) warnings.push(`ตัวเลือกใน LINE ${(got.variants || []).length} ≠ ต้นทาง ${body.variants.length}`);
      if ((got.imageUrls || []).length !== body.imageUrls.length) warnings.push(`รูปใน LINE ${(got.imageUrls || []).length} ≠ ที่ส่ง ${body.imageUrls.length}`);
    }
    await finish({ status: 'ok', thisshop_spu_id: String(made.id), sku_n: body.variants.length });
    return { itemId: String(made.id), name: body.name, models: body.variants.length, images: body.imageUrls.length, discount: body.instantDiscount || 0, warnings };
  } catch (e) {
    // ลบเฉพาะตัวที่เพิ่งสร้างในรอบนี้
    let left = '';
    if (mine) { try { await line.deleteProduct(dst, made.id); } catch { left = ` · ⚠ ลบตัวที่สร้างค้าง (#${made.id}) ไม่ได้ ต้องลบเองใน MyShop`; } }
    const msg = `${e.message || e}${left}`;
    await finish({ status: 'failed', error: msg.slice(0, 500) });
    throw new Error(msg);
  }
}

// เปิดขาย/ซ่อนตัวที่โคลนมา — เปิดขายต้องเติมคลังจาก ST ให้ผ่านก่อน
export async function setOnSale({ itemId, dst, on }) {
  need(dst);
  if (!(await clonedIds(dst)).has(String(itemId || ''))) throw new Error('เปิด/ซ่อนได้เฉพาะตัวที่โคลนมา');
  if (on) {
    const miss = readiness(dst).filter((r) => !r.ok);
    if (miss.length) throw new Error(`ยังเปิดขายไม่ได้ ต้องตั้งใน Netlify ก่อน: ${miss.map((r) => r.label).join(' · ')}`);
    await syncLineListings(dst);   // ต้องอยู่ใน os_listing_skus ก่อน ไม่งั้นออเดอร์ร้านอื่นตัดคลังตัวนี้ไม่ได้
    const r = await syncLineStock(dst, { onlyId: itemId });
    if (r.failed.length || r.left) throw new Error(`เติมคลังไม่ครบ ยังไม่เปิดขาย${r.failed[0] ? `: ${r.failed[0].sku} ${r.failed[0].error}` : ''}`);
  }
  await line.setDisplay(dst, itemId, on);
  await syncLineListings(dst);
  return { itemId: String(itemId), onSale: on };
}

export async function deleteTest({ itemId, dst }) {
  need(dst);
  if (!/^\d+$/.test(String(itemId || ''))) throw new Error('เลขสินค้าไม่ถูกต้อง');
  const p = await line.getProduct(dst, itemId);
  if (!p) throw new Error('ไม่พบสินค้านี้ใน LINE');
  if (!isTest(p)) throw new Error(`ลบได้เฉพาะสินค้า ${TEST_TAG}`);
  await line.deleteProduct(dst, itemId);
  return { deleted: String(itemId) };
}

// ลบตัวที่โคลนมาจากตะกร้าแยกรหัส ทั้งที่มีตะกร้ารวม — เฉพาะตัวที่เราโคลนเอง ยังซ่อน สต็อก 0 และรหัสทุกตัวอยู่ในตะกร้ารวมที่จะโคลนมาแทน (อ่านสดจาก ThisShop)
export async function deleteSplit({ itemId, dst }) {
  need(dst);
  if (!/^\d+$/.test(String(itemId || ''))) throw new Error('เลขสินค้าไม่ถูกต้อง');
  const { data, error } = await db().from('os_clone_log').select('id, shopee_product_id')
    .eq('shopee_shop', logKey(dst, 'thisshop')).eq('thisshop_spu_id', String(itemId)).eq('status', 'ok');
  if (error) throw new Error(error.message);
  if (data?.length !== 1) throw new Error('ไม่ใช่สินค้าที่โคลนจาก ThisShop — ไม่ลบ');
  const [p, { model }] = await Promise.all([line.getProduct(dst, itemId), readThisshop(dst, data[0].shopee_product_id, { anyMember: true })]);
  if (!p) throw new Error('ไม่พบสินค้านี้ใน LINE');
  if (p.isDisplay !== false) throw new Error('สินค้านี้เปิดขายอยู่ — ไม่ลบ');
  if (!p.variants?.length || p.variants.some((v) => Number(v.availableNumber) !== 0)) throw new Error('สินค้านี้มีสต็อกแล้ว — ไม่ลบ');
  const mine = new Set(p.variants.map((v) => low(v.sku || p.code)));
  const full = new Set(model.variants.map((v) => low(v.sku)));   // ข้อมูลสดของตะกร้ารวมที่จะมาแทน
  if (full.size <= mine.size || ![...mine].every((k) => full.has(k))) throw new Error('ไม่มีตะกร้ารวมที่มีรหัสครบ — ไม่ลบ');
  await line.deleteProduct(dst, itemId);
  const { error: e2 } = await db().from('os_clone_log').update({ status: 'failed', error: 'ลบแล้ว: ตะกร้าแยกรหัส ใช้ตะกร้ารวมแทน' }).eq('id', data[0].id);
  return { deleted: String(itemId), from: mine.size, to: full.size, warnings: e2 ? [`ลบแล้วแต่แก้ประวัติไม่สำเร็จ: ${e2.message}`] : [] };
}

// เติม "[ของเก่า]" หน้าชื่อของเดิมที่ซ่อนอยู่ ทีละชุด (กันฟังก์ชันหมดเวลา) — ลองตัวแรกก่อน ถ้าข้อมูลอื่นเปลี่ยนให้หยุดทันที
export async function renameOld({ dst, limit = 40 }) {
  need(dst);
  const [products, cloned] = await Promise.all([line.listProducts(dst), clonedIds(dst)]);
  const todo = needsOldTag(products, cloned);
  const batch = todo.slice(0, Math.min(Math.max(1, Number(limit) || 40), 40));
  if (!batch.length) return { done: 0, left: 0, failed: [] };
  // ต้องส่ง description เดิมไปด้วย — ส่งแค่ชื่อ LINE จะลบแท็กขึ้นบรรทัดในรายละเอียดทิ้ง (เจอ 29 ธ.ค. 2026)
  const rename = (p) => line.updateProduct(dst, p.id, { name: oldName(p.name), ...(p.description ? { description: p.description } : {}) });

  const [first, ...rest] = batch;
  await rename(first);
  const after = await line.getProduct(dst, first.id);
  const view = (p) => ({ code: p?.code, category: p?.category?.id, brand: p?.brand, description: p?.description, images: (p?.imageUrls || []).length, discount: p?.instantDiscount || 0, display: p?.isDisplay,
    variants: (p?.variants || []).map((v) => [v.id, v.sku, v.price, v.weight, v.onHandNumber]).sort((x, y) => x[0] - y[0]) });
  const [was, now] = [view(first), view(after)];
  const diff = Object.keys(was).filter((k) => JSON.stringify(was[k]) !== JSON.stringify(now[k]));
  if (!isOld(after || {}) || diff.length) throw new Error(`เปลี่ยนชื่อ #${first.id} แล้วข้อมูลไม่ตรงที่คาด (${diff.join(', ') || 'ชื่อ'}) — หยุดไว้ก่อน ตัวอื่นยังไม่ถูกแตะ`);

  const failed = [];
  await pool(rest, 5, async (p) => { try { await rename(p); } catch (e) { failed.push({ id: p.id, name: p.name, error: String(e.message || e) }); } });
  const done = batch.length - failed.length;
  return { done, left: todo.length - done, failed };
}
