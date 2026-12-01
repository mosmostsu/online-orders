// แจ้ง LINE เรื่องใบที่ยกเลิกทั้งที่ของถูกหยิบมาแพ็คแล้ว
// เรียกจาก webhook ทุกครั้งที่มีออเดอร์เปลี่ยน และจากรอบกวาดเป็นตัวสำรอง
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { pushText, riskyCancelMessage, partialBox } from '@/lib/line';

export const dynamic = 'force-dynamic';

// ออเดอร์อื่นที่อยู่กล่อง/ใบปะหน้าเดียวกัน (TikTok รวมหลายออเดอร์ของลูกค้าคนเดียวไว้พัสดุเดียว)
// จับคู่ด้วย package id (ใบที่ยกเลิกบางใบเลขพัสดุหายแต่ package id ยังอยู่) หรือเลขพัสดุ
// ออเดอร์ในกล่องเดียวกันกดส่งพร้อมกัน rts_at เท่ากันเป๊ะ → ถามตาม rts_at (มี index) แล้วคัดในนี้
//   ห้ามกรองด้วย raw->packages ในฐานข้อมูลตรงๆ: ไม่มี index ต้องไล่ทั้งตาราง ถามแล้ว timeout (500)
// หาไม่เจอ/ถามพลาด = ส่งแจ้งเตือนแบบเดิม ไม่ให้เรื่องกล่องทำให้แจ้งเตือนหลักล่ม
async function boxMates(sb, o) {
  const pkg = o.raw?.packages?.[0]?.id;
  const trk = o.tracking_no;
  if ((!pkg && !trk) || !o.rts_at) return [];
  try {
    const { data, error } = await sb.from('os_orders')
      .select('order_id, status, tracking_no, pkg_id:raw->packages->0->>id, os_order_items(sku, qty)')
      .eq('platform', o.platform).eq('shop', o.shop).eq('rts_at', o.rts_at).neq('order_id', o.order_id)
      .limit(1000);
    if (error) return [];
    return (data || []).filter((m) => (pkg && m.pkg_id === String(pkg)) || (trk && m.tracking_no === trk));
  } catch {
    return [];
  }
}

// ใช้ร่วมกับ webhook ได้โดยตรง ไม่ต้องยิง HTTP ซ้ำ
export async function notifyRisky() {
  const sb = db();
  // ดึงมาทุกช่องทาง — Telegram ได้ครบทุกใบ ส่วน LINE ค่อยคัดตอนส่ง
  const { data, error } = await sb
    .from('os_orders')
    .select('*, os_order_items(sku, qty)')
    .eq('status', 'cancelled')
    .is('collected_at', null)
    .is('notified_at', null)
    .not('rts_at', 'is', null)
    .order('cancelled_at', { ascending: false })
    .limit(10);
  if (error) throw new Error(error.message);
  if (!data?.length) return { sent: 0 };

  const sent = [];
  for (const o of data) {
    // จองสิทธิ์ส่งก่อนค่อยส่งจริง — push อาจมาพร้อมกันหลายใบ แล้วเครื่องหลายตัวรับพร้อมกัน
    // ถ้าไปส่งก่อนแล้วค่อยบันทึก อีกเครื่องจะเห็นใบเดียวกันแล้วส่งซ้ำ
    // ตรงนี้ใครอัปเดตได้ก่อนคนนั้นได้สิทธิ์ ที่เหลือจะไม่ได้แถวกลับมาแล้วข้ามไป
    const { data: claimed } = await sb
      .from('os_orders')
      .update({ notified_at: new Date().toISOString() })
      .eq('id', o.id)
      .is('notified_at', null)
      .select('id');
    if (!claimed?.length) continue;

    // ยกเลิกบางออเดอร์ในกล่องรวม (ยังมีใบที่ต้องส่งเหลือในกล่อง) → เข้า LINE ด้วยทุกช่องทาง
    // ปกติ LINE ได้แค่ช่องทางใน NOTIFY_PLATFORMS (ค่าเริ่มต้น Shopee) แต่เคสนี้คนแพ็คต้องแกะกล่อง ห้ามพลาด
    const mates = await boxMates(sb, o);
    const res = await pushText(riskyCancelMessage(o, o.os_order_items, mates), partialBox(mates) ? {} : { platform: o.platform });
    // ส่งไม่ผ่าน (เช่นโควต้าเดือนนั้นเต็ม) ให้คืนสถานะกลับ จะได้ลองใหม่รอบหน้า
    // ไม่งั้นใบนั้นจะถูกทำเครื่องหมายว่าแจ้งแล้วทั้งที่ไม่มีใครได้รับ
    if (!res.ok && !res.skipped) {
      await sb.from('os_orders').update({ notified_at: null }).eq('id', o.id);
      continue;
    }
    sent.push({ order_id: o.order_id, skipped: res.skipped || false });
  }
  return { sent: sent.length, orders: sent };
}

export async function GET(req) {
  if (process.env.SYNC_SECRET && new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await notifyRisky()) });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
