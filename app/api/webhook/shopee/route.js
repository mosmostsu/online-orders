// Shopee ยิงมาบอกเองเมื่อออเดอร์เปลี่ยนสถานะ (Push Mechanism)
// ตั้ง Callback URL นี้ในคอนโซล: https://<โดเมน>/api/webhook/shopee
//
// พิสูจน์ว่ามาจาก Shopee จริง: HMAC-SHA256 ของ (url + "|" + เนื้อคำขอดิบ) ด้วย partner_key
// เทียบกับที่ส่งมาใน header Authorization
//
// สำคัญ: ต้องตอบ 2xx เสมอ ไม่ว่าจะเกิดอะไรขึ้น
// Shopee ถือว่า response ที่ไม่ใช่ 2xx = ปลายทางใช้ไม่ได้ แล้วจะปิดการส่งให้เรา
import crypto from 'crypto';
import { NextResponse } from 'next/server';
import { getOrderDetails, normalizeOrder } from '@/lib/shopee';
import { upsertOrders } from '@/lib/ingest';
import { autoZeroFromOrders } from '@/lib/autoZero';
import { db } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// รหัสที่เราสนใจ — ออเดอร์เปลี่ยนสถานะ กับ มีเลขพัสดุ
const ORDER_STATUS_PUSH = 3;
const ORDER_TRACKINGNO_PUSH = 4;

// push อาจมาจากแอปไหนก็ได้ที่เราผูกไว้ ลองเทียบกับกุญแจทุกตัวที่มี
function verify(url, rawBody, header, keys) {
  const got = String(header || '').trim();
  return keys.filter(Boolean).some((key) => {
    const expect = crypto.createHmac('sha256', key).update(`${url}|${rawBody}`).digest('hex');
    if (got.length !== expect.length) return false;
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expect));
  });
}

export async function POST(req) {
  const raw = await req.text();

  let ev = {};
  try {
    ev = JSON.parse(raw || '{}');
  } catch {
    return NextResponse.json({ ok: true, note: 'อ่านเนื้อคำขอไม่ได้' });
  }

  // ตอนกด "Verify and Save" ในคอนโซล Shopee จะยิง test push มาก่อนที่แอปจะผูกกับร้าน
  // ตอบ 200 ไปก่อนเพื่อให้ผ่านการตรวจ แล้วค่อยเช็คลายเซ็นตอนทำงานจริง
  const url = new URL(req.url);
  const callbackUrl = `${url.origin}${url.pathname}`;

  const code = ev.code;
  if (code !== ORDER_STATUS_PUSH && code !== ORDER_TRACKINGNO_PUSH) {
    return NextResponse.json({ ok: true, ignored: code ?? 'test' });
  }

  // กุญแจตรวจลายเซ็นมาได้สองที่ — env ของเว็บ และคอลัมน์ partner_key ของแต่ละร้านในฐาน
  // ร้านที่ผูกผ่านหน้าเว็บจะมีกุญแจอยู่ในฐานเท่านั้น ถ้าดูแต่ env จะเทียบไม่ผ่าน
  // แล้ว push ของร้านนั้นจะถูกข้ามทิ้งเงียบๆ ทั้งที่ Shopee ส่งมาถูกต้อง
  const envKeys = Object.keys(process.env)
    .filter((k) => k.startsWith('SHOPEE_') && k.includes('PARTNER_KEY'))
    .map((k) => process.env[k]);
  let dbKeys = [];
  try {
    const { data } = await db().from('os_shop_tokens').select('partner_key').eq('platform', 'shopee');
    dbKeys = (data || []).map((r) => r.partner_key).filter(Boolean);
  } catch { /* ถามฐานไม่ได้ ก็ใช้เท่าที่มีใน env */ }

  const signed = verify(callbackUrl, raw, req.headers.get('authorization'), [...new Set([...envKeys, ...dbKeys])]);
  if (!signed) {
    return NextResponse.json({ ok: true, note: 'ลายเซ็นไม่ตรง — ข้ามไป' });
  }

  const orderSn = ev?.data?.ordersn || ev?.data?.order_sn;
  const shopId = ev.shop_id;
  if (!orderSn || !shopId) return NextResponse.json({ ok: true, ignored: 'ข้อมูลไม่ครบ' });

  try {
    const sb = db();
    const { data: shop } = await sb
      .from('os_shop_tokens')
      .select('*')
      .eq('platform', 'shopee')
      .eq('shop_id', String(shopId))
      .maybeSingle();
    if (!shop) return NextResponse.json({ ok: true, ignored: 'ไม่รู้จักร้านนี้: ' + shopId });

    // ดึงเฉพาะใบที่เปลี่ยน ไม่ต้องกวาดทั้งร้าน
    const orders = await getOrderDetails({
      accessToken: shop.access_token,
      shopId: shop.shop_id,
      orderSns: [String(orderSn)],
      partner: shop,
    });
    if (orders.length) {
      const records = orders.map((o) => normalizeOrder(o, shop.shop));

      // Shopee ไม่ส่งเวลายกเลิกมาใน order detail แต่ตัว push มี timestamp ของเหตุการณ์ติดมาด้วย
      // ซึ่งคือเวลาที่สถานะเปลี่ยนจริง แม่นกว่าการเดาจาก update_time
      const evAt = ev.timestamp ? new Date(ev.timestamp * 1000).toISOString() : null;
      if (evAt) {
        for (const r of records) {
          if (r.order.status === 'cancelled') r.order.cancelled_at = evAt;
          r.order.platform_updated_at = evAt;
        }
      }

      await upsertOrders(records, { watchScans: true });
      // ของหมดแล้วต้องตั้งคลัง 0 ร้านอื่นก่อนมีคนกดซื้อซ้ำ — ทำก่อนแจ้งเตือน
      try { await autoZeroFromOrders(records); } catch (e) { console.error('ตัดคลังอัตโนมัติไม่สำเร็จ:', e.message); }
      const { notifyRisky } = await import('@/app/api/notify/risky/route');
      const { notifyExpress } = await import('@/app/api/notify/express/route');
      try { await notifyRisky(); } catch (e) { console.error('แจ้งยกเลิกไม่สำเร็จ:', e.message); }
      // ออเดอร์ส่งด่วนต้องรู้ตั้งแต่เข้ามา ไม่ใช่ตอนใกล้เลยกำหนดส่ง
      try { await notifyExpress(); } catch (e) { console.error('แจ้งส่งด่วนไม่สำเร็จ:', e.message); }
    }
    return NextResponse.json({ ok: true, order_sn: orderSn });
  } catch (e) {
    // ผิดพลาดฝั่งเราก็ยังตอบ 200 — รอบกวาดจะตามเก็บใบนี้ให้เอง
    console.error('webhook shopee พลาด:', e.message);
    return NextResponse.json({ ok: true, error: String(e.message || e) });
  }
}

// Shopee เรียก GET มาเช็คว่า URL ใช้ได้ไหมตอนตั้งค่า
export async function GET() {
  return NextResponse.json({ ok: true, msg: 'พร้อมรับแจ้งเตือนจาก Shopee' });
}
