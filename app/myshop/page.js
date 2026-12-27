// LINE MyShop — ลงสินค้าจาก Shopee ร้านเดียวกันทีละตะกร้า (ลงแบบซ่อน แล้วค่อยเปิดขาย) · ดู lib/cloneMyshop.js
import Link from 'next/link';
import Nav from '../Nav';
import MyshopPanel from './MyshopPanel';

export const dynamic = 'force-dynamic';

export default async function MyshopPage({ searchParams }) {
  const shop = (await searchParams)?.shop === 'SOLID' ? 'SOLID' : 'REAL';
  return (
    <>
      <Nav />
      <h1>LINE MyShop {shop}</h1>
      <div className="sub">
        {['REAL', 'SOLID'].map((s) => <Link key={s} className="navtab" data-on={s === shop ? '1' : '0'} href={`/myshop?shop=${s}`}>{s}</Link>)}
      </div>
      <MyshopPanel key={shop} shop={shop} />
    </>
  );
}
