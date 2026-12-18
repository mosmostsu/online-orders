-- ของคืนที่เอาเข้า Seniorsoft โดยไม่อิงออเดอร์ (หน้า /returns/manual) — แทนการจดในชีต "ของคืน รอเอาเข้า"
-- ของที่กลับมาร้านแต่จับคู่ออเดอร์ไม่ได้ (ป้ายหาย / ลูกค้าส่งคืนเอง / ของหลุดจากระบบ) ยิงบาร์โค้ดสินค้าทีละชิ้นที่นี่
-- 1 แถว = 1 รหัสที่ยิง · ss_at = ส่งไฟล์ Seniorsoft แล้ว · doc_no = เลขเอกสารรับคืนใน Seniorsoft (IRPS…) ที่คีย์เสร็จ
-- รันต่อจาก 071 · รันซ้ำได้ (ข้อมูลนำเข้าจากชีตใส่เฉพาะตอนตารางยังไม่มีเลขเอกสารนั้น)
create table if not exists os_returns_manual (
  id          bigserial primary key,
  code        text not null,                 -- บาร์โค้ด/รหัส Seniorsoft ตามที่ยิง (ใส่ไฟล์ Seniorsoft ตามนี้)
  sku         text,                          -- รหัส Seniorsoft ที่จับได้ (ตรงรหัส หรือจากบาร์โค้ดในไฟล์ BC)
  name        text,                          -- ชื่อสินค้าใน ST ตอนยิง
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
alter table os_returns_manual add column if not exists sku text;
alter table os_returns_manual add column if not exists name text;
alter table os_returns_manual enable row level security;

-- ย้ายจากชีต "ของคืน รอเอาเข้า" (แท็บ สรุป) เฉพาะ 2 ใบล่าสุดที่ร้านเลือก
insert into os_returns_manual (code, sku, qty, cost, doc_no, ss_at, created_by, note)
select v.code, v.sku, v.qty, v.cost, v.doc_no, now(), 'ชีต', 'ย้ายจากชีต ของคืน รอเอาเข้า'
from (values
  ('0062531000001', '062531000S', 1, null, 'IRPS6911000022'),
  ('8851770021359', 'bk4x4WH42', 1, null, 'IRPS6911000022'),
  ('0062531000003', '062531000L', 1, null, 'IRPS6911000022'),
  ('0102470100003', '102470100L', 1, null, 'IRPS6911000022'),
  ('0022291000001', '022291000S', 1, null, 'IRPS6911000022'),
  ('0020030100001', '020030100S', 1, null, 'IRPS6911000022'),
  ('0102441020001', '102441020S', 1, null, 'IRPS6911000022'),
  ('0102471000001', '102471000S', 1, null, 'IRPS6911000022'),
  ('8859527013145', 'wpfba009AA5L', 1, null, 'IRPS6911000022'),
  ('8859527013145', 'wpfba009AA5L', 1, null, 'IRPS6911000022'),
  ('8859527013152', 'wpfba009AA7L', 1, null, 'IRPS6911000022'),
  ('0202501000002', '202501000M', 1, null, 'IRPS6911000022'),
  ('b516b4l', null, 1, 139.75, 'IRPS6912000022'),
  ('8851770408662', 'bk4BR38', 1, 327.2, 'IRPS6912000022'),
  ('B516-B-L', 'b516BL', 1, 126.42, 'IRPS6912000022'),
  ('B516-B-XL', 'b516BXL', 1, 122.64, 'IRPS6912000022'),
  ('0063980100002', '063980100M', 1, 259.35, 'IRPS6912000022'),
  ('0102501011001', '102501011S', 1, 453.15, 'IRPS6912000022'),
  ('0062531000012', '0625310003XL', 1, 202.8, 'IRPS6912000022'),
  ('B516-B-XXL', 'b516BXXL', 1, 144.06, 'IRPS6912000022'),
  ('671041241', 'EG7104GYL', 1, 111, 'IRPS6912000022'),
  ('4060509396710', 'F35543-10', 1, 464, 'IRPS6912000022'),
  ('4060509396666', 'F35543-5', 1, 464, 'IRPS6912000022'),
  ('0062541000003', '062541000L', 1, 171.5, 'IRPS6912000022'),
  ('bc517bjs', null, 1, 122.64, 'IRPS6912000022'),
  ('4069994029936', 'LE8190-3XL', 1, 464, 'IRPS6912000022'),
  ('0062530100002', '062530100M', 1, 171.5, 'IRPS6912000022'),
  ('8858944375027', 'pfs5adBR41', 1, 724.2, 'IRPS6912000022'),
  ('0062521000003', '062521000L', 1, 187.2, 'IRPS6912000022'),
  ('b516b4L', null, 2, 139.75, 'IRPS6912000022'),
  ('BC516-B-JM', 'bc516BJM', 1, 111.23, 'IRPS6912000022'),
  ('2605112321333', 'wzaph01fsGN33', 1, 336.45, 'IRPS6912000022'),
  ('0163930100004', '163930100XL', 1, 373.35, 'IRPS6912000022'),
  ('0063930120003', '063930120L', 1, 225.15, 'IRPS6912000022'),
  ('0063930120002', '063930120M', 1, 225.15, 'IRPS6912000022')
) as v(code, sku, qty, cost, doc_no)
where not exists (select 1 from os_returns_manual m where m.doc_no = v.doc_no);

-- ชื่อสินค้าของแถวที่นำเข้า (sku จับจากไฟล์ BC ไว้แล้วตอนทำไฟล์นี้ · ที่เหลือลองตรงรหัส)
update os_returns_manual m set sku = s.sku, name = s.name
from os_st s where m.name is null and lower(s.sku) = lower(coalesce(m.sku, m.code));
