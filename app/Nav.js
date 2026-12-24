// แถบสลับหน้าหลัก — ออเดอร์ (งานประจำวัน) · รอบจัดส่ง (กดส่งไปกี่ใบต่อรอบ) · สินค้า (ตะกร้าที่ลงขายของแต่ละร้าน) · ส่วนลด (โปรที่ตั้งไว้แต่ละร้าน) · ลงครบไหม (ลงครบทุกร้านหรือยัง) · ยอดขาย (ขายกี่ชิ้นต่อตะกร้า) · เงินเข้า (ยอดหลังหักค่าธรรมเนียม)
import Link from 'next/link';

const PAGES = [
  { key: 'orders', href: '/orders', label: 'ออเดอร์' },
  { key: 'returns', href: '/returns', label: 'ของคืนออนไลน์' },
  { key: 'round',  href: '/round',  label: 'รอบจัดส่ง' },
  { key: 'scan', href: '/scan', label: 'ยิงสินค้า', prefetch: null },
  { key: 'product', href: '/product', label: 'สินค้า' },
  { key: 'discount', href: '/discount', label: 'ส่วนลด' },
  { key: 'allsite', href: '/allsite', label: 'ลงครบไหม' },
  { key: 'summary', href: '/summary', label: 'ยอดขาย' },
  { key: 'money',  href: '/money',  label: 'เงินเข้า' },
  { key: 'video',  href: '/video',  label: 'วิดีโอ' },
  // ยิงสินค้า: null = โหลดรอแค่โครงหน้า กดแล้วขึ้นทันที แต่ออเดอร์ดึงสดตอนกด (โหลดรอทั้งหน้าได้ของเก่าหลายนาที จะเตือนผิดตัว)
  // Studio ไม่โหลดรอ — หน้าอื่นจะได้ไม่ต้องไปถามฐานข้อมูล/Drive ของ Studio ทุกครั้งที่เปิด
  { key: 'studio', href: '/studio', label: 'Studio', prefetch: false },
];

export default function Nav({ active }) {
  return (
    <nav className="nav">
      {PAGES.map((p) => (
        // โหลดหน้าอื่นรอไว้ตั้งแต่เปิดหน้า — เซิร์ฟเวอร์อยู่อเมริกา กดแล้วรอโหลดใหม่ทุกครั้ง ~2 วินาที
        // แบบนี้กดเปลี่ยนแท็บแล้วขึ้นทันที แลกกับเซิร์ฟเวอร์ทำงานเพิ่ม (เปิดหน้าหนึ่ง โหลดแท็บอื่นรอไว้ทุกแท็บ)
        <Link key={p.key} prefetch={p.prefetch === undefined ? true : p.prefetch} className="navtab" data-on={active === p.key ? '1' : '0'} href={p.href}>
          {p.label}
        </Link>
      ))}
    </nav>
  );
}
