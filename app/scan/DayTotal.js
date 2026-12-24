'use client';
// แท็บ "รวมทั้งวัน" ของหน้า /scan — ดูอย่างเดียว ยิงไม่ได้
// ร้านเดียวกันทุกรอบรวมเป็นใบเดียว: ต้องจัดทั้งวัน · ยิงในหน้านี้ทั้งวัน · ลง Seniorsoft ทั้งวัน (R02.102)
// ใช้ตอนบิลลง ProMaxx ช้ากว่ารอบ (ระบบแบ่งรอบจากเวลาบันทึกบิล) — ทั้งวันยังเช็คได้ว่าครบไหม
import { useMemo } from 'react';
import { normSku } from '@/lib/rounds';
import { needOf } from '@/lib/scan';
import { assignDay, checkShop } from '@/lib/r02';

const NONE = new Map();

// รวมทุกรอบเป็นรอบเดียว (n = 0) — แบบเดียวกับแท็บรวมทั้งวันของหน้า /round
export function dayRound(rounds) {
  const shops = new Map();
  for (const r of rounds) {
    for (const x of r.shops) {
      const s = shops.get(x.key);
      if (!s) { shops.set(x.key, { ...x, orders: [...x.orders] }); continue; }
      s.orders.push(...x.orders);
      if (Date.parse(x.from) < Date.parse(s.from)) s.from = x.from;
      if (Date.parse(x.to) > Date.parse(s.to)) s.to = x.to;
    }
  }
  return { n: 0, from: rounds[0]?.from, to: rounds[rounds.length - 1]?.to, shops: [...shops.values()].sort((a, b) => Date.parse(a.from) - Date.parse(b.from)) };
}

// ต่อร้าน: [{ key, name, platform, rows: [{ code, name, need, scan, sns }] , bad }]
export function dayShops({ rounds, sheets, store, sns, nameOf }) {
  const all = dayRound(rounds);
  const assigned = sns ? assignDay(rounds, sns) : null;
  return all.shops.map((shop) => {
    const mine = sheets.filter((s) => s.key === shop.key);
    const need = needOf(shop.orders);
    const scan = new Map();
    for (const s of mine) for (const r of store[s.id] || []) {
      if (r.bad) continue;
      const k = normSku(r.code);
      scan.set(k, (scan.get(k) || 0) + r.q);
    }
    let ss = NONE;
    if (assigned) {
      const c = checkShop({ rounds, rr: all, shop, rows: need.filter((n) => n.sku), sns, assigned });
      ss = new Map([...c.rows.map((r) => [normSku(r.sku), r.sns]), ...c.extra.map((e) => [normSku(e.sku), e.qty])]);
    }
    const keys = new Set([...need.map((n) => n.k), ...scan.keys(), ...ss.keys()]);
    const needM = new Map(need.map((n) => [n.k, n]));
    const rows = [...keys].map((k) => {
      const n = needM.get(k);
      const it = nameOf(n?.sku || k);
      return {
        k, code: it?.[0] || n?.sku || k, name: it?.[1] || n?.name || '',
        need: n?.qty || 0, cancelled: n?.cancelled || 0, scan: scan.get(k) || 0, sns: ss.get(k) || 0, noSku: n ? !n.sku : false,
      };
    });
    // ตัดสินด้วยที่ลง Seniorsoft (ถ้ามี R02) ไม่มีใช้ที่ยิง
    const diff = (r) => (assigned ? r.sns : r.scan) - r.need;
    const short = rows.reduce((t, r) => t + Math.max(0, -diff(r)), 0);
    const over = rows.reduce((t, r) => t + Math.max(0, diff(r)), 0);
    rows.sort((a, b) => (diff(a) === 0) - (diff(b) === 0) || Math.abs(diff(b)) - Math.abs(diff(a)) || a.code.localeCompare(b.code));
    return { key: shop.key, name: mine[0]?.name || shop.shop, platform: shop.platform, rows, short, over, diff, total: need.reduce((t, n) => t + n.qty, 0) };
  });
}

export default function DayTotal({ rounds, sheets, store, ready, sns, nameOf, pick, onPick }) {
  const shops = useMemo(
    () => (ready ? dayShops({ rounds, sheets, store, sns, nameOf }) : []),
    [rounds, sheets, store, ready, sns, nameOf],
  );
  if (!ready) return <div className="note">กำลังโหลดผลยิง…</div>;
  const cur = shops.find((s) => s.key === pick) || shops[0];
  if (!cur) return <div className="note">วันนี้ยังไม่มีรอบ</div>;
  return (
    <>
      <div className="tabs rtabs">
        {shops.map((s) => (
          <button key={s.key} className="tab rtab" data-plat={s.platform} data-on={s.key === cur.key ? '1' : '0'} onClick={() => onPick(s.key)}>
            <span className="rdot" />{s.name} <b>{s.total}</b> ชิ้น
            {s.over > 0 && <span className="rbad">เกิน {s.over}</span>}
            {s.short > 0 && <span className="rbad rbad-over">ขาด {s.short}</span>}
            {!s.over && !s.short && <span className="rgood">✓</span>}
          </button>
        ))}
      </div>
      <div className="note">
        รวมทุกรอบของวัน · {sns ? 'ขาด/เกิน เทียบที่ลง Seniorsoft (R02.102) กับที่ต้องจัดทั้งวัน — ไม่สนว่าบิลลงรอบไหน' : 'ยังไม่มี R02.102 ของวันนี้ ขาด/เกินเทียบจากที่ยิงในหน้านี้'} · ดูอย่างเดียว ยิงต้องเข้ารอบ
      </div>
      <div className="scn-bar">
        <b>{cur.name} ทั้งวัน: ต้องจัด {cur.total} ชิ้น{cur.short ? ` · ขาด ${cur.short}` : ''}{cur.over ? ` · เกิน ${cur.over}` : ''}{!cur.short && !cur.over ? ' · ครบ' : ''}</b>
      </div>
      <table className="scn-tb">
        <thead><tr><th>สินค้า</th><th>สถานะ</th><th>ต้องจัด</th><th>ยิง</th>{sns && <th>ลง Seniorsoft</th>}</tr></thead>
        <tbody>
          {cur.rows.map((r) => {
            const d = cur.diff(r);
            return (
              <tr key={r.k} data-tone={d ? 'bad' : 'done'}>
                <td><div className="scn-c">{r.code}</div><div className="scn-nm">{r.noSku ? 'ไม่มี SKU บนแพลตฟอร์ม ต้องเช็คด้วยตา' : r.name}</div></td>
                <td>
                  <b className={d > 0 ? 'scn-err' : d < 0 ? 'scn-short' : 'scn-ok'}>{!r.need ? 'ผิดตัว' : d > 0 ? `เกิน ${d}` : d < 0 ? `ขาด ${-d}` : 'ครบ'}</b>
                  {r.cancelled > 0 && <div className="scn-nm scn-err">ยกเลิก {r.cancelled}</div>}
                </td>
                <td>{r.need}</td>
                <td>{r.scan}</td>
                {sns && <td>{r.sns}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}
