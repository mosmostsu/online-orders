// สูตรกำไรที่ใช้ร่วมกันทั้งหน้าเงินเข้า (/money) และหน้าส่วนลด (/discount/compare, ป็อปอัพแก้โปร)
// ไฟล์นี้ไม่มีโค้ดฝั่งเซิร์ฟเวอร์ ใช้ในเบราว์เซอร์ได้ (BasketEdit, VariantList)
//
// กำไรจริง = (เงินเข้า − ทุน) ÷ 1.07 − ค่าใช้จ่ายอื่น
//   ÷ 1.07 = แยก VAT ออก — ร้านจด VAT เงินเข้าและทุนรวม VAT อยู่แล้ว ภาษีซื้อ (บิลรับของ ค่าธรรมเนียม) หักภาษีขายได้
//            ที่เหลือต้องส่งสรรพากร = 7/107 ของส่วนต่าง → กำไรเข้ากระเป๋าจริง = ส่วนต่าง ÷ 1.07
//   ค่าใช้จ่ายอื่น = % ที่ตั้งเองในหน้า /money (ค่า Ads แยกแพลตฟอร์ม + ค่าแพ็ค ค่าแรง ฯลฯ) × ยอดขายหลังร้านลด
//            (หน้าส่วนลด = ราคาขาย/ราคาโปร · หน้า /money = ราคาป้าย + ร้านลด)
//            หักหลังแยก VAT แล้ว: ใบแจ้งหนี้ค่า Ads TikTok ไม่มี VAT ในใบ (ต่างประเทศ ภ.พ.36) ค่าแรงก็ไม่มี VAT
//            → ไม่มีภาษีซื้อให้หักคืน ต้องหักเต็มจำนวน (ใบกำกับรวม ต.ค. 2026: TikTok Ads ฿141,887 VAT 0)
//            ตั้งในกล่อง "หักจากกำไร" หน้า /money · เก็บเป็นไฟล์ใน Supabase Storage (lib/profitSettings.js)
export const VAT = 0.07;
export const SETTING_PLATFORMS = ['shopee', 'tiktok', 'lazada'];
export const EMPTY_SETTINGS = { ads: { shopee: 0, tiktok: 0, lazada: 0 }, other: 0 };

// % ค่าใช้จ่ายอื่นของแพลตฟอร์มนี้ เป็นสัดส่วน (0.05 = 5%)
export function extraRate(settings, platform) {
  const ads = Number(settings?.ads?.[platform]) || 0;
  const other = Number(settings?.other) || 0;
  return Math.max(0, ads + other) / 100;
}

// ส่วนต่างที่ยังรวม VAT → กำไรหลังแยก VAT
export const exVat = (n) => Number(n) / (1 + VAT);

// กำไรที่ราคาขาย price — null ถ้าไม่รู้ทุนหรือค่าธรรมเนียม
// rate = ค่าธรรมเนียมจริงของร้าน (lib/profit.js feeRateFor) · extra = ค่าใช้จ่ายอื่น (extraRate)
export function profitAt(price, cost, rate, extra = 0) {
  if (!(price > 0) || !(cost > 0) || rate === null || rate === undefined) return null;
  const profit = Math.round((exVat(price * (1 - rate) - cost) - price * (Number(extra) || 0)) * 100) / 100;
  return { profit, pct: Math.round((profit / price) * 100) };
}
