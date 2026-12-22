-- แจ้ง Telegram ตอนขนส่งเริ่มยิงรับพัสดุ (lib/carrierScan.js) — รันต่อจาก 072 · รันซ้ำได้
--
-- เว็บฮุกเห็นออเดอร์เปลี่ยนจาก "แพ็คแล้ว" เป็น "จัดส่งแล้ว" ทีละใบ
-- ขนส่งเจ้าเดียวกันยิงหลายใบติดกันในเวลาสั้นๆ = เริ่มยิงแล้ว → เตือนครั้งแรกของรอบเท่านั้น
-- รอบจบเมื่อเจ้านั้นเงียบไปนาน (ค่าเริ่ม 30 นาที) ยิงอีกทีหลังจากนั้นนับเป็นรอบใหม่ เตือนใหม่
--
-- เว็บฮุกของแต่ละใบมาพร้อมกันได้หลายตัว (ฟังก์ชันคนละเครื่อง) — นับและตัดสินใจในฐานทีเดียว
-- ล็อกแถวของขนส่งเจ้านั้นไว้ระหว่างตัดสิน จึงไม่เตือนซ้ำแม้ 100 ใบเข้ามาพร้อมกัน

-- 1 แถว = 1 ใบที่ขนส่งยิงรับ (นับใบละครั้ง แม้แพลตฟอร์มยิงเว็บฮุกใบเดิมซ้ำ)
create table if not exists os_carrier_scans (
  id          bigserial primary key,
  carrier     text not null,          -- ชื่อสั้น (shortCarrier) เช่น Flash, JT, SPX
  platform    text not null,
  shop        text not null,
  order_id    text not null,
  scanned_at  timestamptz not null,   -- เวลาที่สถานะเปลี่ยนจริง (จากแพลตฟอร์ม)
  created_at  timestamptz not null default now(),
  unique (platform, shop, order_id)
);
create index if not exists os_carrier_scans_carrier_idx on os_carrier_scans (carrier, scanned_at desc);

-- สถานะรอบของขนส่งแต่ละเจ้า
create table if not exists os_carrier_rounds (
  carrier         text primary key,
  round_start_at  timestamptz,        -- ใบแรกของรอบนี้
  last_scan_at    timestamptz,        -- ใบล่าสุดที่ยิง
  alerted_at      timestamptz         -- เตือนรอบนี้ไปแล้วเมื่อไหร่ (ว่าง = ยังไม่เตือน)
);

alter table os_carrier_scans  enable row level security;
alter table os_carrier_rounds enable row level security;

-- บันทึก 1 ใบ แล้วบอกว่าต้องเตือนไหม
--   p_window_sec  ช่วงเวลาที่ดูว่ายิงถี่ไหม (30)
--   p_min         ยิงกี่ใบในช่วงนั้นถึงนับว่าเริ่มยิง (3)
--   p_gap_min     เงียบกี่นาทีถึงนับว่าจบรอบ (30)
--   p_fresh_min   ใบที่เปลี่ยนนานกว่านี้แล้ว (รอบกวาดเจอทีหลัง) ไม่เอามาเตือน แต่ยังนับเข้ารอบ (10)
create or replace function os_carrier_scan_record(
  p_carrier text, p_platform text, p_shop text, p_order_id text, p_at timestamptz,
  p_window_sec int default 30, p_min int default 3, p_gap_min int default 30, p_fresh_min int default 10)
returns table (alert boolean, burst int, round_scans int, round_start_at timestamptz)
language plpgsql as $$
declare
  r os_carrier_rounds%rowtype;
  n_burst int;
  n_round int;
  inserted int;
begin
  insert into os_carrier_scans (carrier, platform, shop, order_id, scanned_at)
  values (p_carrier, p_platform, p_shop, p_order_id, p_at)
  on conflict (platform, shop, order_id) do nothing;
  get diagnostics inserted = row_count;
  -- ใบนี้นับไปแล้ว (เว็บฮุกซ้ำ) ไม่ต้องทำอะไรต่อ
  if inserted = 0 then
    return query select false, 0, 0, null::timestamptz;
    return;
  end if;

  insert into os_carrier_rounds (carrier) values (p_carrier) on conflict (carrier) do nothing;
  -- ล็อกแถวเจ้านี้ เว็บฮุกตัวอื่นของเจ้าเดียวกันต้องรอให้ตัวนี้ตัดสินเสร็จ
  select * into r from os_carrier_rounds where carrier = p_carrier for update;

  -- ไม่เคยยิง หรือเงียบไปนานเกิน = เริ่มรอบใหม่
  if r.last_scan_at is null or p_at - r.last_scan_at > make_interval(mins => p_gap_min) then
    r.round_start_at := p_at;
    r.alerted_at := null;
  end if;
  r.last_scan_at := greatest(coalesce(r.last_scan_at, p_at), p_at);

  select count(*) into n_burst from os_carrier_scans s
   where s.carrier = p_carrier
     and s.scanned_at > p_at - make_interval(secs => p_window_sec)
     and s.scanned_at <= p_at;

  select count(*) into n_round from os_carrier_scans s
   where s.carrier = p_carrier and s.scanned_at >= r.round_start_at;

  alert := r.alerted_at is null and n_burst >= p_min and p_at >= now() - make_interval(mins => p_fresh_min);
  if alert then r.alerted_at := now(); end if;

  update os_carrier_rounds
     set round_start_at = r.round_start_at, last_scan_at = r.last_scan_at, alerted_at = r.alerted_at
   where carrier = p_carrier;

  -- เก็บไว้แค่ 3 วันพอ
  delete from os_carrier_scans where scanned_at < now() - interval '3 days';

  return query select alert, n_burst, n_round, r.round_start_at;
end;
$$;

-- ส่ง Telegram ไม่สำเร็จ → ปลดสถานะ "เตือนแล้ว" ให้ใบถัดไปลองเตือนใหม่
create or replace function os_carrier_scan_unalert(p_carrier text)
returns void language sql as $$
  update os_carrier_rounds set alerted_at = null where carrier = p_carrier;
$$;
