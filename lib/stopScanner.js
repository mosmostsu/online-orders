// หยุดกล้องแบบเรียกซ้ำได้ไม่พัง
// html5-qrcode "โยน" error ทันที (ไม่ใช่ promise reject) ถ้าสั่ง stop() ตอนที่ไม่ได้สแกนอยู่
// .catch() จึงดักไม่ได้ และถ้าหลุดออกจาก cleanup ของ useEffect จะล้มทั้งหน้า
export async function stopScanner(scanner) {
  try { await scanner?.stop(); } catch { /* หยุดไปแล้ว หรือยังไม่ทันเริ่ม */ }
}
