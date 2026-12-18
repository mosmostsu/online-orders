// ของคืนที่ไม่อิงออเดอร์ (หน้า /returns/manual) — แทนการจดในชีต "ของคืน รอเอาเข้า"
// ของกลับมาร้านแต่จับคู่ออเดอร์ไม่ได้ → ยิงบาร์โค้ดสินค้า → ทำไฟล์ Seniorsoft → คีย์เสร็จจดเลขเอกสาร IRPS
//   GET                               { pending:[…ยังไม่มีเลขเอกสาร], docs:[{doc_no, rows, pieces, at}] 30 ใบล่าสุด }
//   GET ?doc=IRPS…                    แถวของเอกสารนั้น
//   GET ?lookup=รหัส                  ข้อมูลสินค้า (ชื่อ/คงเหลือ/ราคา/ทุน) ตอนยิง ยังไม่บันทึก
//   POST { code, qty, by, note }      เพิ่ม (ชื่อ/รหัส Seniorsoft จาก lib/itemLookup · ทุนตามบิลรับล่าสุด ไม่มีบิลเว้นว่าง)
//   POST { id, qty?, cost?, note? }   แก้แถวที่ยังไม่มีเลขเอกสาร
//   POST { id, remove:true }          ลบแถวที่ยังไม่มีเลขเอกสาร (ยิงผิด)
//   POST { ids, mark:true }           จดว่าส่งไฟล์ Seniorsoft แล้ว (หน้าเว็บเรียกหลังบันทึกไฟล์)
//   POST { ids, doc_no }              จดเลขเอกสาร Seniorsoft — ถือว่าจบ ย้ายไปประวัติ
// ต้องรัน supabase/072_returns_manual.sql ก่อน · ไม่แตะสต็อก Seniorsoft / แพลตฟอร์ม
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { normCode } from '@/lib/returns';
import { lookupItem, skuImages } from '@/lib/itemLookup';

export const dynamic = 'force-dynamic';

const COLS = 'id, code, sku, name, qty, cost, note, created_at, created_by, ss_at, doc_no';
const T = 'os_returns_manual';

function fail(e) {
  const msg = String(e?.message || e);
  if (/os_returns_manual/.test(msg)) {
    return NextResponse.json({ ok: false, needSql: true, error: 'ต้องรัน supabase/072_returns_manual.sql ใน Supabase ก่อน' });
  }
  return NextResponse.json({ ok: false, error: msg }, { status: 500 });
}
const bad = (error) => NextResponse.json({ ok: false, error }, { status: 400 });

// ทุนตามบิลรับล่าสุดของรหัสนั้นตรงตัว (os_costs) — ไม่มีบิล = เว้นว่างให้ใส่เอง
// ไม่ยืมทุนไซส์/สีอื่น ไม่ใช้สูตร SCS ×70% (ร้านเลือก 18 ธ.ค. 69: เว้นว่างดีกว่าใส่ทุนผิดเข้า Seniorsoft)
async function costOf(sb, ...codes) {
  for (const code of codes.filter(Boolean)) {
    const { data } = await sb.from('os_costs').select('unit_cost').eq('sku_key', String(code).toLowerCase()).maybeSingle();
    const c = Number(data?.unit_cost);
    if (c > 0) return Math.round(c * 100) / 100;
  }
  return null;
}

// ติดรูปให้แต่ละแถว (หาจากรหัส Seniorsoft ก่อน แล้วค่อยรหัสที่ยิง) — ไม่เจอรูปก็ไม่เป็นไร
async function withImages(sb, rows) {
  const imgs = await skuImages(sb, rows.flatMap((r) => [r.sku, r.code])).catch(() => ({}));
  const pick = (r) => imgs[String(r.sku || '').toLowerCase()] || imgs[String(r.code || '').toLowerCase()] || null;
  return rows.map((r) => ({ ...r, image: pick(r) }));
}

async function info(sb, code) {
  const item = await lookupItem(sb, code);
  const cost = await costOf(sb, item?.sku, code);
  const image = item ? (await withImages(sb, [{ sku: item.sku, code }]))[0].image : null;
  return { item: item ? { ...item, image } : null, cost };
}

export async function GET(req) {
  try {
    const sb = db();
    const sp = new URL(req.url).searchParams;
    const lk = normCode(sp.get('lookup'));
    if (lk) return NextResponse.json({ ok: true, code: lk, ...(await info(sb, lk)) });
    const doc = sp.get('doc');
    if (doc) {
      const { data, error } = await sb.from(T).select(COLS).eq('doc_no', doc).order('id');
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, rows: await withImages(sb, data || []) });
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
    return NextResponse.json({ ok: true, pending: await withImages(sb, pending || []), docs: [...m.values()].slice(0, 30) });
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
      return NextResponse.json({ ok: true, row: data && (await withImages(sb, [data]))[0] });
    }

    const code = normCode(b.code);
    if (!code) return bad('ยิงรหัสก่อน');
    const qty = Math.floor(Number(b.qty) || 1);
    if (!(qty > 0)) return bad('จำนวนต้องมากกว่า 0');
    const { item, cost } = await info(sb, code);
    const row = {
      code, qty, cost, sku: item?.sku || null, name: item?.name || null,
      note: String(b.note || '').trim() || null,
      created_by: String(b.by || '').trim() || null,
    };
    const { data, error } = await sb.from(T).insert(row).select(COLS).single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ ok: true, row: { ...data, image: item?.image || null } });
  } catch (e) { return fail(e); }
}
