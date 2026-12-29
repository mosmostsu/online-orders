// Thaimart ยิงมาบอกเมื่อมีออเดอร์ใหม่ (จ่ายเงินแล้ว) หรือสถานะเปลี่ยน
// Webhook URL ที่ลงไว้ใน Seller Center: https://order-sync-solid.netlify.app/api/webhook/thaimart
//
// ⚠ เอกสารไม่มีลายเซ็นให้ตรวจ ใครก็ปลอมยิงมาได้ → ไม่เชื่อข้อมูลในก้อนเลย
//   หยิบแค่เลขออเดอร์ แล้วไปถามใบจริงจาก API ด้วยโทเคนของร้าน (เลขปลอม/ของร้านอื่น = หาไม่เจอ ไม่บันทึกอะไร)
// ต้องตอบ 2xx ใน 5 วินาที ไม่งั้นยิงซ้ำ (สูงสุด 8 ครั้งใน 24 ชม.) — ยิงซ้ำได้ปลอดภัย ทุกขั้นกันซ้ำไว้แล้ว
//   จึงตอบ 500 เมื่อดึง/บันทึกพลาด ให้เขายิงใหม่ · พลาดหมดก็ยังมีรอบดึงทุก 30 นาที
import { NextResponse } from 'next/server';
import { fetchOrder, normalizeOrder } from '@/lib/thaimart';
import { listShops, usableToken } from '@/lib/tokens';
import { upsertOrders } from '@/lib/ingest';
import { autoZeroFromOrders } from '@/lib/autoZero';
import { notifyNewOrders } from '@/lib/newOrders';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req) {
  const ev = await req.json().catch(() => null);
  const orderId = String(ev?.data?.id || '');
  if (!/^order\./.test(String(ev?.type || '')) || !/^[A-Za-z0-9_-]{8,64}$/.test(orderId)) {
    return NextResponse.json({ ok: true, ignored: 'ไม่ใช่เรื่องออเดอร์' });
  }

  try {
    const row = (await listShops('thaimart')).find((r) => !ev.shopId || !r.shop_id || r.shop_id === String(ev.shopId));
    if (!row) return NextResponse.json({ ok: true, ignored: 'ยังไม่ได้ผูกร้านนี้' });

    const tok = await usableToken(row);
    let order;
    try {
      order = await fetchOrder({ accessToken: tok.access_token, orderId });
    } catch (e) {
      if ([400, 403, 404].includes(e.status)) return NextResponse.json({ ok: true, ignored: 'ไม่พบออเดอร์นี้ในร้าน' });
      throw e;
    }
    if (!order) return NextResponse.json({ ok: true, ignored: 'ไม่พบออเดอร์นี้ในร้าน' });

    const records = [normalizeOrder(order, row.shop)];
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
    console.error('webhook thaimart พลาด:', e.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ ok: true, msg: 'พร้อมรับแจ้งเตือนจาก Thaimart' });
}
