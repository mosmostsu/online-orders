// Thaimart Open API — OAuth + ดึงออเดอร์ + ตั้งคลัง (เอกสาร https://open-api.thaimart.com/)
// คนละทางกับ extensions/thaimart-stock (ส่วนขยาย Chrome ยิงหลังบ้าน Seller Center) — ตัวนี้เป็น API ทางการ
//
// สิทธิ์ที่ได้: อ่านร้าน/สินค้า/ออเดอร์ · แก้สต็อก · อัปเดตการจัดส่ง — ไม่มีสิทธิ์แก้ราคา/ลงสินค้า (ยังต้องใช้ส่วนขยาย)
// access_token ราว 2 ชม. · refresh_token 60 วัน ต่ออายุแล้ววันหมดไม่ขยับ → ทุก 60 วันต้องกดอนุญาตใหม่ (เตือนใน notify/daily)
// ⚠ ตั้ง env ใน Netlify แบบธรรมดา (ห้าม secret — ฟังก์ชันอ่านไม่เห็น) แล้ว deploy ใหม่
import { toStatus } from './status.js';
import { isExpressShipping } from './shipping.js';

const API = () => (process.env.THAIMART_API_URL || 'https://open-api-gateway.marketplus.dev').trim().replace(/\/+$/, '');

function creds() {
  const id = (process.env.THAIMART_CLIENT_ID || '').trim();
  const secret = (process.env.THAIMART_CLIENT_SECRET || '').trim();
  if (!id || !secret) throw new Error('ยังไม่ได้ตั้ง THAIMART_CLIENT_ID / THAIMART_CLIENT_SECRET');
  return { id, secret };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function call(path, { accessToken, params, body, method = body ? 'POST' : 'GET' } = {}) {
  const q = new URLSearchParams(Object.entries(params || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
  const url = `${API()}${path}${q.size ? `?${q}` : ''}`;
  for (let i = 0; ; i += 1) {
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${accessToken}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    // ถี่เกิน → รอแล้วลองใหม่ (คำขอที่โดนปัดไม่ถูกทำ ลองซ้ำได้)
    if (res.status === 429 && i < 2) {
      const ra = Number(res.headers.get('retry-after'));
      await sleep(Math.min(ra > 0 ? ra * 1000 : 1000 * 2 ** i, 5000));
      continue;
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || (json.status?.code ?? 0) !== 0) {
      const err = new Error(`Thaimart ${path} ล้มเหลว: ${res.status} ${json?.status?.description || json?.message || ''}`.trim());
      err.status = res.status;
      throw err;
    }
    return json;
  }
}

// ── โทเคน ─────────────────────────────────────────────────────────────
export function authorizeUrl({ redirectUri, state, challenge }) {
  const q = new URLSearchParams({
    response_type: 'code', client_id: creds().id, redirect_uri: redirectUri, state,
    code_challenge: challenge, code_challenge_method: 'S256',
  });
  return `${API()}/api/v1/oauth/authorize?${q}`;
}

async function token(fields) {
  const { id, secret } = creds();
  const res = await fetch(`${API()}/api/v1/oauth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...fields, client_id: id, client_secret: secret }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    throw new Error(`ขอโทเคน Thaimart ไม่สำเร็จ: ${res.status} ${j.error || ''} ${j.error_description || ''}`.trim());
  }
  return j;
}

export const exchangeCode = ({ code, verifier, redirectUri }) =>
  token({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
export const refreshToken = (rt) => token({ grant_type: 'refresh_token', refresh_token: rt });

// คำตอบโทเคน → คอลัมน์ของ os_shop_tokens
export function tokenPatch(t, prev = {}) {
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token || prev.refresh_token,
    expires_at: new Date(Date.now() + (Number(t.expires_in) || 7200) * 1000).toISOString(),
    // ไม่บอกวันหมดตอนต่ออายุ = ใช้ของเดิม (ต่ออายุไม่ได้ยืดวันหมด)
    refresh_expires_at: t.refresh_token_expires_at || prev.refresh_expires_at || new Date(Date.now() + 60 * 86400000).toISOString(),
    updated_at: new Date().toISOString(),
  };
}

export async function getShop(accessToken) {
  return (await call('/api/v1/shops/me', { accessToken })).data;
}

// ── ออเดอร์ ───────────────────────────────────────────────────────────
// รายการ (/orders) ไม่มีสินค้าในใบ ต้องขอทีละใบ (/orders/{id})
export async function fetchOrder({ accessToken, orderId }) {
  return (await call(`/api/v1/orders/${encodeURIComponent(orderId)}`, { accessToken })).data || null;
}

export async function fetchOrders({ accessToken, since, until = Date.now() }) {
  const ids = new Set();
  // endDate คงที่ตลอดการไล่หน้า ไม่งั้นใบเลื่อนหน้าแล้วหลุด
  for (let page = 1; page <= 50; page += 1) {
    const j = await call('/api/v1/orders', {
      accessToken,
      params: {
        timeRangeField: 'update_time', startDate: new Date(since).toISOString(), endDate: new Date(until).toISOString(),
        page, limit: 100,
      },
    });
    for (const o of j.data || []) ids.add(o.id);
    if (!j.pagination?.hasNext) break;
  }
  const list = [...ids];
  const out = [];
  for (let i = 0; i < list.length; i += 5) {
    out.push(...await Promise.all(list.slice(i, i + 5).map((orderId) => fetchOrder({ accessToken, orderId }))));
  }
  return out.filter(Boolean);
}

const iso = (s) => {
  const d = s ? new Date(s) : null;
  // Go ส่งเวลาว่างเป็น 0001-01-01 ได้
  return d && d.getTime() > 0 ? d.toISOString() : null;
};
const CANCEL_BY = { BUYER: 'BUYER', SELLER: 'SELLER', ADMIN: 'SYSTEM', SYSTEM: 'SYSTEM' };
const MOVING = ['PICKED_UP', 'IN_TRANSIT', 'ON_DELIVERY', 'DETAINED', 'DELIVERED', 'PROBLEMATIC_PROCESSING', 'RETURNED'];

export function normalizeOrder(o, shop) {
  const items = [];
  for (const p of o.products || []) {
    const key = String(p.variantId || p.id || p.sku);
    const same = items.find((x) => x.line_id === key);
    if (same) { same.qty += Number(p.qty) || 0; continue; }
    items.push({
      line_id: key,
      sku: String(p.sku || '').trim(),
      platform_sku_id: p.variantId || null,
      product_name: p.name || null,
      variant: (p.attributes || []).map((a) => a.value).filter(Boolean).join(' / ') || null,
      image_url: p.image || null,
      qty: Number(p.qty) || 0,
      price: Number(p.price) || 0,
      raw: p,
    });
  }

  const status = toStatus('thaimart', o.status);
  const updated = iso(o.updatedAt);
  const f = o.fulfillment || {};
  const moves = (f.fulfillmentStatus || []).filter((x) => MOVING.includes(x.status)).map((x) => iso(x.updatedAt)).filter(Boolean).sort();
  const sent = ['shipped', 'delivered', 'done'].includes(status) || moves.length > 0 || Boolean(iso(o.deliveredAt));
  // มีเลขพัสดุ = กดเตรียมส่งแล้ว ของถูกหยิบมาแพ็ค (ใช้ได้แม้ภายหลังถูกยกเลิก)
  const arranged = status === 'packed' || sent || (status === 'cancelled' && Boolean(f.trackingNumber));
  const cancelled = status === 'cancelled';
  // ไม่เก็บที่อยู่/เบอร์ผู้ซื้อ — งานของเว็บนี้ไม่ได้ใช้ (ข้อกำหนด Open API + PDPA)
  const { address, ...raw } = o;

  return {
    order: {
      platform: 'thaimart',
      shop,
      order_id: String(o.orderNo || o.id),   // เลขที่ร้านเห็นใน Seller Center · id สำหรับยิง API อยู่ใน raw.id
      status,
      raw_status: o.status || null,
      buyer: address?.name || null,
      total: Number(o.totalPrice) || 0,
      currency: 'THB',
      ship_by: iso(o.autoCancelAt),   // เลยเวลานี้ Thaimart ยกเลิกให้เอง
      is_cod: false,
      item_count: items.reduce((s, i) => s + i.qty, 0),
      ordered_at: iso(o.createdAt),
      platform_updated_at: updated,
      paid_at: iso(o.payment?.paidAt),
      rts_at: arranged ? updated : null,
      collected_at: sent ? (moves[0] || iso(o.deliveredAt) || updated) : null,
      cancelled_at: cancelled ? (iso(o.cancelDetail?.cancelledAt) || updated) : null,
      cancel_reason: o.cancelDetail?.reason || null,
      cancel_by: CANCEL_BY[o.cancelDetail?.actor?.role] || null,
      tracking_no: f.trackingNumber || null,
      carrier: status === 'to_ship' ? null : f.name || null,
      is_express: isExpressShipping(f.name),
      raw,
      synced_at: new Date().toISOString(),
    },
    items,
  };
}

// ── คลัง ──────────────────────────────────────────────────────────────
// v2: ≤50 ตะกร้า และ ≤400 ตัวเลือก/ตะกร้า ต่อคำขอ · ค่าที่ส่ง = จำนวนที่ขายได้ (ทับ ไม่ใช่บวก)
// ทั้งคำขอผ่านหรือพังพร้อมกัน — ตัวเลือกเดียวเสียทำทั้งชุดไม่ผ่าน จึงผ่าครึ่งหาตัวเสียแล้วส่งที่เหลือต่อ
// rows = [{ productId, variantId, qty }] → [{ variantId, error }]
export async function pushStockRows({ accessToken, rows }) {
  const uniq = [...new Map(rows.map((r) => [String(r.variantId), r])).values()];
  const byProduct = new Map();
  for (const r of uniq) {
    if (!byProduct.has(r.productId)) byProduct.set(r.productId, []);
    byProduct.get(r.productId).push(r);
  }
  const groups = [];
  for (const [productId, list] of byProduct) {
    for (let i = 0; i < list.length; i += 400) groups.push({ productId, list: list.slice(i, i + 400) });
  }

  const out = [];
  const done = (gs, error) => { for (const g of gs) for (const r of g.list) out.push({ variantId: String(r.variantId), error }); };
  async function send(gs) {
    try {
      await call('/api/v2/products/stock', {
        accessToken,
        body: {
          products: gs.map((g) => ({
            productId: String(g.productId),
            stocks: g.list.map((r) => ({ variantId: String(r.variantId), quantity: Math.min(999999, Math.max(0, Math.floor(Number(r.qty) || 0))) })),
          })),
        },
      });
      done(gs, null);
    } catch (e) {
      const msg = String(e.message || e).slice(0, 300);
      // ผ่าครึ่งเฉพาะข้อมูลไม่ผ่าน (400/404/422) — โทเคนเสีย/ล่ม/ถี่เกิน ลองต่อก็พังเหมือนเดิม
      if (![400, 404, 422].includes(e.status)) return done(gs, msg);
      if (gs.length > 1) {
        const m = Math.ceil(gs.length / 2);
        await send(gs.slice(0, m));
        await send(gs.slice(m));
      } else if (gs[0].list.length > 1) {
        const { productId, list } = gs[0];
        const m = Math.ceil(list.length / 2);
        await send([{ productId, list: list.slice(0, m) }]);
        await send([{ productId, list: list.slice(m) }]);
      } else done(gs, msg);
    }
    return undefined;
  }
  // ตะกร้าเดียวกันที่ถูกแบ่งก้อนไม่อยู่ในคำขอเดียวกัน (เกิน 400) — ปกติไม่มีตะกร้าใหญ่ขนาดนั้น
  for (let i = 0; i < groups.length; i += 50) await send(groups.slice(i, i + 50));
  return out;
}

// รูปแบบเดียวกับ setStock ของแพลตฟอร์มอื่น (lib/autoZero.js)
export async function setStock({ accessToken, productId, skuIds, qty }) {
  const res = await pushStockRows({ accessToken, rows: skuIds.map((variantId) => ({ productId, variantId, qty })) });
  return res.map((r) => ({ skuId: r.variantId, error: r.error }));
}
