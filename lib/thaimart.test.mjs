// รัน: node --test lib/thaimart.test.mjs
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOrder, pushStockRows, fetchOrders, tokenPatch } from './thaimart.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status });

// โครงตามเอกสาร GET /api/v1/orders/{orderId}
const base = {
  id: '507f1f77bcf86cd79943901d', orderNo: 'TH39551550', status: 'PAID', totalPrice: '599',
  createdAt: '2026-12-23T03:00:00Z', updatedAt: '2026-12-23T03:05:00Z', autoCancelAt: '2026-12-26T03:00:00Z', deliveredAt: null,
  payment: { paidAt: '2026-12-23T03:01:00Z', paymentMethod: 'THAI_QR' }, fulfillment: null,
  address: { name: 'ผู้ซื้อ ทดสอบ', phone: '0800000000', address: '1 ถนนทดสอบ' },
  products: [{ id: 'p1', variantId: 'v1', sku: ' b516BXL ', name: 'กางเกง', qty: 2, price: '249.5', attributes: [{ key: 'สี', value: 'ดำ' }, { key: 'ไซส์', value: 'XL' }] }],
};

test('ออเดอร์จ่ายแล้ว = รอจัดส่ง ไม่เก็บที่อยู่/เบอร์', () => {
  const { order, items } = normalizeOrder(base, 'SOLID');
  assert.equal(order.order_id, 'TH39551550');
  assert.equal(order.status, 'to_ship');
  assert.equal(order.rts_at, null);
  assert.equal(order.total, 599);
  assert.equal(order.raw.id, base.id);
  assert.ok(!JSON.stringify(order).includes('0800000000'));
  assert.deepEqual([items[0].sku, items[0].qty, items[0].variant], ['b516BXL', 2, 'ดำ / XL']);
});

test('ยกเลิกหลังเตรียมส่ง = ของอยู่ในกอง · หลังขนส่งรับ = ของออกไปแล้ว', () => {
  const c = { ...base, status: 'CANCELLED', cancelDetail: { reason: 'เปลี่ยนใจ', cancelledAt: '2026-12-23T04:00:00Z', actor: { role: 'BUYER' } } };
  assert.equal(normalizeOrder(c, 'SOLID').order.rts_at, null);   // ยังไม่กดส่ง คืนคลังได้
  const packed = normalizeOrder({ ...c, fulfillment: { trackingNumber: 'X1', fulfillmentStatus: [] } }, 'SOLID').order;
  assert.ok(packed.rts_at && !packed.collected_at);
  assert.equal(packed.cancel_by, 'BUYER');
  const gone = normalizeOrder({ ...c, fulfillment: { trackingNumber: 'X1', fulfillmentStatus: [{ status: 'PICKED_UP', updatedAt: '2026-12-23T03:30:00Z' }] } }, 'SOLID').order;
  assert.equal(gone.collected_at, '2026-12-23T03:30:00.000Z');
});

test('สถานะอื่น', () => {
  const s = (status) => normalizeOrder({ ...base, status }, 'SOLID').order.status;
  assert.deepEqual(['PENDING', 'PREPARING', 'SHIPPED', 'DELIVERED', 'DISPUTED', 'COMPLETED', 'REFUNDED', 'X'].map(s),
    ['unpaid', 'packed', 'shipped', 'delivered', 'delivered', 'done', 'cancelled', 'unknown']);
});

test('ตั้งคลัง: ตัวเสียตัวเดียวไม่ทำให้ตัวอื่นพลาด', async () => {
  const saved = new Map();
  globalThis.fetch = async (_u, o) => {
    const all = JSON.parse(o.body).products.flatMap((p) => p.stocks);
    if (all.some((s) => s.variantId === 'v77')) return reply({ status: { code: 1, description: 'inactive' } }, 400);
    for (const s of all) saved.set(s.variantId, s.quantity);
    return reply({ data: [], status: { code: 0 } });
  };
  const rows = Array.from({ length: 120 }, (_, i) => ({ productId: `p${Math.floor(i / 2)}`, variantId: `v${i}`, qty: i - 5 }));
  const res = await pushStockRows({ accessToken: 't', rows });
  assert.equal(res.length, 120);
  assert.deepEqual(res.filter((r) => r.error).map((r) => r.variantId), ['v77']);
  assert.equal(saved.size, 119);
  assert.equal(saved.get('v0'), 0);      // ติดลบ = 0
  assert.equal(saved.get('v100'), 95);
});

test('โทเคนเสียไม่ยิงซ้ำ', async () => {
  let n = 0;
  globalThis.fetch = async () => { n += 1; return reply({ status: { code: 1, description: 'unauthorized' } }, 401); };
  const res = await pushStockRows({ accessToken: 't', rows: [{ productId: 'a', variantId: '1', qty: 1 }, { productId: 'b', variantId: '2', qty: 1 }] });
  assert.equal(n, 1);
  assert.ok(res.every((r) => /401/.test(r.error)));
});

test('ไล่หน้าออเดอร์ด้วย endDate เดิม และตัดใบซ้ำ', async () => {
  const ends = new Set();
  globalThis.fetch = async (u) => {
    const url = new URL(u);
    if (url.pathname !== '/api/v1/orders') return reply({ data: { ...base, id: url.pathname.split('/').pop() }, status: { code: 0 } });
    ends.add(url.searchParams.get('endDate'));
    const p = Number(url.searchParams.get('page'));
    return reply({ data: p === 1 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'b' }, { id: 'c' }], pagination: { hasNext: p === 1 }, status: { code: 0 } });
  };
  const got = await fetchOrders({ accessToken: 't', since: Date.now() - 1000 });
  assert.deepEqual(got.map((o) => o.id), ['a', 'b', 'c']);
  assert.equal(ends.size, 1);
});

test('ต่ออายุแล้ววันหมดของ refresh token ไม่ขยับ', () => {
  const p = tokenPatch({ access_token: 'n', expires_in: 7200 }, { refresh_token: 'r', refresh_expires_at: '2027-02-01T00:00:00Z' });
  assert.deepEqual([p.refresh_token, p.refresh_expires_at], ['r', '2027-02-01T00:00:00Z']);
});
