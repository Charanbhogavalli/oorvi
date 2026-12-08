import type {
  AttendanceRecord,
  AttendanceType,
  FarmExpense,
  Season,
  WorkerPayment,
} from '../types/domain';

export interface MoneyParseResult {
  valid: boolean;
  paise: number | null;
  error?: string;
}

export interface WorkerTotals {
  totalEarnedPaise: number;
  totalPaidPaise: number;
  pendingPaise: number;
}

export interface SeasonDashboardTotals {
  totalLabourWagesEarnedPaise: number;
  totalWorkerPaymentsPaise: number;
  totalPendingWagesPaise: number;
  totalOtherExpensesPaise: number;
  totalRecordedFarmExpensesPaise: number;
  presentTodayCount: number;
  halfDayTodayCount: number;
  absentTodayCount: number;
  todayEarnedWagesPaise: number;
}

export interface PaymentValidationResult {
  valid: boolean;
  remainingPendingPaise: number;
  advanceCreatedPaise: number;
  error?: string;
}

const MAX_SAFE_RUPEES = 100_000_000; // ₹10 crore upper guard per single entry

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(`${label} must be a safe integer (received: ${value})`);
  }
}

/**
 * Strictly parses a rupee amount (string or number) into integer paise
 * without floating-point arithmetic.
 * Rejects empty strings, negative/zero values (unless allowZero=true),
 * non-numeric strings, and >2 decimal places.
 */
export function parseRupeesToPaise(
  input: string | number,
  options: { allowZero?: boolean } = {}
): MoneyParseResult {
  const allowZero = options.allowZero ?? false;

  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      return { valid: false, paise: null, error: 'Enter a valid numeric amount.' };
    }
    if (input < 0 || (!allowZero && input === 0)) {
      return {
        valid: false,
        paise: null,
        error: allowZero ? 'Amount cannot be negative.' : 'Amount must be greater than ₹0.',
      };
    }
    // Convert safely via string representation to check decimal precision
    return parseRupeesToPaise(String(input), options);
  }

  const trimmed = input.trim().replace(/,/g, '');
  if (!trimmed) {
    return { valid: false, paise: null, error: 'Amount is required.' };
  }

  if (trimmed.startsWith('-')) {
    return { valid: false, paise: null, error: 'Amount cannot be negative.' };
  }

  // Strictly digits with optional single decimal point and at most 2 decimal places
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    return { valid: false, paise: null, error: 'Enter a valid amount (digits and up to 2 decimals).' };
  }

  const wholePartStr = match[1];
  const fracPartStr = match[2] ?? '';

  if (fracPartStr.length > 2) {
    return {
      valid: false,
      paise: null,
      error: 'Amount cannot have more than 2 decimal places (paise).',
    };
  }

  const wholeRupees = Number(wholePartStr);
  if (!Number.isSafeInteger(wholeRupees) || wholeRupees > MAX_SAFE_RUPEES) {
    return { valid: false, paise: null, error: 'Amount exceeds maximum allowed limit.' };
  }

  const paddedFrac = fracPartStr.padEnd(2, '0');
  const fracPaise = Number(paddedFrac);
  const paise = wholeRupees * 100 + fracPaise;

  if (!Number.isSafeInteger(paise)) {
    return { valid: false, paise: null, error: 'Amount is out of range.' };
  }

  if (!allowZero && paise === 0) {
    return { valid: false, paise: null, error: 'Amount must be greater than ₹0.' };
  }

  return { valid: true, paise };
}

/**
 * Strict conversion helper returning integer paise or throwing on invalid input.
 */
export function rupeesToPaise(input: string | number, options?: { allowZero?: boolean }): number {
  const res = parseRupeesToPaise(input, options);
  if (!res.valid || res.paise === null) {
    throw new Error(res.error ?? 'Invalid monetary amount.');
  }
  return res.paise;
}

/**
 * Converts integer paise to numeric rupees (for form input initialization only; never for math).
 */
export function paiseToRupees(paise: number): number {
  assertSafeInteger(paise, 'paise');
  return paise / 100;
}

/**
 * Formats integer paise to a rupee input string without floating-point drift.
 * E.g. 50000 -> "500", 25050 -> "250.50"
 */
export function paiseToInputString(paise: number): string {
  assertSafeInteger(paise, 'paise');
  const sign = paise < 0 ? '-' : '';
  const abs = Math.abs(paise);
  const whole = Math.floor(abs / 100);
  const rem = abs % 100;
  if (rem === 0) {
    return `${sign}${whole}`;
  }
  return `${sign}${whole}.${String(rem).padStart(2, '0')}`;
}

/**
 * Formats integer paise in Indian numbering system without floating-point math.
 * Examples:
 * - 50000 -> "₹500"
 * - 150000 -> "₹1,500"
 * - 10000000 -> "₹1,00,000"
 * - 25050 -> "₹250.50"
 */
export function formatINR(paise: number): string {
  assertSafeInteger(paise, 'paise');
  const isNegative = paise < 0;
  const abs = Math.abs(paise);
  const wholeRupees = Math.floor(abs / 100);
  const remPaise = abs % 100;

  const formattedWhole = wholeRupees.toLocaleString('en-IN');
  const prefix = isNegative ? '-₹' : '₹';

  if (remPaise === 0) {
    return `${prefix}${formattedWhole}`;
  }

  return `${prefix}${formattedWhole}.${String(remPaise).padStart(2, '0')}`;
}

/**
 * Calculates daily earned wage in integer paise using half-up rounding for half-days.
 * - full: wageRatePaise
 * - half: Math.floor((wageRatePaise + 1) / 2) (half-up to nearest paise)
 * - absent: 0
 */
export function calculateAttendanceWage(
  wageRatePaise: number,
  attendanceType: AttendanceType
): number {
  assertSafeInteger(wageRatePaise, 'wageRatePaise');
  if (wageRatePaise <= 0) {
    throw new Error('Daily wage rate must be greater than 0 paise.');
  }

  switch (attendanceType) {
    case 'full':
      return wageRatePaise;
    case 'half':
      return Math.floor((wageRatePaise + 1) / 2);
    case 'absent':
      return 0;
    default: {
      const exhaustiveCheck: never = attendanceType;
      throw new Error(`Unsupported attendance type: ${String(exhaustiveCheck)}`);
    }
  }
}

/**
 * Computes pending wages in integer paise: totalEarnedPaise - totalPaidPaise.
 * Positive = owed to worker; negative = advance paid to worker.
 */
export function calculatePendingWages(
  totalEarnedPaise: number,
  totalPaidPaise: number
): number {
  assertSafeInteger(totalEarnedPaise, 'totalEarnedPaise');
  assertSafeInteger(totalPaidPaise, 'totalPaidPaise');
  return totalEarnedPaise - totalPaidPaise;
}

/**
 * Validates a worker payment amount against current pending wages.
 * Advances (payments exceeding current pending wages or when pending <= 0) are supported;
 * negative pendingPaise represents an advance owed by the worker that offsets future wages.
 */
export function validatePaymentAgainstPending(
  amountPaise: number,
  pendingPaise: number
): PaymentValidationResult {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return {
      valid: false,
      remainingPendingPaise: pendingPaise,
      advanceCreatedPaise: 0,
      error: 'Payment amount must be greater than ₹0.',
    };
  }
  if (!Number.isSafeInteger(pendingPaise)) {
    return {
      valid: false,
      remainingPendingPaise: pendingPaise,
      advanceCreatedPaise: 0,
      error: 'Pending balance is invalid.',
    };
  }
  const remainingPendingPaise = pendingPaise - amountPaise;
  const advanceCreatedPaise =
    remainingPendingPaise < 0
      ? Math.min(amountPaise, Math.abs(remainingPendingPaise))
      : 0;
  return {
    valid: true,
    remainingPendingPaise,
    advanceCreatedPaise,
  };
}

/**
 * Calculates individual worker totals strictly isolated to (ownerId, workerId, seasonId).
 */
export function calculateWorkerTotals(params: {
  ownerId: string;
  workerId: string;
  seasonId: string;
  attendanceRecords: readonly AttendanceRecord[];
  payments: readonly WorkerPayment[];
}): WorkerTotals {
  const { ownerId, workerId, seasonId, attendanceRecords, payments } = params;

  let totalEarnedPaise = 0;
  for (const record of attendanceRecords) {
    if (
      record.ownerId === ownerId &&
      record.workerId === workerId &&
      record.seasonId === seasonId
    ) {
      assertSafeInteger(record.earnedWagePaise, 'earnedWagePaise');
      totalEarnedPaise += record.earnedWagePaise;
    }
  }

  let totalPaidPaise = 0;
  for (const payment of payments) {
    if (
      payment.ownerId === ownerId &&
      payment.workerId === workerId &&
      payment.seasonId === seasonId
    ) {
      assertSafeInteger(payment.amountPaise, 'amountPaise');
      totalPaidPaise += payment.amountPaise;
    }
  }

  return {
    totalEarnedPaise,
    totalPaidPaise,
    pendingPaise: calculatePendingWages(totalEarnedPaise, totalPaidPaise),
  };
}

/**
 * Single-pass O(A + P) aggregation of all workers' totals for a season.
 * Produces exact same values as calling calculateWorkerTotals per worker.
 */
export function calculateAllWorkerTotals(params: {
  ownerId: string;
  seasonId: string;
  attendanceRecords: readonly AttendanceRecord[];
  payments: readonly WorkerPayment[];
}): Map<string, WorkerTotals> {
  const { ownerId, seasonId, attendanceRecords, payments } = params;
  const earnedByWorker = new Map<string, number>();
  const paidByWorker = new Map<string, number>();

  for (const record of attendanceRecords) {
    if (record.ownerId === ownerId && record.seasonId === seasonId) {
      assertSafeInteger(record.earnedWagePaise, 'earnedWagePaise');
      earnedByWorker.set(
        record.workerId,
        (earnedByWorker.get(record.workerId) ?? 0) + record.earnedWagePaise
      );
    }
  }

  for (const payment of payments) {
    if (payment.ownerId === ownerId && payment.seasonId === seasonId) {
      assertSafeInteger(payment.amountPaise, 'amountPaise');
      paidByWorker.set(
        payment.workerId,
        (paidByWorker.get(payment.workerId) ?? 0) + payment.amountPaise
      );
    }
  }

  const result = new Map<string, WorkerTotals>();
  const allWorkerIds = new Set<string>([
    ...earnedByWorker.keys(),
    ...paidByWorker.keys(),
  ]);

  for (const workerId of allWorkerIds) {
    const totalEarnedPaise = earnedByWorker.get(workerId) ?? 0;
    const totalPaidPaise = paidByWorker.get(workerId) ?? 0;
    result.set(workerId, {
      totalEarnedPaise,
      totalPaidPaise,
      pendingPaise: calculatePendingWages(totalEarnedPaise, totalPaidPaise),
    });
  }

  return result;
}

/**
 * Calculates all season-isolated dashboard totals and today's attendance summary.
 * CRITICAL: Total recorded farm expenses = totalLabourWagesEarned + totalOtherExpenses.
 * Worker payments are NEVER added again to labour expenses.
 */
export function calculateSeasonTotals(params: {
  ownerId: string;
  seasonId: string;
  attendanceRecords: readonly AttendanceRecord[];
  payments: readonly WorkerPayment[];
  expenses: readonly FarmExpense[];
  todayDate: string;
}): SeasonDashboardTotals {
  const { ownerId, seasonId, attendanceRecords, payments, expenses, todayDate } = params;

  let totalLabourWagesEarnedPaise = 0;
  let presentTodayCount = 0;
  let halfDayTodayCount = 0;
  let absentTodayCount = 0;
  let todayEarnedWagesPaise = 0;

  for (const record of attendanceRecords) {
    if (record.ownerId !== ownerId || record.seasonId !== seasonId) {
      continue;
    }
    assertSafeInteger(record.earnedWagePaise, 'earnedWagePaise');
    totalLabourWagesEarnedPaise += record.earnedWagePaise;

    if (record.workDate === todayDate) {
      todayEarnedWagesPaise += record.earnedWagePaise;
      if (record.attendanceType === 'full') presentTodayCount++;
      else if (record.attendanceType === 'half') halfDayTodayCount++;
      else if (record.attendanceType === 'absent') absentTodayCount++;
    }
  }

  let totalWorkerPaymentsPaise = 0;
  for (const payment of payments) {
    if (payment.ownerId !== ownerId || payment.seasonId !== seasonId) {
      continue;
    }
    assertSafeInteger(payment.amountPaise, 'amountPaise');
    totalWorkerPaymentsPaise += payment.amountPaise;
  }

  let totalOtherExpensesPaise = 0;
  for (const expense of expenses) {
    if (expense.ownerId !== ownerId || expense.seasonId !== seasonId) {
      continue;
    }
    assertSafeInteger(expense.amountPaise, 'amountPaise');
    totalOtherExpensesPaise += expense.amountPaise;
  }

  const totalPendingWagesPaise = calculatePendingWages(
    totalLabourWagesEarnedPaise,
    totalWorkerPaymentsPaise
  );

  // IMPORTANT: Labour expense is based on wages earned, NOT wages paid.
  const totalRecordedFarmExpensesPaise =
    totalLabourWagesEarnedPaise + totalOtherExpensesPaise;

  return {
    totalLabourWagesEarnedPaise,
    totalWorkerPaymentsPaise,
    totalPendingWagesPaise,
    totalOtherExpensesPaise,
    totalRecordedFarmExpensesPaise,
    presentTodayCount,
    halfDayTodayCount,
    absentTodayCount,
    todayEarnedWagesPaise,
  };
}

/**
 * Deterministic IDs for database uniqueness & atomic ledger locking.
 */
export function buildAttendanceDocId(
  seasonId: string,
  workerId: string,
  workDate: string
): string {
  return `${seasonId}_${workerId}_${workDate}`;
}

export function buildWorkerLedgerDocId(seasonId: string, workerId: string): string {
  return `${seasonId}_${workerId}`;
}

/**
 * Checks whether a YYYY-MM-DD date falls within the allowed range of a season.
 */
export function validateDateWithinSeason(
  dateStr: string,
  season: Pick<Season, 'startDate' | 'endDate' | 'status'>
): { valid: boolean; error?: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { valid: false, error: 'Invalid date format. Expected YYYY-MM-DD.' };
  }
  if (season.status === 'closed') {
    return { valid: false, error: 'This season is closed and cannot be modified.' };
  }
  if (dateStr < season.startDate) {
    return {
      valid: false,
      error: `Date (${dateStr}) cannot be before the season start date (${season.startDate}).`,
    };
  }
  if (season.endDate && dateStr > season.endDate) {
    return {
      valid: false,
      error: `Date (${dateStr}) cannot be after the season end date (${season.endDate}).`,
    };
  }
  return { valid: true };
}

/**
 * Returns local calendar date in YYYY-MM-DD format.
 */
export function getLocalTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Formats YYYY-MM-DD to readable Indian date like "08 Dec 2026".
 */
export function formatDisplayDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dt = new Date(year, month, day);
  return dt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
