// ดึงออเดอร์ Thaimart → เก็บลง DB (ตาข่ายกันเหนียวให้ webhook ทุก 30 นาที — ดู netlify/functions/sync-orders.mjs)
// ?days=N / ?minutes=N ดึงย้อนหลังเอง · ครั้งแรกสุดย้อน 7 วัน
import { NextResponse } from 'next/server';
import { fetchOrders, normalizeOrder } from '@/lib/thaimart';
import { listShops, usableToken } from '@/lib/tokens';
import { upsertOrders } from '@/lib/ingest';
import { autoZeroFromOrders } from '@/lib/autoZero';
import { notifyNewOrders } from '@/lib/newOrders';
import { db } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const FIRST_RUN_MINUTES = 7 * 1440;
const OVERLAP_MINUTES = 5;

async function sinceFromLastRun(sb, shop) {
  const { data } = await sb
    .from('os_sync_log')
    .select('started_at')
    .eq('platform', 'thaimart').eq('shop', shop).eq('ok', true)
    .order('started_at', { ascending: false })
    .limit(1).maybeSingle();
  if (!data?.started_at) return Date.now() - FIRST_RUN_MINUTES * 60000;
  return new Date(data.started_at).getTime() - OVERLAP_MINUTES * 60000;
}

// ใบใหม่หรือสถานะเปลี่ยนจากที่เก็บไว้ — webhook หลุดก็ยังตัดคลังร้านอื่นได้จากรอบนี้
async function changedOnly(sb, records) {
  if (!records.length) return [];
  const prev = new Map();
  for (let i = 0; i < records.length; i += 200) {
    const { data, error } = await sb.from('os_orders')
      .select('order_id, status').eq('platform', 'thaimart')
      .in('order_id', records.slice(i, i + 200).map((r) => r.order.order_id));
    if (error) throw new Error('อ่านสถานะออเดอร์เดิมไม่สำเร็จ: ' + error.message);
    for (const o of data || []) prev.set(o.order_id, o.status);
  }
  return records.filter((r) => prev.get(r.order.order_id) !== r.order.status);
}

async function run(req) {
  const url = new URL(req.url);
  const sb = db();
  const forced = Number(url.searchParams.get('days') || 0) * 1440 || Number(url.searchParams.get('minutes') || 0);
  const shops = await listShops('thaimart');
  if (!shops.length) {
    return NextResponse.json({ ok: false, error: 'ยังไม่ได้ผูกร้าน Thaimart — เปิด /api/auth/thaimart ก่อน' }, { status: 400 });
  }

  const result = [];
  for (const row of shops) {
    const { data: logRow } = await sb
      .from('os_sync_log')
      .insert({ platform: 'thaimart', shop: row.shop, started_at: new Date().toISOString() })
      .select('id').maybeSingle();
    try {
      const since = forced ? Date.now() - forced * 60000 : await sinceFromLastRun(sb, row.shop);
      const tok = await usableToken(row);
      const records = (await fetchOrders({ accessToken: tok.access_token, since })).map((o) => normalizeOrder(o, row.shop));
      const changed = await changedOnly(sb, records);
      const { upserted } = await upsertOrders(records);
      await sb.from('os_sync_log')
        .update({ finished_at: new Date().toISOString(), fetched: records.length, upserted, ok: true })
        .eq('id', logRow?.id);
      try { await autoZeroFromOrders(changed); } catch (e) { console.error('ตัดคลังอัตโนมัติไม่สำเร็จ:', e.message); }
      result.push({ shop: row.shop, fetched: records.length, upserted });
    } catch (e) {
      const msg = String(e.message || e);
      await sb.from('os_sync_log')
        .update({ finished_at: new Date().toISOString(), ok: false, error: msg })
        .eq('id', logRow?.id);
      result.push({ shop: row.shop, error: msg });
    }
  }
  // เผื่อ webhook หลุด
  try { await notifyNewOrders(); } catch (e) { console.error('แจ้งออเดอร์ใหม่ไม่สำเร็จ:', e.message); }
  return NextResponse.json({ ok: true, result });
}

export async function GET(req) {
  if (process.env.SYNC_SECRET && new URL(req.url).searchParams.get('key') !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  return run(req);
}
export async function POST(req) { return run(req); }
