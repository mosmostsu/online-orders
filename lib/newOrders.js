// แจ้ง Telegram ทุกออเดอร์ใหม่ของ LINE SHOPPING กับ Thaimart (ผู้ใช้สั่ง 29 ธ.ค. 2026)
// สองร้านนี้ออเดอร์น้อย ไม่มีใครเปิดหน้าหลังร้านเฝ้า · ร้านอื่นคงเดิม แจ้งเฉพาะส่งด่วน (app/api/notify/express)
// เข้า Telegram อย่างเดียว ไม่ส่งกลุ่ม LINE เพราะมีโควตา
//
// เรียกจาก webhook ของสองร้าน และรอบดึงทุก 30 นาที (เผื่อ webhook หลุด)
// กันซ้ำด้วย express_notified_at: ใบส่งด่วนมีตัวแจ้งของมันเอง ที่นี่ดูเฉพาะใบที่ไม่ด่วน จึงใช้ช่องเดียวกันได้ ไม่ต้องเพิ่มคอลัมน์
import { db } from './supabase.js';
import { pushText, newOrderMessage } from './line.js';

export const NEW_ORDER_PLATFORMS = ['line', 'thaimart'];
const START = Date.parse('2026-12-29T17:50:00+07:00');   // ใบก่อนเปิดใช้ไม่แจ้งย้อนหลัง
const MAX_AGE_MS = 3 * 86400000;

export async function notifyNewOrders({ sb = db(), push = pushText, now = Date.now() } = {}) {
  const { data, error } = await sb
    .from('os_orders')
    .select('*, os_order_items(sku, qty, product_name)')
    .in('platform', NEW_ORDER_PLATFORMS)
    // จ่ายแล้วทุกใบที่ยังไม่ยกเลิก — รอบดึงอาจมาเจอตอนร้านกดส่งไปแล้ว
    .in('status', ['to_ship', 'packed', 'shipped'])
    .not('is_express', 'is', true)
    .is('express_notified_at', null)
    .gt('ordered_at', new Date(Math.max(START, now - MAX_AGE_MS)).toISOString())
    .order('ordered_at', { ascending: true })
    .limit(10);
  if (error) throw new Error(error.message);

  let sent = 0;
  for (const o of data || []) {
    // จองก่อนส่ง — webhook ยิงซ้ำหรือชนกับรอบดึง ใครจองได้คนนั้นส่ง
    const { data: claimed, error: e2 } = await sb.from('os_orders')
      .update({ express_notified_at: new Date(now).toISOString() })
      .eq('id', o.id).is('express_notified_at', null).select('id');
    if (e2) throw new Error(e2.message);
    if (!claimed?.length) continue;
    const res = await push(newOrderMessage(o, o.os_order_items), { lineText: null });
    if (!res.ok && !res.skipped) {   // ส่งไม่ออก คืนสิทธิ์ให้รอบหน้าลองใหม่
      await sb.from('os_orders').update({ express_notified_at: null }).eq('id', o.id);
      continue;
    }
    sent++;
  }
  return { sent };
}
