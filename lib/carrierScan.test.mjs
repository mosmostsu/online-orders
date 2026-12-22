// รัน: node --test lib/carrierScan.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findScans, scanMessage, scanConfig, watchCarrierScans } from './carrierScan.js';

const now = new Date('2026-12-22T10:30:00Z');  // 17:30 ไทย
const rec = (platform, shop, id, status, extra = {}) => ({ order: { platform, shop, order_id: id, status, ...extra }, items: [] });
const prevOf = (rows) => new Map(rows.map((o) => [`${o.platform}|${o.shop}|${o.order_id}`, o]));

test('นับเฉพาะใบที่เปลี่ยนจากแพ็คแล้วเป็นจัดส่งแล้ว', () => {
  const prev = prevOf([
    { platform: 'tiktok', shop: 'SOLID', order_id: '1', status: 'packed', carrier: 'Flash Express' },
    { platform: 'tiktok', shop: 'SOLID', order_id: '2', status: 'to_ship', carrier: null },
    { platform: 'tiktok', shop: 'SOLID', order_id: '3', status: 'shipped', carrier: 'Flash Express' },
    { platform: 'shopee', shop: 'SOLID', order_id: '4', status: 'packed', carrier: 'J&T Express' },
  ]);
  const out = findScans(prev, [
    rec('tiktok', 'SOLID', '1', 'shipped', { carrier: 'Flash Express', collected_at: '2026-12-22T10:29:50Z' }),
    rec('tiktok', 'SOLID', '2', 'packed', { carrier: 'Flash Express' }),       // เพิ่งแพ็ค ไม่ใช่ยิง
    rec('tiktok', 'SOLID', '3', 'delivered', { carrier: 'Flash Express' }),    // ส่งแล้วอยู่ก่อน
    rec('shopee', 'SOLID', '4', 'cancelled', { carrier: 'J&T Express' }),      // ยกเลิก ไม่ใช่ยิง
    rec('lazada', 'SOLID', '5', 'shipped', { carrier: 'Flash' }),              // ใบใหม่ ไม่รู้สถานะเดิม
  ], now);
  assert.deepEqual(out, [{ carrier: 'Flash', platform: 'tiktok', shop: 'SOLID', order_id: '1', at: '2026-12-22T10:29:50.000Z' }]);
});

test('ข้ามร้านที่ไม่มี API และใบที่ไม่รู้ขนส่ง', () => {
  const prev = prevOf([
    { platform: 'shopee', shop: 'MVP', order_id: '1', status: 'packed', carrier: 'Flash Express' },
    { platform: 'shopee', shop: 'SOLID', order_id: '2', status: 'packed', carrier: null },
  ]);
  const out = findScans(prev, [
    rec('shopee', 'MVP', '1', 'shipped', { carrier: 'Flash Express' }),
    rec('shopee', 'SOLID', '2', 'shipped', { carrier: null }),
  ], now);
  assert.deepEqual(out, []);
});

test('ใช้เวลาที่สถานะเปลี่ยน ถ้าไม่มีเวลารับของ · เวลาอนาคตตัดเป็นตอนนี้', () => {
  const prev = prevOf([
    { platform: 'shopee', shop: 'SOLID', order_id: '1', status: 'packed', carrier: 'SPX Express' },
    { platform: 'lazada', shop: 'SOLID', order_id: '2', status: 'packed', carrier: 'Flash' },
  ]);
  const out = findScans(prev, [
    rec('shopee', 'SOLID', '1', 'shipped', { carrier: 'SPX Express', platform_updated_at: '2026-12-22T10:29:40Z' }),
    rec('lazada', 'SOLID', '2', 'shipped', { platform_updated_at: '2026-12-22T11:00:00Z' }),
  ], now);
  assert.equal(out[0].carrier, 'SPX');
  assert.equal(out[0].at, '2026-12-22T10:29:40.000Z');
  assert.equal(out[1].carrier, 'Flash');                 // ใช้ชื่อขนส่งจากสถานะเดิม
  assert.equal(out[1].at, now.toISOString());
});

test('ข้อความเตือน', () => {
  const text = scanMessage({
    carrier: 'Flash', at: '2026-12-22T10:30:05Z', burst: 3, windowSec: 30, roundScans: 3,
    waiting: [{ platform: 'shopee', shop: 'SOLID', n: 10 }, { platform: 'tiktok', shop: 'SOLID', n: 29 }],
  });
  assert.equal(text, [
    '🚚 Flash เริ่มยิงแล้ว 17:30',
    'ยิงไป 3 ใบใน 30 วินาที',
    'รอ Flash รับ: จาก 42 เหลือ 39 ใบ',
    '· TikTok SOLID 29',
    '· Shopee SOLID 10',
  ].join('\n'));
});

test('ค่าตั้งจาก env', () => {
  assert.deepEqual(scanConfig({}), { off: false, windowSec: 30, min: 3, gapMin: 30 });
  assert.deepEqual(scanConfig({ CARRIER_SCAN_WINDOW_SEC: '60', CARRIER_SCAN_MIN: '5', CARRIER_SCAN_GAP_MIN: 'x', CARRIER_SCAN_OFF: '1' }),
    { off: true, windowSec: 60, min: 5, gapMin: 30 });
});

// ฐานปลอม: จำลอง os_carrier_scan_record ตามกติกาเดียวกับ 073 (ทดสอบตัว SQL จริงแยก)
function fakeDb(packed) {
  const scans = [];
  const rounds = new Map();
  const calls = [];
  return {
    calls,
    rpc: async (name, a) => {
      calls.push(name);
      if (name === 'os_carrier_scan_unalert') { rounds.get(a.p_carrier).alerted = false; return { data: null }; }
      if (scans.some((s) => s.key === `${a.p_platform}|${a.p_shop}|${a.p_order_id}`)) return { data: [{ alert: false }] };
      const at = new Date(a.p_at).getTime();
      scans.push({ key: `${a.p_platform}|${a.p_shop}|${a.p_order_id}`, carrier: a.p_carrier, at });
      const r = rounds.get(a.p_carrier) || { last: null, start: null, alerted: false };
      if (r.last == null || at - r.last > a.p_gap_min * 60000) { r.start = at; r.alerted = false; }
      r.last = Math.max(r.last ?? at, at);
      const burst = scans.filter((s) => s.carrier === a.p_carrier && s.at > at - a.p_window_sec * 1000 && s.at <= at).length;
      const round = scans.filter((s) => s.carrier === a.p_carrier && s.at >= r.start).length;
      const alert = !r.alerted && burst >= a.p_min;
      if (alert) r.alerted = true;
      rounds.set(a.p_carrier, r);
      return { data: [{ alert, burst, round_scans: round }] };
    },
    from: () => ({ select: () => ({ eq: async () => ({ data: packed }) }) }),
  };
}

test('ยิง 100 ใบติดกัน เตือนครั้งเดียวตอนใบที่ 3 · เงียบ 30 นาทีแล้วยิงอีก เตือนรอบใหม่', async () => {
  const packed = Array.from({ length: 30 }, () => ({ platform: 'tiktok', shop: 'SOLID', carrier: 'Flash Express' }));
  const sb = fakeDb(packed);
  const sent = [];
  const push = async (t) => { sent.push(t); return { ok: true }; };
  const t0 = new Date('2026-12-22T10:30:00Z').getTime();
  const scan = (i, base = t0) => ({ carrier: 'Flash', platform: 'tiktok', shop: 'SOLID', order_id: `A${base}-${i}`, at: new Date(base + i * 2000).toISOString() });

  for (let i = 0; i < 100; i++) await watchCarrierScans([scan(i)], { sb, push, env: {} });
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^🚚 Flash เริ่มยิงแล้ว 17:30\nยิงไป 3 ใบใน 30 วินาที\nรอ Flash รับ: จาก 33 เหลือ 30 ใบ/);

  // เงียบ 20 นาที ยังรอบเดิม ไม่เตือน
  const t1 = t0 + 99 * 2000 + 20 * 60000;
  for (let i = 0; i < 5; i++) await watchCarrierScans([scan(i, t1)], { sb, push, env: {} });
  assert.equal(sent.length, 1);

  // เงียบเกิน 30 นาที = รอบใหม่ เตือนอีกครั้ง
  const t2 = t1 + 4 * 2000 + 31 * 60000;
  for (let i = 0; i < 5; i++) await watchCarrierScans([scan(i, t2)], { sb, push, env: {} });
  assert.equal(sent.length, 2);
});

test('ยิงห่างกันเกิน 30 วินาที ไม่เตือน · ขนส่งคนละเจ้านับแยกกัน', async () => {
  const sb = fakeDb([]);
  const sent = [];
  const push = async (t) => { sent.push(t); return { ok: true }; };
  const t0 = new Date('2026-12-22T10:30:00Z').getTime();
  for (let i = 0; i < 5; i++) {
    await watchCarrierScans([{ carrier: 'JT', platform: 'shopee', shop: 'SOLID', order_id: 'J' + i, at: new Date(t0 + i * 40000).toISOString() }], { sb, push, env: {} });
  }
  assert.equal(sent.length, 0);
  for (let i = 0; i < 3; i++) {
    await watchCarrierScans([{ carrier: 'Flash', platform: 'tiktok', shop: 'SOLID', order_id: 'F' + i, at: new Date(t0 + i * 5000).toISOString() }], { sb, push, env: {} });
  }
  assert.equal(sent.length, 1);
  assert.match(sent[0], /^🚚 Flash/);
});

test('ส่ง Telegram ไม่ออก → ปลดให้ลองเตือนใหม่ใบถัดไป', async () => {
  const sb = fakeDb([]);
  let ok = false;
  const sent = [];
  const push = async (t) => { sent.push(t); return { ok }; };
  const t0 = new Date('2026-12-22T10:30:00Z').getTime();
  const s = (i) => ({ carrier: 'Flash', platform: 'tiktok', shop: 'SOLID', order_id: 'F' + i, at: new Date(t0 + i * 1000).toISOString() });
  for (let i = 0; i < 3; i++) await watchCarrierScans([s(i)], { sb, push, env: {} });
  assert.ok(sb.calls.includes('os_carrier_scan_unalert'));
  ok = true;
  await watchCarrierScans([s(3)], { sb, push, env: {} });
  assert.equal(sent.length, 2);
});

test('ปิดด้วย CARRIER_SCAN_OFF ไม่เรียกฐานเลย', async () => {
  const sb = fakeDb([]);
  await watchCarrierScans([{ carrier: 'Flash', platform: 'tiktok', shop: 'SOLID', order_id: '1', at: now.toISOString() }], { sb, push: async () => ({ ok: true }), env: { CARRIER_SCAN_OFF: '1' } });
  assert.equal(sb.calls.length, 0);
});
