/**
 * Pure tests for the package discount by subscription length (no database).
 * Run: npx tsx scripts/test-duration-discount.ts
 */
import { DEFAULT_DURATION_DISCOUNTS, durationOptionLabel, invoiceDiscountLines, parseDurationDiscounts, quotePackage, serializeDurationDiscounts } from "@/features/subscriptions/duration-discount";

let passed = 0, failed = 0;
function check(ok: boolean, name: string, detail = "") {
  if (ok) passed++; else failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail && !ok ? `  -- ${detail}` : ""}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Defaults: 3 = 5%, 6 = 10%, 12 = 20% (as requested); 1 = 0%; 8 follows the 6-month rate.
check(same(parseDurationDiscounts(null), { 1: 0, 3: 5, 6: 10, 8: 10, 12: 20 }), "Default 1/3/6/8/12 = 0/5/10/10/20%");
check(same(parseDurationDiscounts("bukan json"), DEFAULT_DURATION_DISCOUNTS), "JSON rusak → default");
check(same(parseDurationDiscounts('{"3":7,"6":"12","12":95,"8":-1,"1":2.5}'), { 1: 0, 3: 7, 6: 12, 8: 10, 12: 20 }), "Nilai custom dipakai; di luar 0–90 / pecahan → default durasi itu");
check(same(parseDurationDiscounts(serializeDurationDiscounts({ 1: 0, 3: 0, 6: 15, 8: 15, 12: 25 })), { 1: 0, 3: 0, 6: 15, 8: 15, 12: 25 }), "Simpan lalu baca kembali sama");

const discounts = parseDurationDiscounts(null);
// Plan Rp 450.000/bulan.
let quote = quotePackage({ monthlyPrice: 450_000, months: 3, discountable: true, discounts });
check(quote.subtotal === 1_350_000 && quote.durationPercent === 5 && quote.durationDiscount === 67_500 && quote.price === 1_282_500, "3 bulan: 1.350.000 − 5% = 1.282.500", JSON.stringify(quote));
quote = quotePackage({ monthlyPrice: 450_000, months: 6, discountable: true, discounts });
check(quote.durationDiscount === 270_000 && quote.price === 2_430_000, "6 bulan: 2.700.000 − 10% = 2.430.000", JSON.stringify(quote));
quote = quotePackage({ monthlyPrice: 450_000, months: 12, discountable: true, discounts });
check(quote.durationDiscount === 1_080_000 && quote.price === 4_320_000, "12 bulan: 5.400.000 − 20% = 4.320.000", JSON.stringify(quote));
quote = quotePackage({ monthlyPrice: 450_000, months: 1, discountable: true, discounts });
check(quote.durationDiscount === 0 && quote.price === 450_000, "1 bulan tanpa diskon");
quote = quotePackage({ monthlyPrice: 33_333, months: 3, discountable: true, discounts });
check(quote.durationDiscount === 5_000 && quote.price === 94_999, "Pembulatan ke rupiah terdekat", JSON.stringify(quote));
quote = quotePackage({ monthlyPrice: 2_000_000, months: 12, discountable: false, discounts });
check(quote.durationPercent === 0 && quote.price === 24_000_000, "Paket Custom (negosiasi) tidak dapat diskon durasi");
quote = quotePackage({ monthlyPrice: 0, months: 12, discountable: true, discounts });
check(quote.durationPercent === 0 && quote.price === 0, "Paket gratis tetap 0 tanpa persen");

check(durationOptionLabel(12, 20) === "12 Bulan · hemat 20%" && durationOptionLabel(1, 0) === "1 Bulan", "Label pilihan durasi");

// Invoice lines: duration + coupon, coupon only (old invoices), nothing.
let lines = invoiceDiscountLines({ durationMonths: 12, discountAmount: 1_080_000 + 100_000, durationDiscount: 1_080_000, durationDiscountPercent: 20, couponCode: "HEMAT" });
check(same(lines, [{ label: "Diskon durasi 12 bulan (20%)", amount: 1_080_000 }, { label: "Diskon kupon HEMAT", amount: 100_000 }]), "Invoice: diskon durasi + kupon terpisah", JSON.stringify(lines));
lines = invoiceDiscountLines({ durationMonths: 6, discountAmount: 270_000, durationDiscount: 270_000, durationDiscountPercent: 10, couponCode: null });
check(same(lines, [{ label: "Diskon durasi 6 bulan (10%)", amount: 270_000 }]), "Invoice: hanya diskon durasi", JSON.stringify(lines));
lines = invoiceDiscountLines({ durationMonths: 1, discountAmount: 50_000, durationDiscount: 0, durationDiscountPercent: 0, couponCode: "LAMA" });
check(same(lines, [{ label: "Diskon kupon LAMA", amount: 50_000 }]), "Invoice lama (sebelum fitur): kupon saja");
lines = invoiceDiscountLines({ durationMonths: 1, discountAmount: 0, durationDiscount: 0, durationDiscountPercent: 0, couponCode: null });
check(same(lines, [{ label: "Diskon", amount: 0 }]), "Invoice tanpa diskon: baris Diskon Rp0 seperti sebelumnya");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
