// แจ้ง Telegram ตอนขนส่งเริ่มยิงรับพัสดุ — "Flash เริ่มยิงแล้ว"
//
// ใช้เว็บฮุกที่มีอยู่แล้ว (TikTok / Shopee / Lazada ยิงมาเองเมื่อสถานะเปลี่ยน) ไม่ต้องตั้งรอบเช็คเพิ่ม
// ใบที่เปลี่ยนจาก "แพ็คแล้ว" (packed) เป็นจัดส่งแล้ว = ขนส่งยิงรับใบนั้นไปแล้ว
// เจ้าเดียวกันยิงตั้งแต่ 3 ใบใน 30 วินาที = เริ่มยิงแล้ว → เตือนครั้งเดียวต่อรอบ
// รอบจบเมื่อเจ้านั้นเงียบไป 30 นาที (ตัดสินในฐาน ดู supabase/073_carrier_scan.sql)
//
// ปรับได้ที่ env ของ Netlify (ไม่ตั้ง = ใช้ค่าเริ่ม)
//   CARRIER_SCAN_WINDOW_SEC=30   ดูช่วงกี่วินาที
//   CARRIER_SCAN_MIN=3           กี่ใบในช่วงนั้นถึงเตือน
//   CARRIER_SCAN_GAP_MIN=30      เงียบกี่นาทีถึงนับเป็นรอบใหม่
//   CARRIER_SCAN_OFF=1           ปิดการเตือนนี้
import { db } from './supabase.js';
import { pushTelegram } from './telegram.js';
import { shortCarrier } from './shipping.js';
import { isNoApiShop, PLATFORM_LABEL } from './shopGroups.js';

const SHIPPED = ['shipped', 'delivered', 'done'];
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export function scanConfig(env = process.env) {
  return {
    off: env.CARRIER_SCAN_OFF === '1',
    windowSec: num(env.CARRIER_SCAN_WINDOW_SEC, 30),
    min: num(env.CARRIER_SCAN_MIN, 3),
    gapMin: num(env.CARRIER_SCAN_GAP_MIN, 30),
  };
}

// prev = Map key "platform|shop|order_id" → { status, carrier } ก่อนบันทึก
// คืนรายการใบที่ขนส่งเพิ่งยิงรับ: [{ carrier, platform, shop, order_id, at }]
export function findScans(prev, records, now = new Date()) {
  const out = [];
  for (const r of records) {
    const o = r.order;
    const p = prev.get(`${o.platform}|${o.shop}|${o.order_id}`);
    if (!p || p.status !== 'packed' || !SHIPPED.includes(o.status)) continue;
    // MVP/PACE ดึงวันละครั้ง สถานะเปลี่ยนทีเดียวทั้งกอง ไม่ใช่สัญญาณว่าขนส่งเพิ่งยิง
    if (isNoApiShop(o)) continue;
    const carrier = shortCarrier(o.carrier || p.carrier);
    if (!carrier) continue;
    // เวลาที่ขนส่งรับจริง (TikTok มีให้) ไม่งั้นใช้เวลาที่สถานะเปลี่ยน · เวลาจากอนาคตตัดเป็นตอนนี้
    let t = new Date(o.collected_at || o.platform_updated_at || now).getTime();
    if (!Number.isFinite(t) || t > now.getTime()) t = now.getTime();
    out.push({ carrier, platform: o.platform, shop: o.shop, order_id: String(o.order_id), at: new Date(t).toISOString() });
  }
  return out;
}

const pad = (n) => String(n).padStart(2, '0');
function hhmm(s) {
  const d = new Date(new Date(s).getTime() + 7 * 3600000);  // เวลาไทย
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// waiting = [{ platform, shop, n }] ใบที่ยังรอเจ้านี้มารับ (หลังยิงใบนี้แล้ว)
export function scanMessage({ carrier, at, burst, windowSec, roundScans, waiting }) {
  const left = waiting.reduce((s, w) => s + w.n, 0);
  const before = left + roundScans;
  const lines = [
    `🚚 ${carrier} เริ่มยิงแล้ว ${hhmm(at)}`,
    `ยิงไป ${burst} ใบใน ${windowSec} วินาที`,
    `รอ ${carrier} รับ: จาก ${before} เหลือ ${left} ใบ`,
  ];
  for (const w of [...waiting].sort((a, b) => b.n - a.n)) {
    lines.push(`· ${PLATFORM_LABEL[w.platform] || w.platform} ${w.shop} ${w.n}`);
  }
  return lines.join('\n');
}

// ใบที่ยังแพ็ครอเจ้านี้อยู่ แยกตามร้าน
async function waitingFor(sb, carrier) {
  const { data, error } = await sb.from('os_orders').select('platform, shop, carrier').eq('status', 'packed');
  if (error) throw new Error(error.message);
  const map = new Map();
  for (const o of data || []) {
    if (isNoApiShop(o) || shortCarrier(o.carrier) !== carrier) continue;
    const k = `${o.platform}|${o.shop}`;
    if (!map.has(k)) map.set(k, { platform: o.platform, shop: o.shop, n: 0 });
    map.get(k).n += 1;
  }
  return [...map.values()];
}

// เรียกหลังบันทึกออเดอร์จากเว็บฮุก — พังก็ไม่กระทบงานหลัก (ผู้เรียกครอบ try ไว้)
export async function watchCarrierScans(scans, { sb = db(), push = pushTelegram, env = process.env } = {}) {
  const cfg = scanConfig(env);
  if (cfg.off || !scans.length) return { alerts: [] };
  const alerts = [];
  for (const s of scans) {
    const { data, error } = await sb.rpc('os_carrier_scan_record', {
      p_carrier: s.carrier, p_platform: s.platform, p_shop: s.shop, p_order_id: s.order_id, p_at: s.at,
      p_window_sec: cfg.windowSec, p_min: cfg.min, p_gap_min: cfg.gapMin,
    });
    // ยังไม่ได้รัน 073 ในฐาน → ข้ามเงียบๆ
    if (error) { console.error('บันทึกขนส่งยิงไม่สำเร็จ:', error.message); return { alerts, error: error.message }; }
    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.alert) continue;
    const text = scanMessage({
      carrier: s.carrier, at: s.at, burst: row.burst, windowSec: cfg.windowSec,
      roundScans: row.round_scans, waiting: await waitingFor(sb, s.carrier),
    });
    const res = await push(text);
    // ส่งไม่ออก → ปลดสถานะเตือนแล้ว ใบถัดไปของรอบนี้จะลองเตือนใหม่
    if (!res?.ok) await sb.rpc('os_carrier_scan_unalert', { p_carrier: s.carrier });
    alerts.push({ carrier: s.carrier, text, sent: Boolean(res?.ok) });
  }
  return { alerts };
}
