-- หน้ายิงสินค้า (/scan): ผลยิงรวมทุกเครื่อง · รันซ้ำได้
--   เก็บเป็นรายการ "+1 / -1" ต่อการยิง ไม่เก็บยอดรวมทับกัน — สองเครื่องยิงใบเดียวกันพร้อมกันยอดจึงไม่หาย
--   id มาจากเครื่องที่ยิง: ส่งซ้ำ (เน็ตหลุดกลางทาง) ไม่นับซ้ำ
--   sheet = "วัน|รอบ|แพลตฟอร์ม:ร้าน" · k = SKU แบบ normSku · k = '__file' คือบันทึกว่าออกไฟล์ Seniorsoft ไปแล้ว
-- ไม่ใช่ตารางสต็อก — แค่จำว่ายิงอะไรไปแล้วในใบจัดของวันนั้น · เขียนผ่าน /api/scan/log (service key) เท่านั้น
create table if not exists os_scan_log (
  id     text primary key,
  seq    bigint generated always as identity,
  day    date not null,
  sheet  text not null,
  k      text not null,
  code   text not null,
  name   text,
  price  numeric,
  bad    boolean not null default false,
  delta  integer not null,
  at     timestamptz not null default now()
);
create index if not exists os_scan_log_day_idx on os_scan_log (day, sheet, k);
alter table os_scan_log enable row level security;

create or replace view os_scan_sum with (security_invoker = true) as
select day, sheet, k,
       sum(delta)::int                          as q,
       (array_agg(code  order by seq desc))[1]  as code,
       (array_agg(name  order by seq desc))[1]  as name,
       (array_agg(price order by seq desc))[1]  as price,
       (array_agg(bad   order by seq desc))[1]  as bad,
       max(at)                                  as at,
       max(seq)                                 as last_seq
from os_scan_log
group by day, sheet, k;
revoke all on os_scan_sum from anon, authenticated;
