// อัปเดตคลัง Thaimart จาก ST ผ่าน API ทางการ — แทนการกดส่วนขยาย Chrome (ราคายังต้องใช้ส่วนขยาย API ไม่มีสิทธิ์แก้)
// Colab เป็นคนเรียก (Step 8) เท่านั้น ไม่มีรอบอัตโนมัติ (ผู้ใช้สั่ง 29 ธ.ค. 2026) — ระหว่างรอบ ของหมดยังตัดเป็น 0 เองผ่าน lib/autoZero.js
//
// สวิตช์: THAIMART_STOCK=on ถึงจะเขียนจริง · ไม่ตั้ง = ลองคิดอย่างเดียว ไม่เขียน ไม่แจ้ง
//   ?quiet=1 ไม่แจ้ง Telegram แต่คืนรายการเต็มใน changes (Colab v14 เรียกแล้วไปแจ้งเอง)
//   ?dry=1 บังคับลอง · ?full=1 ส่งทุกตัวแม้ตรงกับที่จำไว้ · ?force=1 ยอมให้เปลี่ยนเกินครึ่ง
//
// จำนวน "เดิม" ใช้ os_listing_skus.stock (ที่เราส่ง/ส่วนขยายอ่านล่าสุด) ไม่ถามสดทั้งร้าน เพราะ API ต้องขอทีละตะกร้า
// ตะกร้าใหม่บน Thaimart จะยังไม่อยู่ในนี้จนกว่าส่วนขยายจะส่งรายการสินค้ามา (/api/thaimart/listings)
// กันพลาดชุดเดียวกับส่วนขยาย: ST เก่าเกิน 48 ชม. ไม่ทำ · เปลี่ยนเกินครึ่งร้านไม่ทำ · SKU ไม่มีใน ST คงเดิม
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { pushStockRows } from '@/lib/thaimart';
import { stockWant } from '@/lib/stockWant';
import { listShops, usableToken } from '@/lib/tokens';
import { pushTelegram } from '@/lib/telegram';
import { notifyPaused } from '@/lib/line';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_ST_AGE_H = 48;
const MAX_CHANGE_RATIO = 0.5;

async function listingRows(sb, shop) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('os_listing_skus')
      .select('product_id, sku_id, seller_sku, stock')
      .eq('platform', 'thaimart').eq('shop', shop).order('sku_id').range(from, from + 999);
    if (error) throw new Error('อ่านตะกร้าไม่สำเร็จ: ' + error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out.filter((r) => String(r.seller_sku || '').trim());
}

async function syncShop(sb, row, { dry, full, force, quiet }) {
  const rows = await listingRows(sb, row.shop);
  if (!rows.length) throw new Error('ยังไม่มีรายการสินค้า Thaimart — กดส่วนขยาย 1 ครั้งก่อน');
  const { qty, stFileAt } = await stockWant(sb, [...new Set(rows.map((r) => r.seller_sku.trim()))]);
  const ageH = (Date.now() - new Date(stFileAt).getTime()) / 3600000;
  if (!(ageH <= MAX_ST_AGE_H)) throw new Error(`ไฟล์ ST เก่า ${Math.round(ageH)} ชม. (เกิน ${MAX_ST_AGE_H}) — ไม่อัปเดต`);

  const known = rows.map((r) => ({ ...r, want: qty[r.seller_sku.trim()] })).filter((r) => r.want !== null && r.want !== undefined);
  const changes = known.filter((r) => r.stock === null || Number(r.stock) !== r.want);
  const base = { shop: row.shop, total: rows.length, not_in_st: rows.length - known.length, changed: changes.length, st_file_at: stFileAt };
  if (dry) return { ...base, dry: true, sample: changes.slice(0, 20).map((r) => [r.seller_sku, r.stock, r.want]) };
  if (!force && changes.length > rows.length * MAX_CHANGE_RATIO) {
    throw new Error(`จะเปลี่ยน ${changes.length} จาก ${rows.length} ตัวเลือก เยอะผิดปกติ — ไม่อัปเดต ตรวจไฟล์ ST ก่อน`);
  }
  const todo = full ? known : changes;
  if (!todo.length) return base;

  const tok = await usableToken(row);
  const res = await pushStockRows({
    accessToken: tok.access_token,
    rows: todo.map((r) => ({ productId: r.product_id, variantId: r.sku_id, qty: r.want })),
  });
  const errOf = new Map(res.map((r) => [r.variantId, r.error]));
  const okRows = todo.filter((r) => errOf.get(String(r.sku_id)) === null);
  const failed = todo.filter((r) => errOf.get(String(r.sku_id)) !== null)
    .map((r) => ({ sku: r.seller_sku, error: errOf.get(String(r.sku_id)) || 'ไม่ได้ผลตอบกลับ' }));

  // จำตัวเลขที่ลงไปแล้ว รวบตามจำนวนเพื่อลดคำสั่ง
  const byQty = new Map();
  for (const r of okRows) {
    if (Number(r.stock) === r.want && r.stock !== null) continue;
    if (!byQty.has(r.want)) byQty.set(r.want, []);
    byQty.get(r.want).push(r.sku_id);
  }
  const jobs = [...byQty].flatMap(([q, ids]) => {
    const parts = [];
    for (let i = 0; i < ids.length; i += 100) parts.push([q, ids.slice(i, i + 100)]);
    return parts;
  });
  for (let i = 0; i < jobs.length; i += 10) {
    await Promise.all(jobs.slice(i, i + 10).map(async ([q, ids]) => {
      const { error } = await sb.from('os_listing_skus').update({ stock: q })
        .eq('platform', 'thaimart').eq('shop', row.shop).in('sku_id', ids);
      if (error) console.error('จำคลัง Thaimart ไม่สำเร็จ:', error.message);   // รอบหน้าส่งซ้ำ ไม่เสียหาย
    }));
  }
  return {
    ...base, updated: okRows.length, failed,
    ...(quiet ? { changes: okRows.map((r) => [r.seller_sku, r.stock, r.want]) } : {}),
    preview: okRows.slice(0, 10).map((r) => `${r.seller_sku}  ${r.stock ?? '-'} → ${r.want}`),
  };
}

async function run(req) {
  const p = new URL(req.url).searchParams;
  const dry = p.get('dry') === '1' || process.env.THAIMART_STOCK !== 'on';
  const quiet = p.get('quiet') === '1';
  const sb = db();
  const shops = await listShops('thaimart');
  if (!shops.length) return NextResponse.json({ ok: false, error: 'ยังไม่ได้ผูกร้าน Thaimart — เปิด /api/auth/thaimart ก่อน' }, { status: 400 });

  const result = [];
  for (const row of shops) {
    let r;
    try {
      r = await syncShop(sb, row, { dry, full: p.get('full') === '1', force: p.get('force') === '1', quiet });
    } catch (e) {
      r = { shop: row.shop, error: String(e.message || e) };
    }
    result.push(r);
    if (dry || quiet || notifyPaused() || !(r.error || r.updated || r.failed?.length)) continue;
    const lines = [`${r.error || r.failed?.length ? '⚠️' : '✅'} คลัง Thaimart ${row.shop} (API)`];
    if (r.error) lines.push(`ไม่สำเร็จ: ${r.error.slice(0, 300)}`);
    if (r.updated) lines.push(`อัปเดต ${r.updated} SKU`, ...r.preview);
    if (r.failed?.length) lines.push(`ไม่ผ่าน ${r.failed.length} SKU:`, ...r.failed.slice(0, 5).map((x) => `${x.sku} — ${x.error.slice(0, 120)}`));
    await pushTelegram(lines.join('\n'), { chatId: process.env.MVP_TELEGRAM_CHAT_ID });
  }
  return NextResponse.json({ ok: result.every((r) => !r.error), dry, result });
}

export async function GET(req) {
  // เขียนคลังร้านจริง — ไม่ตั้ง SYNC_SECRET = ไม่ให้ใช้เลย
  if (!process.env.SYNC_SECRET || new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  return run(req);
}
