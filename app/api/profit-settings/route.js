// บันทึก % ค่าใช้จ่ายอื่นที่หักจากกำไร (ค่า Ads แยกแพลตฟอร์ม + ค่าแพ็ค ค่าแรง) — supabase/072
// POST { ads: { shopee, tiktok, lazada }, other } · เป็น % (5 = 5%) · ต้องปลดล็อกรหัสยอดขายก่อน (lib/pin.js)
import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { db } from '@/lib/supabase';
import { salesUnlocked } from '@/lib/pin';
import { SETTING_PLATFORMS } from '@/lib/profitCalc';
import { PROFIT_SETTINGS_TAG } from '@/lib/profitSettings';

export const dynamic = 'force-dynamic';

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 50 ? Math.round(n * 100) / 100 : null;
};

export async function POST(req) {
  try {
    if (!(await salesUnlocked())) return NextResponse.json({ ok: false, error: 'ต้องใส่รหัสก่อน' }, { status: 401 });
    const body = await req.json();
    const rows = [];
    for (const p of SETTING_PLATFORMS) rows.push({ key: `ads:${p}`, value: num(body?.ads?.[p] ?? 0) });
    rows.push({ key: 'other', value: num(body?.other ?? 0) });
    if (rows.some((r) => r.value === null)) {
      return NextResponse.json({ ok: false, error: 'ใส่ตัวเลข 0–50 (%) เท่านั้น' }, { status: 400 });
    }
    const now = new Date().toISOString();
    const { error } = await db().from('os_profit_settings').upsert(rows.map((r) => ({ ...r, updated_at: now })));
    if (error) throw new Error(error.message);
    revalidateTag(PROFIT_SETTINGS_TAG);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
