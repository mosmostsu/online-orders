// รายการสินค้า + บาร์โค้ดสำหรับหน้า /scan จากไฟล์กลาง BC + ST (อ่านอย่างเดียว)
//   GET ?v=<รุ่นที่เครื่องมีอยู่> → ไฟล์ไม่เปลี่ยน ตอบ { same: true } ไม่ต้องโหลดใหม่
//   ไฟล์เปลี่ยน → ก้อน gzip ของ { v, bcAt, stAt, items } (~1 MB · JSON ตรงๆ ~6 MB ชนเพดานคำตอบของ Netlify จึงต้องบีบ)
import zlib from 'node:zlib';
import { NextResponse } from 'next/server';
import { fetchCentralMeta, fetchCentralRows } from '@/lib/central';
import { buildCatalog } from '@/lib/scan';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req) {
  try {
    // ไม่มี BC ก็ยังยิงด้วยรหัสสินค้าได้ (bcAt = null หน้าเว็บจะเตือน) · ไม่มี ST = ใช้ต่อไม่ได้
    const [st, bc] = await Promise.all([fetchCentralMeta('ST'), fetchCentralMeta('BC').catch(() => null)]);
    const v = `1|${st.updated}|${bc?.updated || ''}`;
    if (new URL(req.url).searchParams.get('v') === v) return NextResponse.json({ same: true });
    const stRows = await fetchCentralRows('ST', st);
    const bcRows = bc ? await fetchCentralRows('BC', bc) : [];
    const at = (m) => (m ? m.fileModified || Date.parse(m.updated) || null : null);
    const body = zlib.gzipSync(JSON.stringify({ v, stAt: at(st), bcAt: at(bc), items: buildCatalog(bcRows, stRows) }));
    return new NextResponse(body, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'private, no-store' } });
  } catch (e) {
    return NextResponse.json({ ok: false, error: String(e.message || e) }, { status: 500 });
  }
}
