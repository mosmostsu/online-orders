// คลังที่ควรลงแพลตฟอร์ม: ST − ออเดอร์ทุกร้านที่สั่งหลังไฟล์ ST และกินของแล้ว (ติดลบ = 0)
// ใช้ร่วมกัน: /api/mvp/stock (ส่วนขยาย Chrome) และ /api/sync/thaimart-stock — ที่มาของสูตรดูหัวไฟล์ app/api/mvp/stock/route.js

// ใบนี้กินของในคลังไหม
const consumes = (o) => o.status !== 'unpaid' && !(o.status === 'cancelled' && o.raw_status !== 'IN_CANCEL');

// ออเดอร์ทุกร้านที่สั่งหลัง since และกินของ รวมเป็นจำนวนต่อ SKU (ไม่สนตัวพิมพ์เล็กใหญ่)
async function toShipBySku(sb, since) {
  const out = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('os_orders')
      .select('order_id, status, raw_status, os_order_items(sku, qty)')
      .gt('ordered_at', since)
      .order('id')
      .range(from, from + 999);
    if (error) throw new Error('อ่านออเดอร์ไม่สำเร็จ: ' + error.message);
    for (const o of data || []) {
      if (!consumes(o)) continue;
      for (const it of o.os_order_items || []) {
        const k = String(it.sku || '').trim().toLowerCase();
        if (k) out.set(k, (out.get(k) || 0) + (Number(it.qty) || 0));
      }
    }
    if (!data || data.length < 1000) break;
  }
  return out;
}

// → { qty: { sku: จำนวน | null (ไม่มีใน ST) }, stFileAt, inSt, lowered }
export async function stockWant(sb, skus) {
  const st = new Map();
  // ทีละ 6 ก้อนพร้อมกัน — LINE มี ~15,000 SKU อ่านทีละก้อนกินเวลาหมดก่อนได้ตั้งคลัง
  for (let i = 0; i < skus.length; i += 1800) {
    const got = await Promise.all([0, 1, 2, 3, 4, 5].map((k) => skus.slice(i + k * 300, i + (k + 1) * 300)).filter((c) => c.length)
      .map((c) => sb.from('os_st').select('sku, qty').in('sku', c)));
    for (const { data, error } of got) {
      if (error) throw new Error('อ่าน ST ไม่สำเร็จ: ' + error.message);
      for (const r of data || []) st.set(r.sku, Number(r.qty) || 0);
    }
  }
  // เวลาไฟล์ ST (ก่อน Colab ส่งขึ้นไม่กี่นาที) — ใช้ตัวที่เก่ากว่าเผื่อไว้ ออเดอร์ช่วงรอยต่อหักซ้ำได้นิดหน่อยดีกว่าขายเกิน
  const { data: meta } = await sb.from('os_st_meta').select('file_modified, synced_at').eq('id', 1).maybeSingle();
  if (!meta?.file_modified) throw new Error('ไม่รู้เวลาของไฟล์ ST (os_st_meta ว่าง)');
  const toship = await toShipBySku(sb, meta.file_modified);

  const qty = {};
  let inSt = 0, lowered = 0;
  for (const s of skus) {
    if (!st.has(s)) { qty[s] = null; continue; }
    inSt++;
    const ship = toship.get(s.toLowerCase()) || 0;
    if (ship) lowered++;
    qty[s] = Math.max(0, Math.floor(st.get(s)) - ship);
  }
  return { qty, stFileAt: meta.file_modified, inSt, lowered };
}
