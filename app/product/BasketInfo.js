'use client';
import { useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

// ส่วน "ข้อมูลสินค้า" ในหน้าแก้ไขสินค้า — ชื่อ / รายละเอียด / หมวด · บันทึกที่ /api/basket/<platform> action 'info'
//   Shopee: รายละเอียดเป็นก้อนข้อความ/รูปเรียงกัน (descBlocks) — ใส่รูปแล้วเป็นแบบมีรูปแทรก รูปเดิมอยู่ครบ
//           · เปลี่ยนหมวดได้ — หมวดใหม่บังคับแอตทริบิวต์ไหนที่ยังไม่มี เว็บถามให้กรอก
//   TikTok / Lazada: รายละเอียดเป็น HTML (ดูตัวอย่างได้) · ปุ่ม "＋ ใส่รูป" อัปรูปเข้าคลังแพลตฟอร์มแล้วแทรก <img> ตรงเคอร์เซอร์
//           · หมวดเปลี่ยนในหลังร้านเท่านั้น
//   TikTok แก้แล้วต้องรอตรวจ
const LABEL = { shopee: 'Shopee', lazada: 'Lazada', tiktok: 'TikTok' };

// รูปที่ไม่ใช่ JPG/PNG หรือใหญ่เกิน 4MB → แปลงเป็น JPG ด้านยาวไม่เกิน 2000px ก่อนอัป
async function asJpeg(file) {
  if (/^image\/(jpeg|png)$/.test(file.type) && file.size <= 4 * 1024 * 1024) return file;
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('อ่านรูปไม่ได้')); i.src = url; });
    const f = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * f); c.height = Math.round(img.naturalHeight * f);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
    if (!blob || blob.size > 4 * 1024 * 1024) throw new Error('รูปใหญ่เกิน 4MB');
    return new File([blob], 'a.jpg', { type: 'image/jpeg' });
  } finally { URL.revokeObjectURL(url); }
}
const blocksKey = (l) => JSON.stringify((l || []).map((b) => (b.type === 'image' ? ['i', b.image_id] : ['t', String(b.text || '').trim()])).filter((x) => x[0] === 'i' || x[1]));

export default function BasketInfo({ platform, shop, itemId, info, sellerUrl, auditing }) {
  const label = LABEL[platform] || platform;
  const router = useRouter();
  const [title, setTitle] = useState(info.title || '');
  const [desc, setDesc] = useState(info.description || '');
  const useBlocks = Array.isArray(info.descBlocks);          // Shopee
  const [blocks, setBlocks] = useState(() => (info.descBlocks || []).map((b) => ({ ...b })));
  const [upBusy, setUpBusy] = useState(false);
  const fileRef = useRef(null);
  const descRef = useRef(null);
  const insertAt = useRef(null);                              // ตำแหน่งที่จะแทรกรูป (ดู pickDescImages)
  const [preview, setPreview] = useState(false);
  const [cat, setCat] = useState(null);        // null | { q, list, chosen: { id, path } | null, need: [], attrs: {} }
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const api = (q) => `/api/basket/${platform}?${new URLSearchParams({ shop, itemId, ...q })}`;
  const titleCh = title.replace(/\s+/g, ' ').trim() !== (info.title || '');
  const descCh = useBlocks
    ? blocksKey(blocks) !== blocksKey(info.descBlocks)
    : info.descEditable && desc.replace(/\r\n/g, '\n').trim() !== String(info.description || '').trim();
  const blockText = blocks.filter((b) => b.type === 'text').reduce((n, b) => n + String(b.text || '').trim().length, 0);
  const blockImgs = blocks.filter((b) => b.type === 'image').length;
  const catCh = Boolean(cat?.chosen && Number(cat.chosen.id) !== Number(info.category?.id));
  const needLeft = (cat?.need || []).filter((a) => !cat.attrs[a.id]?.value_id && !String(cat.attrs[a.id]?.original_value_name || '').trim()).length;
  const dirty = titleCh || descCh || catCh;

  async function openCats() {
    if (cat) { setCat(null); return; }
    setCat({ q: '', list: null, chosen: null, need: [], attrs: {} });
    try {
      const j = await fetch(api({ cats: '1' })).then((r) => r.json());
      if (!j.ok) throw new Error(j.error);
      setCat((c) => (c ? { ...c, list: j.cats } : c));
    } catch (e) { setMsg({ ok: false, text: `โหลดรายการหมวดไม่ได้: ${e.message}` }); setCat(null); }
  }
  async function choose(c) {
    setCat((x) => ({ ...x, chosen: c, need: [], attrs: {} }));
    try {
      const j = await fetch(api({ catNeeds: String(c.id) })).then((r) => r.json());
      if (!j.ok) throw new Error(j.error);
      setCat((x) => (x ? { ...x, need: j.need || [] } : x));
    } catch (e) { setMsg({ ok: false, text: `อ่านแอตทริบิวต์ของหมวดไม่ได้: ${e.message}` }); }
  }
  const setAttr = (id, v) => setCat((x) => ({ ...x, attrs: { ...x.attrs, [id]: v } }));
  const found = useMemo(() => {
    if (!cat?.list) return [];
    const words = cat.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    return cat.list.filter((c) => words.every((w) => c.path.toLowerCase().includes(w))).slice(0, 40);
  }, [cat?.list, cat?.q]);

  async function save() {
    const lines = [titleCh && `ชื่อ: ${title.trim()}`, descCh && 'รายละเอียด: แก้แล้ว', catCh && `หมวด: ${info.category?.path || info.category?.id} → ${cat.chosen.path}`].filter(Boolean);
    if (!window.confirm(`บันทึกข้อมูลสินค้าลงตะกร้าจริงใน ${label} ${shop}?\n\n${lines.join('\n')}${platform === 'tiktok' ? '\n\nTikTok ต้องรอตรวจก่อนของใหม่จะขึ้น' : ''}`)) return;
    setBusy(true); setMsg(null);
    try {
      const body = {
        action: 'info', shop, itemId,
        ...(titleCh ? { title } : {}),
        ...(descCh ? (useBlocks ? { descBlocks: blocks.map((b) => (b.type === 'image' ? { type: 'image', image_id: b.image_id } : { type: 'text', text: b.text })) } : { description: desc }) : {}),
        ...(catCh ? { category: { id: cat.chosen.id, attrs: cat.attrs } } : {}),
      };
      const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) {
        if (j.payload?.need) setCat((x) => (x ? { ...x, need: j.payload.need } : x));
        throw new Error(j.error);
      }
      setMsg({ ok: true, text: `✓ บันทึกแล้ว${j.warnings?.length ? ' · ' + j.warnings.join(' · ') : ''}` });
      setCat(null);
      router.refresh();
    } catch (e) { setMsg({ ok: false, text: e.message }); }
    finally { setBusy(false); }
  }

  const reset = () => { setTitle(info.title || ''); setDesc(info.description || ''); setBlocks((info.descBlocks || []).map((b) => ({ ...b }))); setCat(null); setMsg(null); };

  // ── รูปในรายละเอียด: อัปเข้าคลังรูปของแพลตฟอร์ม (use 'desc') ──
  async function uploadDesc(file) {
    const f = await asJpeg(file);
    const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = bad; r.readAsDataURL(f); });
    const res = await fetch(`/api/basket/${platform}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'upload', shop, data, type: f.type, use: 'desc' }) });
    const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
    if (!j.ok) throw new Error(j.error);
    return { image_id: j.image_id, url: j.url || URL.createObjectURL(f) };
  }
  // Shopee: at = แทรกหลังก้อนที่ at (null = ท้ายสุด) · TikTok/Lazada: จำเคอร์เซอร์ในช่อง HTML ตอนกด (ไม่ได้วาง = ท้ายสุด)
  function pickDescImages(at = null) {
    if (useBlocks) insertAt.current = at;
    else {
      const ta = descRef.current;
      insertAt.current = ta && !preview && document.activeElement === ta ? ta.selectionStart : null;
    }
    fileRef.current?.click();
  }
  async function onDescFiles(e) {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    const pos = insertAt.current;
    setUpBusy(true); setMsg(null);
    try {
      const got = [];
      for (const file of files) got.push(await uploadDesc(file));
      if (useBlocks) {
        const add = got.map((g) => ({ type: 'image', image_id: g.image_id, url: g.url }));
        setBlocks((l) => { const at = pos === null ? l.length : pos + 1; return [...l.slice(0, at), ...add, ...l.slice(at)]; });
      } else {
        const tags = got.map((g) => `<p><img src="${g.url}" style="width:100%"></p>`).join('');
        setDesc((d) => { const at = pos === null ? d.length : pos; return d.slice(0, at) + tags + d.slice(at); });
        setPreview(false);
      }
      setMsg({ ok: true, text: `อัปรูป ${got.length} รูปแล้ว — กดบันทึกข้อมูลเพื่อใส่ลงตะกร้า` });
    } catch (err) { setMsg({ ok: false, text: `อัปรูปไม่ได้: ${err.message}` }); }
    finally { setUpBusy(false); }
  }
  const moveBlock = (i, d) => setBlocks((l) => { const j = i + d; if (j < 0 || j >= l.length) return l; const n = [...l]; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const dropBlock = (i) => setBlocks((l) => l.filter((_, k) => k !== i));
  const setBlockText = (i, t) => setBlocks((l) => l.map((b, k) => (k === i ? { ...b, text: t } : b)));
  const addTextBlock = (i) => setBlocks((l) => [...l.slice(0, i + 1), { type: 'text', text: '' }, ...l.slice(i + 1)]);
  const blocksBad = useBlocks && descCh && (!blockText || blockText > info.descMax || blockImgs > (info.descImgMax || 12));
  const canSave = !busy && !upBusy && dirty && !blocksBad && !(catCh && needLeft) && !(auditing && platform === 'tiktok') && title.trim();

  return (
    <section className="pcard esec" id="info">
      <div className="eimg-head">
        <h2 className="esec-h" style={{ margin: 0 }}>ข้อมูลสินค้า</h2>
        <div className="etop-r">
          {msg && <span className={msg.ok ? 'ok-t' : 'danger'}>{msg.text}</span>}
          {!msg && dirty && <span className="sku">ยังไม่ได้บันทึก</span>}
          {dirty && <button type="button" className="btn" onClick={reset} disabled={busy}>ยกเลิก</button>}
          <button type="button" className="btn dark" onClick={save} disabled={!canSave}>{busy ? 'กำลังบันทึก…' : 'บันทึกข้อมูล'}</button>
        </div>
      </div>

      <div className="erow">
        <div className="elabel">ชื่อสินค้า</div>
        <div className="efield">
          <input className={'bin info-in' + (titleCh ? ' chg' : '')} value={title} maxLength={info.titleMax} onChange={(e) => setTitle(e.target.value)} />
          <div className="sub" style={{ margin: '2px 0 0' }}>{title.trim().length}/{info.titleMax}</div>
        </div>
      </div>

      <div className="erow">
        <div className="elabel">หมวดหมู่</div>
        <div className="efield">
          <div className="bedit-bar" style={{ margin: 0 }}>
            <span>{info.category?.path || (info.category?.id ? `#${info.category.id}` : '—')}</span>
            {catCh && <span className="badge warn">→ {cat.chosen.path}</span>}
            {info.category?.editable
              ? <button type="button" className="btn" onClick={openCats}>{cat ? 'ปิด' : 'เปลี่ยนหมวด'}</button>
              : sellerUrl && <a className="link" href={sellerUrl} target="_blank" rel="noreferrer">{label} เปลี่ยนหมวดผ่าน API ไม่ได้ — เปลี่ยนในหลังร้าน ↗</a>}
          </div>
          {cat && (
            <div className="note" style={{ marginTop: 8 }}>
              <div className="sub" style={{ margin: '0 0 6px' }}>⚠ เปลี่ยนหมวดแล้ว Shopee อาจส่งตะกร้าไปตรวจใหม่ และค่าแอตทริบิวต์เดิมที่หมวดใหม่ไม่มีจะหายไป</div>
              {!cat.list ? <span className="sku">กำลังโหลดรายการหมวด…</span> : (
                <>
                  <input className="bin info-in" placeholder="ค้นหาหมวด เช่น กางเกง กีฬา" value={cat.q} onChange={(e) => setCat((x) => ({ ...x, q: e.target.value }))} />
                  {found.length > 0 && (
                    <div className="cat-list">
                      {found.map((c) => (
                        <button key={c.id} type="button" className={'cat-row' + (cat.chosen?.id === c.id ? ' on' : '')} onClick={() => choose(c)}>{c.path}</button>
                      ))}
                    </div>
                  )}
                  {cat.q.trim() && !found.length && <div className="sku">ไม่เจอหมวดที่ตรง</div>}
                </>
              )}
              {cat.chosen && cat.need.length > 0 && (
                <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                  <b>หมวดนี้บังคับกรอก</b>
                  {cat.need.map((a) => (
                    <label key={a.id} className="bedit-bar" style={{ margin: 0 }}>
                      <span style={{ minWidth: 140 }}>{a.name}</span>
                      {a.values.length > 0 ? (
                        <select className="bin info-sel" value={cat.attrs[a.id]?.value_id || ''}
                          onChange={(e) => { const v = a.values.find((x) => String(x.value_id) === e.target.value); setAttr(a.id, v ? { value_id: v.value_id, original_value_name: v.name } : null); }}>
                          <option value="">— เลือก —</option>
                          {a.values.map((v) => <option key={v.value_id} value={v.value_id}>{v.name}</option>)}
                        </select>
                      ) : (
                        <input className="bin info-sel" value={cat.attrs[a.id]?.original_value_name || ''} onChange={(e) => setAttr(a.id, { value_id: 0, original_value_name: e.target.value })} />
                      )}
                    </label>
                  ))}
                </div>
              )}
              {cat.chosen && !cat.need.length && <div className="sku" style={{ marginTop: 6 }}>แอตทริบิวต์บังคับของหมวดนี้ใช้ค่าเดิมได้ครบ</div>}
            </div>
          )}
        </div>
      </div>

      <div className="erow">
        <div className="elabel">รายละเอียด</div>
        <div className="efield">
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onDescFiles} />
          {!info.descEditable ? (
            <div className="note">รายละเอียดของตะกร้านี้แก้จากเว็บไม่ได้ {sellerUrl && <a className="link" href={sellerUrl} target="_blank" rel="noreferrer">แก้ในหลังร้าน ↗</a>}</div>
          ) : useBlocks ? (
            <>
              {blocks.length === 0 && <div className="sku" style={{ marginBottom: 6 }}>ยังไม่มีรายละเอียด</div>}
              <div style={{ display: 'grid', gap: 8 }}>
                {blocks.map((b, i) => (
                  <div key={i} className="note" style={{ margin: 0, display: 'grid', gap: 6 }}>
                    {b.type === 'image'
                      ? <img src={b.url || ''} alt="รูปในรายละเอียด" style={{ maxWidth: 260, maxHeight: 260, objectFit: 'contain', background: '#fff', borderRadius: 4 }} />
                      : <textarea className="bin info-desc" style={{ minHeight: 90 }} value={b.text} onChange={(e) => setBlockText(i, e.target.value)} placeholder="ข้อความ" />}
                    <div className="bedit-bar" style={{ margin: 0 }}>
                      <span className="sku">{b.type === 'image' ? `รูป` : 'ข้อความ'} {i + 1}</span>
                      <button type="button" className="btn" disabled={i === 0} onClick={() => moveBlock(i, -1)}>↑</button>
                      <button type="button" className="btn" disabled={i === blocks.length - 1} onClick={() => moveBlock(i, 1)}>↓</button>
                      <button type="button" className="btn" onClick={() => dropBlock(i)}>✕ ลบ</button>
                      <button type="button" className="btn" disabled={upBusy} onClick={() => pickDescImages(i)}>＋ รูปต่อจากนี้</button>
                      <button type="button" className="btn" onClick={() => addTextBlock(i)}>＋ ข้อความต่อจากนี้</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="bedit-bar" style={{ margin: '6px 0 0' }}>
                <button type="button" className="btn" disabled={upBusy} onClick={() => pickDescImages(null)}>{upBusy ? 'กำลังอัปรูป…' : '＋ ใส่รูปท้ายรายละเอียด'}</button>
                <button type="button" className="btn" onClick={() => addTextBlock(blocks.length - 1)}>＋ ข้อความ</button>
              </div>
              <div className={'sub' + (blocksBad ? ' danger' : '')} style={{ margin: '2px 0 0' }}>
                ข้อความ {blockText}/{info.descMax} · รูป {blockImgs}/{info.descImgMax || 12}{blockImgs || info.extended ? ' · แบบมีรูปแทรก' : ' · ข้อความล้วน'}
              </div>
            </>
          ) : (
            <>
              <div className="bedit-bar" style={{ margin: '0 0 6px' }}>
                {info.descHtml && (
                  <>
                    <button type="button" className="chip" data-on={preview ? '0' : '1'} onClick={() => setPreview(false)}>แก้ HTML</button>
                    <button type="button" className="chip" data-on={preview ? '1' : '0'} onClick={() => setPreview(true)}>ดูตัวอย่าง</button>
                    <button type="button" className="btn" disabled={upBusy} onMouseDown={(e) => e.preventDefault()} onClick={() => pickDescImages()} title="แทรกตรงเคอร์เซอร์ในช่อง HTML (ไม่ได้วางเคอร์เซอร์ = ท้ายสุด)">{upBusy ? 'กำลังอัปรูป…' : '＋ ใส่รูป'}</button>
                  </>
                )}
              </div>
              {preview && info.descHtml
                ? <iframe className="info-prev" sandbox="" srcDoc={desc} title="ตัวอย่างรายละเอียด" />
                : <textarea ref={descRef} className={'bin info-desc' + (descCh ? ' chg' : '')} value={desc} maxLength={info.descMax} onChange={(e) => setDesc(e.target.value)} />}
              <div className="sub" style={{ margin: '2px 0 0' }}>{desc.length}/{info.descMax}{info.descHtml ? ' · HTML' : ' · ข้อความล้วน'}</div>
            </>
          )}
        </div>
      </div>
      {platform === 'tiktok' && <div className="sub" style={{ margin: '6px 0 0' }}>TikTok: แก้ชื่อ/รายละเอียดแล้วต้องรอตรวจ (ตะกร้าเดิมยังขายต่อ){auditing ? ' · ตอนนี้ยังรอตรวจการแก้ครั้งก่อน แก้เพิ่มไม่ได้' : ''}</div>}
    </section>
  );
}
