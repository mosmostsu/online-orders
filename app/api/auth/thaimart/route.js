// ผูกร้าน Thaimart (OAuth + PKCE) — เปิด /api/auth/thaimart แล้วกดอนุญาตในหน้า Thaimart
// Redirect URL ที่ลงไว้ใน Seller Center → การเชื่อมต่อภายนอก: https://order-sync-solid.netlify.app/api/auth/thaimart
// ต้องปลดล็อกรหัสยอดขายก่อน (/api/auth/* ไม่ผ่านด่านล็อกอิน — กันคนนอกเอาร้านตัวเองมาผูกทับ)
// สิทธิ์อยู่ได้ 60 วัน ครบแล้วเปิดหน้านี้กดใหม่
import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { salesUnlocked } from '@/lib/pin';
import { authorizeUrl, exchangeCode, getShop, tokenPatch } from '@/lib/thaimart';
import { saveToken } from '@/lib/tokens';

export const dynamic = 'force-dynamic';

const COOKIE = 'os_thaimart_pkce';
const PATH = '/api/auth/thaimart';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const page = (html, status = 200) => new NextResponse(
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="font-family:'IBM Plex Sans Thai','Noto Sans Thai',sans-serif;padding:24px;line-height:1.7">${html}<p><a href="/orders">← กลับหน้าออเดอร์</a></p>`,
  { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
);
const fail = (msg, status = 400) => page(`<p>ผูกร้าน Thaimart ไม่สำเร็จ: ${esc(msg)}</p>`, status);

export async function GET(req) {
  const url = new URL(req.url);
  // ต้องตรงกับที่ลงทะเบียนทุกตัวอักษร — url.origin บน Netlify เป็นโดเมนของ branch จึงใช้ env URL
  const redirectUri = `${process.env.URL || url.origin}${PATH}`;
  const code = url.searchParams.get('code');
  const err = url.searchParams.get('error');

  if (!code && !err) {
    if (!(await salesUnlocked())) return fail('ต้องปลดล็อกรหัสยอดขายในเว็บก่อน (เปิดหน้า /money แล้วใส่รหัส) แล้วเปิดหน้านี้ใหม่', 401);
    try {
      const verifier = crypto.randomBytes(48).toString('base64url');
      const state = crypto.randomBytes(16).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      const res = NextResponse.redirect(authorizeUrl({ redirectUri, state, challenge }));
      res.cookies.set(COOKIE, `${state}.${verifier}`, { httpOnly: true, secure: true, sameSite: 'lax', path: PATH, maxAge: 900 });
      return res;
    } catch (e) { return fail(e.message, 500); }
  }

  const [state, verifier] = String(req.cookies.get(COOKIE)?.value || '').split('.');
  if (!state || state !== url.searchParams.get('state')) return fail('ลิงก์หมดอายุหรือไม่ได้เริ่มจากเว็บนี้ — เปิด /api/auth/thaimart ใหม่');
  if (err) return fail(err === 'access_denied' ? 'กดไม่อนุญาต' : err);

  try {
    const t = await exchangeCode({ code, verifier, redirectUri });
    const shop = await getShop(t.access_token);
    await saveToken('thaimart', 'SOLID', {
      ...tokenPatch(t),
      shop_id: String(shop?.id || ''),
      extra: { name: shop?.name || null, shop_no: shop?.shopNo || null },
    });
    const res = page(`<p>✅ ผูกร้าน Thaimart <b>${esc(shop?.name)}</b> (ลำดับร้าน ${esc(shop?.shopNo)}) เรียบร้อย</p>`);
    res.cookies.delete({ name: COOKIE, path: PATH });
    return res;
  } catch (e) { return fail(e.message, 500); }
}
