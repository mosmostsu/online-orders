// แปลงโมเดลสินค้ากลาง (lib/productModel.js) → ก้อนสร้างสินค้าของ LINE SHOPPING — ฟังก์ชันล้วน ไม่ยิงเน็ต
import { cleanTitle, htmlToText } from './productModel.js';

export const TEST_TAG = '[TEST]';
export const OLD_TAG = '[ของเก่า]';
export const NAME_MAX = 100;
const DESC_MAX = 2000;
const IMG_MAX = 7;

const low = (s) => String(s || '').trim().toLowerCase();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (n) => Math.round(Number(n) * 100) / 100;

// ชื่อยาวเกิน → ตัดตรงกลาง เก็บรหัสในวงเล็บเหลี่ยมท้ายชื่อไว้ (ลูกค้า/ร้านใช้ค้น)
export function fitName(name, max = NAME_MAX) {
  const s = String(name || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  const tail = (s.match(/\s*\[[^\]]{1,40}\]$/) || [''])[0];
  return `${s.slice(0, max - tail.length).trim()}${tail}`;
}
export const oldName = (name) => fitName(`${OLD_TAG} ${name}`);

// คำอธิบาย → HTML ไม่เกิน 2,000 ตัวอักษรนับรวมแท็ก ตัดที่ท้ายบรรทัด
export function toDescription(html) {
  const lines = htmlToText(html).split('\n');
  let out = '';
  let cut = false;
  for (const l of lines) {
    const next = out ? `${out}<br>${esc(l)}` : esc(l);
    if (next.length > DESC_MAX) { cut = true; break; }
    out = next;
  }
  return { html: out, cut };
}

function commonPrefix(list) {
  let p = list[0] || '';
  for (const s of list) while (p && !s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

// m = โมเดลกลาง · promo = Map(sku ตัวเล็ก → ราคาที่ขายอยู่ตอนนี้) · stock 0 เสมอ (ยังไม่ต่อตัดคลัง)
export function toLineProduct(m, { categoryId, itemSku = '', promo = new Map(), test = false }) {
  const warnings = [];
  const vs = m.variants;
  const tiers = m.optionNames.length;
  if (tiers > 2) throw new Error('ตะกร้านี้มีตัวเลือกเกิน 2 ชั้น LINE รับไม่ได้');
  if (vs.some((v) => !v.sku)) throw new Error('มีตัวเลือกที่ไม่มีรหัส SKU');
  const dup = vs.filter((v, i) => vs.findIndex((x) => low(x.sku) === low(v.sku)) !== i);
  if (dup.length) throw new Error(`รหัส SKU ซ้ำกันในตะกร้า (${dup.slice(0, 3).map((v) => v.sku).join(', ')})`);
  if (vs.some((v) => !(v.price > 0))) throw new Error('มีตัวเลือกที่ราคาเป็น 0');
  if (!m.images.length) throw new Error('ตะกร้าต้นทางไม่มีรูป');
  if (m.images.length > IMG_MAX) warnings.push(`ใช้รูป ${IMG_MAX} รูปแรก จาก ${m.images.length}`);

  // ส่วนลดของ LINE เป็นบาทค่าเดียวทั้งตะกร้า → ลดเท่ากันทุกตัว = ใส่เป็นส่วนลด · ไม่เท่ากัน = ใช้ราคาที่ขายอยู่เป็นราคาขายเลย
  const nowOf = (v) => { const p = Number(promo.get(low(v.sku))); return p > 0 && p < v.price ? p : v.price; };
  const offs = [...new Set(vs.map((v) => money(v.price - nowOf(v))))];
  const discount = offs.length === 1 ? offs[0] : 0;
  if (offs.length > 1) warnings.push('ส่วนลดแต่ละตัวเลือกไม่เท่ากัน — ใส่ราคาหลังลดเป็นราคาขาย ไม่โชว์ราคาเต็ม');
  const priceOf = (v) => money(offs.length > 1 ? nowOf(v) : v.price);

  // LINE ใส่รูปได้เฉพาะตัวเลือกชั้นแรก → ชั้นที่มีรูป (สี) ต้องมาก่อน
  const hasImg = (t) => vs.some((v) => v.options[t]?.image);
  const order = tiers === 2 && !hasImg(0) && hasImg(1) ? [1, 0] : [0, 1].slice(0, tiers);
  const values = order.map((t) => {
    const seen = new Map();
    for (const v of vs) { const o = v.options[t]; if (!seen.has(o.value) || (!seen.get(o.value) && o.image)) seen.set(o.value, o.image); }
    return seen;
  });
  const optionOf = (i) => ({
    name: m.optionNames[order[i]] || (i ? 'ไซส์' : 'ตัวเลือก'),
    data: [...values[i]].map(([value, image]) => ({ value, ...(i === 0 && image ? { imageUrl: image } : {}) })),
  });

  const skuOf = (v) => `${v.sku}${test ? '-TEST' : ''}`;
  const weight = Math.max(0.01, money(m.weightG / 1000) || 0.1);
  const title = cleanTitle(m.title) || m.title;
  const name = fitName(test ? `${TEST_TAG} ลบได้ ${title}` : title);
  if (!test && name.length < title.length) warnings.push(`ชื่อยาวเกิน ${NAME_MAX} ตัวอักษร ตัดเหลือ: ${name}`);
  const d = toDescription(m.descriptionHtml);
  if (d.cut) warnings.push(`รายละเอียดยาวเกิน ${DESC_MAX.toLocaleString()} ตัวอักษร ถูกตัดท้าย`);
  const prefix = commonPrefix(vs.map((v) => v.sku));
  // ไม่มีตัวเลือก: LINE ใช้ code เป็น SKU ให้เอง และห้ามส่ง variants.sku
  const code = tiers ? `${itemSku || (prefix.length >= 3 ? prefix : vs[0].sku)}${test ? '-TEST' : ''}` : skuOf(vs[0]);

  return {
    warnings,
    body: {
      name, code, categoryId: Number(categoryId),
      ...(m.brand && !/^no\s*brand$/i.test(m.brand) ? { brand: m.brand } : {}),
      description: d.html || esc(name),
      imageUrls: m.images.slice(0, IMG_MAX),
      ...(discount > 0 ? { instantDiscount: discount } : {}),
      ...(tiers ? { variantOptions: { option1: optionOf(0), ...(tiers === 2 ? { option2: optionOf(1) } : {}) } } : {}),
      variants: vs.map((v) => ({
        onHandNumber: 0, price: priceOf(v), weight,
        ...(tiers ? { sku: skuOf(v), options: order.map((t, i) => [...values[i].keys()].indexOf(v.options[t].value)) } : {}),
      })),
    },
  };
}

// เดาหมวด LINE จากสินค้าที่ร้านเคยลงไว้: คำไทยหน้าชื่อ ("รองเท้าฟุตบอล", "กระเป๋าเป้") → หมวดที่ใช้บ่อยสุด
export function categoryGuesser(products) {
  const kinds = new Map();
  const cats = new Map();
  for (const p of products) {
    if (!p.category?.id) continue;
    cats.set(p.category.id, p.category.nameTh || p.category.nameEn || String(p.category.id));
    const kind = (String(p.name || '').replace(/^\s*(\[[^\]]*\]\s*)+/, '').match(/^[฀-๿]{4,}/) || [''])[0];
    if (!kind) continue;
    if (!kinds.has(kind)) kinds.set(kind, new Map());
    const v = kinds.get(kind);
    v.set(p.category.id, (v.get(p.category.id) || 0) + 1);
  }
  const byLength = [...kinds].sort((a, b) => b[0].length - a[0].length);
  return {
    categories: [...cats].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'th')),
    guess(title) {
      const hit = byLength.find(([k]) => String(title || '').includes(k));
      return hit ? [...hit[1]].sort((a, b) => b[1] - a[1])[0][0] : null;
    },
  };
}
