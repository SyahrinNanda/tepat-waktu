import { formatRupiah } from "../plan-rules";
import type { quotePackage } from "../duration-discount";

/** Subtotal, duration discount and package price for the chosen duration (before coupon and admin fee). */
export function PackagePriceSummary({ months, quote }: { months: number; quote: ReturnType<typeof quotePackage> }) {
  return <div className="package-price-summary" aria-live="polite">
    <div><span>Harga {months} bulan</span><span>{formatRupiah(quote.subtotal)}</span></div>
    {quote.durationDiscount > 0 && <div className="is-discount"><span>Diskon durasi {months} bulan ({quote.durationPercent}%)</span><span>− {formatRupiah(quote.durationDiscount)}</span></div>}
    <div className="is-total"><span>Harga paket</span><strong>{formatRupiah(quote.price)}</strong></div>
  </div>;
}
