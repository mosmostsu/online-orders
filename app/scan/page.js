// ยิงสินค้า — ยิงบาร์โค้ด/รหัสเทียบกับของที่ต้องจัดในรอบจัดส่ง (ผิดตัว/เกิน = เตือน) หรือยิงอิสระนับจำนวน
// ใช้แทนเครื่องหลักตอนเปิด Seniorsoft ไม่ได้ด้วย: ยิงเก็บไว้แล้วคัดลอก "รหัส<TAB>จำนวน" ไปลงทีหลัง — หน้านี้ไม่ตัดสต็อก
import { thaiDay, splitRounds } from '@/lib/rounds';
import { loadDay } from '@/lib/roundDay';
import { needOf } from '@/lib/scan';
import { PLATFORM_LABEL } from '@/lib/shopGroups';
import Nav from '../Nav';
import ScanItems from './ScanItems';
import './scan.css';

export const dynamic = 'force-dynamic';

export default async function ScanPage({ searchParams }) {
  const sp = await searchParams;
  const today = thaiDay();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp?.d || '') && sp.d <= today ? sp.d : today;
  let sheets = [], err = null;
  try {
    sheets = splitRounds(await loadDay(day)).flatMap((r) => r.shops.map((x) => ({
      id: `${day}|${r.n}|${x.key}`, n: r.n, key: x.key, platform: x.platform,
      name: `${PLATFORM_LABEL[x.platform] || x.platform} ${x.shop}`, need: needOf(x.orders),
    })));
  } catch (e) {
    err = String(e.message || e);
  }
  // มาจากปุ่มในหน้ารอบจัดส่ง (?r= &s=) = เปิดใบนั้นเลย
  const want = sheets.find((s) => String(s.n) === sp?.r && s.key === sp?.s)?.id || '';
  return (
    <>
      <Nav active="scan" />
      <h1>ยิงสินค้า</h1>
      {err && <div className="note note-danger">โหลดรอบจัดส่งไม่สำเร็จ (ยิงอิสระยังใช้ได้): {err}</div>}
      <ScanItems sheets={sheets} day={day} today={today} want={want} />
    </>
  );
}
