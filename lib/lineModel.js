// แปลงโมเดลสินค้ากลาง (lib/productModel.js) → ก้อนสร้างสินค้าของ LINE SHOPPING — ฟังก์ชันล้วน ไม่ยิงเน็ต
import { cleanTitle, htmlToText } from './productModel.js';

export const TEST_TAG = '[TEST]';
export const OLD_TAG = '[ของเก่า]';
export const NAME_MAX = 100;
const DESC_MAX = 2000;
const IMG_MAX = 7;
const CODE_MAX = 30;
const OPTION_MAX = 20;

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

// LINE ไม่รับ \\ * ? " < > : / และ , ในตัวเลือก และยาวได้ 30 ตัว ("S [เอว26,ยาว15]" → "S (เอว26 ยาว15)") · ไซส์ Adidas "36 2/3" → "36 ⅔"
const FRACTION = { '1/2': '½', '1/3': '⅓', '2/3': '⅔', '1/4': '¼', '3/4': '¾' };
export const optionText = (v, max = 30) => String(v || '')
  .replace(/(?<![\d/])([123]\/[234])(?![\d/])/g, (f) => FRACTION[f] || f)
  .replace(/\s*[/\\:]\s*/g, '-').replace(/\[/g, '(').replace(/\]/g, ')').replace(/[*?"<>,]/g, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, max).trim();

function commonPrefix(list) {
  let p = list[0] || '';
  for (const s of list) while (p && !s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

// m = โมเดลกลาง · promo = Map(sku ตัวเล็ก → ราคาที่ขายอยู่ตอนนี้) · stock 0 เสมอ (ยังไม่ต่อตัดคลัง)
export const SKU_MAX = 100;   // LINE: "Total product sku cannot exceed 100"

// ตะกร้าเกิน 100 SKU → ตัดไซส์/สีที่หมดทุกตัวออกทีละค่า (ไซส์ก่อน) จนพอดี · ไม่มีค่าไหนหมดทั้งแถวพอให้ตัด = ไม่โคลน
export function fitSkuLimit(m) {
  let variants = m.variants;
  const cut = [];
  const tiers = m.optionNames.map((n, t) => t).sort((a, b) => /size|ไซส์|ขนาด/i.test(m.optionNames[b]) - /size|ไซส์|ขนาด/i.test(m.optionNames[a]));
  while (variants.length > SKU_MAX) {
    let hit = null;
    for (const t of tiers) {
      const left = new Map();   // ค่า → ยังมีของไหม (qty ไม่รู้ = ถือว่ามี ห้ามตัด)
      for (const v of variants) left.set(v.options[t].value, left.get(v.options[t].value) || v.qty !== 0);
      const empty = [...left].filter(([, has]) => !has).map(([x]) => x);
      if (empty.length) { hit = [t, empty[empty.length - 1]]; break; }
    }
    if (!hit) throw new Error(`ตะกร้านี้มี ${m.variants.length} SKU LINE รับได้ไม่เกิน ${SKU_MAX} และไม่มีไซส์/สีที่หมดทุกตัวให้ตัด`);
    variants = variants.filter((v) => v.options[hit[0]].value !== hit[1]);
    cut.push(hit[1]);
  }
  return { model: cut.length ? { ...m, variants } : m, cut };
}

export function toLineProduct(full, { categoryId, itemSku = '', promo = new Map(), test = false }) {
  const { model: m, cut } = fitSkuLimit(full);
  const warnings = cut.length ? [`เกิน ${SKU_MAX} SKU — ไม่ได้ลงตัวที่หมดทุกตัว: ${cut.join(', ')}`] : [];
  const vs = m.variants.map((v) => ({ ...v, options: v.options.map((o) => ({ ...o, value: optionText(o.value) })) }));
  const tiers = m.optionNames.length;
  if (tiers > 2) throw new Error('ตะกร้านี้มีตัวเลือกเกิน 2 ชั้น LINE รับไม่ได้');
  if (vs.some((v) => !v.sku)) throw new Error('มีตัวเลือกที่ไม่มีรหัส SKU');
  const dup = vs.filter((v, i) => vs.findIndex((x) => low(x.sku) === low(v.sku)) !== i);
  if (dup.length) throw new Error(`รหัส SKU ซ้ำกันในตะกร้า (${dup.slice(0, 3).map((v) => v.sku).join(', ')})`);
  if (vs.some((v) => !(v.price > 0))) throw new Error('มีตัวเลือกที่ราคาเป็น 0');
  m.optionNames.forEach((n, t) => {
    const cnt = (list) => new Set(list.map((v) => v.options[t].value)).size;
    if (cnt(vs) > OPTION_MAX) throw new Error(`ตัวเลือก "${n}" มี ${cnt(vs)} แบบ LINE รับได้ไม่เกิน ${OPTION_MAX}`);
    if (vs.some((v) => !v.options[t].value)) throw new Error(`ตัวเลือก "${n}" มีค่าว่าง`);
    if (cnt(vs) !== cnt(m.variants)) throw new Error(`ตัวเลือก "${n}" ชื่อซ้ำกันหลังตัดอักขระที่ LINE ไม่รับ`);
  });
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
    name: optionText(m.optionNames[order[i]], 25) || (i ? 'ไซส์' : 'ตัวเลือก'),
    data: [...values[i]].map(([value, image]) => ({ value, ...(i === 0 && image ? { imageUrl: image } : {}) })),
  });

  const skuOf = (v) => `${v.sku}${test ? '-TEST' : ''}`;
  const weight = Math.max(0.01, money(m.weightG / 1000) || 0.1);
  const title = (cleanTitle(m.title) || m.title).replace(/[\\*?"<>]/g, ' ').replace(/\s+/g, ' ').trim();   // LINE ไม่รับอักขระพวกนี้ในชื่อ
  const name = fitName(test ? `${TEST_TAG} ลบได้ ${title}` : title);
  if (!test && name.length < title.length) warnings.push(`ชื่อยาวเกิน ${NAME_MAX} ตัวอักษร ตัดเหลือ: ${name}`);
  const d = toDescription(m.descriptionHtml);
  if (d.cut) warnings.push(`รายละเอียดยาวเกิน ${DESC_MAX.toLocaleString()} ตัวอักษร ถูกตัดท้าย`);
  const prefix = commonPrefix(vs.map((v) => v.sku)).replace(/[-_. ]+$/, '');
  // ไม่มีตัวเลือก: LINE ใช้ code เป็น SKU ให้เอง และห้ามส่ง variants.sku
  const base = [itemSku, prefix].find((x) => x.length >= 2 && x.length <= CODE_MAX) || vs[0].sku;
  const code = tiers ? `${base.slice(0, CODE_MAX - (test ? 5 : 0))}${test ? '-TEST' : ''}` : skuOf(vs[0]);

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

// สินค้าใน LINE ตัวนี้คือตัวที่เกิดจาก body นี้ไหม — ต้องซ่อนอยู่ ชื่อ รหัส และรหัสตัวเลือกตรงกันครบทุกตัว
export function isSameProduct(p, body) {
  if (p?.isDisplay !== false || p.name !== body.name || low(p.code) !== low(body.code)) return false;
  const have = (p.variants || []).map((v) => low(v.sku || p.code)).sort();
  const want = body.variants.map((v) => low(v.sku || body.code)).sort();
  return have.length === want.length && have.every((s, i) => s === want[i]);
}

// ThisShop ลงสตั๊ดรุ่นเดียวกันทั้งแบบรวมสีในตะกร้าเดียวและแยกรหัสละตะกร้า — ตัวที่รหัสอยู่ในตะกร้าที่ใหญ่กว่าครบแล้วไม่เอา
// (ผู้ใช้สั่ง 29 ธ.ค. 2026 ให้ยึดแบบร้าน PACE) เท่ากันพอดีเก็บตัวแรก · list = [{ id, skus: Set }]
export function mergedOnly(list) {
  return list.filter((a, i) => !list.some((b, j) => i !== j
    && (b.skus.size > a.skus.size || (b.skus.size === a.skus.size && j < i))
    && [...a.skus].every((k) => b.skus.has(k))));
}

// รหัสรุ่น-สีของ Adidas ใน SKU (ie1246-6.5 → ie1246) — ยี่ห้ออื่นรหัสไม่มีขีดคั่น ไม่จัดกลุ่ม
export const modelCodes = (skus) => new Set([...skus].map((k) => /^([a-z]{2}\d{4})-/.exec(low(k))?.[1]).filter(Boolean));
const overlap = (a, b) => [...a].filter((x) => b.has(x)).length;

// จัดกลุ่มรุ่นเดียวกันตามตะกร้าของร้าน PACE (ผู้ใช้สั่ง 29 ธ.ค. 2026: รุ่นเดียวกันให้อยู่ตะกร้าเดียวกัน)
// → Map(id ตะกร้า ThisShop → { main: ตะกร้าหลัก, guide: ตะกร้า PACE หรือ null }) · main !== ตัวเอง = ไม่โคลนแยก
export function groupBaskets(list, guides) {
  const kept = mergedOnly(list);
  const guideOf = (x) => {
    const c = modelCodes(x.skus);
    return guides.map((g) => [g, overlap(c, modelCodes(g.skus))]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  };
  const out = new Map(), mains = new Map();
  for (const x of [...kept].sort((a, b) => b.skus.size - a.skus.size || String(a.id).localeCompare(String(b.id)))) {
    const guide = guideOf(x);
    if (guide && !mains.has(guide)) mains.set(guide, x);
    out.set(x.id, { main: guide ? mains.get(guide) : x, guide });
  }
  for (const x of list) {
    if (out.has(x.id)) continue;
    const big = kept.find((b) => b !== x && [...x.skus].every((k) => b.skus.has(k)));
    out.set(x.id, out.get(big.id));
  }
  return out;
}

// รวมหลายตะกร้าเป็นโมเดลเดียว: สีติดรหัสรุ่นเสมอ · ชื่อไซส์ยึดตะกร้าแรก (เทียบจากเลขไซส์ท้าย SKU) · SKU ซ้ำเอาตัวแรก
export function combineModels(models, title) {
  if (models.length < 2) return models[0];
  const isSize = (n) => /size|ไซส์|ขนาด/i.test(n);
  for (const m of models) if (m.optionNames.length > 2 || m.optionNames.filter(isSize).length !== 1) throw new Error('รวมตะกร้าไม่ได้ — ตัวเลือกไม่ใช่ สี + ไซส์');
  // ตะกร้าแยกรหัสของ ThisShop มีแค่ชั้นไซส์ → เติมชั้นสีให้: ชื่อสีจากชื่อสินค้า รูปหลักเป็นรูปสี
  models = models.map((m) => (m.optionNames.length === 2 ? m : {
    ...m, optionNames: ['สี', m.optionNames[0]],
    variants: m.variants.map((v) => ({ ...v, options: [{ name: 'สี', value: /สี[\u0E00-\u0E7F/]+/.exec(m.title)?.[0] || '', image: m.images[0] || null }, v.options[0]] })),
  }));
  const base = models[0], sizes = new Map(), seen = new Set(), rows = [];
  for (const m of models) {
    const t = m.optionNames.findIndex(isSize);
    for (const v of m.variants) {
      const hit = /^([a-z]{2}\d{4})-([\d.]+)$/i.exec(v.sku);
      if (!hit) throw new Error(`รวมตะกร้าไม่ได้ — อ่านรหัสรุ่น/ไซส์จาก ${v.sku || 'ตัวที่ไม่มีรหัส'} ไม่ได้`);
      if (seen.has(low(v.sku))) continue;
      seen.add(low(v.sku));
      const [, code, size] = hit, color = v.options[1 - t];
      if (!sizes.has(size)) sizes.set(size, v.options[t].value);
      const value = low(color.value).includes(low(code)) ? color.value : `${code.toUpperCase()} ${color.value}`.trim();
      const opts = [{ ...v.options[t], name: m.optionNames[t], value: sizes.get(size) }, { ...color, value }];
      rows.push({ size: Number(size), v: { ...v, options: isSize(base.optionNames[0]) ? opts : opts.reverse() } });
    }
  }
  // LINE ต้องมีครบทุกสี × ทุกไซส์ ("Variant size not possible") → ไซส์ที่สีนั้นไม่มีใน ThisShop ใส่เป็นตัวที่หมด
  const c = base.optionNames.findIndex((n) => !isSize(n));
  const first = new Map();
  for (const { v } of rows) if (!first.has(v.options[c].value)) first.set(v.options[c].value, v);
  for (const v of first.values()) {
    const code = v.sku.slice(0, v.sku.indexOf('-'));
    for (const [size, value] of sizes) {
      if (seen.has(low(`${code}-${size}`))) continue;
      seen.add(low(`${code}-${size}`));
      rows.push({ size: Number(size), v: { ...v, sku: `${code}-${size}`, qty: 0, options: v.options.map((o, i) => (i === c ? o : { ...o, value })) } });
    }
  }
  rows.sort((a, b) => a.size - b.size);
  const codes = [...modelCodes(seen)].map((c) => c.toUpperCase());
  const images = [...new Set([...models.map((m) => m.images[0]), ...models.flatMap((m) => m.images.slice(1))].filter(Boolean))];
  return { ...base, title: `${String(title || base.title).replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim()} [${codes.join(' ')}]`, images, variants: rows.map((x) => x.v) };
}

// หมวดของ LINE ที่ร้านกีฬาใช้ (เลขจากหน้าเลือกหมวดใน MyShop 29 ธ.ค. 2026)
const CATS = {
  32: 'แฟชั่นผู้หญิง>เสื้อ', 33: 'แฟชั่นผู้หญิง>กางเกง', 34: 'แฟชั่นผู้หญิง>กระโปรง', 35: 'แฟชั่นผู้หญิง>ชุดชั้นใน', 37: 'แฟชั่นผู้หญิง>ชุดกีฬา', 38: 'แฟชั่นผู้หญิง>ถุงเท้า', 42: 'แฟชั่นผู้หญิง>หมวก', 210: 'แฟชั่นผู้หญิง>ชุดว่ายน้ำ',
  44: 'แฟชั่นผู้ชาย>เสื้อ', 45: 'แฟชั่นผู้ชาย>กางเกง', 47: 'แฟชั่นผู้ชาย>ชุดกีฬา', 49: 'แฟชั่นผู้ชาย>ถุงเท้า', 50: 'แฟชั่นผู้ชาย>หมวก',
  52: 'เสื้อผ้า Unisex>เสื้อ', 53: 'เสื้อผ้า Unisex>กางเกง', 54: 'เสื้อผ้า Unisex>หมวก', 116: 'แม่และเด็ก>เสื้อผ้า unisex',
  56: 'เครื่องประดับ>แว่นตา', 58: 'เครื่องประดับ>นาฬิกา',
  60: 'กระเป๋า>กระเป๋าเงิน', 61: 'กระเป๋า>กระเป๋าสะพาย', 62: 'กระเป๋า>กระเป๋าเป้', 63: 'กระเป๋า>กระเป๋าถือ', 64: 'กระเป๋า>กระเป๋าเดินทาง', 66: 'กระเป๋า>อุปกรณ์เสริม',
  68: 'รองเท้า>รองเท้าผู้ชาย', 69: 'รองเท้า>รองเท้าผู้หญิง', 70: 'รองเท้า>รองเท้าสำหรับทุกเพศ', 71: 'รองเท้า>อุปกรณ์เสริมสำหรับรองเท้า',
  143: 'อุปกรณ์กีฬา>วิ่ง', 144: 'อุปกรณ์กีฬา>ฟุตบอล', 145: 'อุปกรณ์กีฬา>บาสเกตบอล', 146: 'อุปกรณ์กีฬา>อุปกรณ์ออกกำลังกาย', 147: 'อุปกรณ์กีฬา>เทนนิส', 148: 'อุปกรณ์กีฬา>ว่ายน้ำ', 149: 'อุปกรณ์กีฬา>จักรยาน', 150: 'อุปกรณ์กีฬา>มวย', 151: 'อุปกรณ์กีฬา>แบดมินตัน', 152: 'อุปกรณ์กีฬา>ปิงปอง', 153: 'อุปกรณ์กีฬา>โยคะ',
};

// ชนิดสินค้า → หมวด [ผู้ชาย, ผู้หญิง, ทุกเพศ, เด็ก] หรือเลขเดียว
// ชนิดที่ขึ้นก่อนในชื่อชนะ ("กางเกงฟุตบอล มีกระเป๋าข้าง" = กางเกง) · ขึ้นที่เดียวกันเอาบรรทัดบนก่อน (คำเฉพาะอยู่เหนือคำกว้าง)
const KINDS = [
  [/ดันทรงรองเท้า|เชือก(?:ผูก)?รองเท้า|พื้น(?:ใน)?รองเท้า|แผ่นรองเท้า/, 71],
  [/กระเป๋า(?:ใส่)?รองเท้า|ถุงใส่รองเท้า|กระเป๋า(?:ถือ|โท้ท|โท้ต)/, 63],
  [/กระเป๋า(?:เงิน|สตางค์|ตังค์)/, 60],
  [/กระเป๋าเป้|เป้สะพาย/, 62],
  [/กระเป๋า(?:เดินทาง|ดัฟเฟิ|ดัฟเฟ่)/, 64],
  [/ซองใส่ไม้/, 152],
  [/(?<!มี)กระเป๋า(?!ข้าง|หน้า|หลัง|ซิป|กางเกง)/, 61],
  [/รองเท้า|สตั๊ด|สตั้ด/, [68, 69, 70, 70]],
  [/ชุดว่ายน้ำ/, [148, 210, 148, 148]],
  [/ชุดชั้นใน|สปอร์ตบรา|บรากีฬา/, 35],
  [/ชุดลดน้ำหนัก|ชุดกีฬา|ชุดแข่ง|ชุดฟุตบอล|ชุดวอร์ม|ชุดแทร็ค/, [47, 37, 47, 116]],
  [/เสื้อ/, [44, 32, 52, 116]],
  [/กระโปรง/, 34],
  [/กางเกง|เลกกิ้ง/, [45, 33, 53, 116]],
  [/หมวกว่ายน้ำ|แว่น(?:ตา)?ว่ายน้ำ|หนีบจมูก|อุดหู/, 148],
  [/หมวก/, [50, 42, 54, 54]],
  [/ถุงเท้า/, [49, 38, 49, 49]],
  [/ถุงมือ(?:ประตู|ผู้รักษา|โกล)|สนับแข้ง|ธงไลน์|นกหวีด|เทรนนิ่งมาร์ก|กรวย|แตรลม|ที่สูบ|สูบลม|(?:ลูก)?ฟุตบอล|(?:ลูก)?ฟุตซอล/, 144],
  [/ผ้าพันมือ|นวม|กระสอบทราย|มวย/, 150],
  [/บาสเก/, 145],
  [/เทเบิ|ปิงปอง/, 152],
  [/เทนนิส/, 147],
  [/แบดมินตัน|ลูกขนไก่/, 151],
  [/โยคะ/, 153],
  [/นาฬิกา/, 58],
  [/แว่น/, 56],
  [/ถุงมือ|สนับ|กระชับกล้ามเนื้อ|เชือกกระโดด|ฮูลาฮูป|ยางยืด|ถุงทราย|ดัมเบล|วอลเลย์|ตะกร้อ|เปตอง|แชร์บอล|แฮนด์บอล|ผ้ารัด|ปลอกแขน|กระบอกน้ำ|ขวดน้ำ|กระติก/, 146],
];
const KID = /เด็ก|อนุบาล|\b(?:JR|Junior|Kids?)\b/i;

export function guessCategory(title) {
  // ของแถมไม่ใช่ตัวสินค้า
  const t = String(title || '').replace(/แถม(?:ฟรี)?\s*[฀-๿]*/g, ' ');
  let best = null;
  for (const [re, cat] of KINDS) {
    const at = t.search(re);
    if (at >= 0 && (!best || at < best.at)) best = { at, cat };
  }
  if (!best) return null;
  if (!Array.isArray(best.cat)) return best.cat;
  const w = /ผู้หญิง|สตรี|women/i.test(t), m = /ผู้ชาย|(?<!wo)\bmen\b/i.test(t);
  return best.cat[KID.test(t) ? 3 : w && !m ? 1 : m && !w ? 0 : 2];
}

// รายการหมวดให้เลือกเอง = หมวดร้านกีฬา + หมวดที่ร้านเคยใช้
export function categoryList(products) {
  const cats = new Map(Object.entries(CATS));
  for (const p of products) if (p.category?.id && !cats.has(String(p.category.id))) cats.set(String(p.category.id), p.category.nameTh || p.category.nameEn || String(p.category.id));
  return [...cats].map(([id, name]) => ({ id: Number(id), name })).sort((a, b) => a.name.localeCompare(b.name, 'th'));
}
