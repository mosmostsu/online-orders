// ของตามบิลที่ยังไม่ได้ลง Promax — ให้ตัดคลังอัตโนมัติ (lib/autoZero.js) นับรวมกับ ST
//
// ใช้ตอนใส่คลังเองให้รหัสที่มีใน ST อยู่แล้วก่อนลงบิล: ถ้าไม่นับ รหัสที่ ST = 0 จะโดนตั้ง 0 ทุกร้านตั้งแต่ออเดอร์แรก
// ไม่ใช่ตารางสต็อกของเราเอง (ดู CLAUDE.md) — ผูกกับไฟล์ ST รอบเดียว ไฟล์ ST ใหม่เข้ามาแล้วรายการหมดอายุเอง
// stFileAt = os_st_meta.file_modified ตอนใส่ · รหัสเทียบแบบไม่สนตัวพิมพ์
export const INCOMING = [
  {
    stFileAt: '2026-12-24T13:04:22.412Z',
    bills: 'GS RI26122536 + RI26122534',
    qty: {
      '06253100010': 55, '062531000M': 40, '0625310002XL': 40, '0625310003XL': 40, '0625310004XL': 40, '0625310005XL': 40,
      // 0625410003XL บิล 80 กันไว้ 1 ตัวให้ออเดอร์ค้างส่งก่อนไฟล์ ST
      '062541000S': 10, '062541000XL': 45, '0625410003XL': 79, '0625410004XL': 40, '0625410005XL': 40,
      '062540100M': 45, '0625401002XL': 25, '0625401003XL': 95,
      // ของเป็น 06234 ขาว แต่ขายบนตัวเลือกที่ใช้รหัส 06254 ขาว
      '062542000S': 45, '062542000M': 45, '062542000L': 45,
    },
  },
];

const up = (s) => String(s ?? '').trim().toUpperCase();

// จำนวนตามบิลของรหัสนี้ ที่ยังใช้ได้กับไฟล์ ST รอบ stAt (ไม่มี/หมดอายุ = 0)
export function incomingQty(sku, stAt, list = INCOMING) {
  const at = new Date(stAt).getTime();
  if (!Number.isFinite(at)) return 0;
  let n = 0;
  for (const x of list) {
    if (new Date(x.stFileAt).getTime() !== at) continue;
    for (const [k, q] of Object.entries(x.qty)) if (up(k) === up(sku)) n += q;
  }
  return n;
}
