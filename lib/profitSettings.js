// อ่าน % ค่าใช้จ่ายอื่นที่ตั้งไว้ (ค่า Ads, ค่าแพ็ค ค่าแรง) — สูตรอยู่ใน lib/profitCalc.js
import { unstable_cache } from 'next/cache';
import { db } from './supabase.js';
import { EMPTY_SETTINGS, SETTING_PLATFORMS } from './profitCalc.js';

export const PROFIT_SETTINGS_TAG = 'profit-settings';

// { ads: { shopee, tiktok, lazada }, other, missing } · missing = ยังไม่ได้รัน supabase/072 (ทุกค่าเป็น 0%)
export const loadProfitSettings = unstable_cache(async () => {
  const out = { ads: { ...EMPTY_SETTINGS.ads }, other: 0, missing: false };
  const { data, error } = await db().from('os_profit_settings').select('key, value');
  if (error) return { ...out, missing: true };
  for (const r of data || []) {
    const v = Number(r.value) || 0;
    if (r.key === 'other') out.other = v;
    const p = r.key.startsWith('ads:') ? r.key.slice(4) : null;
    if (p && SETTING_PLATFORMS.includes(p)) out.ads[p] = v;
  }
  return out;
}, ['profit-settings'], { revalidate: 300, tags: [PROFIT_SETTINGS_TAG] });
