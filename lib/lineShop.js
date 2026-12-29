// LINE SHOPPING (MyShop) Open API — เอกสาร https://oaplus.line.biz/information/api-doc
// คนละตัวกับ lib/line.js (อันนั้นส่งข้อความแจ้งเตือน)
//
// คีย์ร้านละ 1 ตัว: OA Plus → Settings → API keys → ใส่ Netlify ชื่อ LINE_SHOPPING_KEY_<ร้าน> (แบบธรรมดา ห้าม secret) แล้ว deploy ใหม่
// จำกัด 50 ครั้ง/วินาที และ 1,000 ครั้ง/นาที ต่อกลุ่ม API · ห้ามยิงหารหัสสินค้าที่ไม่มีอยู่ซ้ำๆ (LINE ปรับ/บล็อกคีย์ได้)
const API = 'https://developers-oaplus.line.biz/myshop/v1';
export const LINE_SHOPS = ['REAL', 'SOLID', 'SAMCHAI'];

const keyOf = (shop) => (process.env[`LINE_SHOPPING_KEY_${shop}`] || '').trim();
export const lineReady = (shop) => LINE_SHOPS.includes(shop) && Boolean(keyOf(shop));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(shop, path, { method = 'GET', params, body } = {}) {
  if (!LINE_SHOPS.includes(shop)) throw new Error(`ไม่รู้จักร้าน LINE ${shop}`);
  const key = keyOf(shop);
  if (!key) throw new Error(`ยังไม่ได้ตั้ง LINE_SHOPPING_KEY_${shop} ใน Netlify`);
  const q = new URLSearchParams(params || {});
  const url = `${API}${path}${q.size ? `?${q}` : ''}`;
  for (let i = 0; ; i += 1) {
    const res = await fetch(url, {
      method,
      headers: { 'X-API-KEY': key, 'User-Agent': 'order-sync', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
    // ถี่เกิน → คำขอไม่ถูกทำ ลองใหม่ได้ · 5xx ลองใหม่เฉพาะการอ่าน (การเขียนอาจสำเร็จไปแล้ว ยิงซ้ำ = สินค้าซ้ำ)
    if (i < 2 && (res.status === 429 || (method === 'GET' && res.status >= 500))) { await sleep(1000 * 2 ** i); continue; }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ไม่ใช่ JSON */ }
    if (!res.ok) {
      const info = json?.info ? ` ${JSON.stringify(json.info)}` : '';
      const err = new Error(`LINE ${method} ${path} ล้มเหลว (${res.status}) ${json?.message || text.slice(0, 200)}${info}`.trim());
      err.status = res.status;
      err.requestId = res.headers.get('x-line-oap-request-id');
      throw err;
    }
    return json;
  }
}

// สินค้าทั้งร้าน (รวมที่ซ่อน) — หน้าละ ~1.3 วินาที หน้าแรกบอกจำนวนหน้า ที่เหลืออ่านพร้อมกันทีละ 4
export async function listProducts(shop) {
  const read = async (page) => call(shop, '/products', { params: { page, perPage: 100 } });
  const first = await read(1);
  const out = [...(first?.data || [])];
  const last = Math.min(200, first?.totalPage || 1);
  for (let page = 2; page <= last; page += 4) {
    const got = await Promise.all([0, 1, 2, 3].map((i) => page + i).filter((n) => n <= last).map(read));
    for (const j of got) out.push(...(j?.data || []));
  }
  // สินค้าถูกเพิ่ม/ลบระหว่างอ่าน ตัวเดิมอาจโผล่สองหน้า
  return [...new Map(out.map((p) => [String(p.id), p])).values()];
}

export async function getProduct(shop, id) {
  const j = await call(shop, '/products', { params: { ids: String(id) } });
  return (j?.data || []).find((p) => String(p.id) === String(id)) || null;
}

export const createProduct = async (shop, body) => { const j = await call(shop, '/products', { method: 'POST', body }); return j?.data ?? j; };
export const updateProduct = (shop, id, body) => call(shop, `/products/${id}`, { method: 'PATCH', body });
export const setDisplay = (shop, id, on) => call(shop, `/products/${id}/display-status/${on ? 'onsale' : 'hide'}`, { method: 'POST' });
export const deleteProduct = (shop, id) => call(shop, `/products/${id}`, { method: 'DELETE' });

// ── คลัง ──
// LINE แยก onHand (รวมของที่ลูกค้าจองไว้) กับ available (ที่ซื้อได้จริง) — เลขที่เราคิดจาก ST คือ "ซื้อได้จริง"
// เอกสารไม่บอกชัดว่า adjust ตั้งเลขไหน จึงดู available ที่ตอบกลับทุกครั้ง ไม่ตรงก็บวก/ลบส่วนต่างให้ตรง
export async function setAvailable(shop, inventoryId, want) {
  const amount = Math.min(99999, Math.max(0, Math.floor(want)));
  const put = async (op, n) => {
    const j = await call(shop, `/inventory/${inventoryId}/${op}`, { method: 'PUT', body: { amount: n } });
    const got = (j?.data ?? j)?.availableNumber;
    if (!Number.isFinite(got)) throw new Error('LINE ไม่ตอบจำนวนคลังกลับมา');
    return got;
  };
  let got = await put('adjust', amount);
  if (got !== amount) got = await put(got > amount ? 'decrease' : 'increase', Math.abs(got - amount));
  if (got !== amount) throw new Error(`ตั้งคลังเป็น ${amount} แต่ LINE แสดง ${got}`);
  return got;
}

// ตั้งคลังตัวเลือกที่ระบุของสินค้าเดียว — รูปแบบเดียวกับ setStock ของร้านอื่น (lib/autoZero.js)
export async function setStock({ shop, productId, skuIds, qty }) {
  const p = await getProduct(shop, productId);
  if (!p) return skuIds.map((id) => ({ skuId: String(id), error: 'ไม่พบสินค้านี้ใน LINE' }));
  const inv = new Map((p.variants || []).map((v) => [String(v.id), v.inventoryId]));
  const out = [];
  for (const id of skuIds.map(String)) {
    try {
      if (!inv.get(id)) throw new Error('ไม่พบตัวเลือกนี้ใน LINE');
      await setAvailable(shop, inv.get(id), qty);
      out.push({ skuId: id, error: null });
    } catch (e) { out.push({ skuId: id, error: String(e.message || e).slice(0, 300) }); }
  }
  return out;
}

// ── ออเดอร์ ──
export const getOrder = async (shop, orderNo) => { const j = await call(shop, `/orders/${encodeURIComponent(orderNo)}`); return j?.data ?? j; };

// เลขออเดอร์ที่ขยับในช่วงเวลา (รายการนี้ไม่มีสินค้า ต้องถามทีละใบต่อ)
export async function listOrderNos(shop, since, until = Date.now()) {
  const at = (t) => `${new Date(t).toISOString().slice(0, 19)}Z`;
  const out = [];
  for (let page = 1; page <= 50; page += 1) {
    const j = await call(shop, '/orders', { params: { page, perPage: 100, sortBy: 'UPDATED_AT', orderBy: 'ASC', startAt: at(since), endAt: at(until) } });
    out.push(...(j?.data || []).map((o) => o.orderNumber));
    if (!j?.data?.length || page >= (j.totalPage || 1)) break;
  }
  return [...new Set(out.filter(Boolean))];
}
