// ตัวตั้งเวลาของ Netlify — LINE MyShop ทุกชั่วโมง: รายการสินค้า + คลังจาก ST + ราคาจาก DC (เขียนจริงเมื่อ MYSHOP_STOCK / MYSHOP_PRICE = on)
export default async () => {
  const base = process.env.URL || process.env.DEPLOY_PRIME_URL;
  const key = process.env.SYNC_SECRET;
  if (!base || !key) return new Response('ยังไม่ได้ตั้ง URL / SYNC_SECRET', { status: 400 });
  try {
    const res = await fetch(`${base}/api/sync/myshop?key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(25000) });
    const text = await res.text();
    console.log('sync-myshop:', res.status, text.slice(0, 300));
    return new Response(`${res.status}`, { status: 200 });
  } catch (e) {
    console.log('sync-myshop: ปล่อยให้วิ่งต่อ —', e.name);
    return new Response('กำลังทำงาน', { status: 200 });
  }
};
