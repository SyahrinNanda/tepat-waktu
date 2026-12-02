// Contract end date rule for the mobile employee API (same rule as the web employee form).
/** Only non-permanent contracts keep an end date; it cannot be before the first working day. */
export function contractEndFor(contractType: string | null | undefined, endDate: string | null | undefined, joinedAt: string) {
  if (!contractType || contractType === "Tetap" || !endDate) return null;
  if (endDate < joinedAt) throw new ContractEndError();
  return endDate;
}
export class ContractEndError extends Error { constructor() { super("Tanggal berakhir kontrak tidak boleh sebelum tanggal mulai kerja."); } }
