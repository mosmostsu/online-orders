// อ่าน % ค่าใช้จ่ายอื่นที่ตั้งไว้ (ค่า Ads, ค่าแพ็ค ค่าแรง) — สูตรอยู่ใน lib/profitCalc.js
// เก็บเป็นไฟล์ JSON ใน Supabase Storage (bucket ส่วนตัว app-settings) ไม่ต้องรัน SQL เพิ่ม
// ยังไม่เคยบันทึก = ใช้ DEFAULT_SETTINGS
import { unstable_cache } from 'next/cache';
import { db } from './supabase.js';
import { SETTING_PLATFORMS } from './profitCalc.js';

export const PROFIT_SETTINGS_TAG = 'profit-settings';
export const SETTINGS_BUCKET = 'app-settings';
export const PROFIT_SETTINGS_PATH = 'profit.json';

// ค่าเริ่มต้นจากที่ Mos บอก (16 ธ.ค. 2026): Ads TikTok ~฿150,000/เดือน ≈ 3.3% ของยอดขาย 30 วัน
// Shopee ~฿15,000/ร้าน (REAL + SOLID) ≈ 2.5% · ค่าแพ็ค/ค่าแรง 0% จนกว่าจะตั้งเอง
export const DEFAULT_SETTINGS = { ads: { shopee: 2.5, tiktok: 3.3, lazada: 0 }, other: 0 };

// ตัดค่าให้อยู่ 0–50 และมีครบทุกช่อง
export function cleanSettings(s) {
  const n = (v, d) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 && x <= 50 ? Math.round(x * 100) / 100 : d;
  };
  const ads = {};
  for (const p of SETTING_PLATFORMS) ads[p] = n(s?.ads?.[p], DEFAULT_SETTINGS.ads[p]);
  return { ads, other: n(s?.other, DEFAULT_SETTINGS.other) };
}

// { ads: { shopee, tiktok, lazada }, other }
export const loadProfitSettings = unstable_cache(async () => {
  const { data, error } = await db().storage.from(SETTINGS_BUCKET).download(PROFIT_SETTINGS_PATH);
  if (error || !data) return cleanSettings(DEFAULT_SETTINGS);
  try {
    return cleanSettings(JSON.parse(await data.text()));
  } catch {
    return cleanSettings(DEFAULT_SETTINGS);
  }
}, ['profit-settings'], { revalidate: 300, tags: [PROFIT_SETTINGS_TAG] });
