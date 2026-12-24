import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCatalog, makeIndex, needOf, verdict, progress, toBook, fillBooked } from './scan.js';

const items = buildCatalog(
  [{ CF_ITEMID: 'b516B4L', CF_ITEMNAME: 'กางเกงวอร์ม b516 - 4L', CF_ITEMPRICELEVEL_PRICE: 200, CF_BARCODE: 'B516-B-3XL' },
    { CF_ITEMID: 'b516B4L', CF_ITEMNAME: 'กางเกงวอร์ม b516 - 4L', CF_ITEMPRICELEVEL_PRICE: 200, CF_BARCODE: 'B516-B-3XL.' },
    { CF_ITEMID: '0625410008', CF_ITEMNAME: 'วอร์ม GS', CF_BARCODE: '0123456789012' }],
  [{ cf_itemid: 'b516B4L', cf_itemname: 'กางเกงวอร์ม b516 - 4L', cf_itempricelevel_price: 210 }, { cf_itemid: 'NEW1', cf_itemname: 'ใหม่' }],
);
const ix = makeIndex(items);

test('รวม BC + ST: ราคายึด ST สินค้าใน ST อย่างเดียวก็มี', () => {
  assert.equal(items.length, 3);
  assert.deepEqual(items[0], ['b516B4L', 'กางเกงวอร์ม b516 - 4L', 210, ['B516-B-3XL', 'B516-B-3XL.']]);
});
test('หาจากบาร์โค้ด รหัส แป้นไทย และ UPC ที่ 0 หาย', () => {
  for (const c of ['B516-B-3XL', 'b516-b-3xl.', 'B516B4L', 'ิถๅุิภส']) assert.equal(ix.find(c)?.[0], 'b516B4L', c);
  assert.equal(ix.find('123456789012')?.[0], '0625410008');
  assert.equal(ix.find('999'), null);
  assert.equal(ix.bySku('625410008')[0], '0625410008');
});
test('พิมพ์ 5*รหัส และค้นชื่อ', () => {
  assert.deepEqual(ix.parse('5*b516B4L'), { qty: 5, code: 'b516B4L' });
  assert.equal(ix.search('กางเกง b516')[0][0], 'b516B4L');
});
test('ใบจัดของ + ผลยิง', () => {
  const need = needOf([
    { status: 'packed', os_order_items: [{ sku: '625410008', qty: 2 }] },
    { status: 'cancelled', os_order_items: [{ sku: '0625410008', qty: 1 }] }]);
  assert.deepEqual([need.length, need[0].qty, need[0].cancelled], [1, 3, 1]);
  assert.equal(verdict(3, 2, 1), null);
  assert.equal(verdict(3, 3, 1), 'over');
  assert.equal(verdict(undefined, 0, 1), 'wrong');
  assert.deepEqual(progress(need, [{ code: '0625410008', q: 4 }, { code: 'x', q: 1 }]), { total: 3, ok: 3, left: 0, extra: 2 });
});
test('R02: ไฟล์มีแต่ของที่ยังไม่ลง · นับที่ลงแล้วแล้วยิงแค่ตัวที่ขาด', () => {
  const need = needOf([{ os_order_items: [{ sku: '0625410008', qty: 3 }, { sku: 'b516B4L', qty: 1 }] }]);
  const sns = new Map([['625410008', 2], ['b516b4l', 4]]);
  let rows = fillBooked([], need, sns, ix.bySku);
  assert.deepEqual(rows.map((r) => [r.code, r.q]), [['0625410008', 2], ['b516B4L', 1]]);
  assert.deepEqual(toBook(rows, sns), []);
  rows = rows.map((r) => (r.code === '0625410008' ? { ...r, q: 3 } : r));
  assert.deepEqual(toBook(rows, sns).map((r) => [r.code, r.q]), [['0625410008', 1]]);
  assert.equal(fillBooked([{ code: '0625410008', q: 3 }], need, sns)[0].q, 3);
});
