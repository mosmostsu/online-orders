// ผลยิงรวมทุกเครื่องของหน้า /scan — ตรรกะล้วน (ไม่แตะเบราว์เซอร์/ฐานข้อมูล)
// ยอดที่เห็น = ยอดในฐานข้อมูล (base) + ที่ยิงในเครื่องนี้แต่ยังส่งไม่ถึง (queue)
import { normSku } from './rounds.js';

// ต่างกันเท่าไรระหว่างก่อน/หลัง → [{ k, code, name, price, bad, delta }]
export function diffRows(before = [], after = []) {
  const a = new Map(before.map((r) => [normSku(r.code), r])), b = new Map(after.map((r) => [normSku(r.code), r]));
  return [...new Set([...b.keys(), ...a.keys()])].map((k) => {
    const r = b.get(k) || a.get(k);
    return { k, code: r.code, name: r.name || '', price: r.price ?? null, bad: !!r.bad, delta: (b.get(k)?.q || 0) - (a.get(k)?.q || 0) };
  }).filter((x) => x.delta);
}

// เอารายการมาบวกกับยอดตั้งต้น — ตัวล่าสุดขึ้นบน · ยอดติดลบ/ศูนย์ (สองเครื่องลบพร้อมกัน) ไม่โชว์
export function applyEvents(base = [], events = []) {
  const m = new Map(base.map((r) => [normSku(r.code), { ...r }]));
  for (const e of events) {
    const r = m.get(e.k) || { code: e.code, q: 0 };
    m.delete(e.k);
    m.set(e.k, { ...r, code: e.code, name: e.name, price: e.price, bad: e.bad, q: r.q + e.delta });
  }
  const touched = new Set(events.map((e) => e.k));
  const all = [...m.entries()];
  return [...all.filter(([k]) => touched.has(k)).reverse(), ...all.filter(([k]) => !touched.has(k))].map(([, r]) => r).filter((r) => r.q > 0);
}

// ของที่ยิงไว้ในเครื่องก่อนเริ่มรวมกัน → ดันยอดกลางขึ้นให้ถึง (ไม่บวกทับ: ทุกเครื่องเติมจาก R02 เหมือนกัน บวกแล้วจะเบิ้ล)
export function raiseTo(server = [], local = []) {
  const have = new Map(server.map((r) => [normSku(r.code), r.q]));
  return diffRows(server, [...server.filter((r) => !local.some((l) => normSku(l.code) === normSku(r.code))),
    ...local.map((l) => ({ ...l, q: Math.max(l.q, have.get(normSku(l.code)) || 0) }))]);
}
