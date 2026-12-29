// LINE SHOPPING ยิงมาบอกเมื่อออเดอร์เปลี่ยนสถานะ (คนละตัวกับ LINE Messaging ที่ใช้แจ้งเตือน)
// ตั้งที่ MyShop → Shop settings → OPEN API: https://order-sync-solid.netlify.app/api/webhook/line?shop=REAL
// token ที่ได้จากหน้านั้นใส่ Netlify ชื่อ LINE_SHOPPING_WEBHOOK_<ร้าน>
//
// ลายเซ็นไม่ตรง = ไม่ทำอะไร · ก้อนที่ส่งมาไม่มีเวลาสั่ง/จ่าย จึงหยิบแค่เลขออเดอร์แล้วถามใบเต็มจาก API
// ต้องตอบ 200 ใน 5 วินาที ไม่งั้นยิงซ้ำ (9 ครั้ง) — ยิงซ้ำได้ปลอดภัย · พลาดหมดยังมีรอบดึงทุก 30 นาที
import { NextResponse } from 'next/server';
import { validSignature } from '@/lib/lineOrder';
import { lineReady } from '@/lib/lineShop';
import { fetchRecords } from '@/lib/lineSync';
import { upsertOrders } from '@/lib/ingest';
import { autoZeroFromOrders } from '@/lib/autoZero';
import { notifyNewOrders } from '@/lib/newOrders';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req) {
  const raw = await req.text();
  const shop = String(new URL(req.url).searchParams.get('shop') || '').toUpperCase();
  if (!lineReady(shop)) return NextResponse.json({ ok: false, error: 'ไม่รู้จักร้านนี้' }, { status: 404 });
  if (!validSignature(raw, req.headers.get('x-myshop-signature'), (process.env[`LINE_SHOPPING_WEBHOOK_${shop}`] || '').trim())) {
    return NextResponse.json({ ok: false, error: 'ลายเซ็นไม่ถูกต้อง' }, { status: 401 });
  }
  let ev = null;
  try { ev = JSON.parse(raw); } catch { /* ไม่ใช่ JSON */ }
  const orderNo = String(ev?.orderNumber || '');
  if (!/^ORDER/.test(String(ev?.event?.name || '')) || !/^[A-Za-z0-9_-]{4,64}$/.test(orderNo)) {
    return NextResponse.json({ ok: true, ignored: 'ไม่ใช่เรื่องออเดอร์' });
  }
  try {
    let records;
    try { records = await fetchRecords(shop, [orderNo]); } catch (e) {
      if ([400, 404].includes(e.status)) return NextResponse.json({ ok: true, ignored: 'ไม่พบออเดอร์นี้ในร้าน' });
      throw e;
    }
    await upsertOrders(records, { watchScans: true });
    // ของหมดแล้วต้องตั้งคลัง 0 ร้านอื่นก่อนมีคนกดซื้อซ้ำ — ทำก่อนแจ้งเตือน
    try { await autoZeroFromOrders(records); } catch (e) { console.error('ตัดคลังอัตโนมัติไม่สำเร็จ:', e.message); }
    const { notifyRisky } = await import('@/app/api/notify/risky/route');
    const { notifyExpress } = await import('@/app/api/notify/express/route');
    // พร้อมกัน — ต้องตอบกลับภายใน 5 วินาที
    await Promise.all([
      notifyRisky().catch((e) => console.error('แจ้งยกเลิกไม่สำเร็จ:', e.message)),
      notifyExpress().catch((e) => console.error('แจ้งส่งด่วนไม่สำเร็จ:', e.message)),
      notifyNewOrders().catch((e) => console.error('แจ้งออเดอร์ใหม่ไม่สำเร็จ:', e.message)),
    ]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('webhook line พลาด:', e.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, msg: 'พร้อมรับแจ้งเตือนจาก LINE SHOPPING' });
}
