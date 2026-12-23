// ดึงออเดอร์ ThisShop — ไม่ต้องผูกร้านก่อน เพราะขอโทเคนใหม่ได้ตลอดด้วย appId+appSecret
import { NextResponse } from 'next/server';
import { fetchOrders, fetchOrderDetails, normalizeOrder } from '@/lib/thisshop';
import { upsertOrders } from '@/lib/ingest';
import { autoZeroFromOrders } from '@/lib/autoZero';
import { db } from '@/lib/supabase';
import { fillThisShopImages, backfillThisShopImages } from '@/lib/thisshopImages';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// ใบที่เพิ่งเข้ามาหรือเปลี่ยนสถานะตั้งแต่รอบก่อน — ใบรอส่งเดิมที่ค้างอยู่ไม่ต้องส่งให้ตัดคลังซ้ำทุกรอบ
// (ไฟล์ ST ใหม่มาที ใบเก่าทั้งกองจะทำให้ได้แจ้ง "ตัด" รหัสที่ ST เป็น 0 อยู่แล้วซ้ำอีกรอบ)
async function changedOnly(sb, records) {
  if (!records.length) return [];
  const { data, error } = await sb.from('os_orders')
    .select('order_id, status')
    .eq('platform', 'thisshop')
    .in('order_id', records.map((r) => r.order.order_id));
  if (error) throw new Error('อ่านสถานะออเดอร์เดิมไม่สำเร็จ: ' + error.message);
  const prev = new Map((data || []).map((o) => [o.order_id, o.status]));
  return records.filter((r) => prev.get(r.order.order_id) !== r.order.status);
}

async function run(req) {
  const url = new URL(req.url);
  const recentDone = Number(url.searchParams.get('done') ?? 30);
  const maxOrders = Number(url.searchParams.get('max') ?? 60);
  const sb = db();
  const started = new Date().toISOString();
  const { data: logRow } = await sb
    .from('os_sync_log')
    .insert({ platform: 'thisshop', shop: 'THISSHOP', started_at: started })
    .select('id').maybeSingle();

  try {
    // เอาเฉพาะรอจัดส่งกับส่งแล้ว — ใบที่ยังไม่จ่ายมีค้างสะสมหลายพันใบ ไม่ใช่งานของเรา
    const orders = await fetchOrders({ recentDone, maxOrders });
    // ใบที่ฐานข้อมูลยังเป็นรอส่ง/กำลังส่ง แต่ ThisShop ไม่ได้ส่งมารอบนี้ = ย้ายกองไปแล้ว (ยกเลิก ฯลฯ) ตามไปอ่านสถานะจริง
    const seen = new Set(orders.map((o) => String(o.orderId)));
    const { data: open, error: openErr } = await sb.from('os_orders')
      .select('order_id')
      .eq('platform', 'thisshop')
      .in('status', ['to_ship', 'shipped'])
      .order('ordered_at', { ascending: true })
      .limit(200);
    if (openErr) throw new Error('อ่านใบค้างไม่สำเร็จ: ' + openErr.message);
    const stale = (open || []).map((o) => o.order_id).filter((id) => !seen.has(String(id))).slice(0, 40);
    if (stale.length) orders.push(...await fetchOrderDetails(stale));
    const records = orders.map((o) => normalizeOrder(o));
    // ต้องเทียบก่อนบันทึก ไม่งั้นทุกใบจะดูเหมือนไม่เปลี่ยน
    const fresh = await changedOnly(sb, records);
    // ThisShop ไม่ส่งรูปมา — ยืมรูป SKU เดียวกันจาก Shopee (ไม่มีค่อย TikTok) รูปหาไม่เจอไม่ทำให้รอบดึงพัง
    try { await fillThisShopImages(sb, records); } catch (e) { console.error('เติมรูป ThisShop ไม่สำเร็จ:', e.message); }
    const { upserted } = await upsertOrders(records);
    try { await backfillThisShopImages(sb); } catch (e) { console.error('เติมรูปใบเก่า ThisShop ไม่สำเร็จ:', e.message); }
    // ตัดคลังร้านอื่น (และ ThisShop เอง) เมื่อออเดอร์ ThisShop ทำให้ของหมด — ThisShop ไม่มี webhook จึงทำในรอบดึงนี้
    // ใบยกเลิก (สถานะ 0) ไม่ได้ดึงเป็นกอง แต่ตามอัปเดตจากใบที่ค้างรอส่งด้านบน
    if (fresh.length) {
      try { await autoZeroFromOrders(fresh); } catch (e) { console.error('ตัดคลังอัตโนมัติไม่สำเร็จ:', e.message); }
    }
    await sb.from('os_sync_log')
      .update({ finished_at: new Date().toISOString(), fetched: orders.length, upserted, ok: true })
      .eq('id', logRow?.id);
    return NextResponse.json({ ok: true, result: [{ shop: 'THISSHOP', fetched: orders.length, upserted }] });
  } catch (e) {
    const msg = String(e.message || e);
    await sb.from('os_sync_log')
      .update({ finished_at: new Date().toISOString(), ok: false, error: msg })
      .eq('id', logRow?.id);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

export async function GET(req) {
  if (process.env.SYNC_SECRET && new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  return run(req);
}
export async function POST(req) { return run(req); }
