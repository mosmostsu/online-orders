import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEvents, diffRows, raiseTo } from './scanSync.js';
const r = (code, q) => ({ code, name: code, price: null, bad: false, q });
const q = (rows) => Object.fromEntries(rows.map((x) => [x.code, x.q]));

test('ก่อน/หลัง → ส่วนต่าง → ได้ยอดเดิมกลับมา', () => {
  const a = [r('A', 2), r('B', 1)], b = [r('A', 3), r('C', 1)];
  const d = diffRows(a, b);
  assert.deepEqual(Object.fromEntries(d.map((x) => [x.k, x.delta])), { a: 1, b: -1, c: 1 });
  assert.deepEqual(q(applyEvents(a, d)), { A: 3, C: 1 });
});
test('สองเครื่องยิงพร้อมกัน ยอดรวมกัน ไม่ทับ', () => {
  const base = [r('A', 1)];
  const m1 = diffRows(base, [r('A', 2)]), m2 = diffRows(base, [r('A', 3)]);
  assert.deepEqual(q(applyEvents(applyEvents(base, m1), m2)), { A: 4 });
});
test('เลข 0 นำหน้า/ตัวพิมพ์ต่าง = SKU เดียวกัน', () => {
  assert.deepEqual(q(applyEvents([r('0625A', 1)], diffRows([], [r('625a', 1)]))), { '625a': 2 });
});
test('ย้ายของเดิมขึ้นกลาง: ดันถึง ไม่บวกทับ ไม่ลด', () => {
  assert.deepEqual(raiseTo([r('A', 3), r('B', 1)], [r('A', 2), r('B', 4), r('C', 1)]).map((x) => [x.k, x.delta]).sort(), [['b', 3], ['c', 1]]);
});
