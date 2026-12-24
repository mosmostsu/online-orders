'use client';
// ช่องยิง + ตารางของหน้า /scan
//   โหมดรอบ: ผิดตัว/เกิน = ร้องเตือน ยังไม่นับ จนกว่าจะกด "นับเข้าไปด้วย" (ส่งของแทน)
//   ยิงอิสระ: นับทุกอย่าง ไม่พบก็เก็บเป็นแถวแดง
// เปิดหน้าติดแล้วทำงานในเบราว์เซอร์ทั้งหมด เน็ตหลุดก็ยิงต่อได้ (ห้ามใส่ AutoRefresh — รีเฟรชตอนไม่มีเน็ตหน้าจะหาย)
// ผลยิงของแต่ละใบ (วัน+รอบ+ร้าน) รวมทุกเครื่อง ดู useSharedScan.js · ยิงอิสระอยู่ในเครื่องนี้เท่านั้น
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { normSku } from '@/lib/rounds';
import { fillBooked, makeIndex, needOf, progress, toBook, verdict } from '@/lib/scan';
import { applyEvents } from '@/lib/scanSync';
import { assignDay, checkShop } from '@/lib/r02';
import { PLATFORM_LABEL } from '@/lib/shopGroups';
import R02Upload from '../round/R02Upload';
import useSharedScan, { FREE } from './useSharedScan';
import DayTotal from './DayTotal';
import { toSeniorsoft } from '@/lib/returns';
import { beep, listenUnlock } from '../returns/beep';
import { saveAs, saveManyToFolder, stamp } from '../returns/saveFile';

const SEEN_KEY = 'order-sync:scan-r02';   // ใบไหนเติมจาก R02 รุ่นไหนไปแล้ว
const NONE = new Map();
const CACHE = 'order-sync-scan', CACHE_URL = '/api/scan/catalog';
const when = (t) => (t ? new Date(t).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');

async function unpack(blob) {
  return JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
// รายการสินค้าจำไว้ในเครื่อง ไฟล์กลางไม่เปลี่ยนก็ไม่โหลดใหม่ · ถามไม่ได้แต่มีของเดิม = ใช้ของเดิม
// ทำก้อนใหม่ฝั่งเซิร์ฟเวอร์กินเวลาเกิน 10 วิ → มีของเดิมให้ใช้ยิงก่อนเลย (onOld) ของใหม่มาแล้วค่อยสลับ
let kept = null;        // ของรอบก่อนในแท็บนี้ + ตัวค้นหา — สลับหน้าไปมาไม่ต้องแกะไฟล์/ทำดัชนีใหม่ (หน้าค้าง ~0.3 วิ)
let keptIx = null;
const indexOf = (items) => (keptIx?.items === items ? keptIx.ix : (keptIx = { items, ix: makeIndex(items) }).ix);
async function loadCatalog(onOld) {
  const c = await loadCatalog0(onOld);
  kept = c;
  return c;
}
async function loadCatalog0(onOld) {
  let box = null, old = kept;
  try { box = await caches.open(CACHE); const hit = !old && await box.match(CACHE_URL); if (hit) old = await unpack(await hit.blob()); } catch { /* ไม่มีที่จำ */ }
  if (old) onOld?.({ ...old, checking: true });
  try {
    const res = await fetch(`${CACHE_URL}?v=${encodeURIComponent(old?.v || '')}`);
    if (/json/.test(res.headers.get('content-type') || '')) {
      const j = await res.json();
      if (j.same && old) return old;
      throw new Error(j.error || 'โหลดรายการสินค้าไม่สำเร็จ');
    }
    if (!res.ok) throw new Error('โหลดรายการสินค้าไม่สำเร็จ');
    const blob = await res.blob();
    const cat = await unpack(blob);
    try { await box?.put(CACHE_URL, new Response(blob)); } catch { /* ที่เต็ม ไม่เป็นไร */ }
    return cat;
  } catch (e) {
    if (old) return { ...old, stale: true };
    throw e;
  }
}

const hhmm = (t) => new Date(t).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok', hour: '2-digit', minute: '2-digit' });

export default function ScanItems({ rounds, r02, day, today, wantRound, wantShop }) {
  const sheets = useMemo(() => rounds.flatMap((r) => r.shops.map((x) => ({
    id: `${day}|${r.n}|${x.key}`, n: r.n, key: x.key, platform: x.platform, from: x.from,
    name: `${PLATFORM_LABEL[x.platform] || x.platform} ${x.shop}`, need: needOf(x.orders),
  }))), [rounds, day]);
  const [sns, setSns] = useState(null);       // ผล R02.102 ของวัน (ตัวเดียวกับหน้า /round)
  const [cat, setCat] = useState(() => (kept ? { ...kept, checking: true } : null));
  const [catErr, setCatErr] = useState('');
  const { store, storeRef, ready, net, files, pending, saveErr, commit, logFile, sync } = useSharedScan(day);
  const [ctx, setCtx] = useState(() => {
    const inRound = sheets.filter((s) => String(s.n) === String(wantRound));
    return (inRound.find((s) => s.key === wantShop) || inRound[0] || sheets.filter((s) => s.n === rounds[rounds.length - 1]?.n)[0])?.id || FREE;
  });
  const [allView, setAllView] = useState(null);   // แท็บรวมทั้งวัน: null = ไม่ได้เปิด · '' / key ร้าน
  const [code, setCode] = useState('');
  const [found, setFound] = useState([]);
  const [sel, setSel] = useState(-1);
  const [last, setLast] = useState(null);     // { title, sub, n, bad, force }
  const [now, setNow] = useState('');         // แถวที่เพิ่งยิง
  const [past, setPast] = useState([]);
  const [msg, setMsg] = useState('');
  const [out, setOut] = useState('');
  const [sure, setSure] = useState(false);
  const [loading, startLoad] = useTransition();
  const input = useRef(null);
  const timer = useRef(null);
  const router = useRouter();

  const ix = useMemo(() => (cat ? indexOf(cat.items) : null), [cat?.items]);
  const nameOf = useMemo(() => (ix ? ix.bySku : () => null), [ix]);
  const sheet = sheets.find((s) => s.id === ctx) || null;
  const cur = sheet ? ctx : FREE;
  const rows = store[cur] || [];
  const need = useMemo(() => (sheet ? new Map(sheet.need.map((n) => [n.k, n])) : null), [sheet]);

  // ที่ลง Seniorsoft แล้วต่อ SKU ของทุกใบ — ตรรกะเดียวกับหน้า /round · Map(id ใบ → Map(normSku → ชิ้น))
  const snsAll = useMemo(() => {
    const out = new Map();
    if (!sns) return out;
    const assigned = assignDay(rounds, sns);
    for (const s of sheets) {
      const rr = rounds.find((r) => r.n === s.n);
      const c = checkShop({ rounds, rr, shop: rr.shops.find((x) => x.key === s.key), rows: s.need.filter((n) => n.sku), sns, assigned });
      out.set(s.id, new Map([...c.rows.map((r) => [normSku(r.sku), r.sns]), ...c.extra.map((e) => [normSku(e.sku), e.qty])]));
    }
    return out;
  }, [sns, rounds, sheets]);
  const snsQty = snsAll.get(cur) || NONE;

  // R02.102 มาใหม่ → เติมที่ลงแล้วให้ทุกใบเอง (ครั้งเดียวต่อไฟล์/การแก้ จะได้ล้างแล้วยิงตรวจใหม่ได้ ไม่โดนเติมกลับ)
  useEffect(() => {
    // รอคุยกับเซิร์ฟเวอร์ก่อน ไม่งั้นเติมทับของที่เครื่องอื่นยิงไว้แล้ว
    if (!ready || !cat || !sns || !snsAll.size || (net !== 'ok' && net !== 'local')) return;
    let seen = {};
    try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || '{}'); } catch { /* ไม่เป็นไร */ }
    for (const s of sheets) {
      // จำนวนที่ต้องจัดอาจเพิ่มหลังอัปไฟล์ (กดส่งเพิ่ม) จึงนับเป็นคนละรุ่น
      const v = `${sns.updated_at || sns.at}|${s.need.reduce((t, n) => t + n.qty, 0)}`;
      if (seen[s.id] === v) continue;
      // id คงที่ต่อรุ่น — ทุกเครื่องเติมเหมือนกัน นับครั้งเดียว และล้างแล้วเครื่องอื่นไม่เติมกลับ
      commit(s.id, fillBooked(storeRef.current[s.id] || [], s.need, snsAll.get(s.id) || NONE, ix.bySku), (k) => `r02|${s.id}|${v}|${k}`);
      seen[s.id] = v;
    }
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(Object.entries(seen).slice(-60)))); } catch { /* ไม่เป็นไร */ }
  }, [ready, ix, snsAll, net]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadCatalog(setCat).then(setCat, (e) => setCatErr(e.message));
    return listenUnlock();
  }, []);
  useEffect(() => { if (ix) input.current?.focus(); }, [!!ix]);   // eslint-disable-line react-hooks/exhaustive-deps

  // คลิกที่ว่างแล้วยิงต่อ ตัวอักษรต้องไม่หาย
  useEffect(() => {
    const on = (e) => {
      if (!e.target.closest?.('input, textarea, button, a') && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) input.current?.focus();
    };
    document.addEventListener('keydown', on, true);
    return () => document.removeEventListener('keydown', on, true);
  }, []);

  const clean = () => { setSure(false); setOut(''); setMsg(''); };
  const change = (fn) => {
    const deltas = commit(cur, fn(storeRef.current[cur] || []));
    if (deltas.length) setPast((p) => [...p.slice(-49), deltas]);
    clean();
  };
  // ย้อนเฉพาะที่เครื่องนี้ทำ (หักส่วนต่างกลับ) ไม่ไปย้อนของที่เครื่องอื่นยิงเข้ามาระหว่างนั้น
  const undo = () => {
    const d = past[past.length - 1];
    commit(cur, applyEvents(storeRef.current[cur] || [], d.map((e) => ({ ...e, delta: -e.delta }))));
    setPast((x) => x.slice(0, -1)); setLast(null); clean(); refocus();
  };
  const refocus = () => input.current?.focus();
  const go = (id) => { setAllView(null); setCtx(id); setPast([]); setLast(null); setNow(''); setMsg(''); setOut(''); setSure(false); setFound([]); setCode(''); refocus(); };

  function add(it, qty, raw, force = false) {
    const id = it ? it[0] : raw;
    const k = normSku(id);
    const have = (storeRef.current[cur] || []).find((r) => normSku(r.code) === k)?.q || 0;
    const n = need?.get(k);
    const name = it ? it[1] || it[0] : n?.name || raw;
    if (need && !force) {
      const v = verdict(n?.qty, have, qty);
      if (v) {
        const other = sheets.filter((s) => s.id !== cur && s.need.some((x) => x.k === k)).map((s) => `${s.n === sheet.n ? '' : `รอบ ${s.n} `}${s.name}`);
        setLast({
          bad: true, n: '✗', force: { it, qty, raw },
          title: v === 'over' ? `เกิน! ต้องจัด ${n.qty} ชิ้น ยิงแล้ว ${have}` : it ? 'ผิดตัว! ไม่มีในใบจัดนี้' : `ไม่พบ ${raw}`,
          sub: v === 'over' ? name : it ? `${name}${other.length ? ` · อยู่ใน ${other.join(', ')}` : ''}` : 'ไม่มีบาร์โค้ดหรือรหัสนี้ในระบบ',
        });
        beep('err');
        return;
      }
    }
    const q = have + qty;
    const bad = !it && !n;
    change((rs) => [{ code: id, name, price: it ? it[2] : null, bad, q }, ...rs.filter((r) => normSku(r.code) !== k)]);
    setNow(k);
    const full = need && progress(sheet.need, storeRef.current[cur]).left === 0;
    setLast({
      bad, title: bad ? `ไม่พบ ${raw}` : name, n: need ? `${q}/${n?.qty || 0}` : q,
      sub: bad ? 'เก็บเป็นแถวแดงไว้แล้ว เช็กทีหลังได้' : full ? 'ครบทั้งใบแล้ว' : `${id}${qty > 1 ? ` · เพิ่ม ${qty} ชิ้น` : ''}`,
    });
    beep(bad ? 'err' : full ? 'save' : 'ok');
  }

  function enter(raw) {
    clearTimeout(timer.current);
    if (!ix) return;
    const { qty, code: c } = ix.parse(raw);
    if (!c) return;
    // SKU ที่แพลตฟอร์มลงไว้แต่ไม่มีใน Seniorsoft ก็ยิง/พิมพ์ตามใบจัดได้
    const it = ix.find(c) || (need?.has(normSku(c)) ? ix.bySku(c) : null);
    const inNeed = !it && need?.get(normSku(c));
    if (!it && !inNeed) {
      const list = /^\d{8,}$/.test(c) ? [] : ix.search(c);
      if (list.length) {
        setCode(raw); setFound(list); setSel(-1);
        setLast({ title: 'เลือกสินค้าจากรายการ', sub: 'รหัสไม่ครบ หรือตรงกับหลายตัว', n: '' });
        refocus(); setTimeout(() => input.current?.select(), 0);
        return;
      }
    }
    add(it, qty, inNeed ? inNeed.sku : c);
    setCode(''); setFound([]); setSel(-1);
  }
  const pick = (i) => { add(found[i], ix.parse(code).qty); setCode(''); setFound([]); setSel(-1); refocus(); };

  function onType(v) {
    setCode(v); setSel(-1);
    clearTimeout(timer.current);
    if (!v.trim()) { setFound([]); return; }
    timer.current = setTimeout(() => { if (ix) setFound(ix.search(ix.parse(v).code)); }, 220);
  }
  function onKey(e) {
    if (e.key === 'Enter') { e.preventDefault(); if (sel >= 0 && found[sel]) pick(sel); else enter(e.currentTarget.value); }
    else if (e.key === 'Escape') setFound([]);
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && found.length) {
      e.preventDefault();
      setSel((s) => (s + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % found.length);
    }
  }

  const setQty = (r, q) => {
    const k = normSku(r.code);
    setNow(k);
    change((rs) => {
      if (q <= 0) return rs.filter((x) => normSku(x.code) !== k);
      if (rs.some((x) => normSku(x.code) === k)) return rs.map((x) => (normSku(x.code) === k ? { ...x, q } : x));
      return [{ code: r.code, name: r.name, price: r.price ?? null, bad: false, q }, ...rs];
    });
  };

  // ลง Seniorsoft เกินที่ต้องจัด / ผิดตัว (ตาม R02.102) ของแต่ละใบ → [{ k, over }]
  const overOf = (s) => {
    const want = new Map(s.need.map((n) => [n.k, n.qty]));
    return [...(snsAll.get(s.id) || NONE)].map(([k, q]) => ({ k, over: q - (want.get(k) || 0) })).filter((x) => x.over > 0);
  };

  // โหมดรอบ: ที่เพิ่งยิงบนสุด → เกิน/ผิดตัว → ยังขาด → ครบแล้ว
  const list = useMemo(() => {
    if (!sheet) return rows;
    const got = new Map(rows.map((r) => [normSku(r.code), r]));
    const all = [
      ...rows.map((r) => { const n = need.get(normSku(r.code)); return { ...r, need: n?.qty || 0, cancelled: n?.cancelled || 0 }; }),
      ...sheet.need.filter((n) => !got.has(n.k)).map((n) => {
        const it = n.sku ? ix?.bySku(n.sku) : null;
        return { code: it?.[0] || n.sku || n.name, noSku: !n.sku, name: it?.[1] || (n.sku ? n.name : 'ไม่มี SKU บนแพลตฟอร์ม ต้องเช็คด้วยตา'), need: n.qty, cancelled: n.cancelled, q: 0 };
      }),
      // ลง Seniorsoft ไปแล้วแต่ไม่มีในใบจัดนี้ และไม่ได้ยิงในหน้านี้ — โชว์ให้รู้ แก้จำนวนไม่ได้
      ...[...snsQty].filter(([k, q]) => q > 0 && !need.has(k) && !got.has(k)).map(([k]) => {
        const it = ix?.bySku(k);
        return { code: it?.[0] || k, name: it?.[1] || '', need: 0, cancelled: 0, q: 0, snsOnly: true };
      }),
    ].map((r) => ({ ...r, snsOver: Math.max(0, (snsQty.get(normSku(r.code)) || 0) - r.need) }));
    const rank = (r) => (normSku(r.code) === now ? 0 : r.q > r.need || r.snsOver ? 1 : r.q < r.need ? 2 : 3);
    return all.sort((a, b) => rank(a) - rank(b));
  }, [sheet, need, rows, now, ix, snsQty]);

  const good = rows.filter((r) => !r.bad);
  const nBad = rows.length - good.length;
  const pieces = (rs) => rs.reduce((s, r) => s + r.q, 0);
  const booked = [...snsQty.values()].reduce((a, b) => a + b, 0);
  const fresh = toBook(rows, snsQty);         // ยังไม่ลง Seniorsoft — ไฟล์/คัดลอกออกเฉพาะพวกนี้ กันตัดซ้ำ
  const cut = pieces(good) - pieces(fresh);
  const canFill = sheet && booked > 0 ? pieces(fillBooked(rows, sheet.need, snsQty)) - pieces(rows) : 0;
  const tail = `${cut ? ` · หักที่ลง Seniorsoft แล้ว ${cut} ชิ้น` : ''}${nBad ? ` · ไม่รวมที่ไม่พบ ${nBad} รายการ ต้องจดแยก` : ''}`;
  const p = sheet ? progress(sheet.need, rows) : null;
  const snsOver = sheet ? overOf(sheet).reduce((t, o) => t + o.over, 0) : 0;
  const summary = p
    ? `ยิงแล้ว ${p.ok}/${p.total} ชิ้น · ${p.left ? `เหลือ ${p.left}` : 'ครบ'}${p.extra ? ` · เกิน/ผิด ${p.extra}` : ''}${snsOver ? ` · ลง Seniorsoft เกิน ${snsOver}` : ''}`
    : rows.length ? `${good.length} รหัส · ${good.reduce((s, r) => s + r.q, 0)} ชิ้น${nBad ? ` · ไม่พบ ${nBad}` : ''}` : 'รายการ';

  function refresh() {
    if (!navigator.onLine) { setMsg('ไม่มีเน็ต ดึงข้อมูลใหม่ไม่ได้ แต่ยิงต่อได้'); return; }
    startLoad(() => router.refresh());
    sync();
    loadCatalog().then((c) => { setCat((old) => (old?.v === c.v ? old : c)); setCatErr(''); }, (e) => { if (!cat) setCatErr(e.message); });
    refocus();
  }

  async function copy() {
    const t = [...fresh].reverse().map((r) => `${r.code}\t${r.q}`).join('\r\n');
    try {
      await navigator.clipboard.writeText(t);
      setMsg(`คัดลอก ${fresh.length} รหัสแล้ว${tail}`);
      if (sheet) logFile(cur, `คัดลอก ${pieces(fresh)} ชิ้น`);
    } catch { setOut(t); setMsg('คัดลอกอัตโนมัติไม่ได้ กด Ctrl+C จากกล่องด้านล่าง'); }
    refocus();
  }

  // ไฟล์นำเข้า Seniorsoft (เอกสารจ่าย): รหัส<TAB>จำนวน<TAB>ราคาระดับ 0 (ราคาป้ายจาก ST) — Mos สั่ง 24/12/69 ให้ใส่ระดับ 0 ไม่มีราคา = เว้นว่าง
  const ssRows = (rs) => [...rs].reverse().map((r) => ({ sku: r.code, qty: r.q, cost: Number(r.price) > 0 ? Number(r.price) : null }));
  async function saveTxt() {
    const text = toSeniorsoft(ssRows(fresh));
    const name = `ยิงสินค้า-${sheet ? `รอบ${sheet.n}-${sheet.name.replace(/\s+/g, '-')}-` : ''}${stamp()}.txt`;
    try {
      const res = await saveAs(name, new Blob([text], { type: 'text/plain' }), { description: 'ไฟล์นำเข้า Seniorsoft', accept: { 'text/plain': ['.txt'] } });
      if (!res.cancelled) {
        setMsg(`บันทึก ${name} แล้ว ${fresh.length} รหัส${tail}`);
        if (sheet) logFile(cur, `ไฟล์ .txt ${pieces(fresh)} ชิ้น`);
      }
    } catch (e) { setMsg('บันทึกไฟล์ไม่สำเร็จ: ' + e.message); }
    refocus();
  }

  // ทุกร้านในรอบนี้ กดครั้งเดียว ได้ไฟล์แยกร้านละไฟล์ — เอาเฉพาะร้านที่ยิงแล้ว (มีของที่ยังไม่ลง Seniorsoft)
  const roundFiles = sheet ? sheets.filter((s) => s.n === sheet.n).map((s) => {
    const f = toBook(((ready && store[s.id]) || []), snsAll.get(s.id) || NONE);
    return { s, f };
  }).filter((x) => x.f.length) : [];
  async function saveAllTxt() {
    if (!roundFiles.length) return;
    const st = stamp();
    const list = roundFiles.map(({ s, f }) => ({
      s, f,
      name: `ยิงสินค้า-รอบ${s.n}-${s.name.replace(/\s+/g, '-')}-${st}.txt`,
      blob: new Blob([toSeniorsoft(ssRows(f))], { type: 'text/plain' }),
    }));
    // ร้านที่เคยออกไฟล์แล้วหลัง R02.102 ล่าสุด — ถ้านำเข้าไปแล้วจะตัดสต็อกซ้ำ
    const again = list.filter(({ s }) => files[s.id] && (!sns || Date.parse(files[s.id].at) > Date.parse(sns.at))).map(({ s }) => s.name);
    try {
      // เลือกโฟลเดอร์หลัก (เช่น Online orders) ครั้งเดียว แล้วเซฟลง ปี\เดือน-วัน\Seniorsoft ของวันรอบนั้น — โฟลเดอร์วันเดียวกับ PDF ใบปะหน้า
      const [yy, mm, dd] = day.split('-');
      const res = await saveManyToFolder(list.map(({ name, blob }) => ({ name, blob })), 'scan-export-dir', [yy, `${mm}-${dd}`, 'Seniorsoft']);
      if (!res.cancelled) {
        list.forEach(({ s, f }) => logFile(s.id, `ไฟล์ .txt ${pieces(f)} ชิ้น (ออกพร้อมกันทุกร้าน)`));
        setMsg(`บันทึก ${list.length} ไฟล์ลง ${res.where} แล้ว: ${list.map(({ s, f }) => `${s.name} ${pieces(f)} ชิ้น`).join(' · ')}`
          + (again.length ? ` · ระวัง: ${again.join(', ')} เคยออกไฟล์ไปแล้ว ถ้านำเข้า Seniorsoft แล้ว อย่านำเข้าซ้ำ` : ''));
      }
    } catch (e) { setMsg('บันทึกไฟล์ไม่สำเร็จ: ' + e.message); }
    refocus();
  }

  return (
    <div className="scn">
      <div className="tabs rnums">
        <button className="tab" data-on={cur === FREE ? '1' : '0'} onClick={() => go(FREE)}>ยิงอิสระ</button>
        {rounds.map((r) => {
          const mine = sheets.filter((s) => s.n === r.n);
          return (
            <button key={r.n} className="tab" data-on={allView === null && sheet?.n === r.n ? '1' : '0'} onClick={() => go((mine.find((s) => s.key === sheet?.key) || mine[0]).id)}>
              รอบ {r.n} <small>{hhmm(r.from)}–{hhmm(r.to)}</small> <b>{mine.reduce((s, x) => s + progress(x.need, []).total, 0)}</b> ชิ้น
            </button>
          );
        })}
        {rounds.length > 1 && (
          <button className="tab rall" data-on={allView !== null ? '1' : '0'} onClick={() => setAllView(sheet?.key || '')}>
            รวมทั้งวัน <b>{sheets.reduce((s, x) => s + progress(x.need, []).total, 0)}</b> ชิ้น
          </button>
        )}
        <button className="btn" disabled={loading} title="ดึงรอบ/R02 ล่าสุด และเช็คไฟล์ ST/BC ใหม่" onClick={refresh}>{loading ? 'กำลังดึง…' : 'ดึงข้อมูลใหม่'}</button>
      </div>
      {sheet && allView === null && (
        <div className="tabs rtabs">
          {sheets.filter((s) => s.n === sheet.n).map((s) => {
            const x = progress(s.need, (ready && store[s.id]) || []);
            const over = Math.max(x.extra, overOf(s).reduce((t, o) => t + o.over, 0));
            return (
              <button key={s.id} className="tab rtab" data-plat={s.platform} data-on={cur === s.id ? '1' : '0'} onClick={() => go(s.id)}>
                <span className="rdot" />{s.name} <small>{hhmm(s.from)}</small> <b>{x.ok}/{x.total}</b>
                {over > 0 ? <span className="rbad">เกิน {over}</span> : !x.left && <span className="rgood">✓</span>}
              </button>
            );
          })}
        </div>
      )}
      {/* ซ่อนแทนถอดออก — ถอดแล้วใส่ใหม่จะโหลดค่าเก่าจากเซิร์ฟเวอร์มาทับไฟล์ที่เพิ่งอัป */}
      <div className="rday" hidden={!sheet && allView === null} style={sheet || allView !== null ? undefined : { display: 'none' }}>
        <R02Upload day={day} round={allView !== null ? 0 : sheet?.n ?? 1} value={sns} onChange={setSns} initial={r02} />
      </div>
      <div className="sub">
        {day !== today && <b>รอบของวันที่ {day.split('-').reverse().join('/')} · </b>}
        {catErr ? <span className="scn-err">{catErr} — รีเฟรชหน้าอีกครั้ง</span>
          : !cat ? 'กำลังโหลดรายการสินค้า…'
            : <>{cat.items.length.toLocaleString('th-TH')} รหัส · ST {when(cat.stAt)} · {cat.bcAt ? `บาร์โค้ด ${when(cat.bcAt)}` : <b className="scn-err">ไม่มีไฟล์บาร์โค้ดในส่วนกลาง ยิงได้เฉพาะรหัสสินค้า</b>}{cat.checking && ' · กำลังเช็คไฟล์ใหม่…'}{cat.stale && ' · ใช้ข้อมูลที่จำไว้ในเครื่อง'}</>}
        {' '}· หน้านี้ไม่ตัดสต็อกใน Seniorsoft · {!sheet || net === 'local' ? 'ผลยิงอยู่ในเครื่องนี้เท่านั้น' : net === 'off' ? <b className="scn-err">ยังส่งขึ้นไม่ได้{pending ? ` ค้าง ${pending} รายการ` : ''} ยิงต่อได้ ต่อเน็ตแล้วส่งเอง</b> : net === 'wait' ? 'กำลังเชื่อมผลยิงกับเครื่องอื่น…' : <span className="scn-ok">ผลยิงรวมทุกเครื่อง</span>}{saveErr && <b className="scn-err"> · เบราว์เซอร์นี้จำรายการไม่ได้ อย่ารีเฟรชหน้า</b>}{sns && ' · ไฟล์/คัดลอกหักที่ลง Seniorsoft แล้วตาม R02.102 ให้'}
      </div>

      {allView !== null ? (
        <DayTotal rounds={rounds} sheets={sheets} store={store} ready={ready} sns={sns} nameOf={nameOf} pick={allView} onPick={setAllView} />
      ) : (<>
      <div className="scn-in">
        <input
          ref={input} value={code} disabled={!ix} aria-label="ยิงบาร์โค้ดหรือพิมพ์รหัส" autoComplete="off" autoCapitalize="off" spellCheck={false}
          placeholder="ยิงบาร์โค้ด หรือพิมพ์รหัส / ชื่อ แล้วกด Enter"
          onChange={(e) => onType(e.target.value)} onKeyDown={onKey} onBlur={() => setTimeout(() => { if (document.activeElement !== input.current) setFound([]); }, 150)}
        />
        {found.length > 0 && (
          <ul className="scn-sug" role="listbox">
            {found.map((x, i) => (
              <li key={x[0]} role="option" aria-selected={i === sel} ref={(el) => { if (el && i === sel) el.scrollIntoView({ block: 'nearest' }); }}
                onMouseDown={(e) => { e.preventDefault(); pick(i); }}><b>{x[0]}</b> {x[1]}</li>
            ))}
          </ul>
        )}
      </div>

      <div className="scn-last" data-bad={last?.bad ? '1' : '0'} role="status" aria-live="polite">
        <div className="scn-t">
          <strong>{last?.title || 'พร้อมยิง'}</strong>
          <span>{last ? last.sub : sheet ? 'ยิงผิดตัวหรือเกิน จะร้องเตือนและยังไม่นับ · หลายชิ้นพิมพ์ 5*รหัส' : 'แป้นค้างภาษาไทยก็ยิงได้ · หลายชิ้นพิมพ์ 5*รหัส'}</span>
        </div>
        {last?.force && <button className="btn scn-force" onClick={() => { const f = last.force; add(f.it, f.qty, f.raw, true); refocus(); }}>นับเข้าไปด้วย</button>}
        <div className="scn-n">{last?.n}</div>
      </div>

      <div className="scn-bar">
        <b>{summary}</b>
        <button className="btn" disabled={!past.length} onClick={undo}>ย้อนกลับ</button>
        <button className="btn" disabled={!rows.length} onBlur={() => setSure(false)} onClick={() => {
          if (!sure) { setSure(true); return; }
          change(() => []); setLast({ title: 'ล้างแล้ว', sub: 'กดย้อนกลับได้ถ้าล้างผิด', n: '' }); refocus();
        }}>{sure ? (sheet && net !== 'local' ? 'กดอีกครั้ง ล้างทุกเครื่อง' : 'กดอีกครั้งเพื่อล้าง') : 'ล้างรายการ'}</button>
        <button className="btn dark" disabled={!fresh.length} onClick={copy}>คัดลอก รหัส + จำนวน</button>
        <button className="btn dark" disabled={!fresh.length} onClick={saveTxt}>ไฟล์ Seniorsoft (.txt)</button>
        {sheet && (
          <button className="btn dark" disabled={!roundFiles.length} onClick={saveAllTxt}
            title={roundFiles.length ? `ได้ ${roundFiles.length} ไฟล์: ${roundFiles.map(({ s }) => s.name).join(', ')}` : 'ยังไม่มีร้านไหนในรอบนี้ที่ยิงแล้ว'}>
            ไฟล์ Seniorsoft ทุกร้านรอบ {sheet.n}{roundFiles.length ? ` (${roundFiles.length} ไฟล์)` : ''}
          </button>
        )}
      </div>
      {sheet && files[cur] && fresh.length > 0 && (!sns || Date.parse(files[cur].at) > Date.parse(sns.at)) && (
        <div className="note scn-fill"><span>ใบนี้ออกไปแล้วเมื่อ <b>{hhmm(files[cur].at)} น.</b> ({files[cur].name}) ถ้านำเข้า Seniorsoft แล้ว ให้อัป R02.102 ใหม่ก่อนออกซ้ำ ไม่งั้นตัดสต็อกสองรอบ</span></div>
      )}
      {canFill > 0 && (
        <div className="note scn-fill">
          <span>ลง Seniorsoft แล้วตาม R02.102 แต่ยังไม่ได้นับในหน้านี้ {canFill} ชิ้น</span>
          <button className="btn" onClick={() => { change((rs) => fillBooked(rs, sheet.need, snsQty, ix?.bySku)); setNow(''); setLast(null); refocus(); }}>เติมให้</button>
        </div>
      )}
      {msg && <div className="note" role="status">{msg}</div>}
      {out && <textarea className="scn-out" readOnly value={out} rows={8} onFocus={(e) => e.target.select()} autoFocus />}

      {!list.length ? <div className="note">ยังไม่มีรายการ ยิงชิ้นแรกได้เลย</div> : (
        <table className="scn-tb">
          <thead><tr><th>สินค้า</th><th>{sheet ? 'สถานะ' : 'ราคาป้าย'}</th><th>จำนวน</th><th /></tr></thead>
          <tbody>
            {list.map((r) => {
              const d = sheet ? r.need - r.q : 0;
              const tone = r.bad || d < 0 || r.snsOver ? 'bad' : normSku(r.code) === now ? 'now' : sheet && !d ? 'done' : '';
              return (
                <tr key={normSku(r.code)} data-tone={tone}>
                  <td><div className="scn-c">{r.code}</div><div className="scn-nm">{r.bad ? 'ไม่พบในรายการสินค้า' : r.name}</div></td>
                  <td>
                    {sheet ? (
                      <>
                        <b className={r.snsOnly ? 'scn-err' : d > 0 ? 'scn-short' : d < 0 ? 'scn-err' : 'scn-ok'}>{r.snsOnly ? 'ลงผิดตัว' : !r.need ? 'ผิดตัว' : d > 0 ? `ขาด ${d}` : d < 0 ? `เกิน ${-d}` : 'ครบ'}</b>
                        <div className="scn-nm">ต้องจัด {r.need}{sns && ` · ลง Seniorsoft ${snsQty.get(normSku(r.code)) || 0}`}{r.snsOver > 0 && <b className="scn-err"> (เกิน {r.snsOver})</b>}{r.cancelled > 0 && <span className="scn-err"> · ยกเลิก {r.cancelled}</span>}</div>
                      </>
                    ) : r.price ? r.price.toLocaleString('th-TH') : '–'}
                  </td>
                  <td>{!r.noSku && !r.snsOnly && (
                    <div className="scn-q">
                      <button className="btn" disabled={!r.q} aria-label={`ลด ${r.code}`} onClick={() => { setQty(r, r.q - 1); refocus(); }}>−</button>
                      <QtyBox key={r.q} r={r} onQty={(q) => setQty(r, q)} onScan={enter} refocus={refocus} />
                      <button className="btn" aria-label={`เพิ่ม ${r.code}`} onClick={() => { setQty(r, r.q + 1); refocus(); }}>+</button>
                    </div>
                  )}</td>
                  <td>{r.q > 0 && <button className="btn scn-err" aria-label={`ลบ ${r.code}`} onClick={() => { setQty(r, 0); refocus(); }}>ลบ</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      </>)}
    </div>
  );
}

// ช่องจำนวน — ยิงตอนเคอร์เซอร์ค้างอยู่ในนี้: ยาวเกิน 3 หลักหรือมีตัวอักษร = บาร์โค้ด ไม่ใช่จำนวน
function QtyBox({ r, onQty, onScan, refocus }) {
  const [v, setV] = useState(String(r.q));
  const isQty = (s) => /^\d{1,3}$/.test(s.trim());
  const skip = useRef(false);
  return (
    <input
      value={v} inputMode="numeric" aria-label={`จำนวน ${r.code}`} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        skip.current = true;
        if (isQty(v)) { if (Number(v) !== r.q) onQty(Number(v)); } else { setV(String(r.q)); onScan(v); }
        refocus();
      }}
      onBlur={() => {
        if (skip.current) { skip.current = false; return; }
        if (isQty(v) && Number(v) !== r.q) onQty(Number(v)); else setV(String(r.q));
      }}
    />
  );
}
