// สรุปรอบเย็น 17:30 — รวมสองเรื่องไว้ในข้อความเดียว
//   1. ใบที่ยกเลิกแล้วของยังอยู่ในกอง และยังไม่มีใครกดว่าเก็บออกแล้ว (ค้างสะสม ไม่ใช่เฉพาะวันนี้)
//   2. ใบที่แพ็คแล้วยังไม่ออกจากร้าน
//
// เดิมแยกเป็นสองรอบ (16:30 กับ 17:00) คนอ่านอันแรกแล้วลืมอันหลัง จึงรวมเป็นครั้งเดียว
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { isNoApiShop } from '@/lib/shopGroups';
import { pushText, dailySummaryMessage, keepNotifyPlatforms, notifyPaused } from '@/lib/line';

export const dynamic = 'force-dynamic';

// สิทธิ์ Thaimart อยู่ได้ 60 วันและต่ออายุเองไม่ได้ — เตือนทุกเย็นตั้งแต่เหลือ 7 วัน จนกว่าจะกดอนุญาตใหม่
async function warnThaimart(sb) {
  const { data } = await sb.from('os_shop_tokens').select('refresh_expires_at').eq('platform', 'thaimart').maybeSingle();
  const left = data?.refresh_expires_at ? (new Date(data.refresh_expires_at) - Date.now()) / 86400000 : null;
  if (left === null || left > 7) return;
  const site = process.env.URL || 'https://order-sync-solid.netlify.app';
  await pushText(`⚠️ การเชื่อมต่อ Thaimart ${left > 0 ? `จะหมดอายุใน ${Math.ceil(left)} วัน` : 'หมดอายุแล้ว ออเดอร์จะไม่เข้า'}\nเปิดแล้วกดอนุญาตใหม่: ${site}/api/auth/thaimart`);
}

export async function GET(req) {
  if (process.env.SYNC_SECRET && new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  const dry = new URL(req.url).searchParams.get('dry') === '1';

  try {
    const sb = db();
    if (!dry) await warnThaimart(sb).catch((e) => console.error('เตือนสิทธิ์ Thaimart ไม่สำเร็จ:', e.message));
    // ดึงมาทุกช่องทาง แล้วค่อยทำสรุปสองฉบับ — Telegram ได้ครบ LINE ได้เฉพาะที่ตั้งไว้
    const [riskyRes, packedRes] = await Promise.all([
      // ยกเลิกหลังกดส่ง ขนส่งยังไม่มารับ และยังไม่มีใครกดว่าเก็บของออกแล้ว
      sb.from('os_orders')
        .select('order_id, platform, shop, is_express, cancelled_at, os_order_items(sku, qty)')
        .eq('status', 'cancelled')
        .is('collected_at', null)
        .is('pulled_at', null)
        .not('rts_at', 'is', null)
        .order('cancelled_at', { ascending: false }),
      sb.from('os_orders')
        .select('order_id, platform, shop, note, rts_at, is_express, carrier, os_order_items(sku, qty)')
        .eq('status', 'packed')
        .order('rts_at', { ascending: true }),
    ]);
    if (riskyRes.error) throw new Error(riskyRes.error.message);
    if (packedRes.error) throw new Error(packedRes.error.message);

    const risky = riskyRes.data || [];
    // MVP/PACE ดึงสถานะวันละครั้ง "แพ็คแล้ว" อาจค้างทั้งที่ขนส่งรับไปแล้ว (ดู isNoApiShop)
    const packed = (packedRes.data || []).filter((o) => !isNoApiShop(o));
    const text = dailySummaryMessage(risky, packed);
    // ฉบับ LINE ตัดเหลือเฉพาะช่องทางที่ตั้งไว้ — ถ้าไม่เหลือใบเลยก็ไม่ต้องส่ง LINE รอบนั้น
    const lineRisky = keepNotifyPlatforms(risky);
    const linePacked = keepNotifyPlatforms(packed);
    const lineText = lineRisky.length || linePacked.length ? dailySummaryMessage(lineRisky, linePacked) : null;

    if (!text) return NextResponse.json({ ok: true, risky: 0, packed: 0, skipped: 'ไม่มีอะไรค้าง' });
    if (dry) {
      return NextResponse.json({
        ok: true, dry: true, paused_until: notifyPaused(),
        risky: risky.length, packed: packed.length,
        line_risky: lineRisky.length, line_packed: linePacked.length,
        text, lineText,
      });
    }

    const sent = await pushText(text, { lineText });
    return NextResponse.json({ ok: true, risky: risky.length, packed: packed.length, sent });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
