-- ของคืนที่เอาเข้า Seniorsoft โดยไม่อิงออเดอร์ (หน้า /returns/manual) — แทนการจดในชีต "ของคืน รอเอาเข้า"
-- ของที่กลับมาร้านแต่จับคู่ออเดอร์ไม่ได้ (ป้ายหาย / ลูกค้าส่งคืนเอง / ของหลุดจากระบบ) ยิงบาร์โค้ดสินค้าทีละชิ้นที่นี่
-- 1 แถว = 1 รหัสที่ยิง · ss_at = ส่งไฟล์ Seniorsoft แล้ว · doc_no = เลขเอกสารรับคืนใน Seniorsoft (IRPS…) ที่คีย์เสร็จ
-- รันต่อจาก 071 · รันซ้ำได้ (ข้อมูลนำเข้าจากชีตใส่เฉพาะตอนตารางยังไม่มีเลขเอกสารนั้น)
create table if not exists os_returns_manual (
  id          bigserial primary key,
  code        text not null,                 -- บาร์โค้ด/รหัส Seniorsoft ตามที่ยิง
  qty         integer not null default 1 check (qty > 0),
  cost        numeric,                       -- ทุนต่อชิ้น (เติมจาก os_costs ถ้ารหัสตรง ไม่งั้นใส่เอง/เว้นว่าง)
  note        text,
  created_at  timestamptz not null default now(),
  created_by  text,
  ss_at       timestamptz,
  doc_no      text
);
create index if not exists os_returns_manual_pending on os_returns_manual (created_at) where doc_no is null;
create index if not exists os_returns_manual_doc on os_returns_manual (doc_no);
alter table os_returns_manual enable row level security;

-- ย้ายจากชีต "ของคืน รอเอาเข้า" (แท็บ สรุป) เฉพาะ 2 ใบล่าสุดที่ร้านเลือก
insert into os_returns_manual (code, qty, cost, doc_no, ss_at, created_by, note)
select v.code, v.qty, v.cost, v.doc_no, now(), 'ชีต', 'ย้ายจากชีต ของคืน รอเอาเข้า'
from (values
  ('0062531000001', 1, null, 'IRPS6911000022'),
  ('8851770021359', 1, null, 'IRPS6911000022'),
  ('0062531000003', 1, null, 'IRPS6911000022'),
  ('0102470100003', 1, null, 'IRPS6911000022'),
  ('0022291000001', 1, null, 'IRPS6911000022'),
  ('0020030100001', 1, null, 'IRPS6911000022'),
  ('0102441020001', 1, null, 'IRPS6911000022'),
  ('0102471000001', 1, null, 'IRPS6911000022'),
  ('8859527013145', 1, null, 'IRPS6911000022'),
  ('8859527013145', 1, null, 'IRPS6911000022'),
  ('8859527013152', 1, null, 'IRPS6911000022'),
  ('0202501000002', 1, null, 'IRPS6911000022'),
  ('b516b4l', 1, 139.75, 'IRPS6912000022'),
  ('8851770408662', 1, 327.2, 'IRPS6912000022'),
  ('B516-B-L', 1, 126.42, 'IRPS6912000022'),
  ('B516-B-XL', 1, 122.64, 'IRPS6912000022'),
  ('0063980100002', 1, 259.35, 'IRPS6912000022'),
  ('0102501011001', 1, 453.15, 'IRPS6912000022'),
  ('0062531000012', 1, 202.8, 'IRPS6912000022'),
  ('B516-B-XXL', 1, 144.06, 'IRPS6912000022'),
  ('671041241', 1, 111, 'IRPS6912000022'),
  ('4060509396710', 1, 464, 'IRPS6912000022'),
  ('4060509396666', 1, 464, 'IRPS6912000022'),
  ('0062541000003', 1, 171.5, 'IRPS6912000022'),
  ('bc517bjs', 1, 122.64, 'IRPS6912000022'),
  ('4069994029936', 1, 464, 'IRPS6912000022'),
  ('0062530100002', 1, 171.5, 'IRPS6912000022'),
  ('8858944375027', 1, 724.2, 'IRPS6912000022'),
  ('0062521000003', 1, 187.2, 'IRPS6912000022'),
  ('b516b4L', 2, 139.75, 'IRPS6912000022'),
  ('BC516-B-JM', 1, 111.23, 'IRPS6912000022'),
  ('2605112321333', 1, 336.45, 'IRPS6912000022'),
  ('0163930100004', 1, 373.35, 'IRPS6912000022'),
  ('0063930120003', 1, 225.15, 'IRPS6912000022'),
  ('0063930120002', 1, 225.15, 'IRPS6912000022')
) as v(code, qty, cost, doc_no)
where not exists (select 1 from os_returns_manual m where m.doc_no = v.doc_no);
