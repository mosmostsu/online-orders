// รัน: node --test lib/line.model.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromThisshop } from './productModel.js';
import { toLineProduct } from './lineModel.js';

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
