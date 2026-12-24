'use client';
// ผลยิงรวมทุกเครื่อง — ยิงแล้วขึ้นจอทันที ส่งขึ้นฐานข้อมูลเบื้องหลัง · เน็ตหลุดเก็บคิวไว้ในเครื่อง ต่อเน็ตแล้วส่งเอง
//   net: 'wait' ยังไม่เคยคุยกับเซิร์ฟเวอร์ · 'ok' รวมทุกเครื่อง · 'off' ส่งไม่ได้ตอนนี้ · 'local' ยังไม่มีตาราง (supabase/074) จำในเครื่องอย่างเดียว
// "ยิงอิสระ" ไม่รวม — ไม่ผูกกับใบไหน ต่างคนต่างใช้
import { useCallback, useEffect, useRef, useState } from 'react';
import { applyEvents, diffRows, raiseTo } from '@/lib/scanSync';

export const FREE = 'free';
const FILE = '__file';
const KEY = 'order-sync:scan-items';      // ยอดที่เห็นล่าสุดทุกใบ + ยิงอิสระ
const QKEY = 'order-sync:scan-queue';     // { queue, shared } · shared = วันที่ที่ย้ายของเดิมขึ้นกลางแล้ว
const KEEP_DAYS = 7;
const FAST = 8000, SLOW = 45000, IDLE = 180000;   // ใช้งานอยู่ถามถี่ เปิดทิ้งไว้ถามห่าง
const read = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export default function useSharedScan(day) {
  const [store, setStore] = useState({});
  const [ready, setReady] = useState(false);
  const [net, setNet] = useState('wait');
  const [files, setFiles] = useState({});     // ใบ → { name, at } ไฟล์ Seniorsoft ล่าสุดที่ออก
  const [pending, setPending] = useState(0);
  const [saveErr, setSaveErr] = useState(false);
  const storeRef = useRef({});                // ปืนยิงรัวกว่าที่ React วาดทัน ต้องอ่านค่าล่าสุดจากตรงนี้
  const base = useRef({});
  const queue = useRef([]);
  const shared = useRef([]);
  const netRef = useRef('wait');
  const busy = useRef(false);
  const again = useRef(false);
  const active = useRef(Date.now());
  const dayRef = useRef(day);
  dayRef.current = day;

  const show = useCallback(() => {
    const next = { [FREE]: storeRef.current[FREE] || [] };
    const bySheet = new Map();
    for (const e of queue.current) { if (e.k === FILE) continue; if (!bySheet.has(e.sheet)) bySheet.set(e.sheet, []); bySheet.get(e.sheet).push(e); }
    for (const s of new Set([...Object.keys(base.current), ...bySheet.keys()])) next[s] = applyEvents(base.current[s], bySheet.get(s));
    storeRef.current = next;
    setStore(next);
    setPending(queue.current.length);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
      localStorage.setItem(QKEY, JSON.stringify({ queue: queue.current, shared: shared.current }));
      setSaveErr(false);
    } catch { setSaveErr(true); }
  }, []);

  const sync = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    const d = dayRef.current;
    const sent = queue.current.filter((e) => e.sheet.startsWith(`${d}|`)).slice(0, 1000);
    const go = (n) => { netRef.current = n; setNet(n); };
    try {
      const res = await fetch('/api/scan/log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ day: d, events: sent }), signal: AbortSignal.timeout(20000) });
      const j = await res.json();
      if (j.needSql) {
        // ยังไม่มีตาราง: รวมเข้ายอดในเครื่องไปเลย ไม่เก็บคิวค้าง (มีตารางเมื่อไรค่อยดันขึ้นด้วย raiseTo)
        for (const s of new Set(queue.current.map((e) => e.sheet))) base.current[s] = applyEvents(base.current[s], queue.current.filter((e) => e.sheet === s && e.k !== FILE));
        queue.current = [];
        shared.current = [];
        go('local');
      } else if (!j.ok) throw new Error(j.error);
      else {
        const server = {}, f = {};
        for (const r of j.rows) {
          if (r.k === FILE) f[r.sheet] = { name: r.name, at: r.at };
          else if (r.q > 0) (server[r.sheet] ||= []).push({ code: r.code, name: r.name, price: r.price === null ? null : Number(r.price), bad: r.bad, q: r.q });
        }
        const done = new Set(sent.map((e) => e.id));
        queue.current = queue.current.filter((e) => !done.has(e.id));
        if (!shared.current.includes(d)) {
          // ครั้งแรกของวันนี้ในเครื่องนี้: ของที่ยิงไว้ก่อนมีระบบรวม
          for (const [s, rows] of Object.entries(base.current)) {
            if (!s.startsWith(`${d}|`)) continue;
            for (const e of raiseTo(server[s], rows)) queue.current.push({ ...e, sheet: s, id: `mig|${s}|${e.k}` });
          }
          shared.current = [...shared.current, d].slice(-10);
          if (queue.current.length) again.current = true;
        }
        for (const s of Object.keys(base.current)) if (s.startsWith(`${d}|`)) delete base.current[s];
        Object.assign(base.current, server);
        setFiles(f);
        go('ok');
      }
      show();
    } catch {
      if (netRef.current !== 'local') go('off');
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; if (netRef.current !== 'off') setTimeout(sync, 150); }
    }
  }, [show]);

  useEffect(() => {
    const min = new Date(Date.now() - KEEP_DAYS * 86400000).toISOString().slice(0, 10);
    const saved = read(KEY) || {}, q = read(QKEY);
    queue.current = (q?.queue || []).filter((e) => e.sheet.slice(0, 10) >= min);
    shared.current = q?.shared || [];
    storeRef.current = { [FREE]: saved[FREE] || [] };
    // ยอดที่จำไว้รวมคิวแล้ว ถอยคิวออกให้เหลือยอดตั้งต้น
    for (const [s, rows] of Object.entries(saved)) {
      if (s === FREE || s.slice(0, 10) < min) continue;
      base.current[s] = applyEvents(rows, queue.current.filter((e) => e.sheet === s && e.k !== FILE).map((e) => ({ ...e, delta: -e.delta })));
    }
    show();
    setReady(true);
    sync();
    let last = Date.now();
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const every = netRef.current === 'local' ? SLOW : Date.now() - active.current < IDLE ? FAST : SLOW;
      if (Date.now() - last >= every) { last = Date.now(); sync(); }
    }, 1000);
    const wake = () => { if (document.visibilityState === 'visible') { active.current = Date.now(); last = Date.now(); sync(); } };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(t); window.removeEventListener('online', wake); document.removeEventListener('visibilitychange', wake); };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else sync(); }, [day, sync]);

  const push = useCallback((sheet, deltas, idOf) => {
    active.current = Date.now();
    if (!deltas.length) return;
    queue.current.push(...deltas.map((e) => ({ ...e, sheet, id: idOf ? idOf(e.k) : uid() })));
    show();
    sync();
  }, [show, sync]);

  // เปลี่ยนยอดของใบ → คืนส่วนต่าง (ไว้ย้อนกลับ) · idOf ให้ id คงที่ = หลายเครื่องทำเหมือนกันนับครั้งเดียว
  const commit = useCallback((sheet, next, idOf) => {
    const deltas = diffRows(storeRef.current[sheet], next);
    if (sheet === FREE) { storeRef.current = { ...storeRef.current, [FREE]: next }; show(); } else push(sheet, deltas, idOf);
    return deltas;
  }, [show, push]);
  const logFile = useCallback((sheet, name) => push(sheet, [{ k: FILE, code: FILE, name, price: null, bad: false, delta: 0 }]), [push]);

  return { store, storeRef, ready, net, files, pending, saveErr, commit, logFile, sync };
}
