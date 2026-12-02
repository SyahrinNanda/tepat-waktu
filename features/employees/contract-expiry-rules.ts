// Contract-ending notice steps (no server imports: used by the scheduler, the bell and the tests).

/** Notices are raised when a contract has 14, 7 and 1 day(s) left. */
export const CONTRACT_NOTICE_LEVELS = [14, 7, 1] as const;

/** Whole days from `from` to `to` (ISO dates); negative when `to` is earlier. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The notice step that applies with `daysLeft` days left: the most urgent level reached, or null (too early / already ended). */
export function contractNoticeLevel(daysLeft: number) {
  if (daysLeft < 0) return null;
  const reached = CONTRACT_NOTICE_LEVELS.filter((level) => daysLeft <= level);
  return reached.length ? Math.min(...reached) : null;
}

/** "14 hari lagi", "besok", "hari ini". */
export function contractNoticeWhen(daysLeft: number) {
  return daysLeft <= 0 ? "hari ini" : daysLeft === 1 ? "besok" : `${daysLeft} hari lagi`;
}
