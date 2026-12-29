'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

// ปุ่ม ↻ ท้ายแถว — ดึงตะกร้าทุกใบในแถวนั้น (ทุกร้านพร้อมกัน) สดจากแพลตฟอร์ม แล้วโหลดหน้าใหม่
// วางอยู่ใน <summary> จึงกันไม่ให้แถวกาง/หุบตามตอนกด
// ระหว่างทำงาน: ปุ่มหมุน + ข้อความ "กำลังรีเฟรช…" + หรี่ทั้งแถว · จบแล้วโชว์ผลค้างไว้ 8 วินาที
// ร้านที่ไม่มี API (Shopee MVP, ThisShop, Thaimart) เซิร์ฟเวอร์ข้ามให้เอง
const PLATFORM_LABEL = { tiktok: 'TikTok', shopee: 'Shopee', lazada: 'Lazada', thisshop: 'ThisShop', thaimart: 'Thaimart', line: 'LINE' };

const KEEP_KEY = 'cmp-reopen';

// thisshop = กลุ่มนี้มี ThisShop → ถามตะกร้า ThisShop ด้วยรหัส SKU ของแถวด้วย (แถวที่ ThisShop ยัง "ไม่พบ" ก็เจอตะกร้าที่เพิ่งสร้างในหลังบ้าน)
// missing: ร้าน Shopee/TikTok/Lazada ที่แถวนี้ "ไม่พบ" [{ platform, shop }] → เซิร์ฟเวอร์หาตะกร้าที่เพิ่งสร้างด้วยรหัส SKU ของแถว
// group: กลุ่มที่หน้าเปิดดูอยู่ (เช่น 'P:shopee' ในมุมมองแพลตฟอร์ม) — เซิร์ฟเวอร์สร้างก้อนของกลุ่มนี้ใหม่ก่อนตอบด้วย
export default function RefreshRow({ items, rowId, thisshop = false, missing = [], group = null }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);   // { ok: bool, text }
  const [secs, setSecs] = useState(0);
  const btn = useRef(null);
  const router = useRouter();
  // router.refresh() ใช้เวลาโหลดหน้าใหม่อีกสักพัก — ให้ปุ่มหมุนต่อจนหน้าอัปเดตจริง (เดิมหยุดหมุนและขึ้น "รีเฟรชแล้ว"
  // ทันทีที่เซิร์ฟเวอร์ตอบ ทั้งที่แถวยังไม่ขยับ ดูเหมือนค้าง)
  const [navPending, startTransition] = useTransition();
  const refreshing = useRef(false);

  useEffect(() => {
    if (!busy) return undefined;
    const t0 = Date.now();
    setSecs(0);
    const id = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  useEffect(() => {
    // ผลสำเร็จหายเองใน 8 วินาที · ข้อผิดพลาดค้างไว้จนกดอีกครั้ง/กด ✕ (จะได้ก๊อปข้อความไปส่งดูได้)
    if (!msg || !msg.ok) return undefined;
    const id = setTimeout(() => setMsg(null), 8000);
    return () => clearTimeout(id);
  }, [msg]);

  const rowEl = () => btn.current?.closest('details');

  // หลังรีเฟรชหน้า (router.refresh) แถวอาจถูกวาดใหม่ในสภาพหุบ/เลื่อนกลับบนสุด — จำไว้แล้วเปิดแถวเดิม เลื่อนมาให้เห็น
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(KEEP_KEY);
      if (!raw) return;
      const k = JSON.parse(raw);
      if (k.rowId !== rowId || Date.now() - k.at > 60000) return;
      sessionStorage.removeItem(KEEP_KEY);
      const el = rowEl();
      if (el) {
        el.open = true;
        el.scrollIntoView({ block: 'center' });
      }
      if (k.msg) setMsg(k.msg);
    } catch { /* ไม่มี sessionStorage — ไม่เป็นไร */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function go(e) {
    e.preventDefault();
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setMsg(null);
    rowEl()?.setAttribute('data-busy', '1');
    try {
      const res = await fetch('/api/sync/product-one', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items, thisshop, missing, group }),
      });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status} (อาจหมดเวลา)` }));
      if (!j.ok) throw new Error(j.error || 'ไม่สำเร็จ');
      const done = j.results.filter((r) => r.ok).length;
      const skippedList = j.results.filter((r) => r.skipped);
      const skipped = skippedList.length;
      // บอกเหตุผลของตัวที่ข้ามตามจริง (เดิมเขียนว่า "ไม่มี API" ทุกกรณี)
      const skipTxt = skipped ? ` · ข้าม ${skipped} (${skippedList[0].skipped})` : '';
      const fresh = j.results.filter((r) => r.ok && r.isNew);
      const newTxt = fresh.length ? ` · เจอตะกร้าใหม่ ${fresh.map((r) => `${PLATFORM_LABEL[r.platform] || r.platform} ${r.shop}`).join(', ')}` : '';
      const bads = j.results.filter((r) => r.error);
      setMsg(bads.length
        ? {
          ok: false,
          text: `พลาด ${bads.length} ใบ (สำเร็จ ${done}): `
            + bads.map((r) => `${PLATFORM_LABEL[r.platform] || r.platform} ${r.shop} #${r.id} — ${r.error}`).join(' | '),
        }
        : { ok: true, text: `รีเฟรชแล้ว ${done} ใบ${newTxt}${skipTxt}` });
      try {
        sessionStorage.setItem(KEEP_KEY, JSON.stringify({
          rowId, at: Date.now(),
          msg: bads.length ? null : { ok: true, text: `รีเฟรชแล้ว ${done} ใบ${newTxt}${skipTxt}` },
        }));
      } catch { /* ข้าม */ }
      refreshing.current = true;
      startTransition(() => { router.refresh(); });
    } catch (err) {
      setMsg({ ok: false, text: `พลาด: ${err.message}` });
    } finally {
      if (!refreshing.current) {
        setBusy(false);
        rowEl()?.removeAttribute('data-busy');
      }
    }
  }

  // หน้าใหม่มาแล้ว → หยุดหมุน
  useEffect(() => {
    if (refreshing.current && !navPending) {
      refreshing.current = false;
      setBusy(false);
      rowEl()?.removeAttribute('data-busy');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navPending]);

  if (!items.length && !thisshop) return null;
  return (
    <span className="cmp-rr" onClick={(e) => { e.preventDefault(); e.stopPropagation(); }}>
      {(busy || msg) && (
        <span className="cmp-rmsg" data-ok={busy ? '' : msg.ok ? '1' : '0'} role="status">
          {busy ? `กำลังรีเฟรช… ${secs} วิ` : msg.text}
          {!busy && !msg.ok && (
            <button type="button" className="cmp-rx" aria-label="ปิดข้อความ" onClick={() => setMsg(null)}>✕</button>
          )}
        </span>
      )}
      <button ref={btn} type="button" className="cmp-rbtn" data-busy={busy ? '1' : '0'} onClick={go}
        title="รีเฟรชตะกร้าในแถวนี้จากแพลตฟอร์ม (ทุกร้านพร้อมกัน)" aria-label="รีเฟรชแถวนี้">↻</button>
    </span>
  );
}
