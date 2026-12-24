// โหลดออเดอร์ของรอบจัดส่งทั้งวัน — ใช้ร่วมกัน: หน้า /round และ /scan (ยิงเทียบรอบ)
import { db } from './supabase';
import { dayRange, shipAt, normSku } from './rounds';
import { r02FromRow } from './r02';

// ขอทีละ 1,000 แถว (เพดานต่อคำขอของ Supabase) จนหมด
async function allPages(query) {
  const all = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await query().range(i, i + 999);
    if (error) throw new Error(error.message);
    all.push(...(data || []));
    if (!data || data.length < 1000) return all;
  }
}

// หมายเหตุ: ดึงเฉพาะช่องข้อความจากก้อนดิบ (raw) ไม่ดึงทั้งก้อน — ชื่อช่องต่างกันตามแพลตฟอร์ม ดู REMARK_KEYS ใน lib/rounds.js
const RAW_REMARKS = 'buyer_message,seller_note,message_to_seller,note,remarks,remark,buyerRemark,buyerMessage'
  .split(',').map((k) => `rm_${k}:raw->>${k}`).join(', ');
// tracking_no + pkg_id: ไว้นับกล่อง — TikTok รวมหลายออเดอร์ไว้ใบปะหน้าเดียว (boxKey ใน lib/rounds.js)
const ORDER_COLS = `id, order_id, platform, shop, status, buyer, carrier, tracking_no, pkg_id:raw->packages->0->>id, buyer_uid:raw->>user_id, rts_at, cancelled_at, note, ${RAW_REMARKS}, os_order_items(sku, product_name, variant, qty, image_url)`;

// ออเดอร์ที่ปริ้นใบปะหน้า/กดส่งในวันนั้น — เวลาที่ใช้คือ shipAt (lib/rounds.js)
// ดึงจากสองทาง แล้วกรองด้วย ship_at อีกที:
//   1. rts_at ตกในวันนั้น (TikTok ทั้งหมด + Shopee/Lazada ที่ rts_at ยังถูก)
//   2. กลายเป็น "แพ็คแล้ว" ในวันนั้น (os_order_events) — Shopee/Lazada ที่ rts_at ถูกเขียนทับไปวันอื่น
export async function loadDay(day) {
  const { from, to } = dayRange(day);
  const sb = db();
  const chunks = (arr, n) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));
  // สองคำขอแรกไม่ขึ้นต่อกัน ยิงพร้อมกัน — กดเปลี่ยนวัน/รีเฟรชจะได้ไม่รอทีละคำขอ
  const [byRts, packedToday] = await Promise.all([
    allPages(() => sb.from('os_orders').select(ORDER_COLS).gte('rts_at', from).lt('rts_at', to).order('id')),
    allPages(() => sb.from('os_order_events').select('order_ref').eq('to_status', 'packed').gte('at', from).lt('at', to).order('id')),
  ]);
  const byId = new Map(byRts.map((o) => [o.id, o]));
  const more = [...new Set(packedToday.map((e) => e.order_ref))].filter((id) => !byId.has(id));
  for (const res of await Promise.all(chunks(more, 200).map((ids) => sb.from('os_orders').select(ORDER_COLS).in('id', ids)))) {
    if (res.error) throw new Error(res.error.message);
    for (const o of res.data || []) byId.set(o.id, o);
  }

  // เวลาแพ็คครั้งแรกของ Shopee/Lazada (อาจเป็นเมื่อวาน — ใบนั้นก็จะหลุดจากวันนี้ไป)
  const firstPacked = new Map();
  const ids = [...byId.values()].filter((o) => o.platform !== 'tiktok').map((o) => o.id);
  const evs = await Promise.all(chunks(ids, 200).map((part) =>
    sb.from('os_order_events').select('order_ref, at').eq('to_status', 'packed').in('order_ref', part)));
  for (const res of evs) {
    if (res.error) throw new Error(res.error.message);
    for (const e of res.data || []) {
      const prev = firstPacked.get(e.order_ref);
      if (!prev || Date.parse(e.at) < Date.parse(prev)) firstPacked.set(e.order_ref, e.at);
    }
  }

  const lo = Date.parse(from), hi = Date.parse(to);
  return [...byId.values()]
    .map((o) => ({ ...o, ship_at: shipAt(o, firstPacked.get(o.id)) }))
    .filter((o) => o.ship_at && Date.parse(o.ship_at) >= lo && Date.parse(o.ship_at) < hi);
}

// ชื่อ/หมวดใน ST ของ SKU ทั้งวัน — ไซส์ยึดตาม ST (ดู lib/rounds.js) · คืนเป็น object ส่งให้ client ได้
// os_st เก็บตามตัวพิมพ์ของ Seniorsoft แต่แพลตฟอร์มอาจพิมพ์ต่าง จึงถามทั้งแบบเดิม/เล็ก/ใหญ่
// ถามไม่ได้ก็ไม่เป็นไร ตารางยังออก แค่ไซส์มาจากแพลตฟอร์มแทน
export async function loadSt(skus) {
  // SKU ตัวเลขที่ 0 นำหน้าหายไป ("625410008") ถามแบบเติม 0 ด้วย ("0625410008") — normSku จับคู่ให้ภายหลัง
  const ask = [...new Set(skus.filter(Boolean).flatMap((s) => [s, s.toLowerCase(), s.toUpperCase(), ...(/^\d/.test(s) ? ['0' + s, '00' + s] : [])]))];
  const parts = Array.from({ length: Math.ceil(ask.length / 150) }, (_, i) => ask.slice(i * 150, i * 150 + 150));
  const st = {};
  for (const { data, error } of await Promise.all(parts.map((p) => db().from('os_st').select('sku, name, cat, qty').in('sku', p)))) {
    if (error) return st;
    for (const r of data || []) st[normSku(r.sku)] = { name: r.name, cat: r.cat, qty: r.qty };
  }
  return st;
}

// ผลเช็ค R02.102 ที่บันทึกไว้ของวันนั้น (ทุกเครื่องเห็นเหมือนกัน) — ยังไม่ได้รัน supabase/065 = ไม่มี (หน้ายังใช้ได้)
export async function loadR02(day) {
  const { data, error } = await db().from('os_round_r02').select('*').eq('day', day).maybeSingle();
  return error ? null : r02FromRow(data);
}
