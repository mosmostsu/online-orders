// อัปเดตคลัง LINE SHOPPING จาก ST — Colab เป็นคนเรียก (Step 9) เท่านั้น ไม่มีรอบอัตโนมัติ (ผู้ใช้สั่ง 29 ธ.ค. 2026)
// ระหว่างรอบ ออเดอร์ที่ทำให้ของหมดยังตัดเป็น 0 เองผ่าน lib/autoZero.js เหมือนร้านอื่น
//
// สวิตช์: LINE_STOCK=on ถึงจะเขียนจริง · ไม่ตั้ง = ลองคิดอย่างเดียว
//   ?quiet=1 ไม่แจ้ง Telegram (Colab แจ้งเอง) · ?dry=1 บังคับลอง · ?force=1 ยอมให้ตั้งเป็น 0 เกินครึ่งร้าน
// ของเก่าที่ซ่อนไว้และตัวทดสอบไม่ถูกแตะ (lib/lineSync.js managed)
import { NextResponse } from 'next/server';
import { lineShops, syncLineStock, stockLive } from '@/lib/lineSync';
import { pushTelegram } from '@/lib/telegram';
import { notifyPaused } from '@/lib/line';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req) {
  const p = new URL(req.url).searchParams;
  // เขียนคลังร้านจริง — ไม่ตั้ง SYNC_SECRET = ไม่ให้ใช้เลย
  if (!process.env.SYNC_SECRET || p.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  const dry = p.get('dry') === '1' || !stockLive();
  const quiet = p.get('quiet') === '1';
  const shops = lineShops();
  if (!shops.length) return NextResponse.json({ ok: true, linked: false, dry, result: [] });

  const result = [];
  for (const { shop } of shops) {
    let r;
    try { r = await syncLineStock(shop, { dry, force: p.get('force') === '1' }); } catch (e) { r = { shop, error: String(e.message || e) }; }
    result.push(r);
    if (dry || quiet || notifyPaused() || !(r.error || r.updated || r.failed?.length)) continue;
    const lines = [`${r.error || r.failed?.length ? '⚠️' : '✅'} คลัง LINE SHOPPING ${shop}`];
    if (r.error) lines.push(`ไม่สำเร็จ: ${r.error.slice(0, 300)}`);
    if (r.updated) lines.push(`อัปเดต ${r.updated} SKU`, ...r.changes.slice(0, 10).map(([sku, a, b]) => `${sku}  ${a} → ${b}`));
    if (r.left) lines.push(`เหลืออีก ${r.left} SKU ทำต่อรอบหน้า`);
    if (r.failed?.length) lines.push(`ไม่ผ่าน ${r.failed.length} SKU:`, ...r.failed.slice(0, 5).map((x) => `${x.sku} — ${x.error.slice(0, 120)}`));
    await pushTelegram(lines.join('\n'), { chatId: process.env.MVP_TELEGRAM_CHAT_ID });
  }
  return NextResponse.json({ ok: result.every((r) => !r.error), linked: true, dry, result });
}
