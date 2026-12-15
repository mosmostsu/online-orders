-- ค่าใช้จ่ายที่หักจากกำไรเพิ่ม (หน้า /money และหน้าส่วนลด) — ตั้งเป็น % ของราคา ปรับเองได้ในหน้า /money
--   key 'ads:shopee' / 'ads:tiktok' / 'ads:lazada' = ค่า Ads ของแพลตฟอร์มนั้น
--   key 'other' = ค่าแพ็ค ค่าแรง และอื่นๆ (ทุกแพลตฟอร์ม)
-- % คิดจากยอดขายหลังร้านลด · ยังไม่มีแถว = 0% · เขียนผ่าน /api/profit-settings (ต้องปลดล็อกรหัสยอดขายก่อน) · รันซ้ำได้
create table if not exists os_profit_settings (
  key        text primary key,
  value      numeric not null default 0 check (value >= 0 and value <= 50),
  updated_at timestamptz not null default now()
);
-- RLS เปิดไม่มี policy = anon อ่าน/เขียนไม่ได้ เซิร์ฟเวอร์ใช้ service key (เหมือนตารางอื่น)
alter table os_profit_settings enable row level security;

-- ค่าเริ่มต้นจากที่ Mos บอก (16 ธ.ค. 2026): Ads TikTok ~฿150,000/เดือน ÷ ยอดขาย 30 วัน ~฿4.59 ล้าน ≈ 3.3%
--   Shopee ~฿15,000/ร้าน (REAL + SOLID = ฿30,000) ÷ ~฿1.2 ล้าน ≈ 2.5% · แก้ได้ในหน้า /money · รันซ้ำไม่ทับค่าที่แก้แล้ว
insert into os_profit_settings (key, value) values
  ('ads:tiktok', 3.3), ('ads:shopee', 2.5), ('ads:lazada', 0), ('other', 0)
on conflict (key) do nothing;
