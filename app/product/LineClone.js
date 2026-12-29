'use client';
// โคลน Shopee / ThisShop → LINE SHOPPING + เปิดขาย (หน้า /product ร้าน LINE) — ดู lib/cloneLine.js
import { useMemo, useState } from 'react';

const URL_API = '/api/xclone/line';
const SHOW = 100;

async function ask(init, qs = '') {
  const r = await fetch(`${URL_API}${qs}`, init);
  const j = await r.json().catch(() => null);
  if (!j?.ok) throw new Error(j?.error || `เซิร์ฟเวอร์ตอบ ${r.status}`);
  return j;
}

export default function LineClone({ shop }) {
  const [plan, setPlan] = useState(null);
  const [cats, setCats] = useState({});       // id ตะกร้า → หมวดที่เลือกเอง
  const [picks, setPicks] = useState(new Set());
  const [res, setRes] = useState({});         // id ตะกร้า → ผล
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');       // '' = ทุกต้นทาง
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');

  const post = (body) => ask({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shop, ...body }) });
  const load = async () => setPlan(await ask(undefined, `?shop=${shop}`));
  const run = async (label, fn) => {
    setBusy(label); setMsg('');
    try { await fn(); } catch (e) { setMsg(`❌ ${e.message}`); } finally { setBusy(''); }
  };

  const catOf = (x) => cats[x.key] || x.categoryId || '';
  const can = (x) => !x.cloned && !x.problem && !(res[x.key]?.ok && !res[x.key].test) && catOf(x);
  const list = useMemo(() => (plan?.items || []).filter((x) => (!from || x.from === from) && String(x.title).toLowerCase().includes(q.trim().toLowerCase())), [plan, q, from]);
  const ready = list.filter(can);
  const noCat = list.filter((x) => !x.cloned && !x.problem && !catOf(x)).length;
  const chosen = (plan?.items || []).filter((x) => picks.has(x.key) && can(x));

  async function cloneOne(x, test) {
    try {
      const r = await post({ id: x.id, from: x.from, categoryId: catOf(x), test });
      setRes((o) => ({ ...o, [x.key]: { ok: true, test, ...r } }));
    } catch (e) { setRes((o) => ({ ...o, [x.key]: { ok: false, error: e.message } })); }
  }
  const cloneMany = () => {
    if (!confirm(`โคลน ${chosen.length} ตะกร้าไป LINE?\n\nสร้างแบบซ่อนไว้ สต็อก 0 — ลูกค้ายังมองไม่เห็น`)) return;
    run('กำลังโคลน…', async () => {
      for (const [i, x] of chosen.entries()) { setBusy(`กำลังโคลน ${i + 1}/${chosen.length}…`); await cloneOne(x, false); }
      setPicks(new Set());
      await load();
    });
  };
  const renameAll = () => {
    if (!confirm(`เติม "[ของเก่า]" หน้าชื่อสินค้าเดิม ${plan.counts.untagged} ตัวที่ซ่อนอยู่?`)) return;
    run('กำลังเติมชื่อของเก่า…', async () => {
      let done = 0;
      const failed = [];
      for (;;) {
        const r = await post({ action: 'rename-old' });
        done += r.done; failed.push(...r.failed);
        setBusy(`เติมชื่อแล้ว ${done} ตัว เหลือ ${r.left}…`);
        if (!r.left || !r.done || r.failed.length) break;
      }
      await load();
      setMsg(failed.length ? `⚠ เติมชื่อแล้ว ${done} ตัว ไม่สำเร็จ ${failed.length}: ${failed[0].error}` : `✅ เติมชื่อของเก่าแล้ว ${done} ตัว`);
    });
  };

  const toggle = (x) => {
    if (!confirm(x.onSale ? `ซ่อน "${x.title}" จาก LINE?` : `เปิดขาย "${x.title}" บน LINE?\n\nระบบจะเติมคลังจาก ST ก่อน แล้วลูกค้าจะเห็นทันที`)) return;
    run(x.onSale ? 'กำลังซ่อน…' : 'กำลังเปิดขาย…', async () => { await post({ action: x.onSale ? 'hide' : 'show', itemId: x.cloned }); await load(); });
  };

  return (
    <>
      {/* ไม่โหลดเอง — ต้องถามสินค้าทั้งร้านจาก LINE ทุกครั้ง */}
      {!plan && <button type="button" className="btn" disabled={!!busy} onClick={() => run('กำลังโหลดรายการ…', load)}>เลือกสินค้าไปโคลน</button>}
      {busy && <p className="sub">⏳ {busy}</p>}
      {msg && <p className="sub">{msg}</p>}
      {plan && (
        <>
          <p className="sub">
            ใน LINE ตอนนี้ {plan.counts.total} ตัว · วางขาย {plan.counts.onsale} · ติดป้ายของเก่าแล้ว {plan.counts.old}{' '}
            {plan.counts.untagged > 0 && <button type="button" className="btn" disabled={!!busy} onClick={renameAll}>เติมชื่อ [ของเก่า] {plan.counts.untagged} ตัว</button>}
          </p>
          {plan.ready.some((x) => !x.ok) && <p className="sub">⚠ ยังเปิดขายไม่ได้ ต้องตั้งใน Netlify ก่อน: {plan.ready.filter((x) => !x.ok).map((x) => x.label).join(' · ')}</p>}
          {plan.tests.map((t) => (
            <p key={t.id} className="sub">{t.name}{' '}
              <button type="button" className="chip" disabled={!!busy} onClick={() => run('กำลังลบตัวทดสอบ…', async () => { await post({ action: 'delete-test', itemId: t.id }); await load(); })}>ลบตัวทดสอบ</button>
            </p>
          ))}
          <p>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อสินค้า" aria-label="ค้นหาชื่อสินค้า" />{' '}
            <button type="button" className="btn" disabled={!!busy || !ready.length} onClick={() => setPicks(chosen.length ? new Set() : new Set(ready.map((x) => x.key)))}>{chosen.length ? 'ล้างที่ติ๊ก' : `ติ๊กทั้งหมด ${ready.length} ตัว`}</button>{' '}
            <button type="button" className="btn" disabled={!!busy || !chosen.length} onClick={cloneMany}>โคลนที่ติ๊ก {chosen.length} ตัว</button>{' '}
            {[['', 'ทั้งหมด'], ['shopee', 'Shopee'], ['thisshop', 'สตั๊ดจาก ThisShop']].map(([k, label]) => (
              <button key={k} type="button" className="chip" data-on={from === k ? '1' : '0'} onClick={() => { setFrom(k); setPicks(new Set()); }}>{label} {plan.items.filter((x) => !k || x.from === k).length}</button>
            ))}{' '}
            <span className="sku">ขายอยู่และมีสต็อก {list.length} ตะกร้า{noCat ? ` · ยังไม่ได้เลือกหมวด ${noCat}` : ''}{list.length > SHOW ? ` · โชว์ ${SHOW} ตัวแรก` : ''}</span>
          </p>
          {list.slice(0, SHOW).map((x) => {
            const r = res[x.key];
            return (
              <div key={x.key} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--line)', flexWrap: 'wrap' }}>
                <input type="checkbox" aria-label={`เลือก ${x.title}`} disabled={!!busy || !can(x)} checked={picks.has(x.key) && !!can(x)}
                  onChange={() => setPicks((s) => { const n = new Set(s); if (n.has(x.key)) n.delete(x.key); else n.add(x.key); return n; })} />
                {x.thumb && <img src={x.thumb} alt="" width="44" height="44" loading="lazy" />}
                <div style={{ flex: '1 1 260px' }}>
                  <div>{x.title}</div>
                  <div className="sku">{x.from === 'thisshop' ? 'ThisShop' : 'Shopee'} · {x.n} ตัวเลือก{x.cloned ? ` · โคลนแล้ว (LINE ${x.cloned})` : ''}{x.problem ? ` · ⚠ ${x.problem}` : ''}</div>
                  {r && <div className="sku">{r.ok ? `✅ ${r.test ? 'สร้างตัวทดสอบ' : 'โคลน'}แล้ว #${r.itemId} · ${r.models} ตัวเลือก ${r.images} รูป${r.warnings.map((w) => ` · ⚠ ${w}`).join('')}` : `❌ ${r.error}`}</div>}
                </div>
                {x.cloned && <button type="button" className="chip" disabled={!!busy || (!x.onSale && plan.ready.some((k) => !k.ok))} onClick={() => toggle(x)}>{x.onSale ? 'ซ่อน' : 'เปิดขาย'}</button>}
                <select aria-label="หมวดของ LINE" value={catOf(x)} disabled={!!busy || !!x.cloned} onChange={(e) => setCats((c) => ({ ...c, [x.key]: e.target.value }))}>
                  <option value="">— เลือกหมวด —</option>
                  {plan.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <button type="button" className="chip" disabled={!!busy || !catOf(x)} onClick={() => run('กำลังสร้างตัวทดสอบ…', async () => { await cloneOne(x, true); await load(); })}>ทดสอบ</button>
              </div>
            );
          })}
        </>
      )}
    </>
  );
}
