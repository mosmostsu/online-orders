-- ร้าน LINE SHOPPING ให้ขึ้นใน /allsite, /compare และ /summary — รันต่อจาก 074
--
-- หน้า /product กับ /orders ไม่ต้องรอไฟล์นี้ · รันหลังโคลนสินค้าไป LINE แล้ว
-- ถ้ารันก่อน /allsite จะขึ้นว่า LINE ยังไม่ได้ลงเกือบทุกตัว

create or replace function os_listing_shops() returns json language sql stable as $$
  with s as (
    select platform, shop from os_shop_tokens where platform in ('shopee', 'tiktok', 'lazada', 'thaimart', 'line')
    union
    -- ร้านที่มีสินค้าแต่ไม่มีโทเคน (ไม่รวม ThisShop ที่หน้าเว็บต่อท้ายเอง)
    select distinct platform, shop from os_listings where platform in ('shopee', 'tiktok', 'lazada', 'thaimart', 'line')
  )
  select json_build_object(
    'shops', coalesce((
      select json_agg(json_build_object('platform', s.platform, 'shop', s.shop,
               'n', (select count(*) from os_listings l where l.platform = s.platform and l.shop = s.shop))
             order by (s.platform = 'shopee') desc, s.platform, s.shop)
        from s), '[]'::json),
    'thisshop_n', (select count(*) from os_listings where platform = 'thisshop' and shop = 'THISSHOP')
  );
$$;
