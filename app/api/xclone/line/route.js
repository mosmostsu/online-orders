// โคลน Shopee / ThisShop → LINE SHOPPING — ดู lib/cloneLine.js (POST ต้องปลดล็อกรหัส SALES_PIN — ดู middleware.js)
//   GET  ?shop=REAL                                  → รายการที่โคลนได้ + สถานะร้าน LINE (อ่านอย่างเดียว)
//   POST { shop, id, from: 'shopee' | 'thisshop', categoryId, test } → โคลนหนึ่งตะกร้า (ซ่อน + สต็อก 0 เสมอ)
//   POST { shop, action: 'delete-test', itemId }     → ลบสินค้า [TEST]
//   POST { shop, action: 'delete-split', itemId }    → ลบตัวที่โคลนจากตะกร้าแยกรหัส เมื่อมีตะกร้ารวมแล้ว
//   POST { shop, action: 'show' | 'hide', itemId }    → เปิดขาย / ซ่อน ตัวที่โคลนมา
//   POST { shop, action: 'rename-old', limit }       → เติม [ของเก่า] หน้าชื่อของเดิม ทีละไม่เกิน 40 ตัว
import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { ROUTES, planLine, cloneToLine, deleteTest, deleteSplit, renameOld, setOnSale } from '@/lib/cloneLine';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const shopOf = (v) => { const s = String(v || '').toUpperCase(); return Object.hasOwn(ROUTES, s) ? s : null; };
const bad = (error, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function GET(req) {
  const shop = shopOf(new URL(req.url).searchParams.get('shop'));
  if (!shop) return bad('ร้านนี้ยังไม่รองรับ');
  try { return NextResponse.json({ ok: true, shop, ...(await planLine(shop)) }); } catch (e) { return bad(String(e.message || e), 500); }
}

export async function POST(req) {
  const b = await req.json().catch(() => ({}));
  const shop = shopOf(b.shop);
  if (!shop) return bad('ร้านนี้ยังไม่รองรับ');
  try {
    if (b.action === 'delete-test') return NextResponse.json({ ok: true, ...(await deleteTest({ itemId: b.itemId, dst: shop })) });
    if (b.action === 'delete-split') return NextResponse.json({ ok: true, ...(await deleteSplit({ itemId: b.itemId, dst: shop })) });
    if (b.action === 'rename-old') return NextResponse.json({ ok: true, ...(await renameOld({ dst: shop, limit: b.limit })) });
    if (b.action === 'show' || b.action === 'hide') {
      const r = await setOnSale({ itemId: b.itemId, dst: shop, on: b.action === 'show' });
      revalidateTag('listings');
      return NextResponse.json({ ok: true, ...r });
    }
    if (b.action) return bad('ไม่รู้จักคำสั่งนี้');
    return NextResponse.json({ ok: true, ...(await cloneToLine({ id: b.id, from: b.from, dst: shop, categoryId: b.categoryId, test: b.test === true })) });
  } catch (e) { return bad(String(e.message || e), 500); }
}
