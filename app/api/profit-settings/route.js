// บันทึก % ค่าใช้จ่ายอื่นที่หักจากกำไร (ค่า Ads แยกแพลตฟอร์ม + ค่าแพ็ค ค่าแรง) ลงไฟล์ใน Supabase Storage
// POST { ads: { shopee, tiktok, lazada }, other } · เป็น % (5 = 5%) · ต้องปลดล็อกรหัสยอดขายก่อน (lib/pin.js)
import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { db } from '@/lib/supabase';
import { salesUnlocked } from '@/lib/pin';
import { SETTING_PLATFORMS } from '@/lib/profitCalc';
import { PROFIT_SETTINGS_TAG, SETTINGS_BUCKET, PROFIT_SETTINGS_PATH } from '@/lib/profitSettings';

export const dynamic = 'force-dynamic';

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 50 ? Math.round(n * 100) / 100 : null;
};

export async function POST(req) {
  try {
    if (!(await salesUnlocked())) return NextResponse.json({ ok: false, error: 'ต้องใส่รหัสก่อน' }, { status: 401 });
    const body = await req.json();
    const ads = {};
    for (const p of SETTING_PLATFORMS) ads[p] = num(body?.ads?.[p] ?? 0);
    const other = num(body?.other ?? 0);
    if (Object.values(ads).some((v) => v === null) || other === null) {
      return NextResponse.json({ ok: false, error: 'ใส่ตัวเลข 0–50 (%) เท่านั้น' }, { status: 400 });
    }
    const file = JSON.stringify({ ads, other, updated_at: new Date().toISOString() });
    const storage = db().storage;
    const put = () => storage.from(SETTINGS_BUCKET).upload(PROFIT_SETTINGS_PATH, file, { upsert: true, contentType: 'application/json' });
    let { error } = await put();
    // ครั้งแรกยังไม่มี bucket — สร้างแบบส่วนตัว (ไม่เปิดสาธารณะ) แล้วลองใหม่
    if (error && /not.?found/i.test(error.message || '')) {
      const { error: e2 } = await storage.createBucket(SETTINGS_BUCKET, { public: false });
      if (e2 && !/already exists/i.test(e2.message || '')) throw new Error(e2.message);
      ({ error } = await put());
    }
    if (error) throw new Error(error.message);
    revalidateTag(PROFIT_SETTINGS_TAG);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
