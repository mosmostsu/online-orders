// รอบจัดส่ง — แต่ละร้านกดจัดส่งไปกี่ใบ กี่ชิ้น ในแต่ละรอบ
// แทนการ export รีพอร์ตจากทุกร้านมาวางในชีต "tiktok SCS order" ทุกครั้งที่ตัดรอบ
// รอบตามเวลาตัดของร้าน แบ่งด้วยเวลากดจัดส่ง (ดู lib/rounds.js) ไม่ต้องมีคนกดปุ่มตัดรอบ
import Link from 'next/link';
import { cookies } from 'next/headers';
import { db } from '@/lib/supabase';
import { thaiDay, dayRange, shiftDay, splitRounds, shipAt, normSku } from '@/lib/rounds';
import { r02FromRow } from '@/lib/r02';
import Nav from '../Nav';
import AutoRefresh from '../orders/AutoRefresh';
import RoundView from './RoundView';
import MvpPull from './MvpPull';

export const dynamic = 'force-dynamic';

const ROUND_VIEW_COOKIE = 'round_view';   // 'rows' = แถวแบบแท็บ final · 'grid' = ตารางไซส์แบบแท็บ SCS ST23

const TH = { timeZone: 'Asia/Bangkok' };
const dayLabel = (d) =>
  new Date(`${d}T00:00:00+07:00`).toLocaleDateString('th-TH', { ...TH, day: 'numeric', month: 'short' });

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
async function loadDay(day) {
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
// งานก่อนแพ็ค (เขียนบิล/เปลี่ยนของ + ติ๊กทำแล้ว, supabase/066) — ดึงแยก ยังไม่ได้รัน 066 = ไม่มี (หน้ายังใช้ได้)
const PACK_COLS = 'id, pack_note, pack_note_by, pack_note_at, pack_done_at, pack_done_by';
async function loadPack(ids) {
  const parts = Array.from({ length: Math.ceil(ids.length / 200) }, (_, i) => ids.slice(i * 200, i * 200 + 200));
  const out = new Map();
  for (const { data, error } of await Promise.all(parts.map((p) => db().from('os_orders').select(PACK_COLS).in('id', p)))) {
    if (error) return new Map();
    for (const r of data || []) out.set(r.id, r);
  }
  return out;
}

// ผลเช็ค R02.102 ที่บันทึกไว้ของวันนั้น (ทุกเครื่องเห็นเหมือนกัน) — ยังไม่ได้รัน supabase/065 = ไม่มี (หน้ายังใช้ได้)
async function loadR02(day) {
  const { data, error } = await db().from('os_round_r02').select('*').eq('day', day).maybeSingle();
  return error ? null : r02FromRow(data);
}

async function loadSt(skus) {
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

// เวลาไฟล์ ST ที่ใช้อยู่ (os_st_meta) — โชว์คู่กับจำนวนใน ST ของแถวที่ขาด จะได้รู้ว่าตัวเลขเก่าแค่ไหน
async function loadStAt() {
  const { data, error } = await db().from('os_st_meta').select('file_modified, synced_at').eq('id', 1).maybeSingle();
  return error || !data ? null : data.file_modified || data.synced_at;
}

export default async function RoundPage({ searchParams }) {
  const sp = await searchParams;
  const today = thaiDay();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp?.d || '') && sp.d <= today ? sp.d : today;
  const dayHref = (d) => '/round' + (d !== today ? `?d=${d}` : '');

  // โหลดทั้งวันครั้งเดียว แล้วให้ RoundView สลับรอบ/ร้าน/มุมมองในเบราว์เซอร์ — กดแท็บแล้วขึ้นทันที ไม่ต้องรอเซิร์ฟเวอร์
  let rounds = [], st = {}, err = null, r02 = null, stAt = null;
  try {
    const [dayOrders, saved, at] = await Promise.all([loadDay(day), loadR02(day), loadStAt()]);
    stAt = at;
    r02 = saved;
    const pack = await loadPack(dayOrders.map((o) => o.id));
    const orders = dayOrders.map((o) => ({ ...o, ...pack.get(o.id) }));
    rounds = splitRounds(orders);
    st = await loadSt(orders.flatMap((o) => (o.os_order_items || []).map((i) => i.sku)));
  } catch (e) {
    err = String(e.message || e);
  }
  // กดส่งล่าสุดไม่เกิน 45 นาที = น่าจะยังกดอยู่ (คิดที่เซิร์ฟเวอร์ ไม่ให้นาฬิกาเครื่องลูกทำหน้าเพี้ยนตอน hydrate)
  const now = Date.now();
  const live = (r) => day === today && now - Date.parse(r.to) < 45 * 60000;
  rounds = rounds.map((r) => ({ ...r, live: live(r), shops: r.shops.map((x) => ({ ...x, live: live(x) })) }));
  const view = (await cookies()).get(ROUND_VIEW_COOKIE)?.value === 'grid' ? 'grid' : 'rows';
  const dayNav = (
    <>
      <Link className="btn" href={dayHref(shiftDay(day, -1))}>◀ {dayLabel(shiftDay(day, -1))}</Link>
      <b>{day === today ? 'วันนี้ · ' : ''}{dayLabel(day)}</b>
      {day < today && <Link className="btn" href={dayHref(shiftDay(day, 1))}>{dayLabel(shiftDay(day, 1))} ▶</Link>}
      {day < today && <Link className="btn" href={dayHref(today)}>วันนี้</Link>}
    </>
  );

  return (
    <>
      <Nav active="round" />
      <div className="rpage">
      <div className="row">
        <div>
          <h1>รอบจัดส่ง</h1>
          <div className="sub">
            แบ่งรอบจากเวลาปริ้นใบปะหน้า/กดจัดส่ง — รอบ 1 ก่อน 12:00 · รอบ 2 12:00-13:59 · รอบ 3 ตั้งแต่ 14:00 · Shopee MVP ไม่มี API: กด "ดึงออเดอร์ Shopee MVP" หลังกดส่ง (ปุ่มขึ้นใน Chrome ที่ล็อกอินร้าน MVP)
          </div>
        </div>
        <AutoRefresh />
      </div>
      <MvpPull />

      {!rounds.length && <div className="rday">{dayNav}</div>}
      {err && <div className="note note-danger">โหลดออเดอร์ไม่สำเร็จ: {err}</div>}
      {!err && !rounds.length && <div className="note">ยังไม่มีออเดอร์ที่กดจัดส่งใน{day === today ? 'วันนี้' : 'วันนั้น'}</div>}

      {rounds.length > 0 && (
        <RoundView
          rounds={rounds} st={st} day={day} dayText={dayLabel(day)} dayNav={dayNav}
          initialRound={sp?.r} initialShop={sp?.s} initialView={view} viewCookie={ROUND_VIEW_COOKIE} r02={r02} stAt={stAt}
        />
      )}
      </div>
    </>
  );
}
