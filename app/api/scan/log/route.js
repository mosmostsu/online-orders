// ผลยิงรวมทุกเครื่องของหน้า /scan (ตาราง os_scan_log, supabase/074)
// POST { day, events: [{ id, sheet, k, code, name, price, bad, delta }] } → บันทึกแล้วคืนยอดล่าสุดของทั้งวัน { ok, rows }
//   events ว่าง = ถามยอดเฉยๆ · id ซ้ำ = เคยส่งแล้ว ไม่นับซ้ำ · ยังไม่ได้รัน 074 → { needSql: true } หน้าเว็บจำในเครื่องไปก่อน
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
const MAX = 1000;
const str = (v, n) => String(v ?? '').slice(0, n);

function fail(error) {
  const msg = String(error.message || error);
  if (/os_scan_(log|sum)/.test(msg) && /(does not exist|could not find|schema cache)/i.test(msg)) return NextResponse.json({ ok: false, needSql: true });
  return NextResponse.json({ ok: false, error: msg }, { status: 500 });
}

export async function POST(req) {
  const body = await req.json().catch(() => null);
  const day = body?.day;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '') || !Array.isArray(body.events) || body.events.length > MAX) {
    return NextResponse.json({ ok: false, error: 'ข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }
  const events = body.events
    .filter((e) => e?.id && e.k && e.code && String(e.sheet).startsWith(`${day}|`) && Number.isInteger(e.delta) && Math.abs(e.delta) < 100000)
    .map((e) => ({
      id: str(e.id, 300), day, sheet: str(e.sheet, 120), k: str(e.k, 120), code: str(e.code, 120), name: str(e.name, 300),
      price: Number.isFinite(e.price) ? e.price : null, bad: !!e.bad, delta: e.delta,
    }));
  const sb = db();
  if (events.length) {
    const { error } = await sb.from('os_scan_log').upsert(events, { onConflict: 'id', ignoreDuplicates: true });
    if (error) return fail(error);
  }
  const rows = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await sb.from('os_scan_sum').select('sheet, k, q, code, name, price, bad, at, last_seq')
      .eq('day', day).order('last_seq', { ascending: false }).order('k').range(i, i + 999);
    if (error) return fail(error);
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json({ ok: true, rows: rows.map(({ last_seq, ...r }) => r) });
}
