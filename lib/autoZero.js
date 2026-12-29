// ตัดคลัง/คืนคลังอัตโนมัติ — ออเดอร์เข้ามาแล้ว SKU ไหนของหมด ตั้งคลังตัวเลือกนั้นเป็น 0 ทุกร้านที่ลงไว้ทันที
// ไม่ต้องรอ Colab อัปคลังรอบถัดไป (ดู memory colab-sync-stock-notebook)
//
// เรียกจาก webhook Shopee / TikTok / Lazada และรอบดึง ThisShop (ไม่มี webhook) หลังบันทึกออเดอร์แล้ว:
//   คงเหลือ = os_st − ออเดอร์ทุกร้านที่สั่งหลังเวลาไฟล์ ST และกินของแล้ว (SQL os_auto_zero_remaining)
//   + ของตามบิลที่ยังไม่ลง Promax (lib/incoming.js — ผูกกับไฟล์ ST รอบเดียว)
//   os_st หักออเดอร์รอส่ง ณ ตอน Colab รันไปแล้ว — หักเฉพาะใบหลังเวลาไฟล์ ไม่งั้นหักซ้ำ
//
//   ตัด: ออเดอร์ "รอจัดส่ง" ของร้านที่เฝ้า → คงเหลือ ≤ AUTO_ZERO_AT (ค่าเริ่ม 0)
//        → ตั้งคลังเป็น 0 เฉพาะตัวเลือก (สี/ไซส์) นั้น ทุกร้านที่เฝ้า ตัวเลือกอื่นในตะกร้าไม่แตะ
//   คืน: ลูกค้ายกเลิกตอนเรา "ยังไม่กดจัดส่ง" (rts_at ว่าง) → คงเหลือกลับมาเกิน AUTO_ZERO_AT
//        → ตั้งคลังกลับเป็นคงเหลือ เฉพาะตัวเลือกที่ระบบนี้เป็นคนตัดในไฟล์ ST รอบเดียวกัน
//        ยกเลิกหลังกดจัดส่ง = ของอาจแพ็ค/ออกจากร้านไปแล้ว ไม่คืน · ตัวที่เราไม่ได้ตัดเองไม่แตะ
//
// ไม่ใช่ระบบสต็อกคู่ขนาน (ดู CLAUDE.md) — ตัวเลขคิดจาก ST ทุกครั้ง ไฟล์ ST ใหม่มา Colab ตั้งตัวเลขจริงทับ
//
// สวิตช์: AUTO_ZERO=on ถึงจะยิงจริง · ค่าอื่น/ไม่ตั้ง = ทดลอง แจ้ง Telegram ว่า "จะตัด/จะคืน" อย่างเดียว
// บันทึกทุกครั้งใน os_auto_zero (supabase/058) — ตัวเลือกเดิมตัดแล้ว (ยังไม่คืน) ในไฟล์ ST รอบเดียวกันไม่ยิงซ้ำ
// จองแถวก่อนยิงทั้งตัดและคืน (supabase/063) — webhook ซ้อนกันได้ยิง/แจ้งตัวเดียว
//
// โทเคน: ใช้ตามที่เก็บไว้ ไม่ต่ออายุเอง — TikTok SOLID ใช้แอปเดียวกับ Colab ต่ออายุแย่งกันจะพัง
// (รอบซิงก์ปกติของเว็บต่ออายุให้อยู่แล้ว · หมดอายุ = ยิงไม่ผ่าน แจ้ง error ใน Telegram)
import { db } from './supabase.js';
import { setStock as setShopee } from './shopee.js';
import { setStock as setTiktok, bindToken } from './tiktok.js';
import { setStock as setLazada } from './lazada.js';
import { setStock as setThisshop, encodeSku } from './thisshop.js';
import { setStock as setThaimart } from './thaimart.js';
import { setStock as setLine, lineReady } from './lineShop.js';
import { usableToken } from './tokens.js';
import { pushTelegram } from './telegram.js';
import { incomingQty } from './incoming.js';

// ร้านที่เฝ้าออเดอร์ + ร้านที่ตัด/คืนคลัง (ชุดเดียวกัน)
export const AUTO_ZERO_SHOPS = [
  { platform: 'shopee', shop: 'SOLID' },
  { platform: 'shopee', shop: 'REAL' },
  { platform: 'tiktok', shop: 'SOLID' },
  { platform: 'tiktok', shop: 'MVP' },     // แอปแยก (extra.app = MVP) — ต้องมี scope Product เขียน ไม่งั้นยิงคลังไม่ผ่าน
  { platform: 'lazada', shop: 'SOLID' },
  { platform: 'thisshop', shop: 'THISSHOP' }, // ไม่มี webhook — ออเดอร์เข้ามาทางรอบดึง sync-thisshop
  { platform: 'thaimart', shop: 'SOLID' },    // Open API — ยังไม่ผูกร้าน (/api/auth/thaimart) = ข้าม
  { platform: 'line', shop: 'REAL' },         // LINE SHOPPING — ยังไม่ตั้งคีย์ใน env = ข้าม
];
const watched = (platform, shop) => AUTO_ZERO_SHOPS.some((s) => s.platform === platform && s.shop === shop);
const LABEL = { shopee: 'Shopee', tiktok: 'TikTok', lazada: 'Lazada', thisshop: 'ThisShop', thaimart: 'Thaimart', line: 'LINE' };

const isLive = () => process.env.AUTO_ZERO === 'on';
const threshold = () => {
  const n = parseInt(process.env.AUTO_ZERO_AT || '0', 10);
  return Number.isFinite(n) ? n : 0;
};

// ilike ใช้ % กับ _ เป็นตัวพิเศษ — รหัสสินค้ามี _ ได้
const likeExact = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);

// ใบไหนกินของในชั้นไปแล้ว — คิดใน SQL os_auto_zero_remaining (supabase/058) ให้ตรงกันด้วย
//   ไฟล์ ST เป็นภาพ ณ เวลาเดียว ใบที่สั่งหลังไฟล์กินของทุกสถานะ (รอส่ง / แพ็คแล้ว / ส่งแล้ว)
//   ไม่นับ: ยังไม่จ่ายเงิน · ยกเลิกจบแล้ว · Shopee IN_CANCEL (ลูกค้า "ขอ" ยกเลิก) ยังนับว่ากินของ
// คืนคลังเฉพาะยกเลิกที่จบแล้ว — ไม่ใช่ IN_CANCEL และไม่ใช่ TO_RETURN (คืนของหลังส่ง)
// Lazada: returned / shipped_back / failed = ยกเลิกหลังส่งของออกไปแล้ว ไม่คืนเหมือนกัน
const NOT_RESTORE = new Set(['in_cancel', 'to_return', 'returned', 'shipped_back', 'failed', 'refunded']);
const finallyCancelled = (o) => o.status === 'cancelled' && !NOT_RESTORE.has(String(o.raw_status || '').toLowerCase());

// คงเหลือสดๆ ของรหัสนี้ คำสั่งเดียว เทียบแบบไม่สนตัวพิมพ์ทั้ง ST และออเดอร์
// null = รหัสไม่อยู่ใน ST (อาจพิมพ์ผิดบนแพลตฟอร์ม ไม่แตะ)
async function remainingOf(sb, sku, stAt) {
  const { data, error } = await sb.rpc('os_auto_zero_remaining', { p_skus: [sku], p_since: stAt });
  if (error) throw new Error('คิดคงเหลือไม่สำเร็จ: ' + error.message);
  const r = data?.[0];
  if (!r) return null;
  const stQty = Number(r.st_qty) || 0;
  const ship = Number(r.sold) || 0;
  const bill = incomingQty(r.st_sku, stAt);
  return { sku: r.st_sku, stQty, bill, ship, left: stQty + bill - ship };
}

// ตัวเลือกที่ผูกรหัสนี้ไว้ในร้านที่เฝ้า (ไม่สนตัวพิมพ์เล็กใหญ่)
async function targetsOf(sb, sku) {
  const { data, error } = await sb.from('os_listing_skus')
    .select('platform, shop, product_id, sku_id, variant, seller_sku')
    .ilike('seller_sku', likeExact(sku))
    .in('platform', [...new Set(AUTO_ZERO_SHOPS.map((s) => s.platform))]);
  if (error) throw new Error('อ่านตะกร้าไม่สำเร็จ: ' + error.message);
  const rows = (data || []).filter((r) => watched(r.platform, r.shop) && (r.platform !== 'line' || lineReady(r.shop)));
  // รายการสินค้า Thaimart มีมาก่อนผูก API (จากส่วนขยาย) — ยังไม่ผูกก็ไม่ต้องยิงให้พลาดทุกรอบ
  if (rows.some((r) => r.platform === 'thaimart') && !(await tokenOf(sb, 'thaimart', 'SOLID'))) {
    return rows.filter((r) => r.platform !== 'thaimart');
  }
  return rows;
}

async function tokenOf(sb, platform, shop) {
  const { data } = await sb.from('os_shop_tokens').select('*').eq('platform', platform).eq('shop', shop).maybeSingle();
  return data || null;
}

// ยิงตั้งคลังทีละตะกร้า (ตัวเลือกหลายตัวในตะกร้าเดียวกันส่งรวบคำขอเดียว)
async function pushStock(sb, platform, shop, productId, list, qty) {
  const skuIds = list.map((t) => t.sku_id);
  if (platform === 'line') {
    // คีย์อยู่ใน env ไม่มีแถวใน os_shop_tokens
    try { return await setLine({ shop, productId, skuIds, qty }); } catch (e) {
      return skuIds.map((id) => ({ skuId: String(id), error: String(e.message || e).slice(0, 300) }));
    }
  }
  if (platform === 'thisshop') {
    // ขอโทเคนเองด้วย appId+appSecret ไม่ได้เก็บใน os_shop_tokens · ต้องส่ง qrcode ไปด้วย
    // setThisshop อ่าน qrcode จริงของตะกร้าเอง (ร้านเก็บหลายแบบ) — ค่าที่ส่งตรงนี้เป็นแค่ตัวสำรอง และอ่านคลังกลับมาเทียบ
    try {
      return await setThisshop({
        spuId: productId, qty,
        items: list.map((t) => ({ skuId: t.sku_id, qrcode: encodeSku(t.seller_sku || t.sku) })),
      });
    } catch (e) {
      return skuIds.map((id) => ({ skuId: String(id), error: String(e.message || e).slice(0, 300) }));
    }
  }
  const tok = await tokenOf(sb, platform, shop);
  if (!tok?.access_token) return skuIds.map((id) => ({ skuId: String(id), error: 'ร้านนี้ยังไม่ได้ผูก API' }));
  try {
    if (platform === 'thaimart') {
      // โทเคนอยู่แค่ 2 ชม. และไม่มีใครใช้แอปนี้ร่วม — ต่ออายุตรงนี้ได้ (มีล็อกใน usableToken)
      return await setThaimart({ accessToken: (await usableToken(tok)).access_token, productId, skuIds, qty });
    }
    if (platform === 'lazada') {
      return await setLazada({ accessToken: tok.access_token, itemId: productId, skuIds, qty });
    }
    if (platform === 'shopee') {
      return await setShopee({ accessToken: tok.access_token, shopId: tok.shop_id, partner: tok, itemId: productId, skuIds, qty });
    }
    bindToken(tok.access_token, tok.extra?.app || '');
    return await setTiktok({ accessToken: tok.access_token, shopCipher: tok.shop_cipher, productId, skuIds, qty });
  } catch (e) {
    return skuIds.map((id) => ({ skuId: String(id), error: String(e.message || e).slice(0, 300) }));
  }
}

// ตั้งคลังตัวเลือกที่ระบุของตะกร้าเดียว (ปุ่ม/คำสั่งตั้ง 0 สต็อกหลอก — /api/basket/<platform> action 'stock')
// skuIds = model_id (Shopee) / sku id (TikTok, Lazada) · คืน [{ skuId, error }]
export async function setStockOne(platform, shop, productId, skuIds, qty) {
  return pushStock(db(), platform, shop, String(productId), skuIds.map((id) => ({ sku_id: String(id) })), qty);
}

// ตั้งคลังให้ทุกเป้า รวบตามตะกร้า → คืน [{ t, error }]
async function applyAll(sb, targets, qty, dry) {
  const byProduct = new Map();
  for (const t of targets) {
    const k = `${t.platform}|${t.shop}|${t.product_id}`;
    if (!byProduct.has(k)) byProduct.set(k, []);
    byProduct.get(k).push(t);
  }
  const out = [];
  for (const list of byProduct.values()) {
    const { platform, shop, product_id } = list[0];
    // ตัวเลือกเดียวกันมาได้หลายแถว (แถวซ้ำใน os_auto_zero ก่อน 063) — แพลตฟอร์มไม่รับ sku_id ซ้ำในคำขอเดียว
    const uniq = [...new Map(list.map((t) => [String(t.sku_id), t])).values()];
    const results = dry
      ? uniq.map((t) => ({ skuId: String(t.sku_id), error: null }))
      : await pushStock(sb, platform, shop, product_id, uniq, qty);
    for (const t of list) {
      const res = results.find((x) => x.skuId === String(t.sku_id)) || { error: 'ไม่ได้ผลตอบกลับ' };
      out.push({ t, error: res.error || null });
    }
  }
  return out;
}

const line = ({ t, error }) =>
  `  ${error ? '❌' : '✅'} ${LABEL[t.platform]} ${t.shop}${t.variant ? ' · ' + t.variant : ''}${error ? ' — ' + error : ''}`;

const skusOf = (r) => [...new Set((r.items || []).map((it) => String(it.sku || '').trim()).filter(Boolean))];
const stLabel = (r) => `ST ${r.stQty}${r.bill ? ` + บิล ${r.bill}` : ''}`;
const orderLabel = (o) => `${LABEL[o.platform]} ${o.shop} ${o.order_id}`;

async function zeroSku(sb, sku, fromOrder, stAt, dry) {
  const rem = await remainingOf(sb, sku, stAt);
  if (!rem || rem.left > threshold()) return null;

  const targets = await targetsOf(sb, rem.sku);
  if (!targets.length) return null;

  // จองก่อนยิง (supabase/063) — webhook ออเดอร์เดียวกันเข้ามาพร้อมกัน ตัวที่จองไม่ได้ไม่ยิง/ไม่แจ้งซ้ำ
  // ตัวที่ตัดอยู่แล้วในไฟล์ ST รอบนี้ก็จองไม่ได้เหมือนกัน
  const { data: claimed, error: e1 } = await sb.rpc('os_auto_zero_claim', {
    p_rows: targets.map((t) => ({
      sku: rem.sku, platform: t.platform, shop: t.shop, product_id: t.product_id, sku_id: t.sku_id, variant: t.variant,
      st_file_at: stAt, st_qty: rem.stQty, to_ship: rem.ship, remaining: rem.left,
      from_order: fromOrder, dry_run: dry,
    })),
  });
  if (e1) throw new Error('จอง os_auto_zero ไม่สำเร็จ: ' + e1.message);
  const idOf = new Map((claimed || []).map((r) => [`${r.platform}|${r.shop}|${r.sku_id}`, r.id]));
  const todo = targets.filter((t) => idOf.has(`${t.platform}|${t.shop}|${t.sku_id}`));
  if (!todo.length) return null;

  const done = await applyAll(sb, todo, 0, dry);
  for (const { t, error: err } of done) {
    const { error } = await sb.from('os_auto_zero')
      .update({ ok: !err, error: err })
      .eq('id', idOf.get(`${t.platform}|${t.shop}|${t.sku_id}`));
    if (error) console.error('บันทึก os_auto_zero ไม่สำเร็จ:', error.message);
  }
  return `🔻 ${rem.sku} เหลือ ${rem.left} (${stLabel(rem)} − ขายหลังไฟล์ ST ${rem.ship}) จาก ${fromOrder}\n${[...new Set(done.map(line))].join('\n')}`;
}

async function restoreSku(sb, sku, fromOrder, stAt, dry) {
  const rem = await remainingOf(sb, sku, stAt);
  if (!rem || rem.left <= threshold()) return null;

  // คืนเฉพาะตัวที่ระบบนี้ตัดไปเองในไฟล์ ST รอบนี้ และยังไม่ได้คืน
  const { data: rows, error: e1 } = await sb.from('os_auto_zero')
    .select('id, platform, shop, product_id, sku_id, variant, sku')
    .eq('sku', rem.sku).eq('st_file_at', stAt).eq('dry_run', dry).eq('ok', true)
    .is('restored_at', null);
  if (e1) throw new Error('อ่าน os_auto_zero ไม่สำเร็จ: ' + e1.message);
  if (!rows?.length) return null;

  // จองก่อนยิง — ยกเลิกใบเดียวกันเข้ามาพร้อมกัน แถวไหนอีกตัวเติม restored_at ไปแล้วไม่ได้คืน
  const now = new Date().toISOString();
  const { data: mine, error: e3 } = await sb.from('os_auto_zero')
    .update({ restored_at: now, restored_qty: rem.left, restored_by: fromOrder })
    .in('id', rows.map((r) => r.id)).is('restored_at', null)
    .select('id');
  if (e3) throw new Error('จองคืนคลังไม่สำเร็จ: ' + e3.message);
  const mineIds = new Set((mine || []).map((r) => r.id));
  const todo = rows.filter((r) => mineIds.has(r.id));
  if (!todo.length) return null;

  const done = await applyAll(sb, todo, rem.left, dry);
  for (const { t, error } of done) {
    if (!error) continue;
    // คืนไม่สำเร็จ = ยังนับว่าตัดอยู่ ยกเลิกใบถัดไปจะลองคืนอีก
    const { error: e2 } = await sb.from('os_auto_zero')
      .update({ restored_at: null, restored_qty: null, restored_by: null })
      .eq('id', t.id);
    if (e2) console.error('บันทึกการคืนคลังไม่สำเร็จ:', e2.message);
  }
  let msg = `🔺 ${rem.sku} คืนเป็น ${rem.left} (${stLabel(rem)} − ขายหลังไฟล์ ST ${rem.ship}) ยกเลิกจาก ${fromOrder}\n${[...new Set(done.map(line))].join('\n')}`;

  // กันคืนทับหลังตัด: ระหว่างคิดกับยิงคืน อาจมีออเดอร์ใหม่ (webhook อีกตัว) เข้ามาแล้วตั้ง 0 ไปก่อน
  // คิดใหม่อีกรอบ ถ้าหมดแล้วตั้ง 0 ซ้ำทันที (ตัวที่เพิ่งคืนถูกนับว่ายังไม่ตัด จึงตัดได้อีก)
  const again = await zeroSku(sb, sku, `${fromOrder} (เช็คซ้ำหลังคืน)`, stAt, dry);
  if (again) msg += `\n${again}`;
  return msg;
}

export async function autoZeroFromOrders(records) {
  const zero = new Map();    // sku → ออเดอร์ที่ทำให้เช็ค
  const restore = new Map();
  for (const r of records || []) {
    const o = r.order;
    if (!watched(o.platform, o.shop)) continue;
    if (o.status === 'to_ship') {
      for (const s of skusOf(r)) if (!zero.has(s)) zero.set(s, orderLabel(o));
    } else if (finallyCancelled(o) && !o.rts_at) {
      // ยกเลิกตอนยังไม่กดจัดส่ง — ของยังอยู่บนชั้น ขายต่อได้
      for (const s of skusOf(r)) if (!restore.has(s)) restore.set(s, orderLabel(o));
    }
  }
  if (!zero.size && !restore.size) return { skipped: 'ไม่มีออเดอร์ที่ต้องเช็ค' };

  const sb = db();
  const { data: meta } = await sb.from('os_st_meta').select('file_modified').eq('id', 1).maybeSingle();
  const stAt = meta?.file_modified;
  if (!stAt) return { skipped: 'ไม่รู้เวลาไฟล์ ST' };

  const dry = !isLive();
  const report = [];
  for (const [sku, from] of zero) {
    const msg = await zeroSku(sb, sku, from, stAt, dry);
    if (msg) report.push(msg);
  }
  for (const [sku, from] of restore) {
    const msg = await restoreSku(sb, sku, from, stAt, dry);
    if (msg) report.push(msg);
  }

  if (report.length) {
    const head = dry ? '🧪 ตัด/คืนคลังอัตโนมัติ (โหมดทดลอง — ยังไม่ได้แก้คลังจริง)' : 'ตัด/คืนคลังอัตโนมัติ';
    await pushTelegram(`${head}\n\n${report.join('\n\n')}`, {
      chatId: process.env.AUTO_ZERO_TELEGRAM_CHAT_ID || process.env.MVP_TELEGRAM_CHAT_ID,
    });
  }
  return { zero: zero.size, restore: restore.size, reported: report.length, dry };
}
