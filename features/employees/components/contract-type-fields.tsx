"use client";

import { useState } from "react";
import { CONTRACT_TYPES } from "@/features/employees/contracts";

/**
 * "Tipe Kontrak" plus, for every type except Tetap, the optional "Tanggal Berakhir Kontrak".
 * The contract-ending notices (H-14, H-7, H-1) are based on that date.
 */
export function ContractTypeFields({ required = false, defaultType = "", defaultEndDate = "" }: { required?: boolean; defaultType?: string; defaultEndDate?: string }) {
  const [type, setType] = useState(defaultType);
  const temporary = Boolean(type) && type !== "Tetap";
  const known = (CONTRACT_TYPES as readonly string[]).includes(defaultType);
  return <>
    <label className="employee-field"><span>Tipe Kontrak{required && <b className="employee-required" aria-hidden="true"> *</b>}</span>
      <select name="contractType" value={type} required={required} onChange={(event) => setType(event.target.value)}>
        <option value="" disabled={required}>Pilih tipe kontrak</option>
        {!known && defaultType && <option value={defaultType}>{defaultType}</option>}
        {CONTRACT_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
      </select>
    </label>
    {temporary && <label className="employee-field"><span>Tanggal Berakhir Kontrak (Opsional)</span>
      <input name="contractEndDate" type="date" defaultValue={defaultEndDate}/>
      <small className="employee-field-hint">Admin dan karyawan mendapat notifikasi 14, 7, dan 1 hari sebelum kontrak berakhir.</small>
    </label>}
  </>;
}
