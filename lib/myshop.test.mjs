// รัน: node --test lib/myshop.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { listProducts, setAvailable, setStock, stockLive } from './myshop.js';
import { buildProduct, normalizeListing, priceFor, guessCategory, decodeSkuId, isPriceHeld } from './myshopRules.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.MYSHOP_KEY_REAL; delete process.env.MYSHOP_STOCK; });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

// โครงจริงจาก GET /products ของร้าน (ย่อ)
const live = {
  id: 1005976983, imageUrls: ['https://img/1'], category: { id: 144 }, name: 'รองเท้าฟุตบอล Adidas [IG7759]', code: 'IG7759', isDisplay: true, brand: 'Adidas',
  instantDiscount: 200, variantOptions: [{ name: 'สี', values: ['ดำ'] }, { name: 'ขนาด', values: ['UK7'] }],
  variants: [{ id: 20887500, inventoryId: 20887246, sku: 'IG7759-7', price: 2000, discountedPrice: 1800, weight: 1, imageUrl: 'https://img/v',
    options: [{ name: 'สี', value: 'ดำ' }, { name: 'ขนาด', value: 'UK7' }], onHandNumber: 3, reservedNumber: 1, readyToShipNumber: 0, availableNumber: 2 }],
};
const model = {
  source: { platform: 'shopee', shop: 'REAL', id: '123' }, title: '💸ลด65ใส่โค้ดX💸กางเกงวอร์ม Fly Hawk b516', descriptionHtml: 'ผ้า <b>ดี</b>\nซักง่าย', images: ['a', 'b'],
  brand: 'Flyhawk', weightG: 350, optionNames: ['สี', 'ไซส์'],
  variants: [['b516BM', 'M', 259], ['b516BL', 'L', 259], ['b516B4L', '4L', 305]].map(([sku, size, price]) => ({ sku, price, qty: 9, options: [{ name: 'สี', value: 'ดำ', image: 'https://img/b' }, { name: 'ไซส์', value: size }] })),
};

test('ตะกร้าจริง → แถว os_listings เก็บเลขตัวเลือกคู่กับเลขคลัง', () => {
  const { listing, skus } = normalizeListing(live, 'REAL');
  assert.equal(listing.status, 'NORMAL');
  assert.deepEqual(decodeSkuId(skus[0].sku_id), { variantId: '20887500', inventoryId: '20887246' });
  assert.equal(skus[0].stock, 2);
  assert.equal(skus[0].promo_price, 1800);
});

test('ส่วนลด: ป้ายเท่ากันใช้ instantDiscount เป็นบาท · ป้ายไม่เท่ากันลดในราคา', () => {
  assert.deepEqual(priceFor([2000, 2000], 15), { prices: [2000, 2000], instantDiscount: 300 });
  assert.deepEqual(priceFor([260, 300], 15), { prices: [221, 255], instantDiscount: 0 });
  assert.deepEqual(priceFor([260, 300], 0), { prices: [260, 300], instantDiscount: 0 });
  assert.throws(() => priceFor([100], 100));
});

test('สร้างตะกร้า: ป้ายจาก DC มาก่อนราคา Shopee · ไม่มีใน ST = 0', () => {
  const b = buildProduct(model, { categoryId: 7, label: new Map([['b516bm', 225], ['b516bl', undefined]]), stock: new Map([['b516bm', 12.9], ['b516bl', -3]]) });
  assert.equal(b.name, 'กางเกงวอร์ม Fly Hawk b516');
  assert.deepEqual(b.variants.map((v) => v.price), [225, 259, 305]);
  assert.deepEqual(b.variants.map((v) => v.onHandNumber), [12, 0, 0]);
  assert.deepEqual(b.variantOptions, [{ name: 'สี', values: ['ดำ'] }, { name: 'ไซส์', values: ['M', 'L', '4L'] }]);
  assert.equal(b.variants[0].weight, 0.35);
  assert.equal(b.description, '<p>ผ้า ดี</p><p>ซักง่าย</p>');
});

test('ไม่ยอมสร้างเมื่อข้อมูลไม่พร้อม', () => {
  assert.throws(() => buildProduct(model, {}), /หมวด/);
  assert.throws(() => buildProduct({ ...model, images: [] }, { categoryId: 1 }), /รูป/);
  assert.throws(() => buildProduct({ ...model, variants: [model.variants[0], { ...model.variants[1], sku: 'B516bm' }] }, { categoryId: 1 }), /ซ้ำ/);
  assert.throws(() => buildProduct({ ...model, variants: [{ ...model.variants[0], price: 0 }] }, { categoryId: 1 }), /ราคาเป็น 0/);
});

test('หมวดเดาเฉพาะที่ร้านเคยใช้ · Molten พักราคา', () => {
  assert.equal(guessCategory('รองเท้าฟุตบอล Adidas'), 144);
  assert.equal(guessCategory('รองเท้าแตะ Adidas Adilette'), 70);
  assert.equal(guessCategory('หมวกว่ายน้ำ Grand Sport'), null);
  assert.equal(guessCategory('กางเกงวอร์ม Grand Sport'), null);
  assert.equal(isPriceHeld('ลูกฟุตบอล Molten F5A1000'), true);
});

test('ไล่ครบทุกหน้า และไม่ยอมถ้าหน้าหาย', async () => {
  process.env.MYSHOP_KEY_REAL = 'k';
  globalThis.fetch = async (u) => { const n = Number(new URL(u).searchParams.get('page')); return reply({ data: [{ id: n }], totalPage: 6, totalRow: 6 }); };
  assert.deepEqual((await listProducts('REAL')).map((p) => p.id), [1, 2, 3, 4, 5, 6]);
  globalThis.fetch = async (u) => (new URL(u).searchParams.get('page') === '3' ? reply({ data: [] }) : reply({ data: [{ id: 1 }], totalPage: 3, totalRow: 3 }));
  await assert.rejects(listProducts('REAL'), /ส่งสินค้ามา/);
});

test('ตั้งคลัง: มีใบค้างบวกเพิ่มให้ขายได้เท่าที่ขอ · ไม่มีใบค้างยิงครั้งเดียว', async () => {
  process.env.MYSHOP_KEY_REAL = 'k';
  let held = 2; const sent = [];
  globalThis.fetch = async (u, o) => {
    const { amount } = JSON.parse(o.body); sent.push([u.split('/v1')[1], o.method, amount]);
    return reply({ onHandAmount: amount, reservedAmount: held, readyToShipAmount: 0, availableNumber: Math.max(0, amount - held) });
  };
  assert.equal((await setAvailable('REAL', 5, 4)).availableNumber, 4);
  assert.deepEqual(sent, [['/inventory/5/adjust', 'PUT', 4], ['/inventory/5/adjust', 'PUT', 6]]);
  held = 0; sent.length = 0;
  assert.deepEqual(await setStock({ shop: 'REAL', skuIds: ['9:5'], qty: 0 }), [{ skuId: '9:5', error: null }]);
  assert.equal(sent.length, 1);
});

test('ไม่มีคีย์หรือไม่เปิดสวิตช์ = ไม่ตัดคลังอัตโนมัติ', async () => {
  process.env.MYSHOP_STOCK = 'on';
  assert.equal(stockLive('REAL'), false);
  assert.match((await setStock({ shop: 'REAL', skuIds: ['9:5'], qty: 0 }))[0].error, /MYSHOP_KEY_REAL/);
  process.env.MYSHOP_KEY_REAL = 'k';
  assert.equal(stockLive('REAL'), true);
  delete process.env.MYSHOP_STOCK;
  assert.equal(stockLive('REAL'), false);
});
