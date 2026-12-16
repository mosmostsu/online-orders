// ปรับราคาป้ายทั้งตะกร้าแบบสัมพัทธ์ (+/- บาท หรือ +/- %) — ใช้ในหน้าแก้ไขสินค้า (app/product/BasketEditor.js)
//   แต่ละ SKU ราคาป้ายไม่เท่ากัน → ปรับจากราคาของตัวเอง ไม่ได้ตั้งเป็นราคาเดียว
//   ปัด: 'baht' = เต็มบาท · 'ten' = หลักสิบ (ลงท้าย 0)
//   คืน null ถ้าราคาเดิมไม่ถูก หรือผลลัพธ์ไม่มากกว่า 0 (ข้ามตัวนั้น)
export function adjustPrice(base, { amt, unit = 'baht', sign = 1, round = 'baht' } = {}) {
  const b = Number(base);
  const a = Number(amt);
  if (!(b > 0) || !(a > 0) || (sign !== 1 && sign !== -1)) return null;
  let p = unit === 'pct' ? b * (1 + (sign * a) / 100) : b + sign * a;
  p = round === 'ten' ? Math.round(p / 10) * 10 : Math.round(p);
  return p > 0 ? p : null;
}
