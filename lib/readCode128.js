// อ่านบาร์โค้ดแท่ง (Code 128 = เลขพัสดุบนใบปะหน้า) จากภาพเต็มความละเอียด แม้ใบจะเอียง
// ทำไมไม่ใช้ตัวอ่านใน html5-qrcode (zxing) อย่างเดียว:
//   1) ย่อภาพสดเหลือเท่าขนาดจอ (~390px) เส้นบางหายหมด
//   2) กวาดแค่แนวนอน บาร์โค้ดเอียงเกิน ~9° เส้นกวาดไม่ผ่านครบทุกแท่ง
//   3) หาจุดเริ่มได้เฉพาะเมื่อเป็นเส้นดำแรกของแถว — ใบจริงมีกรอบ/ตัวหนังสือซ้ายมือเสมอ
// ที่นี่กวาดเส้นตามมุมต่างๆ เฉลี่ยตามแนวแท่งให้เม็ดรบกวนหาย เร่งความคม แล้วถอดรหัสเองทุกจุดเริ่มที่เป็นไปได้
const PATTERNS = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 ' +
  '122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 ' +
  '322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 ' +
  '112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 ' +
  '331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 ' +
  '411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).trim().split(/\s+/).map((p) => [...p].map(Number));

export const ANGLES = (() => {
  const near = [0];
  for (let a = 4; a <= 44; a += 4) near.push(a, -a);
  return [...near, ...near.map((a) => a + 90)];   // +90 = ถือกล่องตะแคง
})();

const GAP = 24;                        // ระยะห่างระหว่างเส้นกวาด (px)
const STEP = 0.5;                      // เก็บตัวอย่างถี่กว่าพิกเซล ช่วยแยกเส้นบาง
const SHARPEN = [[8, 1]];      // [รัศมีเบลอ (ตัวอย่าง), แรงเร่งคม]
const WINDOW = 40;                     // รัศมีหาค่ากลางมืด-สว่างรอบจุด (ตัวอย่าง)

export function toGray(rgba) {
  const g = new Uint8ClampedArray(rgba.length / 4);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
  return g;
}

// คืนโค้ดที่อ่านได้ในมุมนี้ เส้นละค่า ซ้ำกันได้ — ให้คนเรียกนับว่าตรงกันกี่เส้นก่อนเชื่อ
export function readAtAngle(gray, w, h, deg) {
  const rad = (deg * Math.PI) / 180;
  const dx = Math.cos(rad), dy = Math.sin(rad);
  const len = Math.abs(w * dx) + Math.abs(h * dy);
  const span = Math.abs(w * dy) + Math.abs(h * dx);
  const size = Math.ceil(len / STEP);
  const row = new Float32Array(size), sharp = new Float32Array(size), sum = new Float64Array(size + 1);
  const found = [];
  for (let off = -span / 2 + GAP / 2; off < span / 2; off += GAP) {
    const x0 = w / 2 - (dx * len) / 2 - dy * off, y0 = h / 2 - (dy * len) / 2 + dx * off;
    const n = sample(gray, w, h, x0, y0, dx, dy, row, size);
    if (n < 200) continue;
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + row[i];
    for (const [r, gain] of SHARPEN) {
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - r), b = Math.min(n, i + r + 1);
        sharp[i] = row[i] + gain * (row[i] - (sum[b] - sum[a]) / (b - a));
      }
      const e = edges(sharp, n);
      const text = decodeRow(e) || decodeRow(flip(e, n));
      if (text) { found.push(text); break; }
    }
  }
  return found;
}

// ดึงความสว่างตามเส้น เฉพาะช่วงที่อยู่ในภาพ เฉลี่ย 5 จุดขวางเส้น
function sample(gray, w, h, x0, y0, dx, dy, row, size) {
  let n = 0;
  for (let i = 0; i < size; i++) {
    const cx = x0 + dx * i * STEP, cy = y0 + dy * i * STEP;
    if (cx < 5 || cy < 5 || cx >= w - 6 || cy >= h - 6) { if (n) break; continue; }
    let s = 0;
    for (let k = -4; k <= 4; k += 2) {
      const x = cx - dy * k, y = cy + dx * k, xi = x | 0, yi = y | 0;
      const fx = x - xi, fy = y - yi, p = yi * w + xi;
      s += (gray[p] * (1 - fx) + gray[p + 1] * fx) * (1 - fy) + (gray[p + w] * (1 - fx) + gray[p + w + 1] * fx) * fy;
    }
    row[n++] = s / 5;
  }
  return n;
}

// ตำแหน่งขอบดำ/ขาวแบบละเอียดกว่าตัวอย่าง — เริ่มจากขาวเสมอ ขอบเลขคู่ = เข้าแท่งดำ ขอบเลขคี่ = ออก
function edges(v, n) {
  const B = 8, m = Math.ceil(n / B), lo = new Float32Array(m).fill(1e9), hi = new Float32Array(m).fill(-1e9);
  for (let i = 0; i < n; i++) { const b = (i / B) | 0; if (v[i] < lo[b]) lo[b] = v[i]; if (v[i] > hi[b]) hi[b] = v[i]; }
  const R = Math.ceil(WINDOW / B), out = [];
  let dark = false, prev = 0;
  for (let b = 0; b < m; b++) {
    let l = 1e9, u = -1e9;
    for (let k = Math.max(0, b - R); k <= Math.min(m - 1, b + R); k++) { if (lo[k] < l) l = lo[k]; if (hi[k] > u) u = hi[k]; }
    const t = u - l < 30 ? -1e6 : (l + u) / 2;   // พื้นเรียบ ไม่มีแท่ง = ขาว
    for (let i = b * B; i < Math.min(n, (b + 1) * B); i++) {
      const d = v[i] - t;
      if ((d < 0) !== dark) {
        out.push(i && Math.abs(prev - d) > 0 && Math.abs(prev) < 1e5 ? i - d / (d - prev) : i);
        dark = !dark;
      }
      prev = d;
    }
  }
  return out;
}

// ใบกลับหัว = อ่านแถวเดิมย้อนจากขวามาซ้าย
function flip(e, n) {
  const r = [];
  for (let i = e.length - (e.length % 2) - 1; i >= 0; i--) r.push(n - e[i]);
  return r;
}

// เทียบ 6 ช่วงกับตารางรหัส ใช้ระยะ "ขอบถึงขอบชนิดเดียวกัน" เป็นหลัก เพราะไม่เพี้ยนตามหมึกบวม/ภาพเบลอ
function match(e, i, from, to) {
  const unit = (e[i + 6] - e[i]) / 11;
  if (!(unit > 1)) return -1;
  let best = -1, bestD = 1.2;
  for (let c = from; c <= to; c++) {
    const p = PATTERNS[c];
    let d = 0;
    for (let k = 0; k < 5 && d < bestD; k++) {
      const x = (e[i + k + 2] - e[i + k]) / unit - p[k] - p[k + 1];
      d += x * x;
    }
    for (let k = 0; k < 6 && d < bestD; k++) { const x = (e[i + k + 1] - e[i + k]) / unit - p[k]; d += 0.15 * x * x; }
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

export function decodeRow(e) {
  for (let s = 0; s + 60 < e.length; s += 2) {
    const start = match(e, s, 103, 105);
    if (start < 0) continue;
    const w0 = e[s + 6] - e[s];
    if (s && e[s] - e[s - 1] < w0 * 0.35) continue;         // ต้องมีที่ว่างหน้าบาร์โค้ด
    const codes = [start];
    let i = s + 6, prev = w0;
    while (i + 6 < e.length) {
      const w = e[i + 6] - e[i];
      if (w < prev * 0.8 || w > prev * 1.25) break;
      const c = match(e, i, 0, 106);
      if (c < 0 || (c >= 103 && c <= 105)) break;
      if (c === 106) return finish(codes);
      codes.push(c); i += 6; prev = w;
    }
    // ตัวปิดท้ายอยู่ชิดปลายแถว
    if (i + 6 === e.length && match([...e, e[e.length - 1] + 1], i, 106, 106) === 106) return finish(codes);
  }
  return null;
}

function finish(codes) {
  const check = codes.pop();
  let sum = codes[0];
  for (let i = 1; i < codes.length; i++) sum += i * codes[i];
  if (codes.length < 5 || sum % 103 !== check) return null;
  let set = 'ABC'[codes[0] - 103], shift = false, out = '';
  for (const c of codes.slice(1)) {
    const cur = shift ? (set === 'A' ? 'B' : 'A') : set;
    shift = false;
    if (cur === 'C') {
      if (c < 100) out += String(c).padStart(2, '0');
      else if (c === 100) set = 'B';
      else if (c === 101) set = 'A';
    } else if (c < 96) out += String.fromCharCode(cur === 'A' && c >= 64 ? c - 64 : c + 32);
    else if (c === 98) shift = true;
    else if (c === 99) set = 'C';
    else if (c === 100 && cur === 'A') set = 'B';
    else if (c === 101 && cur === 'B') set = 'A';
  }
  return /^[\x21-\x7e]{8,40}$/.test(out) ? out : null;      // เลขพัสดุ/เลขออเดอร์ไม่สั้นกว่านี้
}
