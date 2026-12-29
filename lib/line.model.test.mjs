// รัน: node --test lib/line.model.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromThisshop } from './productModel.js';
import { guessCategory, isSameProduct, mergedOnly, optionText, toLineProduct } from './lineModel.js';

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
