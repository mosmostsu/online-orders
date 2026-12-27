'use client';
import { useEffect, useState } from 'react';

const URL_ = '/api/xclone/shopee-myshop';
const post = async (body) => {
  const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `ตอบกลับไม่ถูกต้อง (${r.status})` }));
  if (!j.ok) throw new Error(j.error);
  return j;
};

export default function MyshopPanel({ shop }) {
  const [plan, setPlan] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState({});     // เลขตะกร้า → หมวดที่เลือก/พิมพ์เอง
  const [row, setRow] = useState({});     // เลขตะกร้า → { busy, error, done, body }

  useEffect(() => {
    fetch(`${URL_}?shop=${shop}`).then((r) => r.json()).then((j) => (j.ok ? setPlan(j) : setErr(j.error))).catch((e) => setErr(String(e.message || e)));
  }, [shop]);

  const act = async (id, body, done) => {
    setRow((s) => ({ ...s, [id]: { ...s[id], busy: true, error: null } }));
    try { const r = await post({ shop, ...body }); setRow((s) => ({ ...s, [id]: { ...s[id], ...done(r), busy: false } })); }
    catch (e) { setRow((s) => ({ ...s, [id]: { ...s[id], busy: false, error: String(e.message || e) } })); }
  };

  if (err) return <div className="note note-danger">{err}</div>;
  if (!plan) return <div className="sub">กำลังโหลด…</div>;
  const items = plan.items.filter((x) => !q || String(x.title).toLowerCase().includes(q.toLowerCase()) || x.id === q);
  return (
    <>
      {!plan.hasKey && <div className="note note-danger">ยังไม่ได้ตั้ง MYSHOP_KEY_{shop} ที่ Netlify — ดูรายการและตัวอย่างได้ แต่ยังลงไม่ได้</div>}
      <p className="sub">
        ตะกร้าใน Shopee {shop} ที่ MyShop ยังไม่มี {plan.items.length} ตะกร้า · ส่วนลดจากป้าย {plan.pct}% · อัปเดตคลังอัตโนมัติ {plan.stockOn ? 'เปิด' : 'ปิด'}
      </p>
      {plan.hidden.length > 0 && (
        <details>
          <summary>ลงไว้แล้วแต่ยังซ่อน {plan.hidden.length} ตะกร้า</summary>
          <ul>
            {plan.hidden.map((h) => {
              const s = row[h.id] || {};
              return (
                <li key={h.id}>{h.title}{' '}
                  <button className="btn" disabled={s.busy || !plan.hasKey} onClick={() => act(h.id, { action: 'display', productId: h.id, on: !s.on }, (r) => ({ on: r.on }))}>{s.on ? 'ซ่อน' : 'เปิดขาย'}</button>
                  {s.error && <span className="note note-danger">{s.error}</span>}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อหรือเลขตะกร้า" />
      <datalist id="ms-cats">{Object.entries(plan.categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</datalist>
      <table>
        <thead><tr><th>ตะกร้า</th><th>ตัวเลือก</th><th>หมวด (รหัส)</th><th /></tr></thead>
        <tbody>
          {items.slice(0, 100).map((x) => {
            const s = row[x.id] || {};
            const c = cat[x.id] ?? x.categoryId ?? '';
            return (
              <tr key={x.id}>
                <td>{x.title}{s.error && <div className="note note-danger">{s.error}</div>}
                  {s.warnings?.map((w) => <div key={w} className="note note-danger">{w}</div>)}
                  {s.body && <pre style={{ maxHeight: 240, overflow: 'auto', whiteSpace: 'pre-wrap' }}>{JSON.stringify(s.body, null, 1)}</pre>}</td>
                <td>{x.n}</td>
                <td><input list="ms-cats" size={6} inputMode="numeric" value={c} onChange={(e) => setCat({ ...cat, [x.id]: e.target.value })} aria-label={`หมวดของ ${x.title}`} /></td>
                <td>
                  {x.problem || (s.done ? (
                    <button className="btn" disabled={s.busy} onClick={() => act(x.id, { action: 'display', productId: s.done, on: !s.on }, (r) => ({ on: r.on }))}>
                      {s.on ? 'ซ่อน' : 'เปิดขาย'}
                    </button>
                  ) : (
                    <>
                      <button className="btn" disabled={s.busy || !c} onClick={() => act(x.id, { id: x.id, categoryId: c, preview: true }, (r) => ({ body: r.body }))}>ดูตัวอย่าง</button>{' '}
                      <button className="btn" disabled={s.busy || !c || !plan.hasKey} onClick={() => act(x.id, { id: x.id, categoryId: c }, (r) => ({ done: r.id, on: r.display, warnings: r.warnings, body: null }))}>ลงแบบซ่อน</button>
                    </>
                  ))}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {items.length > 100 && <p className="sub">แสดง 100 จาก {items.length} — พิมพ์ค้นหาเพื่อหาตัวอื่น</p>}
    </>
  );
}
