'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

// กล่องตั้ง % ค่าใช้จ่ายที่หักจากกำไร (ใช้ทั้งหน้าเงินเข้าและหน้าส่วนลด)
// % คิดจากยอดขายหลังร้านลด · หักหลังแยก VAT แล้ว (ดู lib/profitCalc.js)
const PLATFORMS = [['shopee', 'Shopee'], ['tiktok', 'TikTok'], ['lazada', 'Lazada']];

export default function ProfitSettings({ settings, platform }) {
  const router = useRouter();
  const [ads, setAds] = useState({
    shopee: settings?.ads?.shopee ?? 0, tiktok: settings?.ads?.tiktok ?? 0, lazada: settings?.ads?.lazada ?? 0,
  });
  const [other, setOther] = useState(settings?.other ?? 0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const cur = Number(settings?.ads?.[platform] || 0);
  const oth = Number(settings?.other || 0);

  async function save() {
    setBusy(true);
    setMsg('');
    try {
      const res = await fetch('/api/profit-settings', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ads: Object.fromEntries(Object.entries(ads).map(([k, v]) => [k, Number(v) || 0])), other: Number(other) || 0 }),
      });
      const j = await res.json().catch(() => ({ ok: false, error: `เซิร์ฟเวอร์ตอบ ${res.status}` }));
      if (!j.ok) throw new Error(j.error || 'บันทึกไม่สำเร็จ');
      setMsg('บันทึกแล้ว');
      router.refresh();
    } catch (e) {
      setMsg(e.message);
    } finally {
      setBusy(false);
    }
  }

  const num = (v, set) => (
    <input type="number" min="0" max="50" step="0.1" value={v} onChange={(e) => set(e.target.value)} style={{ width: 70 }} disabled={settings?.missing || busy} />
  );

  return (
    <details className="note" style={{ marginTop: 8 }}>
      <summary>
        หักจากกำไรแล้ว: VAT · Ads {cur}%{oth > 0 ? ` · ค่าแพ็ค/ค่าแรง ${oth}%` : ' · ค่าแพ็ค/ค่าแรง ยังไม่ได้ตั้ง'} (กดเพื่อแก้)
      </summary>
      {settings?.missing ? (
        <p>ยังตั้งค่าไม่ได้ ต้องรันไฟล์ supabase/072_profit_settings.sql ใน Supabase ก่อน · ตอนนี้หักแค่ VAT</p>
      ) : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 8 }}>
          {PLATFORMS.map(([k, label]) => (
            <label key={k}>Ads {label} {num(ads[k], (v) => setAds((a) => ({ ...a, [k]: v })))} %</label>
          ))}
          <label>ค่าแพ็ค ค่าแรง อื่นๆ (ทุกแพลตฟอร์ม) {num(other, setOther)} %</label>
          <button onClick={save} disabled={busy}>{busy ? 'กำลังบันทึก...' : 'บันทึก'}</button>
          {msg && <span>{msg}</span>}
        </div>
      )}
      <p style={{ marginTop: 6 }}>% คิดจากยอดขายหลังร้านลด · Ads = ค่าโฆษณาต่อเดือน ÷ ยอดขายเดือนนั้น · ใช้กับหน้าส่วนลดด้วย</p>
    </details>
  );
}
