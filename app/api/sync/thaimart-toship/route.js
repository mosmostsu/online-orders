// ออเดอร์ Thaimart ที่ "รอจัดส่ง" รวมจำนวนต่อ SKU — ให้ Colab (v14 ขั้น 1) หักออกจาก ST เหมือนแพลตฟอร์มอื่น
//
// ทำไมต้องมี: os_st คือ ST ที่ Colab หักออเดอร์รอส่ง ณ ตอนรันแล้ว ส่วนเว็บหักเฉพาะใบที่สั่งหลังไฟล์
// ถ้า Colab ไม่รู้จักออเดอร์ Thaimart ใบที่สั่งก่อนรันและยังไม่ยิงเข้า Seniorsoft จะไม่มีใครหัก → ขายเกินทุกร้าน
// ดึงออเดอร์สดก่อนตอบ (รอบดึงปกติห่างกันได้ 30 นาที) · ดึงไม่สำเร็จตอบ error ไม่ตอบเลขเก่าเงียบๆ
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { listShops } from '@/lib/tokens';
import { POST as syncOrders } from '@/app/api/sync/thaimart/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req) {
  const url = new URL(req.url);
  if (!process.env.SYNC_SECRET || url.searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  try {
    if (!(await listShops('thaimart')).length) return NextResponse.json({ ok: true, linked: false, orders: 0, qty: {} });

    const synced = await (await syncOrders(new Request(`${url.origin}/api/sync/thaimart`, { method: 'POST' }))).json();
    const bad = synced.ok ? (synced.result || []).find((r) => r.error) : synced;
    if (bad) throw new Error('ดึงออเดอร์ Thaimart ไม่สำเร็จ: ' + bad.error);

    const qty = {};
    let orders = 0;
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db().from('os_orders')
        .select('id, os_order_items(sku, qty)')
        .eq('platform', 'thaimart').eq('status', 'to_ship').order('id').range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const o of data || []) {
        orders += 1;
        for (const it of o.os_order_items || []) {
          const sku = String(it.sku || '').trim();
          if (sku) qty[sku] = (qty[sku] || 0) + (Number(it.qty) || 0);
        }
      }
      if (!data || data.length < 1000) break;
    }
    return NextResponse.json({ ok: true, linked: true, orders, qty });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
