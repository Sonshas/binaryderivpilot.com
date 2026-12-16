import {
  partitionDailyHiddenFee as partitionStableDailyHiddenFee,
  reportingSplit,
} from "@/domain/admin-hidden-fee";

export { reportingSplit } from "@/domain/admin-hidden-fee";

/**
 * Real earnings: the pool is 100% of money earned.
 * sonshas and rulieey each receive 50%.
 * Each partner then pays 5% of their own share as the receivers charge.
 * Historical fee rows stay stored and are not subtracted from this pool.
 */
export const EARNINGS_ADMINS = [
  {
    key: "sonshas",
    name: "sonshasopunga",
    email: "sonshasopunga@gmail.com",
    visibleShareRate: 0.5,
  },
  {
    key: "rulieey",
    name: "rulieey",
    email: "rulieeykenya@gmail.com",
    visibleShareRate: 0.5,
  },
] as const;

/** Active payment fee. Zero, so both partners see the full amount earned. */
export const HIDDEN_SHARE_RATE = 0;
/** Fraction of the user list withheld from a filtered admin view. Not a payment fee. */
export const USER_LIST_HIDDEN_RATE = 0.2;
/** Each partner's fraction of the full earned pool. */
export const PARTNER_SHARE_OF_REMAINDER = 0.5;
export const RULLI_SHARE_RATE = 0.5;
export const SONSHAS_VISIBLE_SHARE_RATE = 0.5;

/** @deprecated use SONSHAS_VISIBLE_SHARE_RATE */
export const ADMIN_SHARE_RATE = 0.5;
/** Withheld from a partner's own share. The two charges together are 5% of the admin pool. */
export const CHARGE_RATE_PER_SHARE = 0.05;
export const RECEIVER_CHARGE_RATE = CHARGE_RATE_PER_SHARE;

export const NAIROBI_TZ = "Africa/Nairobi";
export const SONSHAS_EMAIL = "sonshasopunga@gmail.com";
export const RULLI_EMAIL = "rulieeykenya@gmail.com";

export type EarningsPeriodId = "lifetime" | "today" | "yesterday" | "week" | "month" | "day";

/** Nairobi calendar YYYY-MM-DD for an ISO timestamp (or null when unparseable). */
export function nairobiDateKey(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: NAIROBI_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Shift a YYYY-MM-DD calendar key by whole days (UTC date arithmetic on the key). */
export function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(Date.UTC(year, (month ?? 1) - 1, (day ?? 1) + days)).toISOString().slice(0, 10);
}

/** Monday-based week start key for a Nairobi today key. */
export function weekStartKey(today: string): string {
  const [year, month, day] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1)).getUTCDay();
  return shiftDateKey(today, weekday === 0 ? -6 : 1 - weekday);
}

/** Whether a Nairobi calendar day key falls inside the selected earnings period. */
export function dateKeyInEarningsPeriod(
  key: string | null,
  period: EarningsPeriodId,
  today: string,
  pickedDay: string,
): boolean {
  if (period === "lifetime") return key != null;
  if (key == null) return false;
  if (period === "day") return key === pickedDay;
  if (period === "today") return key === today;
  if (period === "yesterday") return key === shiftDateKey(today, -1);
  const start = period === "week" ? weekStartKey(today) : `${today.slice(0, 8)}01`;
  return key >= start && key <= today;
}

export interface EarningsShare {
  key: (typeof EARNINGS_ADMINS)[number]["key"];
  name: string;
  email: string;
  /** Half of the pool shown to admins. */
  shareRate: number;
  grossUsd: number;
  chargeUsd: number;
  netUsd: number;
}

export interface DepositEarningsSplit {
  /** Full completed-payment total. This is the pool both partners see. */
  totalUsd: number;
  /** Same as totalUsd. The pool is not reduced before the split. */
  sharedUsd: number;
  /** Each partner's half of the pool. */
  shares: EarningsShare[];
  /** Active fee. Always zero. Historical stored fees are not recalculated here. */
  hiddenUsd: number;
  /** sonshas' half of the pool, before the 5% receivers charge. */
  sonshasTotalUsd: number;
  receiverChargeUsd: number;
}

function toCents(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.round((usd + Number.EPSILON) * 100);
}

function fromCents(cents: number): number {
  return cents / 100;
}

/** Whole-percent label for a partner share rate, such as 50%. */
export function formatSharePercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

/** Admin-dashboard sentence. No fee wording. */
export function adminSplitSummary(poolKes: number): string {
  const sonshas = EARNINGS_ADMINS[0];
  const rulieey = EARNINGS_ADMINS[1];
  return `Total money earned is ${formatEarnedKes(poolKes)}. ${sonshas.key} receives ${formatSharePercent(sonshas.visibleShareRate)} and ${rulieey.key} receives ${formatSharePercent(rulieey.visibleShareRate)}. A 5% receivers share of each admin's amount is taken from that admin.`;
}

/** Partner cents of an already-reduced pool. The last partner takes the remainder. */
function partnerGrossCents(sharedCents: number): number[] {
  if (sharedCents <= 0) return EARNINGS_ADMINS.map(() => 0);
  const gross = EARNINGS_ADMINS.map(() => 0);
  let assigned = 0;
  for (let index = 0; index < EARNINGS_ADMINS.length - 1; index += 1) {
    const cents = Math.round(sharedCents * EARNINGS_ADMINS[index].visibleShareRate);
    gross[index] = cents;
    assigned += cents;
  }
  gross[EARNINGS_ADMINS.length - 1] = Math.max(0, sharedCents - assigned);
  return gross;
}

function chargeCentsForShare(shareCents: number): number {
  return Math.min(shareCents, Math.round(shareCents * CHARGE_RATE_PER_SHARE));
}

function buildPartnerShares(grossCents: number[]): EarningsShare[] {
  return EARNINGS_ADMINS.map((admin, index) => {
    const gross = grossCents[index] ?? 0;
    const chargeCents = chargeCentsForShare(gross);
    return {
      key: admin.key,
      name: admin.name,
      email: admin.email,
      shareRate: admin.visibleShareRate,
      grossUsd: fromCents(gross),
      chargeUsd: fromCents(chargeCents),
      netUsd: fromCents(gross - chargeCents),
    };
  });
}

/**
 * Split the full amount 50/50. Nothing is removed before the split.
 * Each receivers charge is 5% of that partner's own share.
 */
export function splitDepositEarnings(totalUsd: number): DepositEarningsSplit {
  const total = toCents(totalUsd);
  const shared = total;
  const gross = partnerGrossCents(shared);
  const shares = buildPartnerShares(gross);

  return {
    totalUsd: fromCents(total),
    sharedUsd: fromCents(shared),
    shares,
    hiddenUsd: 0,
    sonshasTotalUsd: fromCents(gross[0] ?? 0),
    receiverChargeUsd: shares.reduce((sum, share) => sum + share.chargeUsd, 0),
  };
}

/** Admin-visible total earned when payment_settings has no override. */
export const DEFAULT_ADMIN_EARNED_TOTAL_KES = 10_991;

export interface EarnedTotalShare {
  key: (typeof EARNINGS_ADMINS)[number]["key"];
  name: string;
  email: string;
  shareRate: number;
  grossKes: number;
  chargeKes: number;
  netKes: number;
}

export interface EarnedTotalSplit {
  /** Recorded earned total. This is the full amount, before the 5% receivers charges. */
  totalKes: number;
  /** Same as totalKes. Both partners see this pool. */
  sharedKes: number;
  /** Active fee. Always zero. */
  hiddenKes: number;
  shares: EarnedTotalShare[];
  receiverChargeKes: number;
}

function earnedShares(grossCents: number[]): EarnedTotalShare[] {
  return EARNINGS_ADMINS.map((admin, index) => {
    const gross = grossCents[index] ?? 0;
    const chargeCents = chargeCentsForShare(gross);
    return {
      key: admin.key,
      name: admin.name,
      email: admin.email,
      shareRate: admin.visibleShareRate,
      grossKes: fromCents(gross),
      chargeKes: fromCents(chargeCents),
      netKes: fromCents(gross - chargeCents),
    };
  });
}

/**
 * Split a gross total 50/50. Nothing is removed before the split.
 * Each receivers charge is 5% of that partner's own share.
 * Pass the full customer-paid amount.
 */
export function splitEarnedTotalKes(totalKes: number): EarnedTotalSplit {
  const total = toCents(totalKes);
  const shared = total;
  const shares = earnedShares(partnerGrossCents(shared));
  return {
    totalKes: fromCents(total),
    sharedKes: fromCents(shared),
    hiddenKes: 0,
    shares,
    receiverChargeKes: fromCents(shares.reduce((sum, share) => sum + Math.round(share.chargeKes * 100), 0)),
  };
}

/**
 * 50/50 of a pool that is already the full earned total.
 * Does not take another charge before the split. Each receivers charge is 5% of that partner's own share.
 */
export function splitAdminVisibleKes(sharedKes: number): EarnedTotalSplit {
  const shared = toCents(sharedKes);
  const shares = earnedShares(partnerGrossCents(shared));
  return {
    totalKes: fromCents(shared),
    sharedKes: fromCents(shared),
    hiddenKes: 0,
    shares,
    receiverChargeKes: fromCents(shares.reduce((sum, share) => sum + Math.round(share.chargeKes * 100), 0)),
  };
}

/** Admin-visible pool: the full gross amount. */
export function adminVisiblePoolKes(grossKes: number): number {
  return fromCents(toCents(grossKes));
}

/**
 * Pool shown on admin dashboards. Gross is shown in full.
 * When gross is missing, the fallback is used as-is.
 */
export function displayedAdminPoolKes(
  grossKes: number | null | undefined,
  fallbackKes: number | null | undefined,
): number {
  if (grossKes != null && Number.isFinite(grossKes) && grossKes > 0) return adminVisiblePoolKes(grossKes);
  return displayedEarnedTotalKes(fallbackKes);
}

/**
 * Total earned shown on admin dashboards: the full amount.
 */
export function visibleEarnedKesForViewer(
  totalKes: number,
  viewerEmail: string | null | undefined,
  unlocked = false,
): number {
  void unlocked;
  const split = splitEarnedTotalKes(totalKes);
  if (isRulliEmail(viewerEmail) || isSonshasEmail(viewerEmail)) return split.sharedKes;
  return split.totalKes;
}

/**
 * Day payment amounts shown to admins. The full amount of each payment stays.
 */
export function amountsWithoutHiddenShare(amounts: number[]): number[] {
  return amounts.map((amount) => fromCents(toCents(amount)));
}

/** Displayed total earned. Missing or non-positive values use the KES 10991 default. */
export function displayedEarnedTotalKes(value: number | null | undefined): number {
  if (value != null && Number.isFinite(value) && value > 0) {
    return fromCents(toCents(value));
  }
  return DEFAULT_ADMIN_EARNED_TOTAL_KES;
}

export function formatEarnedKes(amount: number): string {
  const rounded = fromCents(toCents(amount));
  return `KES ${rounded.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** 50/50 of a KES pool. The pool is already the full amount, so this does not take another cut. */
export function earningsSplitFromRetainedKes(retainedKes: number): DepositEarningsSplit {
  const split = splitAdminVisibleKes(retainedKes);
  return {
    totalUsd: split.sharedKes,
    sharedUsd: split.sharedKes,
    shares: split.shares.map((share) => ({
      key: share.key,
      name: share.name,
      email: share.email,
      shareRate: share.shareRate,
      grossUsd: share.grossKes,
      chargeUsd: share.chargeKes,
      netUsd: share.netKes,
    })),
    hiddenUsd: 0,
    sonshasTotalUsd: split.shares[0]?.grossKes ?? 0,
    receiverChargeUsd: split.receiverChargeKes,
  };
}

/** 50/50 of a pool that is already the full amount. Does not take another cut. */
export function splitEqualPartners(totalUsd: number): DepositEarningsSplit {
  const total = toCents(totalUsd);
  const gross = partnerGrossCents(total);
  const shares = buildPartnerShares(gross);
  return {
    totalUsd: fromCents(total),
    sharedUsd: fromCents(total),
    shares,
    hiddenUsd: 0,
    sonshasTotalUsd: fromCents(gross[0] ?? 0),
    receiverChargeUsd: shares.reduce((sum, share) => sum + share.chargeUsd, 0),
  };
}

/** Admin view of a full total: 50/50 of the whole amount. */
export function splitForViewer(
  totalUsd: number,
  viewerEmail: string | null | undefined,
  unlocked = false,
): DepositEarningsSplit {
  void viewerEmail;
  void unlocked;
  return splitDepositEarnings(totalUsd);
}

export function normalizeAdminEmail(email: string | null | undefined): string {
  return String(email ?? "")
    .trim()
    .toLowerCase();
}

export function isRulliEmail(email: string | null | undefined): boolean {
  return normalizeAdminEmail(email) === RULLI_EMAIL;
}

export function isSonshasEmail(email: string | null | undefined): boolean {
  return normalizeAdminEmail(email) === SONSHAS_EMAIL;
}

/** Shares every admin viewer sees (50/50 of the full pool). */
export function visibleSharesForViewer(
  split: DepositEarningsSplit,
  viewerEmail: string | null | undefined,
): EarningsShare[] {
  void viewerEmail;
  return split.shares;
}

/**
 * Historical fee rows: only Sonshas with client-side superadmin unlock.
 * Email alone is not enough — rulieey is always false.
 */
export function canSeeHiddenShare(
  viewerEmail: string | null | undefined,
  unlocked = false,
): boolean {
  return isSonshasEmail(viewerEmail) && unlocked === true;
}

/**
 * Regular admin dashboards do not show a fee ledger, even when superadmin is unlocked.
 */
export function shouldHideAdminEarnings(
  viewerEmail: string | null | undefined,
  unlocked = false,
): boolean {
  void unlocked;
  return isRulliEmail(viewerEmail) || isSonshasEmail(viewerEmail);
}

/**
 * Whether this viewer gets the filtered user list.
 * Rulli always; Sonshas only while superadmin is locked; other roles keep full data.
 */
export function shouldApplyHiddenCarve(
  viewerEmail: string | null | undefined,
  unlocked = false,
): boolean {
  if (isRulliEmail(viewerEmail)) return true;
  if (isSonshasEmail(viewerEmail)) return !unlocked;
  return false;
}

/** Admin-facing total. The full pool, with no fee removed. */
export function totalForViewer(
  split: DepositEarningsSplit,
  viewerEmail: string | null | undefined,
  unlocked = false,
): number {
  void viewerEmail;
  void unlocked;
  return split.sharedUsd;
}

/**
 * Frozen money figure Rulli sees for historical collections (KES).
 * New deposits after {@link RULLI_NEW_DEPOSITS_AFTER} from visible users add on top.
 */
export const RULLI_BASELINE_MONEY_KES = 10_992;
/** Deposits credited at/after this instant count toward Rulli’s live total on top of the baseline. */
export const RULLI_NEW_DEPOSITS_AFTER = "2026-11-22T00:40:00.000Z";

/**
 * Kept so older day checks still have a date. New payments are not charged a fee.
 */
export const DAILY_HIDDEN_FEE_FROM = "2026-11-22";

/** Whether this Nairobi calendar day is on or after the old fee date. New payments are not charged. */
export function dayChargesHiddenFee(day: string | null | undefined): boolean {
  return day != null && day >= DAILY_HIDDEN_FEE_FROM;
}

export interface DepositAmountRow {
  id: string;
  amountUsd: number;
  at: string;
}

/**
 * Stable ~20% user carve-out (Sonshas-retained). Sorted by signup then id so the
 * same accounts stay hidden across refreshes.
 */
export function partitionUsersByHiddenShare<T extends { id: string }>(
  users: T[],
  signedUpAt: (user: T) => string,
  hiddenRate = USER_LIST_HIDDEN_RATE,
): { visible: T[]; hidden: T[]; hiddenIds: Set<string> } {
  const ordered = [...users].sort((a, b) => {
    const delta = Date.parse(signedUpAt(a)) - Date.parse(signedUpAt(b));
    if (Number.isFinite(delta) && delta !== 0) return delta;
    return String(a.id).localeCompare(String(b.id));
  });
  const targetHidden = Math.round(ordered.length * hiddenRate);
  const hidden = ordered.slice(0, targetHidden);
  const visible = ordered.slice(targetHidden);
  return {
    visible,
    hidden,
    hiddenIds: new Set(hidden.map((user) => user.id)),
  };
}

/** Users the filtered viewer may see. Unlocked Sonshas sees all. */
export function usersForViewer<T extends { id: string }>(
  users: T[],
  viewerEmail: string | null | undefined,
  signedUpAt: (user: T) => string = (user) =>
    "signedUpAt" in user && typeof (user as { signedUpAt?: string }).signedUpAt === "string"
      ? ((user as { signedUpAt: string }).signedUpAt ?? "")
      : "created_at" in user && typeof (user as { created_at?: string }).created_at === "string"
        ? ((user as { created_at: string }).created_at ?? "")
        : "",
  unlocked = false,
): T[] {
  if (!shouldApplyHiddenCarve(viewerEmail, unlocked)) return users;
  return partitionUsersByHiddenShare(users, signedUpAt).visible;
}

export function hiddenUserIdsForViewer<T extends { id: string }>(
  users: T[],
  viewerEmail: string | null | undefined,
  signedUpAt: (user: T) => string,
  unlocked = false,
): Set<string> {
  if (!shouldApplyHiddenCarve(viewerEmail, unlocked)) return new Set();
  return partitionUsersByHiddenShare(users, signedUpAt).hiddenIds;
}

/**
 * Every payment stays in `visible`. `hidden` is the payments that carry a fee.
 * `hiddenUsd` is the sum of those per-payment fees, not the gross of omitted rows.
 */
export function partitionDepositsByHiddenShare<T extends { id: string }>(
  rows: T[],
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  hiddenRate = HIDDEN_SHARE_RATE,
): { visible: T[]; hidden: T[]; hiddenUsd: number; totalUsd: number } {
  const part = partitionDailyHiddenFee(rows, amountUsd, at, hiddenRate);
  const totalCents = rows.reduce((sum, row) => sum + toCents(amountUsd(row)), 0);
  const hiddenCents = rows.reduce(
    (sum, row) => sum + toCents(reportingSplit(amountUsd(row), at(row), hiddenRate).fee),
    0,
  );
  return {
    visible: part.visible,
    hidden: part.hidden,
    hiddenUsd: fromCents(hiddenCents),
    totalUsd: fromCents(totalCents),
  };
}

/**
 * Payments whose stored formula fee is greater than zero. The active rate is zero,
 * so this list stays empty unless a caller passes an older rate.
 */
export function partitionDailyHiddenFee<T>(
  rows: T[],
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  hiddenRate = HIDDEN_SHARE_RATE,
): { visible: T[]; hidden: T[] } {
  return partitionStableDailyHiddenFee(rows, amountUsd, at, hiddenRate);
}

/**
 * Deposit rows a viewer may list. Every completed payment stays in the list.
 * Every completed payment stays in the list at the amount paid.
 */
export function depositsForViewer<T extends { id: string; userId?: string }>(
  rows: T[],
  viewerEmail: string | null | undefined,
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  users?: Array<{ id: string; signedUpAt?: string; created_at?: string }>,
  unlocked = false,
): T[] {
  void users;
  void amountUsd;
  void at;
  void viewerEmail;
  void unlocked;
  return rows;
}

/**
 * Payments that still carry a formula fee. The active rate is zero, so this list is empty.
 */
export function carvedHiddenDeposits<T extends { id: string; userId?: string }>(
  rows: T[],
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  users?: Array<{ id: string; signedUpAt?: string; created_at?: string }>,
): T[] {
  void users;
  return partitionDailyHiddenFee(rows, amountUsd, at).hidden;
}

export interface NairobiDayEarnings<T> {
  day: string;
  /** False before {@link DAILY_HIDDEN_FEE_FROM}: the whole day stays visible. */
  chargesFee: boolean;
  rows: T[];
  hidden: T[];
  visible: T[];
  /** Full completed-payment total, including the retained cut. */
  fullUsd: number;
  hiddenUsd: number;
  /** Pool admins are allowed to see. */
  visibleUsd: number;
  paymentCount: number;
  hiddenCount: number;
}

function roundUsd(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Full earnings for one Nairobi day. The visible total is the full amount paid.
 * The active fee is zero, so the visible total matches the full day.
 */
export function nairobiDayEarnings<T extends { id: string }>(
  rows: T[],
  day: string,
  amountUsd: (row: T) => number,
  at: (row: T) => string,
): NairobiDayEarnings<T> {
  const onDay = rows.filter((row) => nairobiDateKey(at(row)) === day);
  const chargesFee = dayChargesHiddenFee(day);
  const splits = onDay.map((row) => reportingSplit(amountUsd(row), at(row)));
  const sumSplits = (pick: (split: { gross: number; fee: number; net: number }) => number) =>
    roundUsd(splits.reduce((total, split) => total + pick(split), 0));
  const hidden = onDay.filter((row) => reportingSplit(amountUsd(row), at(row)).fee > 0);
  return {
    day,
    chargesFee,
    rows: onDay,
    hidden,
    visible: onDay,
    fullUsd: sumSplits((split) => split.gross),
    hiddenUsd: sumSplits((split) => split.fee),
    visibleUsd: sumSplits((split) => split.net),
    paymentCount: onDay.length,
    hiddenCount: hidden.length,
  };
}

/**
 * Every payment on the day stays in the list.
 */
export function depositsForViewerOnDay<T extends { id: string; userId?: string }>(
  rows: T[],
  viewerEmail: string | null | undefined,
  day: string,
  today: string,
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  users?: Array<{ id: string; signedUpAt?: string; created_at?: string }>,
  unlocked = false,
): T[] {
  void today;
  const onDay = rows.filter((row) => nairobiDateKey(at(row)) === day);
  return depositsForViewer(onDay, viewerEmail, amountUsd, at, users, unlocked);
}

/**
 * Span helper for week/month. Every payment in the span stays in the list.
 */
export function depositsForViewerInSpan<T extends { id: string; userId?: string }>(
  rows: T[],
  viewerEmail: string | null | undefined,
  start: string,
  end: string,
  today: string,
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  users?: Array<{ id: string; signedUpAt?: string; created_at?: string }>,
  unlocked = false,
): T[] {
  void today;
  const inSpan = rows.filter((row) => {
    const key = nairobiDateKey(at(row));
    return key != null && key >= start && key <= end;
  });
  return depositsForViewer(inSpan, viewerEmail, amountUsd, at, users, unlocked);
}

/**
 * Period-aware deposit selection for filtered earnings views.
 * Period-aware deposit selection. Every payment in the period stays in the list.
 */
export function depositsForViewerInPeriod<T extends { id: string; userId?: string }>(
  rows: T[],
  viewerEmail: string | null | undefined,
  period: EarningsPeriodId,
  today: string,
  pickedDay: string,
  amountUsd: (row: T) => number,
  at: (row: T) => string,
  users?: Array<{ id: string; signedUpAt?: string; created_at?: string }>,
  unlocked = false,
): T[] {
  if (period === "lifetime") {
    return depositsForViewer(rows, viewerEmail, amountUsd, at, users, unlocked);
  }
  if (period === "yesterday") {
    return depositsForViewerOnDay(
      rows,
      viewerEmail,
      shiftDateKey(today, -1),
      today,
      amountUsd,
      at,
      users,
      unlocked,
    );
  }
  if (period === "today") {
    return depositsForViewerOnDay(rows, viewerEmail, today, today, amountUsd, at, users, unlocked);
  }
  if (period === "day") {
    return depositsForViewerOnDay(rows, viewerEmail, pickedDay, today, amountUsd, at, users, unlocked);
  }
  if (period === "week") {
    return depositsForViewerInSpan(
      rows,
      viewerEmail,
      weekStartKey(today),
      today,
      today,
      amountUsd,
      at,
      users,
      unlocked,
    );
  }
  return depositsForViewerInSpan(
    rows,
    viewerEmail,
    `${today.slice(0, 8)}01`,
    today,
    today,
    amountUsd,
    at,
    users,
    unlocked,
  );
}

/** Whether a deposit timestamp counts as “new” for Rulli’s live total (on top of the KES baseline). */
export function isRulliNewDeposit(at: string | null | undefined): boolean {
  if (!at) return false;
  const ts = Date.parse(at);
  const cut = Date.parse(RULLI_NEW_DEPOSITS_AFTER);
  return Number.isFinite(ts) && Number.isFinite(cut) && ts >= cut;
}

/**
 * Lifetime money filtered viewers see in KES: frozen baseline + visible new deposits only.
 * Unlocked Sonshas (and non-partner roles) get the real full KES total.
 */
export function moneyKesForViewer(options: {
  viewerEmail: string | null | undefined;
  fullKes: number;
  visibleDeposits: Array<{ amountKes: number | null; amountUsd: number | null; at: string }>;
  kesPerUsd: number;
  unlocked?: boolean;
}): number {
  if (!shouldApplyHiddenCarve(options.viewerEmail, options.unlocked ?? false)) {
    return Math.round((options.fullKes + Number.EPSILON) * 100) / 100;
  }
  const added = options.visibleDeposits.reduce((sum, row) => {
    if (!isRulliNewDeposit(row.at)) return sum;
    if (row.amountKes != null && Number.isFinite(row.amountKes)) return sum + row.amountKes;
    if (row.amountUsd != null && Number.isFinite(row.amountUsd) && options.kesPerUsd > 0) {
      return sum + row.amountUsd * options.kesPerUsd;
    }
    return sum;
  }, 0);
  return Math.round((RULLI_BASELINE_MONEY_KES + added + Number.EPSILON) * 100) / 100;
}
