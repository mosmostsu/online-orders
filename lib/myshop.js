// LINE MyShop (LINE SHOPPING API) — https://developers-oaplus.line.biz/myshop/v1 · เอกสารเต็มอยู่หลังล็อกอิน oaplus.line.biz/information/api-doc
//
// คีย์ออกเองจากหลังร้าน (ตั้งค่า → API Key) ร้านละคีย์ ไม่มีวันหมดอายุให้ต่อ → เก็บใน Netlify ไม่ผ่าน os_shop_tokens
//   MYSHOP_KEY_REAL / MYSHOP_KEY_SOLID · 1 LINE OA มี MyShop ได้ร้านเดียว สองร้าน = สอง OA สองคีย์
// ยืนยันกับร้านจริงแล้ว (โน้ตบุ๊ก Colab เดิม): GET /products, PUT /inventory/{id}/adjust
// ยังไม่เคยยิงจริง (รู้จากบทความ LINE Developers TH): POST /products, PATCH /products/{id}/prices, display-status, GET /orders
const API = 'https://developers-oaplus.line.biz/myshop/v1';
export const MYSHOP_SHOPS = ['REAL', 'SOLID'];

export const keyOf = (shop) => (MYSHOP_SHOPS.includes(shop) ? (process.env[`MYSHOP_KEY_${shop}`] || '').trim() : '');
// สวิตช์เขียนคลังจริง — รวมทั้งตัดคลังอัตโนมัติ (lib/autoZero.js)
export const stockLive = (shop) => process.env.MYSHOP_STOCK === 'on' && Boolean(keyOf(shop));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function call(shop, path, { method = 'GET', params, body } = {}) {
  const key = keyOf(shop);
  if (!key) throw new Error(`ยังไม่ได้ตั้ง MYSHOP_KEY_${shop} ที่ Netlify`);
  const q = new URLSearchParams(params || {});
  for (let i = 0; ; i += 1) {
    const res = await fetch(`${API}${path}${q.size ? `?${q}` : ''}`, {
      method,
      headers: { 'x-api-key': key, 'user-agent': 'order-sync', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 429 && i < 2) { await sleep(1000 * 2 ** i); continue; }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* ไม่ใช่ JSON */ }
    if (!res.ok) {
      const err = new Error(`MyShop ${method} ${path} ล้มเหลว: ${res.status} ${json?.message || json?.error || text.slice(0, 200)}`.trim());
      err.status = res.status;
      throw err;
    }
    return json;
  }
}

// ทั้งร้าน — หน้าแรกบอกจำนวนหน้า ที่เหลือยิงพร้อมกันทีละ 4
export async function listProducts(shop) {
  const page = (n) => call(shop, '/products', { params: { perPage: 100, page: n } });
  const first = await page(1);
  const out = [...(first?.data || [])];
  const total = Number(first?.totalPage) || 1;
  for (let n = 2; n <= total; n += 4) {
    const got = await Promise.all(Array.from({ length: Math.min(4, total - n + 1) }, (_, i) => page(n + i)));
    for (const g of got) out.push(...(g?.data || []));
  }
  // จำนวนไม่ครบ = มีหน้าหลุด ห้ามเอาไปตัดสินว่าตะกร้าไหนถูกลบ
  if (first?.totalRow !== undefined && out.length < Number(first.totalRow)) throw new Error(`MyShop ส่งสินค้ามา ${out.length} จาก ${first.totalRow}`);
  return out;
}

// ตั้งจำนวนที่ขายได้ (ทับ ไม่ใช่บวก)
// amount ตั้ง "ของในมือ" (onHand) ซึ่ง LINE นับรวมใบจอง/รอส่ง — ถ้าร้านมีใบค้าง available จะต่ำกว่าที่ขอ จึงบวกใบค้างแล้วยิงซ้ำ
export async function setAvailable(shop, inventoryId, want) {
  const put = (amount) => call(shop, `/inventory/${encodeURIComponent(inventoryId)}/adjust`, { method: 'PUT', body: { amount } });
  const qty = Math.max(0, Math.floor(Number(want) || 0));
  let r = await put(qty);
  const held = (Number(r?.reservedAmount) || 0) + (Number(r?.readyToShipAmount) || 0);
  if (held > 0 && r.onHandAmount === qty && r.availableNumber < qty) r = await put(qty + held);
  return r;
}

export const createProduct = (shop, body) => call(shop, '/products', { method: 'POST', body });
export const updatePrices = (shop, id, body) => call(shop, `/products/${id}/prices`, { method: 'PATCH', body });
export const setDisplay = (shop, id, on) => call(shop, `/products/${id}/display-status/${on ? 'onsale' : 'hide'}`, { method: 'POST' });

// รูปแบบเดียวกับ setStock ของแพลตฟอร์มอื่น (lib/autoZero.js) — skuIds = "variantId:inventoryId"
export async function setStock({ shop, skuIds, qty }) {
  return Promise.all(skuIds.map(async (id) => {
    try {
      await setAvailable(shop, String(id).split(':')[1], qty);
      return { skuId: String(id), error: null };
    } catch (e) {
      return { skuId: String(id), error: String(e.message || e).slice(0, 300) };
    }
  }));
}
