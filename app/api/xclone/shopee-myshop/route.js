// ลงสินค้า Shopee → LINE MyShop ร้านชื่อเดียวกัน — ดู lib/cloneMyshop.js (POST ต้องปลดล็อก SALES_PIN ผ่าน middleware)
//   GET  ?shop=REAL                                  → ตะกร้าที่ MyShop ยังไม่มี (อ่านอย่างเดียว)
//   POST { id, shop, categoryId?, preview: true }     → ดูก้อนที่จะส่ง ไม่ลงจริง
//   POST { id, shop, categoryId? }                    → ลงแบบซ่อน
//   POST { action: 'display', productId, shop, on }   → เปิดขาย / ซ่อน
import { NextResponse } from 'next/server';
import { MYSHOP_SHOPS, setDisplay } from '@/lib/myshop';
import { planMyshop, cloneToMyshop } from '@/lib/cloneMyshop';
import { db } from '@/lib/supabase';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const fail = (e, status = 500) => NextResponse.json({ ok: false, error: String(e.message || e) }, { status });
const shopOf = (v) => (MYSHOP_SHOPS.includes(String(v)) ? String(v) : null);

export async function GET(req) {
  const shop = shopOf(new URL(req.url).searchParams.get('shop'));
  if (!shop) return fail('ร้านนี้ยังไม่รองรับ', 400);
  try { return NextResponse.json({ ok: true, shop, ...(await planMyshop(shop)) }); } catch (e) { return fail(e); }
}

export async function POST(req) {
  const b = await req.json().catch(() => ({}));
  const shop = shopOf(b.shop);
  if (!shop) return fail('ร้านนี้ยังไม่รองรับ', 400);
  try {
    if (b.action === 'display') {
      const id = String(b.productId || '');
      if (!/^\d+$/.test(id) || typeof b.on !== 'boolean') return fail('ข้อมูลไม่ครบ', 400);
      await setDisplay(shop, id, b.on);
      await db().from('os_listings').update({ status: b.on ? 'NORMAL' : 'UNLIST' }).eq('platform', 'myshop').eq('shop', shop).eq('product_id', id);
      return NextResponse.json({ ok: true, id, on: b.on });
    }
    return NextResponse.json({ ok: true, ...(await cloneToMyshop({ id: b.id, shop, categoryId: b.categoryId || null, preview: b.preview === true })) });
  } catch (e) { return fail(e); }
}
