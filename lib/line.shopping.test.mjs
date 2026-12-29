// รัน: node --test lib/line.shopping.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { lineStatus, normalizeOrder, validSignature } from './lineOrder.js';
import { setAvailable } from './lineShop.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const base = {
  orderNumber: '2026122900001', orderStatus: 'FINALIZED', paymentStatus: 'PAID', shipmentStatus: 'SHIPMENT_READY', paymentMethod: 'BANK',
  checkoutAt: '2026-12-28T03:00:00Z', paidAt: '2026-12-29T03:00:00Z', lastUpdatedAt: '2026-12-29T03:01:00Z', totalPrice: 500,
  shippingAddress: { recipientName: 'ผู้ซื้อ ทดสอบ', phoneNumber: '0800000000' }, shipmentDetail: { trackingNumber: '' },
  orderItems: [{ variantId: 7, sku: ' b516BXL ', name: 'กางเกง', quantity: 2, price: 250, discountedPrice: 0, variants: [{ name: 'สี', value: 'ดำ' }] }],
};

test('สถานะ LINE → สถานะเรา', () => {
  assert.equal(lineStatus(base), 'to_ship');
  assert.equal(lineStatus({ ...base, paymentStatus: 'PENDING' }), 'unpaid');
  assert.equal(lineStatus({ ...base, paymentStatus: 'PENDING', paymentMethod: 'COD' }), 'to_ship');
  assert.equal(lineStatus({ ...base, shipmentDetail: { trackingNumber: 'X1' } }), 'packed');
  assert.equal(lineStatus({ ...base, shipmentStatus: 'SHIPPED_ALL' }), 'shipped');
  assert.equal(lineStatus({ ...base, orderStatus: 'COMPLETED' }), 'done');
  assert.equal(lineStatus({ ...base, orderStatus: 'EXPIRED' }), 'cancelled');
});

test('ใช้เวลาจ่ายเป็นเวลาสั่ง และไม่เก็บที่อยู่/เบอร์', () => {
  const { order, items } = normalizeOrder(base, 'REAL');
  assert.equal(order.ordered_at, '2026-12-29T03:00:00.000Z');
  assert.equal(order.rts_at, null);
  assert.equal(items[0].sku, 'b516BXL');
  assert.equal(items[0].price, 250);
  assert.ok(!JSON.stringify(order).includes('0800000000'));
});

test('ลายเซ็น webhook', () => {
  const sig = crypto.createHmac('sha256', 'tok').update('{"a":1}').digest('base64');
  assert.ok(validSignature('{"a":1}', sig, 'tok'));
  assert.ok(!validSignature('{"a":2}', sig, 'tok'));
  assert.ok(!validSignature('{"a":1}', sig, ''));
});

// adjust จะตั้ง available, ตั้ง onHand หรือบวกเพิ่ม ก็ต้องจบที่เลขที่สั่ง
for (const mode of ['available', 'onhand', 'add']) {
  test(`ตั้งคลังให้ตรงเลขที่สั่ง (${mode})`, async () => {
    process.env.LINE_SHOPPING_KEY_REAL = 'x';
    let avail = 3; const held = 2;
    globalThis.fetch = async (url, o) => {
      const { amount } = JSON.parse(o.body);
      const op = String(url).split('/').pop();
      if (op === 'increase') avail += amount;
      else if (op === 'decrease') avail -= amount;
      else avail = mode === 'available' ? amount : mode === 'onhand' ? amount - held : avail + amount;
      return new Response(JSON.stringify({ availableNumber: avail }));
    };
    assert.equal(await setAvailable('REAL', 1, 5), 5);
    assert.equal(await setAvailable('REAL', 1, 0), 0);
  });
}
