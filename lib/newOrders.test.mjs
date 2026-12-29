// รัน: node --test lib/newOrders.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notifyNewOrders } from './newOrders.js';

const NOW = Date.parse('2026-12-30T10:00:00+07:00');
const order = (id, x = {}) => ({
  id, platform: 'line', shop: 'REAL', order_id: 'O' + id, status: 'to_ship', is_express: false,
  express_notified_at: null, ordered_at: '2026-12-30T09:55:00+07:00', total: 1290,
  os_order_items: [{ sku: 'ABC42', qty: 1, product_name: 'รองเท้า' }], ...x,
});

// ตารางจำลอง ทำตามตัวกรองที่โค้ดเรียกจริง
function fake(rows) {
  const q = () => {
    const f = []; let patch = null; let max = Infinity;
    const api = {
      select: () => api, order: () => api,
      update: (p) => { patch = p; return api; },
      in: (c, v) => { f.push((r) => v.includes(r[c])); return api; },
      eq: (c, v) => { f.push((r) => r[c] === v); return api; },
      is: (c, v) => { f.push((r) => (r[c] ?? null) === v); return api; },
      not: (c, _op, v) => { f.push((r) => (r[c] ?? null) !== v); return api; },
      gt: (c, v) => { f.push((r) => Date.parse(r[c]) > Date.parse(v)); return api; },
      limit: (n) => { max = n; return api; },
      then: (ok, bad) => {
        const hit = rows.filter((r) => f.every((x) => x(r))).slice(0, max);
        const data = hit.map((r) => ({ ...r }));
        if (patch) hit.forEach((r) => Object.assign(r, patch));
        return Promise.resolve({ data, error: null }).then(ok, bad);
      },
    };
    return api;
  };
  return { from: q };
}
const run = async (rows, res = { ok: true }) => {
  const msgs = [];
  const push = async (text, opts) => { msgs.push({ text, opts }); return res; };
  const go = () => notifyNewOrders({ sb: fake(rows), push, now: NOW });
  return { msgs, go };
};

test('แจ้ง LINE กับ Thaimart ใบละครั้ง ไม่ส่งเข้ากลุ่ม LINE', async () => {
  const { msgs, go } = await run([order(1), order(2, { platform: 'thaimart', shop: 'SOLID', is_express: null })]);
  assert.deepEqual(await go(), { sent: 2 });
  assert.deepEqual(await go(), { sent: 0 });
  assert.match(msgs[0].text, /ออเดอร์ใหม่ LINE REAL\nO1\n {2}· ABC42 × 1\n {4}รองเท้า\nยอด ฿1,290/);
  assert.match(msgs[1].text, /Thaimart SOLID/);
  assert.ok(msgs.every((m) => m.opts.lineText === null));
});

test('ไม่แจ้งร้านอื่น ส่งด่วน ยังไม่จ่าย ยกเลิก ใบเก่า', async () => {
  const { msgs, go } = await run([
    order(1, { platform: 'shopee' }), order(2, { platform: 'tiktok' }), order(3, { is_express: true }),
    order(4, { status: 'unpaid' }), order(5, { status: 'cancelled' }), order(6, { ordered_at: '2026-12-29T12:00:00+07:00' }),
  ]);
  assert.deepEqual(await go(), { sent: 0 });
  assert.equal(msgs.length, 0);
});

test('webhook ชนกับรอบดึง ส่งครั้งเดียว', async () => {
  const { msgs, go } = await run([order(1)]);
  await Promise.all([go(), go()]);
  assert.equal(msgs.length, 1);
});

test('ส่งไม่ออก รอบหน้าลองใหม่', async () => {
  const rows = [order(1)];
  assert.deepEqual(await (await run(rows, { ok: false })).go(), { sent: 0 });
  assert.equal(rows[0].express_notified_at, null);
  assert.deepEqual(await (await run(rows)).go(), { sent: 1 });
});
