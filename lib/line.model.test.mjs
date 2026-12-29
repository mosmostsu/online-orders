// รัน: node --test lib/line.model.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromThisshop } from './productModel.js';
import { combineModels, fitSkuLimit, groupBaskets, guessCategory, isSameProduct, mergedOnly, optionText, toLineProduct } from './lineModel.js';

const sku = (size, code, price = 3400) => ({
  itemQrcode: code, amtPriceMarket: 3400, amtPrice: price, stockNum: 1,
  attData: [{ attName: 'Size', attValue: size, imgUrl: null }, { attName: 'color', attValue: 'ขาวดำ', imgUrl: '/p/c.jpg' }],
});
const d = {
  itemSpuId: '40018338439', itemName: 'รองเท้าวอลเลย์บอล MIZUNO [V1GA2670]', brandName: 'mizuno', imageUrl: 'https://pub.thisshop.com/a.jpg',
  mediaList: ['/b.jpg', 'https://pub.thisshop.com/a.jpg'], mobileDetails: '<img src="x">',
  skuList: [sku('US11/EUR44.5', 'V1sizee290'), sku('US8.5/EUR41', 'V1sizee265'), sku('US10/EUR43', 'V1-280')],
};

test('ThisShop → โมเดลกลาง: ไซส์เรียง รหัสถอดแล้ว รูปเป็นลิงก์เต็มไม่ซ้ำ', () => {
  const m = fromThisshop(d);
  assert.equal(m.variants.map((v) => v.sku).join(), 'V1-265,V1-280,V1-290');
  assert.equal(m.images.join(), 'https://pub.thisshop.com/a.jpg,https://pub.thisshop.com/b.jpg');
  assert.equal(m.optionNames.join(), 'ไซส์,สี');
});

test('ThisShop → LINE: สีมาก่อน สต็อก 0 ส่วนลดเท่ากันเป็นส่วนลด', () => {
  const m = fromThisshop({ ...d, skuList: [sku('M', 'a1', 3000), sku('S', 'a2', 3000)] });
  const { body } = toLineProduct(m, { categoryId: 5, promo: new Map(m.variants.map((v) => [v.sku.toLowerCase(), v.sale])) });
  assert.equal(body.variantOptions.option1.name, 'สี');
  assert.equal(body.variantOptions.option1.data[0].imageUrl, 'https://pub.thisshop.com/p/c.jpg');
  assert.equal(body.variantOptions.option2.data.map((x) => x.value).join(), 'S,M');
  assert.equal(body.instantDiscount, 400);
  assert.equal(body.variants[0].weight, 0.5);
  assert.ok(body.variants.every((v) => v.onHandNumber === 0));
});

test('เลือกหมวดจากชนิดสินค้าที่ขึ้นก่อนในชื่อ', () => {
  for (const [title, id] of [
    ['กางเกงฟุตบอล มีกระเป๋าข้าง Grand Sport [ 01595 ] กางเกงกีฬา', 53],
    ['กระเป๋าใส่รองเท้า Adidas', 63], ['รองเท้าฟุตบอล สตั๊ดเด็ก Adidas Copa', 70],
    ['รองเท้าวิ่งผู้หญิง Adidas', 69], ['เสื้อโปโล ผู้ชาย WARRIX', 44], ['เสื้อฟุตบอลเด็ก', 116],
    ['ลูกฟุตบอล Molten แถมฟรีกระเป๋า', 144], ['แถมฟรีลูกปิงปอง ไม้ปิงปอง', 152], ['ถุงมือประตู Pan', 144], ['ของใหม่', null],
  ]) assert.equal(guessCategory(title), id);
});

test('ชื่อตัวเลือกไม่มีอักขระที่ LINE ไม่รับ', () => {
  for (const [a, b] of [['36 2/3', '36 ⅔'], ['EU 38', 'EU 38'], ['ดำ/ขาว', 'ดำ-ขาว'], ['UK 5.5 / EU 38 1/3', 'UK 5.5-EU 38 ⅓'], ['11/2', '11-2'], ['สี: แดง', 'สี-แดง'], ['เบอร์ "5"', 'เบอร์ 5'], ['S [เอว26-30,ยาว15]', 'S (เอว26-30 ยาว15)']]) assert.equal(optionText(a), b);
});

test('รับสินค้าที่ LINE สร้างแล้วแต่ตอบ 404 เฉพาะตัวที่ตรงกันครบ', () => {
  const body = { name: 'ก', code: 'a1', variants: [{ sku: 'a1-S' }, { sku: 'a1-M' }] };
  const p = { name: 'ก', code: 'A1', isDisplay: false, variants: [{ sku: 'a1-M' }, { sku: 'a1-S' }] };
  assert.equal(isSameProduct(p, body), true);
  assert.equal(isSameProduct({ ...p, isDisplay: true }, body), false);
  assert.equal(isSameProduct({ ...p, name: '[ของเก่า] ก' }, body), false);
  assert.equal(isSameProduct({ ...p, variants: [{ sku: 'a1-M' }] }, body), false);
  assert.equal(isSameProduct({ ...p, variants: [{ sku: 'a1-M' }, { sku: 'a1-L' }] }, body), false);
});

test('เอาเฉพาะตะกร้ารวม ตัดตัวแยกรหัสที่อยู่ในตะกร้ารวมแล้ว', () => {
  const b = (id, ...k) => ({ id, skus: new Set(k) });
  const ids = (l) => mergedOnly(l).map((x) => x.id);
  assert.deepEqual(ids([b('แยก', 'a-6', 'a-7'), b('รวม', 'a-6', 'a-7', 'b-6'), b('เดี่ยว', 'c-6')]), ['รวม', 'เดี่ยว']);
  assert.deepEqual(ids([b('ไม่ครบ', 'a-6', 'a-8'), b('รวม', 'a-6', 'a-7', 'b-6')]), ['ไม่ครบ', 'รวม']);
  assert.deepEqual(ids([b('หนึ่ง', 'a-6'), b('สอง', 'a-6')]), ['หนึ่ง']);
});

test('จัดกลุ่มสตั๊ดตามร้าน PACE: รุ่นเดียวกันเหลือตะกร้าหลักตัวเดียว', () => {
  const b = (id, codes, sizes = [6, 7]) => ({ id, skus: new Set(codes.flatMap((c) => sizes.map((z) => `${c}-${z}`))) });
  const pace = [b('p1', ['gz0015', 'gz0026']), b('p2', ['id3856', 'ji1197'])];
  const g = groupBaskets([b('1', ['gz0015']), b('2', ['gz0026']), b('3', ['ab1234']), b('4', ['id3856', 'if6327']), b('5', ['if6327'])], pace);
  assert.equal(['1', '2', '3', '4', '5'].map((id) => g.get(id).main.id).join(), '1,1,3,4,4');
  assert.equal(g.get('2').guide.id, 'p1');
  assert.equal(g.get('3').guide, null);
});

test('รวมตะกร้าแยกเป็นโมเดลเดียว: สีติดรหัส ไซส์ชื่อเดียวกัน เรียงไซส์', () => {
  const m = (code, sizes, names = ['ไซส์', 'สี']) => ({
    title: `${code} เดิม [${code}]`, images: [`${code}.jpg`, 'same.jpg'], optionNames: names, brand: 'adidas', weightG: 500,
    variants: sizes.map(([z, label]) => {
      const o = [{ name: 'ไซส์', value: label }, { name: 'สี', value: 'สีน้ำเงิน', image: `${code}-c.jpg` }];
      return { sku: `${code}-${z}`, options: names[0] === 'ไซส์' ? o : o.reverse(), price: 100, sale: 90 };
    }),
  });
  const x = combineModels([m('GZ0015', [[7, 'UK7/EU40.5'], [8, 'UK8/EU42']]), m('GZ0026', [[6.5, 'UK6.5'], [7, 'UK7']], ['สี', 'ไซส์'])], 'Accuracy.3 [GZ0015 GZ0099]');
  assert.equal(x.title, 'Accuracy.3 [GZ0015 GZ0026]');
  assert.equal(x.variants.map((v) => v.sku).join(), 'GZ0026-6.5,GZ0015-6.5,GZ0015-7,GZ0026-7,GZ0015-8,GZ0026-8');
  assert.equal(x.variants.map((v) => v.qty).join(), ',0,,,,0');   // ไซส์ที่เติมให้ครบ = หมด
  assert.equal(x.variants.map((v) => v.options.map((o) => o.value).join('|')).join(), 'UK6.5|GZ0026 สีน้ำเงิน,UK6.5|GZ0015 สีน้ำเงิน,UK7/EU40.5|GZ0015 สีน้ำเงิน,UK7/EU40.5|GZ0026 สีน้ำเงิน,UK8/EU42|GZ0015 สีน้ำเงิน,UK8/EU42|GZ0026 สีน้ำเงิน');
  assert.equal(x.images.join(), 'GZ0015.jpg,GZ0026.jpg,same.jpg');
  const { body } = toLineProduct(x, { categoryId: 5 });
  assert.equal(body.variantOptions.option1.data.length, 2);
  assert.equal(body.variants.length, 6);
});

test('รวมตะกร้าที่มีแค่ชั้นไซส์: เติมชั้นสีจากรหัส + ชื่อสินค้า และรูปหลัก', () => {
  const m = (code, color) => ({
    title: `รองเท้าสตั๊ด ACCURACY.3 ${color} [${code}]`, images: [`${code}.jpg`], optionNames: ['ไซส์'], brand: 'adidas', weightG: 500,
    variants: [7, 8].map((z) => ({ sku: `${code}-${z}`, options: [{ name: 'ไซส์', value: `UK${z}`, image: null }], price: 100, sale: 90 })),
  });
  const x = combineModels([m('GZ0015', 'สีน้ำเงิน'), m('GZ0026', '')], 'ACCURACY.3');
  assert.equal(x.optionNames.join(), 'สี,ไซส์');
  assert.equal(x.variants.map((v) => v.options.map((o) => o.value).join('|')).join(), 'GZ0015 สีน้ำเงิน|UK7,GZ0026|UK7,GZ0015 สีน้ำเงิน|UK8,GZ0026|UK8');
  const { body } = toLineProduct(x, { categoryId: 5 });
  assert.equal(body.variantOptions.option1.data.map((o) => o.imageUrl).join(), 'GZ0015.jpg,GZ0026.jpg');
  assert.equal(body.variants.length, 4);
});

test('เกิน 100 SKU: ตัดเฉพาะไซส์/สีที่หมดทุกตัว ถ้าไม่มีให้ตัดก็ไม่โคลน', () => {
  const m = (qty) => ({
    title: 'F50', images: ['a.jpg'], optionNames: ['สี', 'ไซส์'], brand: 'adidas', weightG: 500,
    variants: Array.from({ length: 104 }, (_, i) => {
      const c = Math.floor(i / 13), z = i % 13;
      return { sku: `C${c}-${z}`, options: [{ name: 'สี', value: `C${c}` }, { name: 'ไซส์', value: `Z${z}` }], price: 100, sale: 90, qty: qty(c, z) };
    }),
  });
  const a = fitSkuLimit(m((c, z) => (z === 12 ? 0 : 1)));
  assert.equal(`${a.model.variants.length} ${a.cut.join()}`, '96 Z12');
  const b = fitSkuLimit(m((c) => (c === 3 ? 0 : 1)));
  assert.equal(`${b.model.variants.length} ${b.cut.join()}`, '91 C3');
  assert.throws(() => fitSkuLimit(m(() => 1)), /ไม่เกิน 100/);
  assert.throws(() => fitSkuLimit(m(() => null)), /ไม่เกิน 100/);
  const { body, warnings } = toLineProduct(m((c, z) => (z === 12 ? 0 : 1)), { categoryId: 5 });
  assert.equal(body.variants.length, 96);
  assert.equal(warnings.length, 1);
});
