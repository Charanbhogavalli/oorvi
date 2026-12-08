import { describe, expect, it } from 'vitest';
import {
  buildAttendanceDocId,
  calculateAttendanceWage,
  calculatePendingWages,
  calculateSeasonTotals,
  calculateWorkerTotals,
  formatINR,
  parseRupeesToPaise,
  rupeesToPaise,
  validateDateWithinSeason,
  validatePaymentAgainstPending,
} from './calculations';
import type { AttendanceRecord, FarmExpense, WorkerPayment } from '../types/domain';

const OWNER = 'farmer_1';
const SEASON_A = 'season_kharif_2026';
const SEASON_B = 'season_rabi_2026';

describe('OORVI Central Financial Calculation Engine (Mandatory 18 Test Cases)', () => {
  it('Test 1 — Full day: ₹500 wage -> ₹500 earned (50000 paise)', () => {
    const wagePaise = rupeesToPaise(500);
    const earned = calculateAttendanceWage(wagePaise, 'full');
    expect(earned).toBe(50000);
    expect(formatINR(earned)).toBe('₹500');
  });

  it('Test 2 — Half day: ₹500 wage -> ₹250 earned (25000 paise)', () => {
    const wagePaise = rupeesToPaise(500);
    const earned = calculateAttendanceWage(wagePaise, 'half');
    expect(earned).toBe(25000);
    expect(formatINR(earned)).toBe('₹250');
  });

  it('Test 3 — Half day with odd rupee amount: ₹501 wage -> ₹250.50 earned (25050 paise)', () => {
    const wagePaise = rupeesToPaise(501);
    const earned = calculateAttendanceWage(wagePaise, 'half');
    expect(earned).toBe(25050);
    expect(formatINR(earned)).toBe('₹250.50');
  });

  it('Test 4 — Absent: ₹500 wage -> ₹0 earned (0 paise)', () => {
    const wagePaise = rupeesToPaise(500);
    const earned = calculateAttendanceWage(wagePaise, 'absent');
    expect(earned).toBe(0);
    expect(formatINR(earned)).toBe('₹0');
  });

  it('Test 5 — Multiple workers daily total: Ravi ₹500 full + Raju ₹400 half + Kumar ₹600 absent = ₹700', () => {
    const raviEarned = calculateAttendanceWage(rupeesToPaise(500), 'full');
    const rajuEarned = calculateAttendanceWage(rupeesToPaise(400), 'half');
    const kumarEarned = calculateAttendanceWage(rupeesToPaise(600), 'absent');
    const totalDailyPaise = raviEarned + rajuEarned + kumarEarned;
    expect(totalDailyPaise).toBe(70000);
    expect(formatINR(totalDailyPaise)).toBe('₹700');
  });

  it('Test 6 — Worker payment: Earned ₹8,000, Paid ₹5,000, New ₹2,000 -> Paid ₹7,000, Pending ₹1,000', () => {
    const totalEarned = rupeesToPaise(8000);
    const prevPaid = rupeesToPaise(5000);
    const prevPending = calculatePendingWages(totalEarned, prevPaid);
    expect(prevPending).toBe(300000);

    const newPayment = rupeesToPaise(2000);
    const check = validatePaymentAgainstPending(newPayment, prevPending);
    expect(check.valid).toBe(true);
    expect(prevPaid + newPayment).toBe(700000);
    expect(check.remainingPendingPaise).toBe(100000);
    expect(formatINR(prevPaid + newPayment)).toBe('₹7,000');
    expect(formatINR(check.remainingPendingPaise)).toBe('₹1,000');
  });

  it('Test 7 — Full payment: Earned ₹5,000, Paid ₹0, New ₹5,000 -> Pending ₹0', () => {
    const totalEarned = rupeesToPaise(5000);
    const prevPaid = 0;
    const prevPending = calculatePendingWages(totalEarned, prevPaid);
    const check = validatePaymentAgainstPending(rupeesToPaise(5000), prevPending);
    expect(check.valid).toBe(true);
    expect(check.remainingPendingPaise).toBe(0);
    expect(formatINR(check.remainingPendingPaise)).toBe('₹0');
  });

  it('Test 8 — Support advance payment: Earned ₹5,000, Paid ₹4,000, Pay ₹2,000 -> Valid, Paid ₹6,000, Advance ₹1,000 (-100000 paise)', () => {
    const pending = calculatePendingWages(rupeesToPaise(5000), rupeesToPaise(4000));
    expect(pending).toBe(100000);

    const check = validatePaymentAgainstPending(rupeesToPaise(2000), pending);
    expect(check.valid).toBe(true);
    expect(check.remainingPendingPaise).toBe(-100000);
    expect(check.advanceCreatedPaise).toBe(100000);
  });

  it('Test 9 — Labour expense is not double-counted: Earned ₹10,000, Payments ₹6,000, Other ₹5,000 -> Total ₹15,000 (NOT ₹21,000)', () => {
    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'w1', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'w1',
        workDate: '2026-07-01',
        attendanceType: 'full',
        wageRatePaise: 1_000_000,
        earnedWagePaise: 1_000_000, // ₹10,000
        correctionCount: 0,
      },
    ];
    const payments: WorkerPayment[] = [
      {
        id: 'pay_1',
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'w1',
        amountPaise: 600_000, // ₹6,000
        paymentDate: '2026-07-02',
        paymentMethod: 'cash',
        idempotencyKey: 'pay_1',
      },
    ];
    const expenses: FarmExpense[] = [
      {
        id: 'exp_1',
        ownerId: OWNER,
        seasonId: SEASON_A,
        amountPaise: 500_000, // ₹5,000
        category: 'Seeds',
        expenseDate: '2026-07-01',
      },
    ];

    const summary = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments,
      expenses,
      todayDate: '2026-07-01',
    });

    expect(summary.totalLabourWagesEarnedPaise).toBe(1_000_000); // ₹10,000
    expect(summary.totalOtherExpensesPaise).toBe(500_000); // ₹5,000
    expect(summary.totalRecordedFarmExpensesPaise).toBe(1_500_000); // ₹15,000
    expect(summary.totalRecordedFarmExpensesPaise).not.toBe(2_100_000);
    expect(summary.totalPendingWagesPaise).toBe(400_000); // ₹4,000
  });

  it('Test 10 — Individual wages: Ravi ₹500/day full + Raju ₹400/day full = ₹900', () => {
    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-01',
        attendanceType: 'full',
        wageRatePaise: rupeesToPaise(500),
        earnedWagePaise: calculateAttendanceWage(rupeesToPaise(500), 'full'),
        correctionCount: 0,
      },
      {
        id: buildAttendanceDocId(SEASON_A, 'raju', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'raju',
        workDate: '2026-07-01',
        attendanceType: 'full',
        wageRatePaise: rupeesToPaise(400),
        earnedWagePaise: calculateAttendanceWage(rupeesToPaise(400), 'full'),
        correctionCount: 0,
      },
    ];

    const summary = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments: [],
      expenses: [],
      todayDate: '2026-07-01',
    });

    expect(summary.totalLabourWagesEarnedPaise).toBe(90000);
    expect(formatINR(summary.totalLabourWagesEarnedPaise)).toBe('₹900');
  });

  it('Test 11 — Wage change preserves historical attendance snapshot (₹500 + ₹600 = ₹1,100)', () => {
    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-01',
        attendanceType: 'full',
        wageRatePaise: 50000, // historical snapshot
        earnedWagePaise: 50000,
        correctionCount: 0,
      },
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-02'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-02',
        attendanceType: 'full',
        wageRatePaise: 60000, // new wage rate
        earnedWagePaise: 60000,
        correctionCount: 0,
      },
    ];

    const totals = calculateWorkerTotals({
      ownerId: OWNER,
      workerId: 'ravi',
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments: [],
    });

    expect(attendance[0].earnedWagePaise).toBe(50000);
    expect(totals.totalEarnedPaise).toBe(110000);
    expect(formatINR(totals.totalEarnedPaise)).toBe('₹1,100');
  });

  it('Test 12 — Season isolation: Season A and Season B remain completely separate', () => {
    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-01',
        attendanceType: 'full',
        wageRatePaise: 1_000_000,
        earnedWagePaise: 1_000_000, // ₹10,000
        correctionCount: 0,
      },
      {
        id: buildAttendanceDocId(SEASON_B, 'ravi', '2026-11-01'),
        ownerId: OWNER,
        seasonId: SEASON_B,
        workerId: 'ravi',
        workDate: '2026-11-01',
        attendanceType: 'full',
        wageRatePaise: 200_000,
        earnedWagePaise: 200_000, // ₹2,000
        correctionCount: 0,
      },
    ];
    const payments: WorkerPayment[] = [
      {
        id: 'pa_1',
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        amountPaise: 600_000, // ₹6,000
        paymentDate: '2026-07-02',
        paymentMethod: 'cash',
        idempotencyKey: 'pa_1',
      },
      {
        id: 'pb_1',
        ownerId: OWNER,
        seasonId: SEASON_B,
        workerId: 'ravi',
        amountPaise: 50_000, // ₹500
        paymentDate: '2026-11-02',
        paymentMethod: 'upi',
        idempotencyKey: 'pb_1',
      },
    ];

    const summaryA = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments,
      expenses: [],
      todayDate: '2026-07-01',
    });
    const summaryB = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_B,
      attendanceRecords: attendance,
      payments,
      expenses: [],
      todayDate: '2026-11-01',
    });

    expect(summaryA.totalPendingWagesPaise).toBe(400_000); // ₹4,000
    expect(summaryB.totalLabourWagesEarnedPaise).toBe(200_000); // ₹2,000
    expect(summaryB.totalWorkerPaymentsPaise).toBe(50_000); // ₹500
    expect(summaryB.totalPendingWagesPaise).toBe(150_000); // ₹1,500
  });

  it('Test 13 — Duplicate attendance: deterministic ID prevents duplicate record for same worker, date, and season', () => {
    const id1 = buildAttendanceDocId(SEASON_A, 'ravi', '2026-12-08');
    const id2 = buildAttendanceDocId(SEASON_A, 'ravi', '2026-12-08');
    const idOtherSeason = buildAttendanceDocId(SEASON_B, 'ravi', '2026-12-08');
    expect(id1).toBe(id2);
    expect(id1).not.toBe(idOtherSeason);
  });

  it('Test 14 — Multiple payments and rounding: ₹501 wage, two half days (₹501), payments ₹200 + ₹100 -> Pending ₹201', () => {
    const wage = rupeesToPaise(501);
    const half1 = calculateAttendanceWage(wage, 'half'); // 25050
    const half2 = calculateAttendanceWage(wage, 'half'); // 25050
    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-01'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-01',
        attendanceType: 'half',
        wageRatePaise: wage,
        earnedWagePaise: half1,
        correctionCount: 0,
      },
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-02'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-02',
        attendanceType: 'half',
        wageRatePaise: wage,
        earnedWagePaise: half2,
        correctionCount: 0,
      },
    ];
    const payments: WorkerPayment[] = [
      {
        id: 'p1',
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        amountPaise: rupeesToPaise(200),
        paymentDate: '2026-07-03',
        paymentMethod: 'cash',
        idempotencyKey: 'p1',
      },
      {
        id: 'p2',
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        amountPaise: rupeesToPaise(100),
        paymentDate: '2026-07-04',
        paymentMethod: 'upi',
        idempotencyKey: 'p2',
      },
    ];

    const totals = calculateWorkerTotals({
      ownerId: OWNER,
      workerId: 'ravi',
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments,
    });

    expect(totals.totalEarnedPaise).toBe(50100);
    expect(totals.totalPaidPaise).toBe(30000);
    expect(totals.pendingPaise).toBe(20100);
    expect(formatINR(totals.pendingPaise)).toBe('₹201');
  });

  it('Test 15 — Expense calculation: Fertiliser ₹2,500 + Fuel ₹1,000 + Electricity ₹500 = ₹4,000', () => {
    const expenses: FarmExpense[] = [
      {
        id: 'e1',
        ownerId: OWNER,
        seasonId: SEASON_A,
        amountPaise: rupeesToPaise(2500),
        category: 'Fertilisers',
        expenseDate: '2026-07-01',
      },
      {
        id: 'e2',
        ownerId: OWNER,
        seasonId: SEASON_A,
        amountPaise: rupeesToPaise(1000),
        category: 'Fuel',
        expenseDate: '2026-07-02',
      },
      {
        id: 'e3',
        ownerId: OWNER,
        seasonId: SEASON_A,
        amountPaise: rupeesToPaise(500),
        category: 'Electricity',
        expenseDate: '2026-07-03',
      },
    ];

    const summary = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_A,
      attendanceRecords: [],
      payments: [],
      expenses,
      todayDate: '2026-07-03',
    });

    expect(summary.totalOtherExpensesPaise).toBe(400_000);
    expect(formatINR(summary.totalOtherExpensesPaise)).toBe('₹4,000');
  });

  it('Test 16 — Invalid amounts rejected (negative, zero, malformed, >2 decimal places)', () => {
    expect(parseRupeesToPaise('-100').valid).toBe(false);
    expect(parseRupeesToPaise('0').valid).toBe(false);
    expect(parseRupeesToPaise(-50).valid).toBe(false);
    expect(parseRupeesToPaise('abc').valid).toBe(false);
    expect(parseRupeesToPaise('100.123').valid).toBe(false);
    expect(parseRupeesToPaise('100..5').valid).toBe(false);
    expect(parseRupeesToPaise('').valid).toBe(false);
    expect(parseRupeesToPaise('1,00,000').paise).toBe(10_000_000);
    expect(formatINR(10_000_000)).toBe('₹1,00,000');
  });

  it('Test 17 — Advance payment before attendance offsets future wages without double-counting farm expenses', () => {
    const payment: WorkerPayment = {
      id: 'adv_1',
      ownerId: OWNER,
      seasonId: SEASON_A,
      workerId: 'ravi',
      amountPaise: rupeesToPaise(1000), // ₹1,000 advance
      paymentDate: '2026-07-01',
      paymentMethod: 'cash',
      idempotencyKey: 'adv_1',
    };

    const beforeWork = calculateWorkerTotals({
      ownerId: OWNER,
      workerId: 'ravi',
      seasonId: SEASON_A,
      attendanceRecords: [],
      payments: [payment],
    });
    expect(beforeWork.totalEarnedPaise).toBe(0);
    expect(beforeWork.totalPaidPaise).toBe(100_000);
    expect(beforeWork.pendingPaise).toBe(-100_000); // ₹1,000 advance

    const attendance: AttendanceRecord[] = [
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-02'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-02',
        attendanceType: 'full',
        wageRatePaise: rupeesToPaise(500),
        earnedWagePaise: rupeesToPaise(500),
        correctionCount: 0,
      },
      {
        id: buildAttendanceDocId(SEASON_A, 'ravi', '2026-07-03'),
        ownerId: OWNER,
        seasonId: SEASON_A,
        workerId: 'ravi',
        workDate: '2026-07-03',
        attendanceType: 'full',
        wageRatePaise: rupeesToPaise(500),
        earnedWagePaise: rupeesToPaise(500),
        correctionCount: 0,
      },
    ];

    const afterTwoDays = calculateWorkerTotals({
      ownerId: OWNER,
      workerId: 'ravi',
      seasonId: SEASON_A,
      attendanceRecords: attendance,
      payments: [payment],
    });
    expect(afterTwoDays.totalEarnedPaise).toBe(100_000);
    expect(afterTwoDays.totalPaidPaise).toBe(100_000);
    expect(afterTwoDays.pendingPaise).toBe(0);

    // Farm expense before work = ₹0 (advance is not double-counted); after 2 days = ₹1,000
    const summaryBefore = calculateSeasonTotals({
      ownerId: OWNER,
      seasonId: SEASON_A,
      attendanceRecords: [],
      payments: [payment],
      expenses: [],
      todayDate: '2026-07-01',
    });
    expect(summaryBefore.totalRecordedFarmExpensesPaise).toBe(0);
    expect(summaryBefore.totalPendingWagesPaise).toBe(-100_000);
  });

  it('Season date range validation & closed-season lock', () => {
    const activeSeason = { startDate: '2026-06-01', endDate: '2026-10-31', status: 'active' as const };
    const closedSeason = { startDate: '2026-06-01', endDate: '2026-10-31', status: 'closed' as const };

    expect(validateDateWithinSeason('2026-05-31', activeSeason).valid).toBe(false);
    expect(validateDateWithinSeason('2026-11-01', activeSeason).valid).toBe(false);
    expect(validateDateWithinSeason('2026-08-15', activeSeason).valid).toBe(true);
    expect(validateDateWithinSeason('2026-08-15', closedSeason).valid).toBe(false);
  });
});
