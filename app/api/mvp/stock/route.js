// คลังที่จะลงร้าน Shopee MVP — ส่วนขยาย Chrome (extensions/mvp-stock) ส่งรายการ SKU มา ได้จำนวนกลับไป
//
// MVP ผูก API ของ Shopee ไม่ได้ (ต้องเป็น Managed/Mall) จึงอัปเดตคลังผ่านไฟล์ Mass Update ของ Seller Center
// ส่วนขยายทำงานในเบราว์เซอร์ที่ล็อกอินร้านไว้ หน้าที่ของเว็บเราคือคิดตัวเลขให้อย่างเดียว
//
// สูตร: ST − ออเดอร์ที่สั่ง "หลัง" ไฟล์ ST ทุกสถานะที่กินของ (ติดลบ = 0)
//   os_st ไม่ใช่ ST ดิบ — Colab หักออเดอร์รอส่ง (ณ ตอนที่รัน) และบังคับ 0 ตามรายการของหมด
//   ก่อนส่ง central/ST.json ขึ้น Firebase แล้ว (ดู step อัปโหลด ST ใน sync_stock_all_platforms_v12)
//   ถ้าหักออเดอร์รอส่งทั้งหมดอีกรอบจะหักซ้ำ (เจอจริงรอบแรก 2026-10-09: ลดคลังเกินจริงหลายร้อยตัว)
//   จึงหักเฉพาะใบที่สั่งหลังเวลาไฟล์ ST — ระหว่างวันยังกันขายเกินได้ โดยไม่ซ้ำกับที่ Colab หักไปแล้ว
//   ไฟล์ ST เป็นภาพ ณ เวลาเดียว ใบที่สั่งหลังไฟล์จึงยังไม่ถูกตัดใน ST ไม่ว่าตอนนี้จะสถานะอะไร
//   (รอส่ง / แพ็คแล้ว / ส่งแล้ว / สำเร็จ) — เดิมนับแค่ to_ship ใบที่กดจัดส่งไปแล้วเลยไม่ถูกหัก คลังเกินจริง
//   ไม่นับ: ยังไม่จ่ายเงิน · ยกเลิกจบแล้ว — Shopee IN_CANCEL (ลูกค้าขอยกเลิก ร้านยังไม่อนุมัติ) ยังนับ
//   ตรรกะเดียวกับ consumes() ใน lib/autoZero.js (PR #120) — ถ้า merge แล้วให้ย้ายมาใช้ตัวเดียวกัน
// ไม่กันชิ้นสุดท้าย (≤2 → 0) — ผู้ใช้เลือกเอง 2026-10-09 ให้ของที่เหลือ 1-2 ชิ้นยังขายบน MVP ได้
// SKU ที่ไม่มีใน ST ตอบ null — ส่วนขยายคงค่าเดิมไว้และรายงานให้คนดู (อาจเป็นรหัสพิมพ์ผิดบน Shopee
// ถ้าตั้งเป็น 0 ทั้งหมด ตะกร้าที่ลงรหัสผิดจะหายจากหน้าร้านเงียบๆ)
//
// ป้องกันด้วย header x-key = MVP_STOCK_KEY (กุญแจแยกเฉพาะงานนี้ ทำได้แค่อ่านตัวเลขคลัง)
import { NextResponse } from 'next/server';
import { db } from '@/lib/supabase';
import { stockWant } from '@/lib/stockWant';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function authed(req) {
  const key = process.env.MVP_STOCK_KEY;
  return key && req.headers.get('x-key') === key;
}

export async function POST(req) {
  if (!process.env.MVP_STOCK_KEY) {
    return NextResponse.json({ ok: false, error: 'ยังไม่ได้ตั้ง MVP_STOCK_KEY ที่ Netlify' }, { status: 503 });
  }
  if (!authed(req)) return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const skus = [...new Set((body.skus || []).map((s) => String(s || '').trim()).filter(Boolean))];
  if (!skus.length) return NextResponse.json({ ok: false, error: 'ไม่มี SKU' }, { status: 400 });
  if (skus.length > 20000) return NextResponse.json({ ok: false, error: 'SKU เยอะเกิน' }, { status: 400 });

  try {
    const { qty, stFileAt, inSt, lowered } = await stockWant(db(), skus);
    return NextResponse.json({
      ok: true,
      st_file_at: stFileAt,
      counts: { asked: skus.length, in_st: inSt, minus_toship: lowered },
      qty,
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
