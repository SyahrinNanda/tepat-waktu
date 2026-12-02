"use client";

import { useActionState, useState } from "react";
import { AlertTriangle, CheckCircle2, Percent } from "lucide-react";
import { saveDurationDiscountsAction, type DurationDiscountState } from "@/app/superadmin/paket/actions";
import { DURATION_OPTIONS, formatRupiah } from "../plan-rules";
import { MAX_DURATION_DISCOUNT, quotePackage, type DurationDiscounts } from "../duration-discount";

const idle: DurationDiscountState = { status: "idle", message: "" };

/** Super Admin: discount percent per subscription length, with a price example for one plan. */
export function DurationDiscountForm({ initial, examplePlan }: { initial: DurationDiscounts; examplePlan: { name: string; monthlyPrice: number } | null }) {
  const [state, action, pending] = useActionState(saveDurationDiscountsAction, idle);
  const [values, setValues] = useState<Record<number, string>>(() => Object.fromEntries(DURATION_OPTIONS.map((months) => [months, String(initial[months] ?? 0)])));
  const percent = (months: number) => { const value = Number(values[months]); return Number.isInteger(value) && value >= 0 && value <= MAX_DURATION_DISCOUNT ? value : 0; };

  return <section className="module-card duration-discount-card" id="diskon-durasi">
    <div className="card-head"><div>
      <h2 className="card-title"><Percent size={18} /> Diskon Durasi Langganan</h2>
      <p className="card-subtitle">Potongan harga paket otomatis sesuai lama langganan yang dipilih. Berlaku untuk paket katalog (bukan Paket Custom) pada invoice baru; kupon dihitung setelah diskon ini, biaya admin pembayaran setelahnya.</p>
    </div></div>
    <form action={action}>
      <div className="duration-discount-grid">
        {DURATION_OPTIONS.map((months) => {
          const example = examplePlan ? quotePackage({ monthlyPrice: examplePlan.monthlyPrice, months, discountable: true, discounts: { [months]: percent(months) } }) : null;
          return <label className="duration-discount-item" key={months}>
            <span className="duration-discount-months">{months} Bulan</span>
            <span className="duration-discount-input"><input className="input" type="number" name={`discount_${months}`} min={0} max={MAX_DURATION_DISCOUNT} step={1} required inputMode="numeric"
              value={values[months]} onChange={(event) => setValues({ ...values, [months]: event.target.value })} aria-label={`Diskon ${months} bulan (%)`} /><b>%</b></span>
            {example && <small>{example.durationDiscount > 0 ? <>{formatRupiah(example.subtotal)} → <strong>{formatRupiah(example.price)}</strong></> : <>{formatRupiah(example.subtotal)} · tanpa diskon</>}</small>}
          </label>;
        })}
      </div>
      <div className="duration-discount-footer">
        <span>{examplePlan ? <>Contoh harga: Paket {examplePlan.name} ({formatRupiah(examplePlan.monthlyPrice)}/bulan). </> : null}Isi 0 bila durasi tersebut tanpa diskon (maksimal {MAX_DURATION_DISCOUNT}%).</span>
        <button className="btn btn-primary" disabled={pending}>{pending ? "Menyimpan..." : "Simpan Diskon"}</button>
      </div>
      {state.status !== "idle" && <div className={`duration-discount-message ${state.status}`} role={state.status === "error" ? "alert" : "status"}>
        {state.status === "error" ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}<span>{state.message}</span>
      </div>}
    </form>
  </section>;
}
