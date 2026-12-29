// ออเดอร์ LINE SHOPPING → รูปแบบกลางของเว็บ + ตรวจลายเซ็น webhook — ฟังก์ชันล้วน ไม่ยิงเน็ต
import crypto from 'node:crypto';

// x-myshop-signature = base64(HMAC-SHA256(เนื้อคำขอดิบ, token ของ webhook))
export function validSignature(rawBody, header, token) {
  if (!token || !header) return false;
  const want = Buffer.from(crypto.createHmac('sha256', token).update(rawBody).digest('base64'));
  const got = Buffer.from(String(header).trim());
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// LINE มี 3 สถานะแยกกัน (ออเดอร์ / จ่ายเงิน / จัดส่ง) → สถานะเดียวของเรา (lib/status.js)
export function lineStatus(o) {
  if (o.orderStatus === 'CANCELED' || o.orderStatus === 'EXPIRED') return 'cancelled';
  if (o.orderStatus === 'COMPLETED') return 'done';
  if (o.orderStatus !== 'FINALIZED') return 'unknown';
  if (['SHIPPED_ALL', 'ON_DELIVERY'].includes(o.shipmentStatus)) return 'shipped';
  if (o.paymentStatus !== 'PAID' && o.paymentMethod !== 'COD') return 'unpaid';
  // มีเลขพัสดุแล้วแต่ยังไม่กดส่ง = ของถูกหยิบมาแพ็คแล้ว
  return o.shipmentDetail?.trackingNumber ? 'packed' : 'to_ship';
}

const iso = (v) => {
  if (!v) return null;
  const s = String(v);
  const d = new Date(/(Z|[+-]\d\d:?\d\d)$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function normalizeOrder(o, shop) {
  const items = [];
  for (const p of o.orderItems || []) {
    const key = String(p.variantId || p.productId || p.sku);
    const same = items.find((x) => x.line_id === key);
    if (same) { same.qty += Number(p.quantity) || 0; continue; }
    items.push({
      line_id: key,
      sku: String(p.sku || '').trim(),
      platform_sku_id: p.variantId ? String(p.variantId) : null,
      product_name: p.name || null,
      variant: (p.variants || []).map((a) => a.value).filter(Boolean).join(' / ') || null,
      image_url: p.imageURL || null,
      qty: Number(p.quantity) || 0,
      price: Number(p.discountedPrice) || Number(p.price) || 0,
      raw: p,
    });
  }
  const status = lineStatus(o);
  const updated = iso(o.lastUpdatedAt);
  const ship = o.shipmentDetail || {};
  const sent = ['SHIPPED_ALL', 'ON_DELIVERY'].includes(o.shipmentStatus) || status === 'done';
  const arranged = sent || status === 'packed' || Boolean(ship.trackingNumber);
  // ไม่เก็บที่อยู่/เบอร์/อีเมลผู้ซื้อ — งานของเว็บนี้ไม่ได้ใช้ (PDPA)
  const { shippingAddress, ...raw } = o;
  return {
    order: {
      platform: 'line', shop,
      order_id: String(o.orderNumber),
      status,
      raw_status: [o.orderStatus, o.paymentStatus, o.shipmentStatus].filter(Boolean).join('/') || null,
      buyer: shippingAddress?.recipientName || null,
      total: Number(o.totalPrice) || 0,
      currency: 'THB',
      ship_by: null,
      is_cod: o.paymentMethod === 'COD',
      item_count: items.reduce((s, i) => s + i.qty, 0),
      // โอนเงินได้ช้าสุด 3 วันหลังสั่ง — ใช้เวลาจ่าย ไม่งั้นใบที่สั่งก่อนไฟล์ ST แต่จ่ายหลังไฟล์ไม่มีใครหักของ
      ordered_at: iso(o.paidAt && o.paymentMethod !== 'COD' ? o.paidAt : o.checkoutAt) || updated,
      platform_updated_at: updated,
      paid_at: iso(o.paidAt),
      rts_at: arranged ? updated : null,
      collected_at: null,   // LINE บอกแค่ร้านกดส่ง ไม่บอกว่าขนส่งมารับแล้ว — ยกเลิกหลังกดส่งจึงยังเตือนให้หยิบออก
      cancelled_at: status === 'cancelled' ? updated : null,
      cancel_reason: o.orderStatus === 'EXPIRED' ? 'ไม่จ่ายเงินภายในเวลา' : null,
      cancel_by: null,
      tracking_no: ship.trackingNumber || null,
      carrier: ship.shipmentCompanyNameTh || ship.shipmentCompanyNameEn || ship.name || null,
      is_express: ship.shipmentCompanyId === 13,   // 13 = LINE MAN เมสเซนเจอร์
      raw,
      synced_at: new Date().toISOString(),
    },
    items,
  };
}
