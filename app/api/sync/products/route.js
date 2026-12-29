// ดึงรายการสินค้าทั้งร้าน (ตะกร้า + ตัวเลือกสี/ไซส์ + ราคา + ราคาพิเศษ + คลัง) → os_listings (ดู supabase/030)
//
// ทั้งสองแพลตฟอร์มเป็น 2 ขั้นเหมือนกัน:
//   1. ขอรายชื่อตะกร้าทั้งร้าน (ได้แค่ id + เวลาแก้ไขล่าสุด) — เร็ว ครั้งละ 100
//   2. ถามรายละเอียดเฉพาะตะกร้าที่ใหม่/ถูกแก้/ข้อมูลเก่าเกิน STALE_HOURS — ช้า Shopee ต้องถามตัวเลือกทีละตะกร้า
// คลังลดตามออเดอร์โดยที่เวลาแก้ไขของตะกร้าอาจไม่ขยับ จึงต้องมีรอบไล่ของเก่าด้วย ไม่ใช่ดูแค่ตัวที่ถูกแก้
//
// หนึ่งรอบมีงบเวลา ~17 วินาที (Netlify ตัดที่ ~26) ทำไม่หมดก็คืน more: true ให้ปุ่ม/cron เรียกต่อ
// ไม่ต้องจำ cursor — ตะกร้าที่ทำแล้วได้ synced_at ใหม่ รอบถัดไปจะข้ามเอง
//
// เรียกได้ 2 ทาง: ปุ่มบนหน้าเว็บ (POST) หรือ cron ยิงมาพร้อม ?key=SYNC_SECRET
// ?platform=shopee&shop=REAL — ทำร้านเดียว (ปุ่มในหน้า /product ส่งร้านที่เปิดดูอยู่มา)
//
// ThisShop ต่างออกไป: ไม่มีเวลาแก้ไขให้เทียบ และช้าตามจำนวนตัวเลือก (ดู lib/thisshop.js ITEM_PAGE_SIZE)
// จึงไล่ทีละหน้าเล็กๆ ตามตัวชี้ใน os_listing_cursor ครบรอบแล้ววนใหม่ (ทั้งร้าน ~1,250 ตะกร้า ใช้ ~10 รอบ)
import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import * as shopee from '@/lib/shopee';
import * as tiktok from '@/lib/tiktok';
import * as lazada from '@/lib/lazada';
import * as thisshop from '@/lib/thisshop';
import {
  saveListings, storedListings, removeListings, getCursor, setCursor, removeUntouched,
} from '@/lib/listings';
import { listShops, usableToken } from '@/lib/tokens';
import { lineShops, syncLineListings } from '@/lib/lineSync';
import { db } from '@/lib/supabase';
import { keepTiktokPromo } from '@/lib/discounts';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const TIME_BUDGET_MS = 17000;
const STALE_HOURS = 3;
const LOCK_MS = 60000;
const PLATFORMS = ['shopee', 'tiktok', 'lazada', 'thisshop', 'line'];
const LZ_PARALLEL = 4;   // Lazada หน้าละ 10 ตะกร้า ยิงพร้อมกัน 4 หน้า ≈ 40 ตะกร้าต่อ ~3 วินาที
const TS_PARALLEL = 8;   // หน้าละ 2 ตะกร้า ยิงพร้อมกัน 8 หน้าแล้วไม่พลาด (หน้าละ 10 ยิง 8 พร้อมกันเคยโดน "connection timed out")

// ทำทีละ n งานพร้อมกัน — ยิงทีละตัวช้าเกิน ยิงทั้งหมดพร้อมกันโดนแพลตฟอร์มจำกัดความถี่
async function pool(list, n, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  }));
  return out;
}

async function isRunning(sb, platform, shop) {
  const { data } = await sb.from('os_sync_log')
    .select('started_at, finished_at')
    .eq('platform', `listings:${platform}`).eq('shop', shop)
    .order('started_at', { ascending: false })
    .limit(1).maybeSingle();
  if (!data || data.finished_at) return false;
  return Date.now() - new Date(data.started_at).getTime() < LOCK_MS;
}

// เทียบรายชื่อจากแพลตฟอร์มกับที่เก็บไว้ → ตะกร้าที่ต้องดึงรายละเอียด (ใหม่/ถูกแก้ก่อน แล้วค่อยของเก่าสุด)
function pickTodo(remote, stored) {
  const byId = new Map(stored.map((s) => [s.product_id, s]));
  const staleBefore = Date.now() - STALE_HOURS * 3600000;
  const changed = [], stale = [];
  for (const r of remote) {
    const s = byId.get(r.id);
    if (!s || !s.remote_updated_at || (r.updatedAt && new Date(s.remote_updated_at).getTime() < r.updatedAt)) {
      changed.push(r.id);
    } else if (new Date(s.synced_at).getTime() < staleBefore) {
      stale.push({ id: r.id, at: new Date(s.synced_at).getTime() });
    }
  }
  stale.sort((a, b) => a.at - b.at);
  const alive = new Set(remote.map((r) => r.id));
  const gone = stored.map((s) => s.product_id).filter((id) => !alive.has(id));
  return { todo: [...changed, ...stale.map((x) => x.id)], gone };
}

async function syncShopee(row, t0) {
  const auth = { accessToken: row.access_token, shopId: row.shop_id, partner: row };
  const remote = (await shopee.listItemIds(auth))
    .map((it) => ({ id: String(it.item_id), updatedAt: it.update_time ? it.update_time * 1000 : null }));
  const remoteAt = new Map(remote.map((r) => [r.id, r.updatedAt ? new Date(r.updatedAt).toISOString() : null]));
  const { todo, gone } = pickTodo(remote, await storedListings('shopee', row.shop));
  const removed = await removeListings('shopee', row.shop, gone);

  let saved = 0, done = 0;
  const failedIds = [];
  for (let i = 0; i < todo.length; i += 50) {
    if (Date.now() - t0 > TIME_BUDGET_MS) break;
    const chunk = todo.slice(i, i + 50);
    const bases = await shopee.getItemBaseInfo({ ...auth, itemIds: chunk });
    // ตะกร้าที่ get_model_list ล้มซ้ำหลัง retry (Shopee error_server เฉพาะตัว) ข้ามไป ไม่ให้ลากทั้งชุด
    // ไม่บันทึกครึ่งๆ กลางๆ — synced_at ไม่ขยับ รอบหน้าจะลองใหม่เอง
    const items = (await pool(bases, 8, async (b) => {
      try {
        const models = b.has_model ? await shopee.getModelList({ ...auth, itemId: b.item_id }) : null;
        return shopee.normalizeListing(b, models, row.shop);
      } catch (e) {
        failedIds.push({ id: String(b.item_id), error: e.message });
        return null;
      }
    })).filter(Boolean);
    // ตะกร้าที่ Shopee ลบ (SHOPEE_DELETE) get_item_base_info ไม่ตอบ — ยังต้องโชว์ในแท็บการละเมิดแบบหลังร้าน
    const gotIds = new Set(bases.map((b) => String(b.item_id)));
    const missing = chunk.filter((id) => !gotIds.has(id));
    // เหตุผลที่ติดการละเมิด — ถามเฉพาะตัวที่ถูกแบน/ลดการมองเห็น/ถูกลบ พังก็แค่ไม่มีเหตุผลโชว์ ไม่ให้ทั้งรอบพัง
    const flagged = [
      ...items.filter((x) => x.listing.deboost || ['BANNED', 'SHOPEE_DELETE'].includes(x.listing.status)).map((x) => x.listing.product_id),
      ...missing,
    ];
    if (flagged.length) {
      const why = await shopee.getViolations({ ...auth, itemIds: flagged }).catch(() => new Map());
      for (const x of items) if (why.has(x.listing.product_id)) x.listing.violation = why.get(x.listing.product_id).details;
      for (const id of missing) {
        const w = why.get(id);
        if (!w) continue;   // ถามไม่ได้ทั้งสองทาง — รอบหน้าลองใหม่
        items.push({
          listing: {
            platform: 'shopee', shop: row.shop, product_id: id, title: w.name, thumb_url: null,
            status: w.status, item_sku: null, deboost: false, violation: w.details,
            remote_updated_at: remoteAt.get(id) || null, remote_created_at: null,
          },
          skus: [],
        });
      }
    }
    // ยอดขายสะสม ("ทั้งหมด" ในหน้า /summary) — พังก็แค่ไม่มีตัวเลข ไม่ให้ทั้งรอบพัง
    const sales = await shopee.getItemSales({ ...auth, itemIds: items.map((x) => x.listing.product_id) }).catch(() => new Map());
    for (const x of items) if (sales.has(x.listing.product_id)) x.listing.sold_total = sales.get(x.listing.product_id);
    saved += await saveListings(items);
    done += chunk.length;
  }
  return { total: remote.length, todo: todo.length, saved, removed, left: todo.length - done, failed: failedIds };
}

async function syncTiktok(row, t0) {
  const auth = { accessToken: row.access_token, shopCipher: row.shop_cipher };
  const remote = (await tiktok.searchProductIds(auth))
    .map((p) => ({ id: String(p.id), updatedAt: p.update_time ? p.update_time * 1000 : null }));
  const { todo, gone } = pickTodo(remote, await storedListings('tiktok', row.shop));
  const removed = await removeListings('tiktok', row.shop, gone);

  let saved = 0, done = 0;
  for (let i = 0; i < todo.length; i += 30) {
    if (Date.now() - t0 > TIME_BUDGET_MS) break;
    const chunk = todo.slice(i, i + 30);
    const items = await pool(chunk, 6, async (productId) => {
      try {
        return tiktok.normalizeListing(await tiktok.getProduct({ ...auth, productId }), row.shop);
      } catch {
        return null;   // ตะกร้าที่เพิ่งถูกลบระหว่างรอบ — รอบหน้าจะหายจากรายชื่อเอง
      }
    });
    // Product API ไม่มีราคาโปร — คงราคาโปรเดิม (เติมจากโปรโดย /api/sync/tiktok-promo)
    saved += await saveListings(await keepTiktokPromo(row.shop, items.filter(Boolean)));
    done += chunk.length;
  }
  return { total: remote.length, todo: todo.length, saved, removed, left: todo.length - done };
}

async function syncThisshop(row, t0) {
  const token = await thisshop.getToken();
  let { next_page: page, pass_started_at: passStart } = await getCursor('thisshop', row.shop);
  let saved = 0, failed = 0, end = false, total = null;

  // หน้าละไม่เกิน 10 วินาที — เริ่มชุดใหม่ได้ถึง 13 วินาที จบช้าสุด ~23 ก่อน Netlify ตัดที่ ~26
  // ยกเว้นหน้าแรกของชุด ได้เวลาเท่าที่งบเหลือ (สูงสุด ~21 วินาทีในชุดแรก) — หน้าที่มีหลายร้อยตัวเลือก
  // ช้ากว่า 10 วินาทีเสมอ ถ้าให้เวลาเท่ากันหมด ตัวชี้จะค้างหน้านั้นไปตลอด (เคยค้างหน้าเดิมทั้งชั่วโมง)
  while (!end && Date.now() - t0 < TIME_BUDGET_MS - 4000) {
    const headMs = Math.max(10000, 23000 - (Date.now() - t0));
    const pages = Array.from({ length: TS_PARALLEL }, (_, i) => page + i);
    const got = await Promise.all(pages.map((n, i) =>
      thisshop.listItemsPage(token, n, i === 0 ? headMs : 10000).catch(() => null)));
    // บันทึกทุกหน้าที่ได้ แต่เดินตัวชี้ได้เฉพาะหน้าที่สำเร็จติดกันจากหน้าแรก — หน้าที่หลุดลองใหม่รอบหน้า
    const items = [];
    let gap = false;
    for (const g of got) {
      if (!g) { failed++; gap = true; continue; }
      total = g.total ?? total;
      items.push(...g.items.map((spu) => thisshop.normalizeListing(spu, row.shop)));
      if (gap) continue;
      page++;
      if (g.items.length < thisshop.ITEM_PAGE_SIZE) { end = true; break; }
    }
    saved += await saveListings(items);
    if (got[0] === null) break;   // หน้าแรกของชุดยังไม่มา ไม่ต้องดันต่อ
  }

  let removed = 0;
  if (end) {
    removed = await removeUntouched('thisshop', row.shop, passStart);
    page = 1;
    passStart = new Date().toISOString();
  }
  await setCursor('thisshop', row.shop, page, passStart);
  const pagesAll = total ? Math.ceil(total / thisshop.ITEM_PAGE_SIZE) : null;
  return {
    total, saved, removed, failed, next_page: page,
    left: end ? 0 : pagesAll ? Math.max(1, pagesAll - page + 1) : 1,
  };
}

// Lazada: /products/get ให้ตะกร้าพร้อมตัวเลือก ราคา คลัง มาในก้อนเดียว ไม่ต้องถามรายละเอียดแยก — ไล่ทีละหน้าตามตัวชี้
// สถานะตะกร้า = filter ที่ถามเจอ (live/inactive/pending/rejected) จึงไล่ทีละ filter ต่อกัน
// ตัวชี้ใน os_listing_cursor.next_page เก็บเป็น (ลำดับ filter × 10000 + เลขหน้า) ครบทุก filter แล้ววนใหม่
// และลบตะกร้าที่ไม่ถูกแตะตั้งแต่เริ่มรอบ (ลบจากร้านไปแล้ว) เหมือน ThisShop
async function syncLazada(row, t0) {
  const F = lazada.PRODUCT_FILTERS;
  let { next_page: cur, pass_started_at: passStart } = await getCursor('lazada', row.shop);
  let fi = Math.floor(cur / 10000);
  let pageNo = cur % 10000 || 1;
  let saved = 0, total = 0;

  // ยิงทีละ LZ_PARALLEL หน้าพร้อมกัน (หน้าละ 10 ใช้ ~3 วินาที) — เดินตัวชี้ได้เฉพาะหน้าที่สำเร็จติดกันจากหน้าแรก
  // หน้าที่หลุด (ServiceTimeout) ลองใหม่รอบหน้า เหมือน ThisShop
  // ยิงพร้อมกันแล้ว Lazada ช้าลง ชุดหนึ่งกินได้ถึง ~10 วินาที (วัดจริง: บางรอบจบที่ 29 วินาที) จึงเลิกเริ่มชุดใหม่เร็วกว่าเจ้าอื่น
  while (fi < F.length && Date.now() - t0 < TIME_BUDGET_MS - 8000) {
    const pages = Array.from({ length: LZ_PARALLEL }, (_, i) => pageNo + i);
    const got = await Promise.all(pages.map((n) => lazada.listProductsPage({
      accessToken: row.access_token, filter: F[fi].filter, page: n - 1,
    }).catch(() => null)));
    if (!got[0]) break;   // หน้าแรกของชุดยังไม่มา ไม่ต้องดันต่อ
    let end = false;
    for (const g of got) {
      if (!g) break;
      saved += await saveListings(g.products.map((p) => lazada.normalizeListing(p, row.shop, F[fi].status)));
      total += g.products.length;
      pageNo++;
      if (g.products.length < lazada.PRODUCT_PAGE_SIZE) { end = true; break; }
    }
    if (end) { fi++; pageNo = 1; }
  }

  let removed = 0;
  const finished = fi >= F.length;
  if (finished) {
    removed = await removeUntouched('lazada', row.shop, passStart);
    fi = 0; pageNo = 1;
    passStart = new Date().toISOString();
  }
  await setCursor('lazada', row.shop, fi * 10000 + pageNo, passStart);
  // จำนวนตะกร้าในร้านที่เก็บไว้ — ให้ปุ่มซิงก์โชว์ความคืบหน้า "ได้ xx/yy" (Lazada ไม่บอกจำนวนทั้งหมดล่วงหน้า)
  const { count: expect } = await db().from('os_listings').select('product_id', { count: 'exact', head: true })
    .eq('platform', 'lazada').eq('shop', row.shop).then((x) => x, () => ({ count: null }));
  return { total, saved, removed, left: finished ? 0 : 1, expect: expect ?? null };
}

async function run(req) {
  const t0 = Date.now();
  const url = new URL(req.url);
  const pf = url.searchParams.get('platform');
  const shopFilter = url.searchParams.get('shop') || null;
  const sb = db();

  const platforms = PLATFORMS.includes(pf) ? [pf] : PLATFORMS;
  const shops = [];
  for (const p of platforms) {
    // ThisShop ไม่มีแถวใน os_shop_tokens (ขอโทเคนสดด้วย appId+appSecret ทุกครั้ง) มีร้านเดียว
    const list = p === 'thisshop'
      ? (process.env.THISSHOP_APP_ID ? [{ platform: 'thisshop', shop: 'THISSHOP' }] : [])
      : p === 'line' ? lineShops() : await listShops(p);
    for (const s of list) if (!shopFilter || s.shop === shopFilter) shops.push(s);
  }
  if (!shops.length) return NextResponse.json({ ok: false, error: 'ไม่พบร้านที่ผูกไว้' }, { status: 400 });

  const result = [];
  let more = false;
  for (const row of shops) {
    if (Date.now() - t0 > TIME_BUDGET_MS) { more = true; break; }
    if (await isRunning(sb, row.platform, row.shop)) {
      result.push({ platform: row.platform, shop: row.shop, skipped: 'รอบก่อนยังทำงานอยู่' });
      more = true;
      continue;
    }
    const { data: logRow } = await sb.from('os_sync_log')
      .insert({ platform: `listings:${row.platform}`, shop: row.shop, started_at: new Date().toISOString() })
      .select('id').maybeSingle();
    try {
      const r = row.platform === 'thisshop' ? await syncThisshop(row, t0)
        : row.platform === 'line' ? await syncLineListings(row.shop)
        : row.platform === 'shopee' ? await syncShopee(await usableToken(row), t0)
          : row.platform === 'lazada' ? await syncLazada(await usableToken(row), t0)
            : await syncTiktok(await usableToken(row), t0);
      if (r.left > 0) more = true;
      await sb.from('os_sync_log')
        .update({ finished_at: new Date().toISOString(), fetched: r.total, upserted: r.saved, ok: true })
        .eq('id', logRow?.id);
      result.push({ platform: row.platform, shop: row.shop, ...r });
    } catch (e) {
      const msg = String(e.message || e);
      await sb.from('os_sync_log')
        .update({ finished_at: new Date().toISOString(), ok: false, error: msg })
        .eq('id', logRow?.id);
      result.push({ platform: row.platform, shop: row.shop, error: msg });
    }
  }

  // หน้า /product จำรายการไว้ 2 นาที (unstable_cache แท็ก 'listings') — มีของใหม่ก็ล้างเลย
  if (result.some((r) => r.saved > 0 || r.removed > 0)) {
    revalidateTag('listings');
    // รายการ "SKU ไหนลงร้านไหนแล้ว" ของหน้า /allsite (supabase/036) — ไม่ถี่กว่าทุก 10 นาที
    // พังก็ไม่ให้รอบดึงสินค้าพัง หน้า /allsite แค่ช้าไปหน่อย
    const { data: refreshed } = await sb.rpc('os_st_on_refresh', { p_min_age: 600 }).then((r) => r, () => ({}));
    if (refreshed > 0) revalidateTag('allsite');
  }

  return NextResponse.json({ ok: true, more, seconds: Math.round((Date.now() - t0) / 1000), result });
}

export async function GET(req) {
  const key = new URL(req.url).searchParams.get('key');
  if (process.env.SYNC_SECRET && key !== process.env.SYNC_SECRET) {
    return NextResponse.json({ ok: false, error: 'key ไม่ถูกต้อง' }, { status: 401 });
  }
  return run(req);
}

export async function POST(req) {
  return run(req);
}
