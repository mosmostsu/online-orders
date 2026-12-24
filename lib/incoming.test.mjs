// รัน: node --test lib/incoming.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INCOMING, incomingQty } from './incoming.js';

const AT = INCOMING[0].stFileAt;

test('นับของตามบิลเฉพาะไฟล์ ST รอบที่ผูกไว้', () => {
  assert.equal(incomingQty('0625410004XL', AT), 40);
  assert.equal(incomingQty(' 0625410004xl ', '2026-12-24T13:04:22.412+00:00'), 40);   // รูปแบบเวลาจาก Supabase
  assert.equal(incomingQty('0625410004XL', '2026-12-25T13:00:00Z'), 0);                // ST ใหม่ = หมดอายุ
  assert.equal(incomingQty('0625410004XL', null), 0);
  assert.equal(incomingQty('062531000L', AT), 0);                                      // ไม่อยู่ในบิล
});

test('ยอดรวมตรงกับบิล 770 ตัว หักที่กันไว้ 1', () => {
  assert.equal(Object.values(INCOMING[0].qty).reduce((a, b) => a + b, 0), 769);
});
