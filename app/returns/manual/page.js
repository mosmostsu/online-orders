// ของคืนที่ไม่อิงออเดอร์ — ของกลับมาร้านแต่จับคู่ออเดอร์ไม่ได้ ยิงบาร์โค้ดสินค้าแล้วเอาเข้า Seniorsoft
// แทนการจดในชีต "ของคืน รอเอาเข้า" · ข้อมูลอยู่ os_returns_manual (supabase/072_returns_manual.sql)
import Link from 'next/link';
import Nav from '../../Nav';
import ManualReturns from './ManualReturns';

export const dynamic = 'force-dynamic';

export default function ManualReturnsPage() {
  return (
    <>
      <Nav active="returns" />
      <div className="row">
        <div>
          <h1>ของคืนไม่มีออเดอร์</h1>
          <div className="sub">
            ของที่กลับมาร้านแต่ไม่รู้ว่าออเดอร์ไหน — ยิงบาร์โค้ดสินค้า → ทำไฟล์ Seniorsoft → คีย์เสร็จใส่เลขเอกสาร IRPS ·{' '}
            <Link href="/returns">← กลับหน้าของคืน</Link>
          </div>
        </div>
      </div>
      <ManualReturns />
    </>
  );
}
