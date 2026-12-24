// ยิงสินค้า — ยิงบาร์โค้ด/รหัสเทียบกับของที่ต้องจัดในรอบจัดส่ง (ผิดตัว/เกิน = เตือน) หรือยิงอิสระนับจำนวน
// ใช้แทนเครื่องหลักตอนเปิด Seniorsoft ไม่ได้ด้วย: ยิงเก็บไว้แล้วคัดลอก "รหัส<TAB>จำนวน" ไปลงทีหลัง — หน้านี้ไม่ตัดสต็อก
import { thaiDay, splitRounds } from '@/lib/rounds';
import { loadDay, loadR02 } from '@/lib/roundDay';
import Nav from '../Nav';
import ScanItems from './ScanItems';
import './scan.css';

export const dynamic = 'force-dynamic';

export default async function ScanPage({ searchParams }) {
  const sp = await searchParams;
  const today = thaiDay();
  const day = /^\d{4}-\d{2}-\d{2}$/.test(sp?.d || '') && sp.d <= today ? sp.d : today;
  let rounds = [], r02 = null, err = null;
  try {
    const [orders, saved] = await Promise.all([loadDay(day), loadR02(day)]);
    r02 = saved;
    // ส่งให้เบราว์เซอร์เฉพาะช่องที่ใช้ (ไม่ส่งชื่อ/เลขพัสดุลูกค้า)
    rounds = splitRounds(orders).map((r) => ({
      n: r.n, from: r.from, to: r.to,
      shops: r.shops.map((x) => ({
        key: x.key, platform: x.platform, shop: x.shop, from: x.from, to: x.to,
        orders: x.orders.map((o) => ({
          status: o.status,
          os_order_items: (o.os_order_items || []).map(({ sku, product_name, variant, qty }) => ({ sku, product_name, variant, qty })),
        })),
      })),
    }));
  } catch (e) {
    err = String(e.message || e);
  }
  return (
    <>
      <Nav active="scan" />
      <h1>ยิงสินค้า</h1>
      {err && <div className="note note-danger">โหลดรอบจัดส่งไม่สำเร็จ (ยิงอิสระยังใช้ได้): {err}</div>}
      <ScanItems rounds={rounds} r02={r02} day={day} today={today} wantRound={sp?.r} wantShop={sp?.s} />
    </>
  );
}
