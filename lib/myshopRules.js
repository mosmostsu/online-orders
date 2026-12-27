// กติกาของ LINE MyShop (ฟังก์ชันล้วน ไม่ยิงเน็ต ทดสอบด้วย node --test lib/myshop.test.mjs)
//
// โครงสินค้าอ้างจากคำตอบจริงของ GET /products ร้าน REAL (โน้ตบุ๊ก Colab เดิมของร้าน) และบทความเปิดตัว API ของ LINE Developers TH
//   price = ราคาเต็มต่อตัวเลือก · instantDiscount = ส่วนลดเป็น "บาท" ค่าเดียวทั้งตะกร้า (2000 − 200 = discountedPrice 1800)
import { cleanTitle, htmlToText } from './productModel.js';

const low = (s) => String(s || '').trim().toLowerCase();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MAX_IMAGES = 7;      // มากสุดที่เห็นในตะกร้าจริงของร้าน (ยังไม่เจอเพดานในเอกสาร)
const MAX_VARIANTS = 100;  // ตัวเลือกต่อตะกร้า ≤100 และ ≤2 ชั้น — จากคู่มือภายนอก ยังไม่ได้ยืนยันกับ LINE

// ตัดคลัง/ราคาต้องใช้เลขคนละตัว (inventoryId / variantId) แต่ os_listing_skus มีช่องเดียว → เก็บคู่กัน
export const encodeSkuId = (v) => `${v.id}:${v.inventoryId}`;
export const decodeSkuId = (s) => { const [variantId, inventoryId] = String(s).split(':'); return { variantId, inventoryId }; };

export function normalizeListing(p, shop) {
  return {
    listing: {
      platform: 'myshop', shop, product_id: String(p.id), title: p.name || null, thumb_url: p.imageUrls?.[0] || null,
      status: p.isDisplay ? 'NORMAL' : 'UNLIST', item_sku: p.code || null, remote_updated_at: null, remote_created_at: null,
    },
    skus: (p.variants || []).map((v, sort) => ({
      platform: 'myshop', shop, product_id: String(p.id), sku_id: encodeSkuId(v), seller_sku: String(v.sku || '').trim() || null,
      variant: (v.options || []).map((o) => o.value).filter(Boolean).join(' / ') || null,
      price: Number(v.price) || 0,
      promo_price: v.discountedPrice > 0 && v.discountedPrice < v.price ? Number(v.discountedPrice) : null,
      stock: Number(v.availableNumber) || 0, image_url: v.imageUrl || null, sort,
    })),
  };
}

// ราคาป้ายของทุกตัวเลือก + ส่วนลด % → ค่าที่ต้องส่ง
// ส่วนลดของ MyShop เป็นบาทเท่ากันทั้งตะกร้า: ป้ายเท่ากันทุกไซส์ = โชว์ราคาเต็มขีดฆ่าได้ · ป้ายไม่เท่ากัน = ลดลงในราคาเลย ไม่งั้น % เพี้ยน
export function priceFor(labels, pct = 0) {
  if (!(pct > 0)) return { prices: labels, instantDiscount: 0 };
  if (pct >= 100) throw new Error('ส่วนลดต้องน้อยกว่า 100%');
  if (new Set(labels).size === 1) return { prices: labels, instantDiscount: Math.round((labels[0] * pct) / 100) };
  return { prices: labels.map((p) => Math.round((p * (100 - pct)) / 100)), instantDiscount: 0 };
}

// หมวดที่ร้านเคยใช้จริงเท่านั้น (รหัสจาก GET /products) — นอกนั้นคืน null ให้เลือกเอง ไม่เดารหัส
// เพิ่มหมวดเสื้อผ้า/อุปกรณ์ได้จากแท็บ "ตัวเลือกหมวดสินค้า" ในแบบฟอร์มอัปเดตข้อมูลสินค้าแบบชุดของ MyShop
export const CATEGORIES = {
  54: 'เสื้อผ้า Unisex>หมวก', 61: 'กระเป๋า>กระเป๋าสะพาย', 62: 'กระเป๋า>กระเป๋าเป้', 68: 'รองเท้า>รองเท้าผู้ชาย',
  69: 'รองเท้า>รองเท้าผู้หญิง', 70: 'รองเท้า>รองเท้าสำหรับทุกเพศ', 144: 'อุปกรณ์กีฬา>ฟุตบอล',
};
export function guessCategory(title) {
  const t = String(title || '');
  if (/รองเท้า/.test(t)) {
    if (/ฟุตบอล|สตั๊ด|ฟุตซอล|ร้อยปุ่ม/.test(t)) return 144;
    if (/ผู้หญิง|หญิง|women/i.test(t)) return 69;
    if (/ผู้ชาย|ชาย|\bmen/i.test(t)) return 68;
    return 70;
  }
  if (/กระเป๋าเป้/.test(t)) return 62;
  if (/กระเป๋าสะพาย/.test(t)) return 61;
  if (/หมวก/.test(t) && !/ว่ายน้ำ/.test(t)) return 54;
  return null;
}

// โมเดลสินค้ากลาง (lib/productModel.js) → ก้อนที่ส่ง POST /products
//   label: Map(sku ตัวเล็ก → ราคาป้ายใน DC) ไม่มีใช้ราคาเต็มของต้นทาง · stock: Map(sku ตัวเล็ก → จำนวนที่ขายได้) ไม่มี = 0
export function buildProduct(m, { categoryId, label = new Map(), stock = new Map(), pct = 0 }) {
  const vs = m.variants || [];
  if (!categoryId) throw new Error('ยังไม่รู้หมวดของ MyShop — เลือกหมวดก่อน');
  if (!vs.length) throw new Error('ไม่มีตัวเลือก (SKU) เลย');
  if (vs.length > MAX_VARIANTS) throw new Error(`ตัวเลือก ${vs.length} ตัว เกิน ${MAX_VARIANTS} — ต้องแยกตะกร้า`);
  if (vs.some((v) => !v.sku)) throw new Error('มีตัวเลือกที่ไม่มีรหัส SKU');
  const dup = vs.map((v) => low(v.sku)).filter((s, i, a) => a.indexOf(s) !== i);
  if (dup.length) throw new Error(`รหัส SKU ซ้ำกันในตะกร้า (${[...new Set(dup)].slice(0, 3).join(', ')})`);
  if (!m.images?.length) throw new Error('ไม่มีรูปสินค้า');
  const depth = Math.max(...vs.map((v) => (v.options || []).length));
  if (depth > 2) throw new Error('มีตัวเลือกเกิน 2 ชั้น');

  const labels = vs.map((v) => label.get(low(v.sku)) || v.price);
  if (labels.some((p) => !(p > 0))) throw new Error('มีตัวเลือกที่ราคาเป็น 0');
  const { prices, instantDiscount } = priceFor(labels, pct);
  const name = cleanTitle(m.title) || m.title;
  const text = htmlToText(m.descriptionHtml) || name;
  const names = Array.from({ length: depth }, (_, i) => String(m.optionNames?.[i] || (i ? 'ขนาด' : 'ตัวเลือก')).trim());

  return {
    name, brand: m.brand || '', categoryId: Number(categoryId),
    code: String(m.source?.id || ''),
    description: text.split('\n').map((l) => `<p>${l.trim() ? esc(l.trim()) : '<br>'}</p>`).join(''),
    imageUrls: m.images.slice(0, MAX_IMAGES),
    instantDiscount,
    ...(depth ? { variantOptions: names.map((n, i) => ({ name: n, values: [...new Set(vs.map((v) => v.options[i]?.value ?? ''))] })) } : {}),
    variants: vs.map((v, i) => ({
      sku: v.sku, price: prices[i],
      weight: Math.max(0.01, Math.round((m.weightG || 0) / 10) / 100),   // กก. — ตะกร้าเดิมของร้านใส่ 1 ทุกตัว
      onHandNumber: Math.max(0, Math.floor(stock.get(low(v.sku)) || 0)),
      ...(v.options?.[0]?.image ? { imageUrl: v.options[0].image } : {}),
      ...(depth ? { options: names.map((n, k) => ({ name: n, value: v.options[k]?.value ?? '' })) } : {}),
    })),
  };
}

// ยี่ห้อที่พักการแก้ราคาออนไลน์ไว้ (ร้านสั่ง 25 ธ.ค. 2569 — รอแก้ราคาใน Promax ให้ครบก่อน) · เลิกพักแล้วลบออก
const HELD_BRANDS = /molten/i;
export const isPriceHeld = (text) => HELD_BRANDS.test(String(text || ''));
