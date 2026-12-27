// LINE MyShop: ดึงรายการสินค้าทั้งร้าน → os_listings แล้วตั้งคลังตาม ST และราคาตาม DC — ทุกชั่วโมง (netlify/functions/sync-myshop.mjs)
//
// สวิตช์: MYSHOP_STOCK=on / MYSHOP_PRICE=on ถึงจะเขียนลงร้าน · ไม่ตั้ง = คิดอย่างเดียว บอกว่าจะเปลี่ยนกี่ตัว
//   ?shop=REAL ร้านเดียว · ?dry=1 บังคับลอง · ?force=1 ยอมให้คลังเปลี่ยนเกินครึ่งร้าน (ใช้รอบแรกหลังร้านทิ้งไว้นาน)
//
// กันพลาดชุดเดียวกับ Thaimart: ST เก่าเกิน 48 ชม. ไม่ทำ · เปลี่ยนเกินครึ่งร้านไม่ทำ · SKU ไม่มีใน ST คงเดิม (แต่รายงานว่ายังโชว์ว่ามีของกี่ตัว)
// เทียบกับเลขสดจากร้านทุกครั้ง ไม่ใช้เลขที่จำไว้
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { MYSHOP_SHOPS, keyOf, stockLive, listProducts, setAvailable, updatePrices } from '@/lib/myshop';
import { normalizeListing, priceFor, isPriceHeld } from '@/lib/myshopRules';
import { saveListings, storedListings, removeListings } from '@/lib/listings';
import { stockWant } from '@/lib/stockWant';
import { loadPrices } from '@/lib/dcPrices';
import { pool } from '@/lib/cloneCommon';
import { pushTelegram } from '@/lib/telegram';
import { notifyPaused } from '@/lib/line';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TIME_BUDGET_MS = 17000;
const MAX_ST_AGE_H = 48;
const MAX_CHANGE_RATIO = 0.5;

const skuOf = (v) => String(v.sku || '').trim();

async function syncStock(shop, products, { dry, force, t0 }) {
  const rows = products.flatMap((p) => (p.variants || []).filter(skuOf)
    .map((v) => ({ sku: skuOf(v), inventoryId: v.inventoryId, have: Number(v.availableNumber) || 0 })));
  const { qty, stFileAt } = await stockWant(db(), [...new Set(rows.map((r) => r.sku))]);
  const ageH = (Date.now() - new Date(stFileAt).getTime()) / 3600000;
  if (!(ageH <= MAX_ST_AGE_H)) throw new Error(`ไฟล์ ST เก่า ${Math.round(ageH)} ชม. (เกิน ${MAX_ST_AGE_H}) — ไม่อัปเดต`);

  const known = rows.filter((r) => qty[r.sku] !== null && qty[r.sku] !== undefined);
  const unknown = rows.filter((r) => !known.includes(r));
  const todo = known.filter((r) => r.have !== qty[r.sku]);
  const base = {
    skus: rows.length, changed: todo.length, st_file_at: stFileAt,
    not_in_st: unknown.length, not_in_st_showing_stock: unknown.filter((r) => r.have > 0).map((r) => r.sku).slice(0, 50),
  };
  if (dry) return { ...base, dry: true, sample: todo.slice(0, 20).map((r) => [r.sku, r.have, qty[r.sku]]) };
  if (!force && todo.length > rows.length * MAX_CHANGE_RATIO) {
    throw new Error(`จะเปลี่ยน ${todo.length} จาก ${rows.length} ตัวเลือก เยอะผิดปกติ — ไม่อัปเดต ตรวจก่อน แล้วเรียกด้วย ?force=1`);
  }
  // ของที่ต้องลดลงก่อน — รอบนี้หมดเวลาก่อนก็ยังกันขายเกินไว้ได้
  todo.sort((a, b) => (qty[a.sku] - a.have) - (qty[b.sku] - b.have));
  let updated = 0, left = 0;
  const failed = [];
  await pool(todo, 5, async (r) => {
    if (Date.now() - t0 > TIME_BUDGET_MS) { left += 1; return; }
    try { await setAvailable(shop, r.inventoryId, qty[r.sku]); updated += 1; }
    catch (e) { failed.push({ sku: r.sku, error: String(e.message || e).slice(0, 200) }); }
  });
  return { ...base, updated, left, failed };
}

async function syncPrice(shop, products, { dry, pct, t0 }) {
  const { prices, fileAt } = await loadPrices();
  const todo = [];
  let held = 0, noLabel = 0;
  for (const p of products) {
    if (isPriceHeld(`${p.brand || ''} ${p.name || ''}`)) { held += 1; continue; }
    const vs = p.variants || [];
    const labels = vs.map((v) => prices.get(skuOf(v))?.full);
    if (!vs.length || labels.some((x) => !(x > 0))) { noLabel += 1; continue; }
    const want = priceFor(labels, pct);
    if (vs.every((v, i) => Number(v.price) === want.prices[i]) && (Number(p.instantDiscount) || 0) === want.instantDiscount) continue;
    todo.push({ id: p.id, name: p.name, from: [vs[0].price, p.instantDiscount || 0], to: [want.prices[0], want.instantDiscount],
      body: { instantDiscount: want.instantDiscount, variants: vs.map((v, i) => ({ id: v.id, price: want.prices[i] })) } });
  }
  const base = { dc_file_at: fileAt, pct, changed: todo.length, held, no_label: noLabel };
  if (dry) return { ...base, dry: true, sample: todo.slice(0, 20).map(({ body, ...x }) => x) };
  let updated = 0, left = 0;
  const failed = [];
  await pool(todo, 4, async (x) => {
    if (Date.now() - t0 > TIME_BUDGET_MS) { left += 1; return; }
    try { await updatePrices(shop, x.id, x.body); updated += 1; }
    catch (e) { failed.push({ id: x.id, name: x.name, error: String(e.message || e).slice(0, 200) }); }   // ติดโปรอยู่ = MyShop ไม่ให้แก้ราคา
  });
  return { ...base, updated, left, failed };
}

async function run(req) {
  const t0 = Date.now();
  const q = new URL(req.url).searchParams;
  const only = q.get('shop');
  const dry = q.get('dry') === '1';
  const shops = MYSHOP_SHOPS.filter((s) => keyOf(s) && (!only || s === only));
  if (!shops.length) return NextResponse.json({ ok: true, skipped: 'ยังไม่ได้ตั้งคีย์ MYSHOP_KEY_REAL / MYSHOP_KEY_SOLID' });

  const pct = Number(process.env.MYSHOP_DISCOUNT_PCT) || 0;
  const result = [];
  for (const shop of shops) {
    const r = { shop };
    result.push(r);
    try {
      const products = await listProducts(shop);
      r.products = products.length;
      r.showing = products.filter((p) => p.isDisplay).length;
      for (let i = 0; i < products.length; i += 100) await saveListings(products.slice(i, i + 100).map((p) => normalizeListing(p, shop)));
      const alive = new Set(products.map((p) => String(p.id)));
      r.removed = await removeListings('myshop', shop, (await storedListings('myshop', shop)).map((x) => x.product_id).filter((id) => !alive.has(id)));
      const part = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e.message || e) }; } };
      r.stock = await part(() => syncStock(shop, products, { dry: dry || !stockLive(shop), force: q.get('force') === '1', t0 }));
      r.price = await part(() => syncPrice(shop, products, { dry: dry || process.env.MYSHOP_PRICE !== 'on', pct, t0 }));
    } catch (e) {
      r.error = String(e.message || e);
    }
    const bad = r.error || r.stock?.error || r.price?.error;
    const fails = [...(r.stock?.failed || []), ...(r.price?.failed || [])];
    if (dry || notifyPaused() || !(bad || fails.length || r.stock?.updated || r.price?.updated)) continue;
    await pushTelegram([
      `${bad || fails.length ? '⚠️' : '✅'} LINE MyShop ${shop}`,
      ...(bad ? [`ไม่สำเร็จ: ${String(bad).slice(0, 300)}`] : []),
      ...(r.stock?.updated ? [`คลัง ${r.stock.updated} SKU${r.stock.left ? ` (เหลืออีก ${r.stock.left} รอบหน้า)` : ''}`] : []),
      ...(r.price?.updated ? [`ราคา ${r.price.updated} ตะกร้า`] : []),
      ...fails.slice(0, 5).map((x) => `${x.sku || x.name} — ${x.error.slice(0, 120)}`),
    ].join('\n'), { chatId: process.env.MVP_TELEGRAM_CHAT_ID });
  }
  return NextResponse.json({ ok: result.every((r) => !r.error), result });
}

export async function GET(req) {
  // เขียนลงร้านจริงได้ — ไม่ตั้ง SYNC_SECRET = ไม่ให้ใช้เลย
  if (!process.env.SYNC_SECRET || new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  return run(req);
}
