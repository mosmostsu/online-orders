'use client';
import { Fragment, useEffect, useRef, useState } from 'react';
import { beep, listenUnlock } from '../beep';
import { saveToSync, syncFolderName, stamp } from '../saveFile';

// ยิงบาร์โค้ด/รหัสสินค้า (ปืนกด Enter ให้เอง) → เพิ่มแถวทันที · ทุนเติมจากบิลรับถ้ารหัสตรง ไม่ตรงใส่เอง
// 💾 ไฟล์ Seniorsoft = "รหัส<TAB>จำนวน<TAB>ทุน" ของแถวที่ยังไม่มีเลขเอกสาร ลงโฟลเดอร์ sync เดียวกับหน้าของคืน
// คีย์ใน Seniorsoft เสร็จ → ใส่เลข IRPS… → แถวย้ายไปประวัติ
const NAME_KEY = 'order-sync:staff-name';
const TH = { timeZone: 'Asia/Bangkok' };
const fmt = (s) => (s ? new Date(s).toLocaleString('th-TH', { ...TH, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

async function call(init, qs = '') {
  const res = await fetch('/api/returns/manual' + qs, { cache: 'no-store', ...init });
  const j = await res.json().catch(() => ({ ok: false, error: 'ตอบกลับไม่ถูกต้อง' }));
  if (!j.ok) throw Object.assign(new Error(j.error || 'ไม่สำเร็จ'), { needSql: j.needSql });
  return j;
}
const post = (body) => call({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

// รวมรหัส+ทุนเดียวกัน → บรรทัดไฟล์ Seniorsoft
function fileText(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = `${r.code}\t${r.cost > 0 ? Number(r.cost) : ''}`;
    m.set(k, (m.get(k) || 0) + r.qty);
  }
  return [...m].map(([k, q]) => { const [code, cost] = k.split('\t'); return `${code}\t${q}\t${cost}`; }).join('\r\n') + (m.size ? '\r\n' : '');
}

export default function ManualReturns() {
  const [pending, setPending] = useState([]);
  const [docs, setDocs] = useState([]);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [code, setCode] = useState('');
  const [qty, setQty] = useState(1);
  const [by, setBy] = useState('');
  const [doc, setDoc] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null);   // { doc_no, rows }
  const [folder, setFolder] = useState('');
  const [peek, setPeek] = useState(null);   // ข้อมูลสินค้าของรหัสที่กำลังพิมพ์/ยิง { code, item, cost } | { code, loading }
  const [last, setLast] = useState(null);   // แถวที่เพิ่งยิงเข้า (โชว์ข้อมูลใหญ่ ๆ ข้างช่องยิง)
  const inp = useRef(null);

  // พิมพ์รหัสเอง → หยุดพิมพ์ครู่หนึ่งแล้วขึ้นข้อมูลให้ดูก่อนกดเพิ่ม (ปืนยิงกด Enter เร็ว ไปทางเพิ่มเลย)
  useEffect(() => {
    const c = code.trim();
    if (c.length < 3) { setPeek(null); return; }
    let stop = false;
    const t = setTimeout(async () => {
      setPeek({ code: c, loading: true });
      try { const j = await call({}, '?lookup=' + encodeURIComponent(c)); if (!stop) setPeek(j); }
      catch { if (!stop) setPeek(null); }
    }, 400);
    return () => { stop = true; clearTimeout(t); };
  }, [code]);

  async function load() {
    try {
      const j = await call({});
      setPending(j.pending); setDocs(j.docs); setErr('');
    } catch (e) { setErr(e.message); }
  }
  useEffect(() => {
    load();
    setBy(localStorage.getItem(NAME_KEY) || '');
    syncFolderName().then(setFolder);
    return listenUnlock();
  }, []);

  async function add(e) {
    e.preventDefault();
    const c = code.trim();
    if (!c || busy) return;
    setBusy(true);
    try {
      if (by) localStorage.setItem(NAME_KEY, by);
      const j = await post({ code: c, qty, by });
      setPending((p) => [...p, j.row]);
      setLast(j.row);
      setMsg(j.row.name ? '' : 'ไม่พบสินค้านี้ใน ST — เพิ่มไว้แล้ว เช็ครหัสอีกที');
      beep(j.row.name ? 'ok' : 'err');
      setCode(''); setQty(1); setPeek(null);
    } catch (e2) { setMsg('เพิ่มไม่สำเร็จ: ' + e2.message); beep('err'); }
    setBusy(false);
    inp.current?.focus();
  }

  async function edit(r, patch) {
    try {
      const j = await post({ id: r.id, ...patch });
      setPending((p) => p.map((x) => (x.id === r.id ? j.row : x)));
    } catch (e) { setMsg('แก้ไม่สำเร็จ: ' + e.message); }
  }
  async function remove(r) {
    if (!confirm(`ลบ ${r.code} × ${r.qty}?`)) return;
    try { await post({ id: r.id, remove: true }); setPending((p) => p.filter((x) => x.id !== r.id)); }
    catch (e) { setMsg('ลบไม่สำเร็จ: ' + e.message); }
  }

  async function saveFile() {
    if (!pending.length) return;
    setBusy(true);
    try {
      const res = await saveToSync(`ของคืนรอเข้า-${stamp()}.txt`, new Blob([fileText(pending)], { type: 'text/plain' }));
      if (!res.cancelled) {
        await post({ ids: pending.map((r) => r.id), mark: true });
        setMsg(`บันทึกไฟล์แล้ว ${pending.length} แถว → ${res.where} · คีย์ใน Seniorsoft เสร็จแล้วใส่เลขเอกสารด้านล่าง`);
        await load();
        setFolder(await syncFolderName());
      }
    } catch (e) { setMsg('บันทึกไม่สำเร็จ: ' + e.message); }
    setBusy(false);
  }

  async function setDocNo() {
    const d = doc.trim().toUpperCase();
    if (!d || !pending.length) return;
    if (!confirm(`จด ${d} ให้ ${pending.length} แถวที่รออยู่ทั้งหมด?`)) return;
    setBusy(true);
    try {
      await post({ ids: pending.map((r) => r.id), doc_no: d });
      setMsg(`จด ${d} แล้ว`); setDoc('');
      await load();
    } catch (e) { setMsg('จดไม่สำเร็จ: ' + e.message); }
    setBusy(false);
  }

  async function show(d) {
    if (open?.doc_no === d) { setOpen(null); return; }
    try { const j = await call({}, '?doc=' + encodeURIComponent(d)); setOpen({ doc_no: d, rows: j.rows }); }
    catch (e) { setMsg(e.message); }
  }

  const pieces = pending.reduce((s, r) => s + r.qty, 0);
  const noCost = pending.filter((r) => !(r.cost > 0)).length;

  if (err) return <div className="note note-danger"><b>อ่านข้อมูลไม่ได้</b><br />{err}</div>;

  return (
    <>
      <form className="row" onSubmit={add} style={{ justifyContent: 'flex-start', gap: 8, margin: '10px 0', flexWrap: 'wrap' }}>
        <input ref={inp} autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="ยิงบาร์โค้ด / รหัสสินค้า" style={{ minWidth: 260 }} />
        <input type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} style={{ width: 70 }} title="จำนวน" />
        <input value={by} onChange={(e) => setBy(e.target.value)} placeholder="ชื่อคนยิง" style={{ width: 120 }} />
        <button className="btn primary" disabled={busy || !code.trim()}>เพิ่ม</button>
        {msg && <span className="sub">{msg}</span>}
      </form>

      {peek ? (
        <ItemCard title="กำลังพิมพ์" code={peek.code} item={peek.item} cost={peek.cost} est={peek.costEst} loading={peek.loading} />
      ) : last ? (
        <ItemCard title="ยิงล่าสุด" code={last.code} item={last.name ? { sku: last.sku, name: last.name, image: last.image } : null} cost={last.cost} qty={last.qty} />
      ) : null}

      <h2>รอเข้า Seniorsoft <span className="sub">{pending.length} แถว · {pieces} ชิ้น{noCost ? ` · ไม่มีทุน ${noCost}` : ''}</span></h2>
      <table className="orders returns">
        <thead><tr><th>รหัส / สินค้า</th><th className="r">จำนวน</th><th className="r">ทุน</th><th>หมายเหตุ</th><th>ยิงเมื่อ</th><th>ไฟล์</th><th /></tr></thead>
        <tbody>
          {pending.map((r) => (
            <tr key={r.id}>
              <td style={{ display: 'flex', gap: 8 }}><Thumb src={r.image} size={44} /><div><b>{r.code}</b>{r.sku && r.sku.toUpperCase() !== r.code.toUpperCase() ? <span className="sub"> · {r.sku}</span> : null}
                <div className="sub">{r.name || '⚠️ ไม่พบใน ST'}</div></div></td>
              <td className="num"><input type="number" min="1" defaultValue={r.qty} style={{ width: 60 }} onBlur={(e) => Number(e.target.value) !== r.qty && edit(r, { qty: e.target.value })} /></td>
              <td className="num"><input defaultValue={r.cost ?? ''} placeholder="—" style={{ width: 80 }} onBlur={(e) => e.target.value !== String(r.cost ?? '') && edit(r, { cost: e.target.value })} /></td>
              <td><input defaultValue={r.note || ''} style={{ width: 160 }} onBlur={(e) => e.target.value !== (r.note || '') && edit(r, { note: e.target.value })} /></td>
              <td className="sub">{fmt(r.created_at)}{r.created_by ? ` · ${r.created_by}` : ''}</td>
              <td className="sub">{r.ss_at ? `ส่งแล้ว ${fmt(r.ss_at)}` : 'ยังไม่ส่ง'}</td>
              <td><button className="link" onClick={() => remove(r)}>ลบ</button></td>
            </tr>
          ))}
          {!pending.length && <tr><td colSpan={7} className="sub">ไม่มีของรอ</td></tr>}
        </tbody>
      </table>

      <div className="row" style={{ justifyContent: 'flex-start', gap: 8, margin: '10px 0', flexWrap: 'wrap' }}>
        <button className="btn primary ss" onClick={saveFile} disabled={busy || !pending.length}>💾 ไฟล์ Seniorsoft ({pending.length} แถว)</button>
        <span className="sub">โฟลเดอร์: {folder || 'ยังไม่ได้เลือก (เลือกตอนกดครั้งแรก)'}</span>
        <span className="divider" />
        <input value={doc} onChange={(e) => setDoc(e.target.value)} placeholder="เลขเอกสาร เช่น IRPS6912000022" style={{ minWidth: 220 }} />
        <button className="btn" onClick={setDocNo} disabled={busy || !doc.trim() || !pending.length}>คีย์เสร็จแล้ว จดเลขเอกสาร</button>
      </div>

      <h2>เข้า Seniorsoft แล้ว</h2>
      <table className="orders returns">
        <thead><tr><th>เลขเอกสาร</th><th className="r">แถว</th><th className="r">ชิ้น</th><th>เมื่อ</th></tr></thead>
        <tbody>
          {docs.map((d) => (
            <Fragment key={d.doc_no}>
              <tr>
                <td><button className="link" onClick={() => show(d.doc_no)}>{open?.doc_no === d.doc_no ? '▾' : '▸'} {d.doc_no}</button></td>
                <td className="num">{d.rows}</td><td className="num">{d.pieces}</td><td className="sub">{fmt(d.at)}</td>
              </tr>
              {open?.doc_no === d.doc_no && (
                <tr>
                  <td colSpan={4}>
                    <table className="sspreview-table">
                      <tbody>
                        {open.rows.map((r) => (
                          <tr key={r.id}><td style={{ display: 'flex', gap: 8 }}><Thumb src={r.image} size={36} /><div>{r.code}<div className="sub">{r.name || ''}</div></div></td><td className="num">{r.qty}</td><td className="num">{r.cost ?? '—'}</td><td className="sub">{r.note || ''}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {!docs.length && <tr><td colSpan={4} className="sub">ยังไม่มี</td></tr>}
        </tbody>
      </table>
    </>
  );
}

// การ์ดข้อมูลสินค้าข้างช่องยิง — ชื่อ / รหัส Seniorsoft / คงเหลือใน ST / ราคา / ทุน
function ItemCard({ title, code, item, cost, est, qty, loading }) {
  return (
    <div className="note" style={{ margin: '0 0 12px', display: 'flex', gap: 12, alignItems: 'center' }}>
      {!loading && item?.name && <Thumb src={item.image} size={96} />}
      <div>
      <div className="sub">{title}: {code}{qty ? ` × ${qty}` : ''}</div>
      {loading ? <div className="sub">กำลังหา…</div>
        : item?.name ? (
          <>
            <div style={{ fontSize: 16, fontWeight: 700 }}>{item.name}</div>
            <div className="sub">
              รหัส {item.sku}
              {item.qty != null && ` · คงเหลือ ST ${Number(item.qty).toLocaleString('en-US')}`}
              {item.price != null && ` · ราคา ${Number(item.price).toLocaleString('en-US')}`}
              {` · ทุน ${cost > 0 ? cost + (est ? ' (ประมาณ)' : '') : 'ไม่มี'}`}
            </div>
          </>
        ) : <div style={{ fontWeight: 700, color: '#b91c1c' }}>ไม่พบสินค้านี้ใน ST</div>}
      </div>
    </div>
  );
}

// รูปย่อ — ไม่มีรูปเป็นกรอบว่าง ให้แถวสูงเท่ากัน · กดเปิดรูปเต็ม
function Thumb({ src, size }) {
  const box = { width: size, height: size, borderRadius: 8, border: '1px solid #ddd6fe', background: '#f5f3ff', flex: 'none', objectFit: 'cover' };
  if (!src) return <div style={box} title="ไม่มีรูป" />;
  return <a href={src} target="_blank" rel="noreferrer"><img src={src} alt="" loading="lazy" style={box} /></a>;
}
