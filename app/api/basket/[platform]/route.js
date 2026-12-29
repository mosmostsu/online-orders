// แก้ตะกร้า (Shopee / Lazada / TikTok) — เพิ่มสี/ไซส์ + สร้าง SKU ใหม่ (หน้าแก้ไขสินค้า /product/<platform>/<shop>/<id>/edit)
//   /api/basket/shopee · /api/basket/lazada · /api/basket/tiktok — รูปแบบคำขอเดียวกันทุกแพลตฟอร์ม
//
// GET  ?shop=&itemId=            → { ok, plan } ตะกร้าสด + รหัสสีที่เดาได้ + ข้อเสนอจาก ST (lib/basket.js shopeeBasketPlan)
// GET  ?shop=&itemId=&st=a,b     → { ok, st } สต็อก ST ของรหัสสีที่พิมพ์เอง
// GET  ?shop=&itemId=&gallery=<platform>&gshop=&gid= → { ok, images: [url] } รูปทุกรูปของตะกร้าร้านอื่น (plan.sibItems) ให้หน้าสร้างปก
// POST { shop, itemId, add: [[...], [...]], models: [{ opts, sku, price, stock }] } → { ok, added, warnings }
//      add ชั้นแรกเป็น { text, image_id } ได้ (ตะกร้าที่สีมีรูปทุกตัว Shopee บังคับให้สีใหม่มีรูป)
// POST { action: 'upload', shop, data: base64, type, use: 'main'|'option'|'desc' } → { ok, image_id } อัปโหลดรูปจากเครื่อง (ทุกแพลตฟอร์ม)
//      use 'desc' = รูปในรายละเอียด → { ok, image_id, url } (TikTok/Lazada ใส่ url ใน <img> · Shopee ใช้ image_id ใน descBlocks)
//      Shopee = image_id · TikTok = uri · Lazada = url — ยังไม่ผูกตะกร้าจนกดบันทึก
//      หรือ { url } แทน data = รูปของร้านอื่น (ปุ่ม "ร้านอื่นมี") เซิร์ฟเวอร์โหลดเอง — รับเฉพาะ CDN ของแพลตฟอร์ม (IMG_HOSTS)
// POST { action: 'images', shop, itemId, main: [รหัสรูป] | null, options: { ตัวเลือกชั้นแรก: รหัสรูป } | null } → { ok, main, options, warnings }
//      แก้รูปสินค้า (เรียง/ลบ/เพิ่ม) + เปลี่ยนรูปตัวเลือกเดิม
// POST { action: 'edit', shop, itemId, edits: [{ model_id, sku?, price? }] } → { ok, changed, warnings }
//      แก้รหัส SKU / ราคาของ SKU เดิม (ทุกแพลตฟอร์ม · TikTok เปลี่ยนรหัสต้องรอตรวจ)
// POST { shop, itemId, add, models, first?: [ชั้น], main?: [รหัสรูป], options?: { ตัวเลือก: รหัสรูป } } → เพิ่มตัวเลือก + เรียงสีใหม่ขึ้นก่อน + รูป ในการกดครั้งเดียว
// POST { action: 'structure', shop, itemId, tiers: [{ name, options: [{ from, text }] }], del: [model_id] } → { ok, deleted, reshaped, warnings }
//      เรียงตัวเลือกใหม่ / เปลี่ยนชื่อตัวเลือก+ชื่อชั้น / ลบตัวเลือก (SKU ที่ใช้ถูกลบด้วย) / ลบ SKU รายตัว
// POST { action: 'info', shop, itemId, title?, description?, descBlocks?, category?: { id, attrs } } → { ok, title, description, category, warnings }
//      descBlocks (Shopee): [{ type: 'text', text } | { type: 'image', image_id }] = รายละเอียดแบบมีรูปแทรก (เก็บรูปเดิมไว้ได้)
//      ชื่อ / รายละเอียด / หมวด (เปลี่ยนหมวดได้เฉพาะ Shopee — แอตทริบิวต์บังคับขาด → 400 payload.need)
// GET  ?shop=&itemId=&more=1          → { ok, more } สถานะขาย · พัสดุ · ตารางไซส์ · ยี่ห้อ · แอตทริบิวต์ของหมวด (lib/basketMore.js)
// GET  ?shop=&itemId=&brands=<คำค้น>  → { ok, brands: [{ id, name }] } ยี่ห้อที่ใช้ได้ในหมวดของตะกร้า (Shopee / TikTok)
// GET  ?shop=&itemId=&attrSearch=<attribute_id>&q=  → { ok, values } ค่าของแอตทริบิวต์ที่ต้องค้น (Shopee)
// POST { action: 'status', shop, itemId, on: true|false } → เปิด/ปิดการขาย
// POST { action: 'stock', shop, itemId, skuIds: [model_id], qty } → ตั้งคลังตัวเลือกที่ระบุ (ตั้ง 0 สต็อกหลอกที่ไม่มีรหัสใน ST)
// POST { action: 'stock-st', shop, itemId, models: [{ model_id, sku }] } → ตั้งคลังทุกตัวเลือกตาม ST ล่าสุด − ออเดอร์หลังเวลาไฟล์
//   ตัวเลือกที่รหัสไม่อยู่ใน ST ไม่แตะ · ไม่แตะราคา/โปร/รหัส SKU
// POST { action: 'more', shop, itemId, pkg?: { weight, l, w, h }, sizeChart?: รหัสรูป, brand?: { id, name }, attrs?: [{ id, values }] }
// GET  ?shop=&itemId=&cats=1          → { ok, cats: [{ id, path }] } หมวดปลายของ Shopee
// GET  ?shop=&itemId=&catNeeds=<id>   → { ok, need: [...] } แอตทริบิวต์บังคับของหมวดใหม่ที่ตะกร้ายังไม่มีค่า (Shopee)
//
// ⚠ เขียนลงร้านจริง — ล็อกแบบเดียวกับ /api/discount/shopee:
//   ต้องปลดล็อกด้วย SALES_PIN + มาจากหน้าเว็บเราเอง (เช็ค Origin) · ?key=SYNC_SECRET ใช้แทนได้ไว้ทดสอบ
//   ลบตัวเลือก/SKU: หน้าเว็บให้พิมพ์ยืนยันก่อน · ตรวจซ้ำกับตะกร้าสดที่เซิร์ฟเวอร์ทุกครั้ง (lib/basket.js checkStructure)
import { NextResponse } from 'next/server';
import { shopeeShops, lazadaShops, tiktokShops } from '@/lib/discounts';
import {
  shopeeBasketPlan, shopeeAddOptions, shopeeSetImages, shopeeEditModels, shopeeSetStructure, shopeeSetInfo,
  shopeeCategoryList, shopeeCategoryNeeds, stForCodes, uploadBasketImage, BasketError,
} from '@/lib/basket';
import { lazadaBasketPlan, lazadaAddOptions, lazadaSetImages, lazadaEditModels, lazadaUploadImage, lazadaSetStructure, lazadaSetInfo } from '@/lib/basketLazada';
import { tiktokBasketPlan, tiktokAddOptions, tiktokSetImages, tiktokEditModels, tiktokUploadImage, tiktokSetStructure, tiktokSetInfo } from '@/lib/basketTiktok';
import { salesUnlocked } from '@/lib/pin';
import { moreInfo, brandSearch, attrSearch, setStatus, setMore } from '@/lib/basketMore';
import { fetchImageBytes } from '@/lib/cloneCommon';
import { itemGallery } from '@/lib/basketGallery';
import { setStockOne } from '@/lib/autoZero';
import { db } from '@/lib/supabase';
import { fetchCentralMeta } from '@/lib/central';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const digits = (x) => /^\d+$/.test(String(x ?? ''));

// รูปของร้านอื่น (os_listing_skus.image_url) — Shopee cf.shopee.co.th · TikTok/Thaimart *.ibyteimg.com · Lazada *.slatic.net
const IMG_HOSTS = ['shopee.co.th', 'susercontent.com', 'ibyteimg.com', 'tiktokcdn.com', 'slatic.net'];
const imgHostOk = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && IMG_HOSTS.some((h) => x.hostname === h || x.hostname.endsWith(`.${h}`)); } catch { return false; } };
async function fetchImage(url) {
  if (!imgHostOk(url)) throw new BasketError('ลิงก์รูปนี้ไม่ใช่ของ Shopee / TikTok / Lazada');
  return fetchImageBytes(url);
}
const P = {
  shopee: { shops: shopeeShops, plan: shopeeBasketPlan, add: shopeeAddOptions, upload: uploadBasketImage, images: shopeeSetImages, edit: shopeeEditModels, structure: shopeeSetStructure, info: shopeeSetInfo, cats: shopeeCategoryList, catNeeds: shopeeCategoryNeeds },
  lazada: { shops: lazadaShops, plan: lazadaBasketPlan, add: lazadaAddOptions, upload: lazadaUploadImage, images: lazadaSetImages, edit: lazadaEditModels, structure: lazadaSetStructure, info: lazadaSetInfo },
  tiktok: { shops: tiktokShops, plan: tiktokBasketPlan, add: tiktokAddOptions, upload: tiktokUploadImage, images: tiktokSetImages, edit: tiktokEditModels, structure: tiktokSetStructure, info: tiktokSetInfo },
};
const platformOf = async (ctx) => P[(await ctx.params).platform] || null;
const unknown = () => NextResponse.json({ ok: false, error: 'ไม่รู้จักแพลตฟอร์มนี้' }, { status: 404 });

async function guard(req, write) {
  const key = new URL(req.url).searchParams.get('key');
  if (process.env.SYNC_SECRET && key === process.env.SYNC_SECRET) return null;
  if (write) {
    const origin = req.headers.get('origin');
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    let same = false;
    try { same = Boolean(origin) && new URL(origin).host === host; } catch { same = false; }
    if (!same) return NextResponse.json({ ok: false, error: 'คำขอไม่ได้มาจากหน้าเว็บนี้' }, { status: 403 });
  }
  if (!(await salesUnlocked())) return NextResponse.json({ ok: false, error: 'ต้องใส่รหัสปลดล็อกก่อนถึงจะแก้ตะกร้าได้' }, { status: 401 });
  return null;
}

const fail = (e) => NextResponse.json({ ok: false, error: String(e.message || e), payload: e.payload || null }, { status: e instanceof BasketError ? 400 : 500 });

export async function GET(req, ctx) {
  const pf = await platformOf(ctx);
  if (!pf) return unknown();
  const denied = await guard(req, false);
  if (denied) return denied;
  const u = new URL(req.url);
  const shop = u.searchParams.get('shop') || '';
  const itemId = u.searchParams.get('itemId') || '';
  if (!(await pf.shops()).includes(shop)) return NextResponse.json({ ok: false, error: 'ไม่รู้จักร้านนี้' }, { status: 400 });
  if (!digits(itemId)) return NextResponse.json({ ok: false, error: 'itemId ไม่ถูกต้อง' }, { status: 400 });
  try {
    const st = u.searchParams.get('st');
    if (st !== null) return NextResponse.json({ ok: true, st: await stForCodes(st.split(',')) });
    const gpf = u.searchParams.get('gallery');
    if (gpf !== null) {
      const gshop = u.searchParams.get('gshop') || '';
      const gid = u.searchParams.get('gid') || '';
      if (!P[gpf] || !digits(gid) || !(await P[gpf].shops()).includes(gshop)) return NextResponse.json({ ok: false, error: 'ตะกร้าร้านอื่นไม่ถูกต้อง' }, { status: 400 });
      return NextResponse.json({ ok: true, images: await itemGallery(gpf, gshop, gid) });
    }
    if (u.searchParams.get('more')) return NextResponse.json({ ok: true, more: await moreInfo((await ctx.params).platform, shop, itemId) });
    if (u.searchParams.get('attrSearch')) return NextResponse.json({ ok: true, values: await attrSearch((await ctx.params).platform, shop, itemId, u.searchParams.get('attrSearch'), u.searchParams.get('q') || '') });
    if (u.searchParams.get('brands') !== null) return NextResponse.json({ ok: true, brands: await brandSearch((await ctx.params).platform, shop, itemId, u.searchParams.get('brands')) });
    if (u.searchParams.get('cats')) {
      if (!pf.cats) return NextResponse.json({ ok: false, error: 'เปลี่ยนหมวดจากเว็บได้เฉพาะ Shopee' }, { status: 400 });
      return NextResponse.json({ ok: true, cats: await pf.cats(shop) });
    }
    const cn = u.searchParams.get('catNeeds');
    if (cn !== null) {
      if (!pf.catNeeds || !digits(cn)) return NextResponse.json({ ok: false, error: 'หมวดไม่ถูกต้อง' }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await pf.catNeeds(shop, itemId, Number(cn))) });
    }
    return NextResponse.json({ ok: true, plan: await pf.plan(shop, itemId) });
  } catch (e) { return fail(e); }
}

export async function POST(req, ctx) {
  const pf = await platformOf(ctx);
  if (!pf) return unknown();
  const denied = await guard(req, true);
  if (denied) return denied;
  const b = await req.json().catch(() => ({}));
  const shop = String(b.shop || '');
  if (!(await pf.shops()).includes(shop)) return NextResponse.json({ ok: false, error: 'ไม่รู้จักร้านนี้' }, { status: 400 });
  if (b.action === 'upload') {
    try {
      let bytes = new Uint8Array(Buffer.from(String(b.data || ''), 'base64'));
      let type = String(b.type || '');
      if (b.url) ({ bytes, type } = await fetchImage(String(b.url)));
      if (!bytes.length) return NextResponse.json({ ok: false, error: 'ไม่มีรูป' }, { status: 400 });
      const r = await pf.upload(shop, bytes, type, ['option', 'size_chart', 'desc'].includes(b.use) ? b.use : 'main');
      // use 'desc' (รูปในรายละเอียด) → { id, url } · อย่างอื่น → รหัสรูปอย่างเดียว
      return NextResponse.json({ ok: true, image_id: typeof r === 'object' && r ? r.id : r, ...(typeof r === 'object' && r ? { url: r.url } : {}) });
    } catch (e) { return fail(e); }
  }
  if (!digits(b.itemId)) return NextResponse.json({ ok: false, error: 'itemId ไม่ถูกต้อง' }, { status: 400 });
  if (b.action === 'images') {
    const options = b.options && typeof b.options === 'object' && !Array.isArray(b.options) ? b.options : null;
    try {
      return NextResponse.json({ ok: true, ...(await pf.images({ shop, itemId: String(b.itemId), main: Array.isArray(b.main) ? b.main : null, options })) });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'status') {
    try {
      return NextResponse.json({ ok: true, ...(await setStatus((await ctx.params).platform, shop, String(b.itemId), b.on === true)) });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'more') {
    try {
      return NextResponse.json({ ok: true, ...(await setMore((await ctx.params).platform, shop, String(b.itemId), b)) });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'structure') {
    try {
      return NextResponse.json({ ok: true, ...(await pf.structure({ shop, itemId: String(b.itemId), tiers: b.tiers, del: Array.isArray(b.del) ? b.del : [] })) });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'info') {
    const str = (x) => (typeof x === 'string' ? x : null);
    const category = b.category && typeof b.category === 'object' ? { id: b.category.id, attrs: b.category.attrs || {} } : null;
    try {
      const descBlocks = Array.isArray(b.descBlocks) ? b.descBlocks : null;   // Shopee: รายละเอียดแบบมีรูปแทรก
      return NextResponse.json({ ok: true, ...(await pf.info({ shop, itemId: String(b.itemId), title: str(b.title), description: str(b.description), category, descBlocks })) });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'stock') {
    const ids = (Array.isArray(b.skuIds) ? b.skuIds : []).map(String).filter((x) => /^\d+$/.test(x));
    const qty = Number(b.qty);
    if (!ids.length || ids.length > 200) return NextResponse.json({ ok: false, error: 'skuIds ต้องมี 1-200 ตัว' }, { status: 400 });
    if (!(Number.isInteger(qty) && qty >= 0 && qty <= 99999)) return NextResponse.json({ ok: false, error: 'qty ไม่ถูกต้อง' }, { status: 400 });
    try {
      const results = await setStockOne((await ctx.params).platform, shop, String(b.itemId), ids, qty);
      return NextResponse.json({ ok: results.every((r) => !r.error), results });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'stock-st') {
    const models = (Array.isArray(b.models) ? b.models : [])
      .map((m) => ({ id: String(m?.model_id ?? ''), sku: String(m?.sku ?? '').trim() }))
      .filter((m) => digits(m.id));
    if (!models.length || models.length > 200) return NextResponse.json({ ok: false, error: 'models ต้องมี 1-200 ตัว' }, { status: 400 });
    try {
      const sb = db();
      const { data: meta } = await sb.from('os_st_meta').select('updated, file_modified').eq('id', 1).maybeSingle();
      if (!meta?.file_modified) return NextResponse.json({ ok: false, error: 'ไม่รู้เวลาไฟล์ ST — กดอัปเดต ST ที่หน้าลงครบไหมก่อน' }, { status: 400 });
      const central = await fetchCentralMeta('ST').catch(() => null);
      if (central?.updated && central.updated !== meta.updated) {
        return NextResponse.json({ ok: false, error: 'ST ในเว็บยังไม่ใช่ไฟล์ล่าสุด — กดอัปเดต ST ที่หน้าลงครบไหมก่อน แล้วกดใหม่' }, { status: 409 });
      }
      const skus = [...new Set(models.map((m) => m.sku).filter(Boolean))];
      const left = new Map();
      if (skus.length) {
        const { data, error } = await sb.rpc('os_auto_zero_remaining', { p_skus: skus, p_since: meta.file_modified });
        if (error) throw new Error('คิดคงเหลือไม่สำเร็จ: ' + error.message);
        for (const r of data || []) left.set(String(r.req).toLowerCase(), Math.max(0, (Number(r.st_qty) || 0) - (Number(r.sold) || 0)));
      }
      const byQty = new Map();
      const notInSt = [];
      for (const m of models) {
        const q = m.sku ? left.get(m.sku.toLowerCase()) : undefined;
        if (q === undefined) { notInSt.push(m.sku || m.id); continue; }
        if (!byQty.has(q)) byQty.set(q, []);
        byQty.get(q).push(m.id);
      }
      const platform = (await ctx.params).platform;
      const results = [];
      for (const [qty, ids] of byQty) {
        for (const r of await setStockOne(platform, shop, String(b.itemId), ids, qty)) results.push({ ...r, qty });
      }
      const set = Object.fromEntries([...byQty].flatMap(([qty, ids]) => ids.map((id) => [id, qty])));
      return NextResponse.json({ ok: results.every((r) => !r.error), results, set, notInSt, stFile: meta.file_modified });
    } catch (e) { return fail(e); }
  }
  if (b.action === 'edit') {
    try {
      return NextResponse.json({ ok: true, ...(await pf.edit({ shop, itemId: String(b.itemId), edits: Array.isArray(b.edits) ? b.edits : [] })) });
    } catch (e) { return fail(e); }
  }
  const add = Array.isArray(b.add) ? b.add.map((l) => (Array.isArray(l) ? l : [])) : [];
  const models = Array.isArray(b.models) ? b.models : [];
  if (models.length > 200) return NextResponse.json({ ok: false, error: 'SKU ใหม่เยอะเกิน (ครั้งละไม่เกิน 200)' }, { status: 400 });
  try {
    // first: ชั้นที่ให้ตัวเลือกใหม่ขึ้นก่อน (สีใหม่เป็นสีแรก) · main/options: รูปที่แก้ค้างในส่วนรูปสินค้า ส่งไปในการกดครั้งเดียวกัน
    const first = Array.isArray(b.first) ? b.first.filter((x) => Number.isInteger(x) && x >= 0 && x < 3) : [];
    const main = Array.isArray(b.main) ? b.main : null;
    const options = b.options && typeof b.options === 'object' && !Array.isArray(b.options) ? b.options : null;
    const r = await pf.add({ shop, itemId: String(b.itemId), add, models, first, main, options });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) { return fail(e); }
}
