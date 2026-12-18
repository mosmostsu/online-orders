// ของคืนที่ไม่อิงออเดอร์ (หน้า /returns/manual) — แทนการจดในชีต "ของคืน รอเอาเข้า"
// ของกลับมาร้านแต่จับคู่ออเดอร์ไม่ได้ → ยิงบาร์โค้ดสินค้า → ทำไฟล์ Seniorsoft → คีย์เสร็จจดเลขเอกสาร IRPS
//   GET                               { pending:[…ยังไม่มีเลขเอกสาร], docs:[{doc_no, rows, pieces, at}] 30 ใบล่าสุด }
//   GET ?doc=IRPS…                    แถวของเอกสารนั้น
//   POST { code, qty, by, note }      เพิ่ม (ทุนเติมจาก os_costs ถ้ารหัสตรงบิลรับ)
//   POST { id, qty?, cost?, note? }   แก้แถวที่ยังไม่มีเลขเอกสาร
//   POST { id, remove:true }          ลบแถวที่ยังไม่มีเลขเอกสาร (ยิงผิด)
//   POST { ids, mark:true }           จดว่าส่งไฟล์ Seniorsoft แล้ว (หน้าเว็บเรียกหลังบันทึกไฟล์)
//   POST { ids, doc_no }              จดเลขเอกสาร Seniorsoft — ถือว่าจบ ย้ายไปประวัติ
// ต้องรัน supabase/072_returns_manual.sql ก่อน · ไม่แตะสต็อก Seniorsoft / แพลตฟอร์ม
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { normCode } from '@/lib/returns';

export const dynamic = 'force-dynamic';

const COLS = 'id, code, qty, cost, note, created_at, created_by, ss_at, doc_no';
const T = 'os_returns_manual';

function fail(e) {
  const msg = String(e?.message || e);
  if (/os_returns_manual/.test(msg)) {
    return NextResponse.json({ ok: false, needSql: true, error: 'ต้องรัน supabase/072_returns_manual.sql ใน Supabase ก่อน' });
  }
  return NextResponse.json({ ok: false, error: msg }, { status: 500 });
}
const bad = (error) => NextResponse.json({ ok: false, error }, { status: 400 });

async function costOf(sb, code) {
  const { data } = await sb.from('os_costs').select('unit_cost').eq('sku_key', code.toLowerCase()).maybeSingle();
  const c = Number(data?.unit_cost);
  return c > 0 ? Math.round(c * 100) / 100 : null;
}

export async function GET(req) {
  try {
    const sb = db();
    const doc = new URL(req.url).searchParams.get('doc');
    if (doc) {
      const { data, error } = await sb.from(T).select(COLS).eq('doc_no', doc).order('id');
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, rows: data || [] });
    }
    const { data: pending, error } = await sb.from(T).select(COLS).is('doc_no', null).order('id').limit(2000);
    if (error) throw new Error(error.message);
    const { data: done, error: e2 } = await sb.from(T).select('doc_no, qty, created_at, ss_at')
      .not('doc_no', 'is', null).order('id', { ascending: false }).limit(3000);
    if (e2) throw new Error(e2.message);
    const m = new Map();
    for (const r of done || []) {
      const d = m.get(r.doc_no) || { doc_no: r.doc_no, rows: 0, pieces: 0, at: r.ss_at || r.created_at };
      d.rows += 1; d.pieces += r.qty;
      m.set(r.doc_no, d);
    }
    return NextResponse.json({ ok: true, pending: pending || [], docs: [...m.values()].slice(0, 30) });
  } catch (e) { return fail(e); }
}

export async function POST(req) {
  try {
    const b = await req.json().catch(() => ({}));
    const sb = db();
    const now = new Date().toISOString();
    const ids = (Array.isArray(b.ids) ? b.ids : []).map(Number).filter(Boolean).slice(0, 2000);

    if (b.mark) {
      if (!ids.length) return bad('ไม่ได้ระบุแถว');
      const { error } = await sb.from(T).update({ ss_at: now }).in('id', ids).is('doc_no', null);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true });
    }

    if (b.doc_no !== undefined) {
      const doc = String(b.doc_no || '').trim().toUpperCase();
      if (!doc) return bad('ใส่เลขเอกสาร');
      if (!ids.length) return bad('ไม่ได้ระบุแถว');
      const { error } = await sb.from(T).update({ doc_no: doc }).in('id', ids).is('doc_no', null);
      if (error) throw new Error(error.message);
      // แถวที่ไม่เคยกดทำไฟล์ (คีย์มือใน Seniorsoft) ก็ถือว่าเข้าแล้ว
      await sb.from(T).update({ ss_at: now }).in('id', ids).is('ss_at', null);
      return NextResponse.json({ ok: true });
    }

    if (b.id) {
      const id = Number(b.id);
      if (b.remove) {
        const { error } = await sb.from(T).delete().eq('id', id).is('doc_no', null);
        if (error) throw new Error(error.message);
        return NextResponse.json({ ok: true });
      }
      const patch = {};
      if (b.qty !== undefined) {
        const q = Math.floor(Number(b.qty));
        if (!(q > 0)) return bad('จำนวนต้องมากกว่า 0');
        patch.qty = q;
      }
      if (b.cost !== undefined) {
        const c = b.cost === '' || b.cost === null ? null : Number(b.cost);
        if (c !== null && !(c >= 0)) return bad('ทุนไม่ถูกต้อง');
        patch.cost = c;
      }
      if (b.note !== undefined) patch.note = String(b.note || '').trim() || null;
      const { data, error } = await sb.from(T).update(patch).eq('id', id).is('doc_no', null).select(COLS).maybeSingle();
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, row: data });
    }

    const code = normCode(b.code);
    if (!code) return bad('ยิงรหัสก่อน');
    const qty = Math.floor(Number(b.qty) || 1);
    if (!(qty > 0)) return bad('จำนวนต้องมากกว่า 0');
    const row = {
      code, qty, cost: await costOf(sb, code),
      note: String(b.note || '').trim() || null,
      created_by: String(b.by || '').trim() || null,
    };
    const { data, error } = await sb.from(T).insert(row).select(COLS).single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, row: data });
  } catch (e) { return fail(e); }
}
