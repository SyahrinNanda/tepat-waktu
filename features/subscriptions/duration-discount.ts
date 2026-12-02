// Package discount by subscription length (e.g. 3 bulan 5%, 6 bulan 10%, 12 bulan 20%).
// Pure rules shared by the invoice creation, the duration pickers and the Super Admin setting.
import { DURATION_OPTIONS } from "./plan-rules";

/** Months → discount percent (whole numbers). */
export type DurationDiscounts = Record<number, number>;

/** platform_settings key holding the table as JSON, e.g. {"1":0,"3":5,"6":10,"8":10,"12":20}. */
export const DURATION_DISCOUNT_SETTING = "durationDiscounts";
/** Used until the Super Admin saves the table. 8 bulan follows the 6-bulan rate. */
export const DEFAULT_DURATION_DISCOUNTS: DurationDiscounts = { 1: 0, 3: 5, 6: 10, 8: 10, 12: 20 };
export const MAX_DURATION_DISCOUNT = 90;

const clampPercent = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isInteger(number) && number >= 0 && number <= MAX_DURATION_DISCOUNT ? number : null;
};

/** Reads the stored JSON; a missing, broken or out-of-range value falls back to the default for that duration. */
export function parseDurationDiscounts(raw: string | null | undefined): DurationDiscounts {
  let stored: Record<string, unknown> = {};
  try { const parsed = raw ? JSON.parse(raw) : {}; if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed; } catch { /* default below */ }
  return Object.fromEntries(DURATION_OPTIONS.map((months) => [months, clampPercent(stored[months]) ?? DEFAULT_DURATION_DISCOUNTS[months] ?? 0]));
}

export const serializeDurationDiscounts = (discounts: DurationDiscounts) =>
  JSON.stringify(Object.fromEntries(DURATION_OPTIONS.map((months) => [months, discounts[months] ?? 0])));

/**
 * Price of a package for a duration. The duration discount applies to catalog plans only (`discountable`):
 * a negotiated Paket Custom and a free plan keep their price. A coupon is computed on `price` afterwards.
 */
export function quotePackage(input: { monthlyPrice: number; months: number; discountable: boolean; discounts: DurationDiscounts }) {
  const subtotal = input.monthlyPrice * input.months;
  const percent = input.discountable && subtotal > 0 ? input.discounts[input.months] ?? 0 : 0;
  const durationDiscount = Math.min(subtotal, Math.round(subtotal * percent / 100));
  return { subtotal, durationPercent: percent, durationDiscount, price: subtotal - durationDiscount };
}

/** "3 Bulan · hemat 5%" for a duration option. */
export const durationOptionLabel = (months: number, percent: number) => `${months} Bulan${percent > 0 ? ` · hemat ${percent}%` : ""}`;

/**
 * Discount lines of an invoice. `discountAmount` is the total discount; `durationDiscount` is the part
 * from the subscription length, the rest is the coupon.
 */
export function invoiceDiscountLines(order: { durationMonths: number; discountAmount: number; durationDiscount: number; durationDiscountPercent: number; couponCode: string | null }) {
  const lines: { label: string; amount: number }[] = [];
  if (order.durationDiscount > 0) lines.push({ label: `Diskon durasi ${order.durationMonths} bulan (${order.durationDiscountPercent}%)`, amount: order.durationDiscount });
  const coupon = order.discountAmount - order.durationDiscount;
  if (order.couponCode || coupon > 0 || !lines.length) lines.push({ label: order.couponCode ? `Diskon kupon ${order.couponCode}` : "Diskon", amount: coupon });
  return lines;
}
