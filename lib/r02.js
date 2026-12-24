// รีพอร์ต R02.102 ของ Seniorsoft (ความเคลื่อนไหวสินค้า) → รายการที่ "ยิงออก" ไว้เช็คกับใบจัดของ (app/round)
// แทนแท็บ SNS + สรุป ในชีต "tiktok SCS order" — อ่านในเบราว์เซอร์ ไม่ส่งไฟล์ขึ้นเซิร์ฟเวอร์
// ใช้แค่ใบขาย OSVS ที่ตัดสต็อก (CF_FSTOCKMAIN = -1) ของช่องทางออนไลน์ · เงินสด (หน้าร้าน) ไม่นับ
// กฎอ่านไฟล์แนวเดียวกับ sc2004stock/report-r02102.js
import { readZip } from './xlsxPatch.js';
import { normSku as norm } from './rounds.js';   // ไม่สนตัวพิมพ์ / เลข 0 นำหน้า

// ชื่อลูกค้า (CF_PERSON_FNAME) → แพลตฟอร์ม · ไม่ตรงอันไหน = ไม่นับ
// เงินสด (หน้าร้าน) = 'cash' — ไม่นับเข้ารอบไหน แต่เก็บไว้ เผื่อออเดอร์ออนไลน์ถูกยิงเป็นเงินสด (เลือกย้ายเองทีละตัว/ทีละใบ)
export function r02Platform(name) {
  const s = String(name || '').toLowerCase();
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('shopee')) return 'shopee';
  if (s.includes('lazada')) return 'lazada';
  // เว็บ ThisShop รับเงินผ่าน "ไทย ฟินเทค จำกัด" — ใบขายของ ThisShop ใน Seniorsoft จึงลงชื่อลูกค้านี้
  if (s.includes('thisshop') || s.includes('ฟินเทค')) return 'thisshop';
  if (s.includes('เงินสด')) return CASH;
  return null;
}

export const CASH = 'cash';

// TRANDATE เป็น serial ของ Excel ตามเวลาไทย → ISO
export const serialToIso = (v) => new Date(Math.round((Number(v) - 25569) * 86400000) - 7 * 3600000).toISOString();

const unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const colIdx = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// xlsx (ชีตแรก) → array ของ object ตามหัวคอลัมน์แถวแรก
export async function readSheetRows(bytes) {
  const zip = readZip(bytes);
  const get = (name) => zip.entries.find((e) => e.name === name);
  const ss = get('xl/sharedStrings.xml');
  const strings = ss
    ? [...(await zip.text(ss)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => unxml([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')))
    : [];
  const sheet = get('xl/worksheets/sheet1.xml') || zip.entries.find((e) => /^xl\/worksheets\/sheet\d*\.xml$/.test(e.name));
  if (!sheet) throw new Error('ไม่พบชีตในไฟล์');
  const xml = await zip.text(sheet);
  const grid = [];
  for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /r="([A-Z]+\d+)"/.exec(c[1])?.[1];
      const type = /t="(\w+)"/.exec(c[1])?.[1];
      const body = c[2] || '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let val = null;
      if (type === 's') val = strings[Number(v)] ?? null;
      else if (type === 'inlineStr') val = unxml([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else if (type === 'str') val = v != null ? unxml(v) : null;
      else if (v != null) val = Number(v);
      row[ref ? colIdx(ref) : row.length] = val;
    }
    grid.push(row);
  }
  const head = (grid[0] || []).map((h) => String(h ?? '').trim());
  return grid.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? null])));
}

// แถวของ R02.102 → [{ doc, at, platform, sku, name, qty }]
export function parseR02(rows) {
  const out = [];
  for (const x of rows) {
    const doc = String(x.CF_TRANNO || '');
    if (!doc.startsWith('OSVS') || Number(x.CF_FSTOCKMAIN) !== -1) continue;
    const platform = r02Platform(x.CF_PERSON_FNAME);
    const qty = Math.trunc(Math.abs(Number(x.CF_TDBASEQUANTITY) || 0));
    if (!platform || !qty || typeof x.TRANDATE !== 'number') continue;
    out.push({ doc, at: serialToIso(x.TRANDATE), platform, cust: String(x.CF_PERSON_FNAME ?? ''), sku: String(x.CF_ITEMID ?? '').trim(), name: String(x.CF_ITEMNAME ?? ''), qty });
  }
  return out;
}


// ใบยิงออกแต่ละใบลงรอบไหน — รอบล่าสุดของแพลตฟอร์มนั้นที่เริ่มปริ้น/กดส่งก่อนเวลายิง
// (ยิงหลังจัดของเสร็จเสมอ) ยิงก่อนรอบแรกเริ่ม = รอบแรก · คืน Map(`${n}|${platform}` → lines)
// ยกเว้น ANY_TIME ด้านล่าง
// แพลตฟอร์มที่ไม่ดูเวลายิง — ThisShop ยิงตอนไหนก็ได้ทั้งวัน ใบยิงทั้งวันรวมไว้ที่ `*|thisshop`
// (หน้าเช็คเทียบแต่ละรอบกับใบยิงทั้งวัน โดยหักออเดอร์ ThisShop ของรอบอื่นออกก่อน)
export const ANY_TIME = new Set(['thisshop']);

// ยิงช้า: ใบที่ยิงภายใน LATE_GRACE_MIN นาทีหลังรอบถัดไปเริ่มปริ้น ส่วนใหญ่เป็นของรอบก่อน (รอบใหม่ยังจัดของไม่เสร็จ)
// → ช่วงนี้ตัดสินทั้งใบด้วย SKU: SKU ในใบตรงกับใบจัดของรอบใหม่มากกว่า = รอบใหม่ · นอกนั้น (ตรงรอบก่อนมากกว่า/เท่ากัน) = รอบก่อน
export const LATE_GRACE_MIN = 30;

// SKU ของแพลตฟอร์มนั้นในรอบนั้น (จากใบจัดของ) — Set(normSku)
const roundSkus = (r, platform) => new Set(r.shops.filter((s) => s.platform === platform)
  .flatMap((s) => (s.orders || []).flatMap((o) => (o.os_order_items || []).map((it) => norm(it.sku)).filter(Boolean))));

export function assignSns(rounds, lines) {
  const out = new Map();
  const push = (k, l) => { if (!out.has(k)) out.set(k, []); out.get(k).push(l); };
  const skuCache = new Map();
  const skusOf = (n, platform) => {
    const k = `${n}|${platform}`;
    if (!skuCache.has(k)) skuCache.set(k, roundSkus(rounds.find((r) => r.n === n), platform));
    return skuCache.get(k);
  };
  // รวมเป็นใบ (ทั้งใบลงรอบเดียวกัน) — บรรทัดที่บังคับรอบไว้ (l.round) แยกไปเป็นของตัวเอง
  const groups = new Map();
  for (const [i, l] of lines.entries()) {
    if (ANY_TIME.has(l.platform)) { push(`*|${l.platform}`, l); continue; }
    const g = l.round || !l.doc ? `#${i}` : `${l.doc}|${l.platform}|${l.at}`;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(l);
  }
  for (const ls of groups.values()) {
    const { platform, at, round } = ls[0];
    const cands = rounds
      .map((r) => ({ n: r.n, from: r.shops.filter((s) => s.platform === platform).map((s) => s.from).sort()[0] }))
      .filter((c) => c.from);
    if (!cands.length) continue;
    const t = Date.parse(at);
    let hit = round && cands.find((c) => c.n === round);
    if (!hit) {
      const i = cands.findLastIndex((c) => Date.parse(c.from) <= t);
      hit = cands[Math.max(i, 0)];
      if (i > 0 && t - Date.parse(hit.from) < LATE_GRACE_MIN * 60000) {
        const prev = cands[i - 1];
        const score = (n) => { const s = skusOf(n, platform); return ls.filter((l) => s.has(norm(l.sku))).length; };
        if (score(hit.n) <= score(prev.n)) hit = prev;
      }
    }
    for (const l of ls) push(`${hit.n}|${platform}`, l);
  }
  return out;
}

// เทียบใบจัดของร้านหนึ่งกับที่ยิงออก
//   rows = sumSkus ของร้านนี้ · others = ร้านอื่นที่ใช้ใบยิงกองเดียวกัน [{ sku, qty, after }]
//   (Seniorsoft ไม่แยกร้าน Shopee / ติ๊กยิงปนกัน — ยอดที่ยิงของ SKU เดียวกันใช้ร่วมกันหลายร้าน)
//   แจกชิ้นที่ยิงให้ทีละร้านตามลำดับปริ้น: ร้านก่อนหน้าได้ก่อน (after ไม่ติด) ร้านที่ปริ้นทีหลัง (after: true) ได้ทีหลัง
//   → ยิงไม่ครบ ขาดขึ้นแค่ร้านท้ายๆ ไม่ขึ้นซ้ำทุกร้าน · ยิงเกิน เกินไปตกร้านสุดท้ายที่มี SKU นี้ร้านเดียว
// คืน { rows: [...rows + sns], extra: [{ sku, name, qty }] (ยิงแต่ไม่มีในใบจัดของร้านไหนเลย), bad, snsTotal }
export function compareSns(rows, others, lines) {
  const sns = new Map();
  for (const l of lines) {
    const k = norm(l.sku);
    const x = sns.get(k) || { sku: l.sku, name: l.name, qty: 0, docs: [] };
    x.qty += l.qty;
    if (l.doc && !x.docs.includes(l.doc)) x.docs.push(l.doc);
    sns.set(k, x);
  }
  const other = new Map(), before = new Map(), later = new Set();
  for (const o of others) {
    const k = norm(o.sku);
    other.set(k, (other.get(k) || 0) + o.qty);
    if (o.after) { if (o.qty > 0) later.add(k); } else before.set(k, (before.get(k) || 0) + o.qty);
  }
  const mine = new Set(rows.map((r) => norm(r.sku)));
  const out = rows.map((r) => {
    const k = norm(r.sku);
    const left = Math.max(0, (sns.get(k)?.qty || 0) - (before.get(k) || 0));
    return { ...r, sns: later.has(k) ? Math.min(left, r.qty) : left };
  });
  const extra = [...sns.entries()].filter(([k]) => !mine.has(k) && !other.has(k)).map(([, v]) => v);
  return {
    rows: out,
    extra,
    bad: out.filter((r) => r.sns !== r.qty).length + extra.length,
    snsTotal: out.reduce((n, r) => n + r.sns, 0) + extra.reduce((n, e) => n + e.qty, 0),
  };
}

// ยิงพลาด (เช่น ยิงออเดอร์ Shopee เข้าลูกค้า "Tiktok shop") — คนเลือกเองทีละใบว่าใบนั้นนับเป็นแพลตฟอร์มไหน
// และ/หรือบังคับลงรอบไหน (ยิงช้า/ยิงก่อนเวลา) · ใบที่ไม่ได้เลือกใช้ตามชื่อลูกค้า + เวลายิง
// fix = { [เลขใบ]: 'skip' | 'แพลตฟอร์ม' | 'แพลตฟอร์ม|รอบ' | '|รอบ' } (แพลตฟอร์มว่าง = ตามชื่อลูกค้า)
export const fixParts = (f = '') => { const [p, r] = String(f).split('|'); return { p: p || '', r: r ? Number(r) : null }; };
// แก้ทีละตัวในใบ (เช่น ของรอบ 2 หาเจอทีหลัง ยิงปนในใบรอบ 3): key = lineFixKey(ใบ, sku) ใช้ก่อนแก้ทั้งใบ
export const lineFixKey = (doc, sku) => `${doc}#${norm(sku)}`;
export function applyDocFix(lines, fix = {}) {
  return lines.flatMap((l) => {
    const f = fix[lineFixKey(l.doc, l.sku)] || fix[l.doc];
    if (!f) return [l];
    if (f === 'skip') return [];
    const { p, r } = fixParts(f);
    return [{ ...l, platform: p || l.platform, ...(r ? { round: r } : {}) }];
  });
}

// สรุปทีละใบ (ไว้โชว์รายการใบให้เลือกแก้) [{ doc, at, cust, platform, qty, lines }] เรียงตามเวลา
export function docsOf(lines) {
  const m = new Map();
  for (const l of lines) {
    const d = m.get(l.doc) || { doc: l.doc, at: l.at, cust: l.cust || '', platform: l.platform, qty: 0, lines: 0 };
    d.qty += l.qty;
    d.lines += 1;
    m.set(l.doc, d);
  }
  return [...m.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// ส่งของแทน (เปลี่ยนสี/ไซส์ให้ลูกค้า) — ยิงออกเป็น SKU อื่น แต่ให้นับแทน SKU ในใบจัดของ
// subs = [{ n, platform, from, to, qty }] · ย้าย qty ชิ้นของ from ไปนับเป็น to (เฉพาะใบยิงของรอบ n ช่องทางนั้น)
export function applySubs(lines, subs = []) {
  if (!subs.length) return lines;
  const out = lines.map((l) => ({ ...l }));
  for (const s of subs) {
    let left = s.qty;
    for (const l of out) {
      if (!left) break;
      if (norm(l.sku) !== norm(s.from) || !l.qty) continue;
      const take = Math.min(left, l.qty);
      l.qty -= take;
      left -= take;
    }
    const got = s.qty - left;
    if (got) out.push({ doc: '', at: '', platform: s.platform, sku: s.to, name: `ส่งแทนด้วย ${s.from}`, qty: got });
  }
  return out.filter((l) => l.qty > 0);
}

// แถวของตาราง os_round_r02 (supabase/065) → ค่าที่หน้า /round ใช้ { file, at, lines, fix, merge, subs, updated_at }
export const r02FromRow = (row) => (row ? {
  file: row.file, at: row.uploaded_at, lines: row.lines || [], fix: row.fix || {},
  merge: row.merge || {}, subs: row.subs || [], updated_at: row.updated_at,
} : null);

// ย้ายจำนวนชิ้นข้ามรอบ — ของรอบก่อนหาเจอทีหลัง ยิงปนในรอบถัดไปที่ก็มี SKU นี้อยู่แล้ว (ขึ้นเป็น "เกิน" ไม่ใช่ของเกินนอกใบ)
// ย้ายทั้งใบ/ทั้งบรรทัดไม่ได้เพราะส่วนที่เหลือเป็นของรอบนั้นจริง · ทำหลัง assignSns
// moves = [{ kind: 'move', platform, sku, from, to, qty }] (เก็บรวมใน subs ของ os_round_r02)
export function applyMoves(assigned, moves = []) {
  if (!moves.length) return assigned;
  const out = new Map([...assigned].map(([k, v]) => [k, v.map((l) => ({ ...l }))]));
  for (const m of moves) {
    const fromKey = `${m.from}|${m.platform}`;
    const src = out.get(fromKey) || [];
    let left = m.qty;
    for (const l of src) {
      if (!left) break;
      if (norm(l.sku) !== norm(m.sku)) continue;
      const take = Math.min(left, l.qty);
      l.qty -= take;
      left -= take;
    }
    const got = m.qty - left;
    if (!got) continue;
    out.set(fromKey, src.filter((l) => l.qty > 0));
    const toKey = `${m.to}|${m.platform}`;
    out.set(toKey, [...(out.get(toKey) || []), { doc: '', at: '', platform: m.platform, sku: m.sku, name: `ยิงในรอบ ${m.from}`, qty: got }]);
  }
  return out;
}

// ใบยิงทั้งวันแจกลงรอบ (หลังใช้ที่คนแก้ไว้: ย้ายใบ/ย้ายชิ้น) — ใช้ร่วมกัน: หน้า /round และ /scan
export const assignDay = (rounds, sns) =>
  applyMoves(assignSns(rounds, applyDocFix(sns.lines, sns.fix)), (sns.subs || []).filter((x) => x.kind === 'move'));

// เทียบใบจัดของร้าน shop ในรอบ rr กับใบยิง — rr.n === 0 = รวมทั้งวัน (ทุกรอบต่อกัน)
//   rows = [{ sku, qty }] ของร้านนี้ · assigned = assignDay(rounds, sns)
export function checkShop({ rounds, rr, shop, rows, sns, assigned }) {
  const linesOf = (n, p) => (n === 0 ? rounds.flatMap((r) => assigned.get(`${r.n}|${p}`) || []) : assigned.get(`${n}|${p}`) || []);
  const anyTime = ANY_TIME.has(shop.platform);
  const mergedR = !!sns?.merge?.[rr.n];
  const pool = mergedR && !anyTime
    ? new Set(rr.shops.map((x) => x.platform).filter((p) => !ANY_TIME.has(p)))
    : new Set([shop.platform]);
  // ร้านที่ใช้ใบยิงกองเดียวกัน เรียงตามลำดับปริ้น (รอบ → ร้านในรอบเรียงตามเวลาเริ่มปริ้นอยู่แล้ว)
  // ชิ้นที่ยิงแจกให้ร้านที่ปริ้นก่อนก่อน — ยิงไม่ครบ ขาดขึ้นร้านเดียว ไม่ขึ้นซ้ำทุกร้าน (ดู compareSns)
  const seq = (rr.n === 0 ? [rr] : rounds.filter((r) => anyTime || r.n === rr.n))
    .flatMap((r) => r.shops.filter((x) => pool.has(x.platform)).map((x) => ({ r, x })));
  const me = seq.findIndex(({ r, x }) => r.n === rr.n && x.key === shop.key);
  const others = seq.flatMap(({ x }, i) => (i === me ? [] : x.orders.flatMap((o) => (o.os_order_items || [])
    .map((it) => ({ sku: it.sku, qty: Number(it.qty) || 0, after: i > me })))));
  const lines = applySubs(
    [...pool].flatMap((p) => (anyTime ? assigned.get(`*|${p}`) || [] : linesOf(rr.n, p))),
    (sns?.subs || []).filter((x) => !x.kind && (rr.n === 0 || x.n === rr.n) && pool.has(x.platform)),
  );
  const c = compareSns(rows, others, lines);
  if (pool.size < 2 && !(mergedR && !anyTime)) return c;
  // ยิงปนกัน: ของที่ไม่มีในใบจัดของร้านไหนเลยแยกไปแท็บ "ของเกิน" ไม่นับซ้ำในทุกร้าน
  return { ...c, extra: [], bad: c.bad - c.extra.length, snsTotal: c.snsTotal - c.extra.reduce((n, e) => n + e.qty, 0) };
}
