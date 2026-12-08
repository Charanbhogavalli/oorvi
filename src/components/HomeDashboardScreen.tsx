import { useMemo } from 'react';
import { formatDisplayDate, formatINR } from '../lib/calculations';
import type { AppRoute } from './AppShell';
import { useFarmData } from './FarmDataContext';

interface HomeDashboardScreenProps {
  onNavigate: (route: AppRoute, options?: { openAddExpense?: boolean; openCreateSeason?: boolean }) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function HomeDashboardScreen({ onNavigate }: HomeDashboardScreenProps) {
  const {
    loading,
    seasons,
    selectedSeason,
    workers,
    seasonAttendance,
    seasonPayments,
    seasonExpenses,
    dashboardTotals,
    todayISO,
  } = useFarmData();

  const workerNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of workers) {
      map.set(w.id, w.name);
    }
    return map;
  }, [workers]);

  // Aggregate recent activity purely from persisted season records
  const recentActivity = useMemo(() => {
    if (!selectedSeason) return [];

    type ActivityItem = {
      id: string;
      date: string;
      title: string;
      subtitle: string;
      amountPaise: number;
      kind: 'attendance' | 'payment' | 'expense';
    };

    const items: ActivityItem[] = [];

    // Group attendance by date
    const attByDate = new Map<string, { count: number; totalPaise: number }>();
    for (const rec of seasonAttendance) {
      const existing = attByDate.get(rec.workDate) ?? { count: 0, totalPaise: 0 };
      existing.count += 1;
      existing.totalPaise += rec.earnedWagePaise;
      attByDate.set(rec.workDate, existing);
    }
    for (const [date, agg] of attByDate.entries()) {
      items.push({
        id: `att_${date}`,
        date,
        title: 'Daily Attendance Saved',
        subtitle: `${formatDisplayDate(date)} · ${agg.count} ${agg.count === 1 ? 'worker' : 'workers'}`,
        amountPaise: agg.totalPaise,
        kind: 'attendance',
      });
    }

    for (const pay of seasonPayments) {
      const wName = workerNameMap.get(pay.workerId) ?? 'Worker';
      const methodLabel =
        pay.paymentMethod === 'upi' ? 'UPI' : pay.paymentMethod === 'cash' ? 'Cash' : 'Other';
      items.push({
        id: `pay_${pay.id}`,
        date: pay.paymentDate,
        title: `Paid ${wName}`,
        subtitle: `${formatDisplayDate(pay.paymentDate)} · ${methodLabel}`,
        amountPaise: pay.amountPaise,
        kind: 'payment',
      });
    }

    for (const exp of seasonExpenses) {
      items.push({
        id: `exp_${exp.id}`,
        date: exp.expenseDate,
        title: exp.description ? `${exp.category} · ${exp.description}` : exp.category,
        subtitle: `${formatDisplayDate(exp.expenseDate)} · Expense`,
        amountPaise: exp.amountPaise,
        kind: 'expense',
      });
    }

    return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
  }, [selectedSeason, seasonAttendance, seasonPayments, seasonExpenses, workerNameMap]);

  if (loading) {
    return (
      <div className="flex flex-col gap-4 animate-pulse" aria-label="Loading dashboard">
        <div className="h-14 bg-surface-container rounded-xl border border-outline-variant" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-24 bg-surface-container rounded-xl border border-outline-variant" />
          <div className="h-24 bg-surface-container rounded-xl border border-outline-variant" />
          <div className="h-24 bg-surface-container rounded-xl border border-outline-variant" />
          <div className="h-24 bg-surface-container rounded-xl border border-outline-variant" />
        </div>
        <div className="h-20 bg-surface-container rounded-xl border border-outline-variant" />
      </div>
    );
  }

  // No seasons created yet
  if (seasons.length === 0 || !selectedSeason) {
    return (
      <section className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-3 mt-4">
        <div className="w-12 h-12 rounded-full bg-primary-tint text-primary flex items-center justify-center">
          <span className="material-symbols-outlined text-[26px]" aria-hidden="true">
            calendar_month
          </span>
        </div>
        <div className="flex flex-col gap-1 max-w-sm">
          <h1 className="font-headline text-[22px] font-bold text-on-surface">
            Start your first season book
          </h1>
          <p className="text-[14px] text-secondary-text">
            OORVI separates attendance, worker wages, payments, and expenses by agricultural season
            (for example, Kharif 2026 or Rabi 2026–27).
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('seasons', { openCreateSeason: true })}
          className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[15px] font-semibold hover:bg-on-primary-container transition-colors"
        >
          Create First Season
        </button>
      </section>
    );
  }

  const isClosed = selectedSeason.status === 'closed';
  const hasTodayAttendance =
    dashboardTotals.presentTodayCount +
      dashboardTotals.halfDayTodayCount +
      dashboardTotals.absentTodayCount >
    0;
  const hasAnySeasonData =
    seasonAttendance.length > 0 || seasonPayments.length > 0 || seasonExpenses.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Greeting & Season Status */}
      <section className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-headline text-[24px] leading-[30px] font-bold text-on-surface">
            {getGreeting()}
          </h1>
          <p className="font-body text-[14px] leading-[20px] text-on-surface-variant">
            {selectedSeason.name} ·{' '}
            <span className={isClosed ? 'text-warning font-semibold' : 'text-success font-semibold'}>
              {isClosed ? 'Closed Book (Read-Only)' : 'Active Season'}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('seasons')}
          className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg bg-surface-container border border-outline-variant text-on-surface-variant font-label text-[12px] font-semibold hover:border-primary transition-colors shrink-0"
        >
          <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
            swap_horiz
          </span>
          Seasons
        </button>
      </section>

      {/* Financial Summary (4 Figures + Total Recorded Farm Expenses) */}
      <section aria-label="Season financial summary" className="flex flex-col gap-3">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <article className="bg-surface-container text-on-surface-container border border-outline-variant rounded-xl p-3.5 shadow-sm flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-1">
              <span className="font-label text-[12px] font-semibold text-secondary-text">
                Total Wages Earned
              </span>
              <span className="material-symbols-outlined text-primary text-[18px]" aria-hidden="true">
                work_history
              </span>
            </div>
            <p className="font-headline text-[20px] leading-[26px] font-bold text-on-surface-container tabular-nums">
              {formatINR(dashboardTotals.totalLabourWagesEarnedPaise)}
            </p>
          </article>

          <article className="bg-surface-container text-on-surface-container border border-outline-variant rounded-xl p-3.5 shadow-sm flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-1">
              <span className="font-label text-[12px] font-semibold text-secondary-text">
                Total Wages Paid
              </span>
              <span className="material-symbols-outlined text-success text-[18px]" aria-hidden="true">
                check_circle
              </span>
            </div>
            <p className="font-headline text-[20px] leading-[26px] font-bold text-on-surface-container tabular-nums">
              {formatINR(dashboardTotals.totalWorkerPaymentsPaise)}
            </p>
          </article>

          <article className="bg-surface-container text-on-surface-container border border-outline-variant rounded-xl p-3.5 shadow-sm flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-1">
              <span className="font-label text-[12px] font-semibold text-secondary-text">
                {dashboardTotals.totalPendingWagesPaise < 0 ? 'Advance Paid' : 'Pending Wages'}
              </span>
              <span
                className={`material-symbols-outlined text-[18px] ${
                  dashboardTotals.totalPendingWagesPaise < 0 ? 'text-primary' : 'text-warning'
                }`}
                aria-hidden="true"
              >
                account_balance_wallet
              </span>
            </div>
            <p
              className={`font-headline text-[20px] leading-[26px] font-bold tabular-nums ${
                dashboardTotals.totalPendingWagesPaise < 0 ? 'text-primary' : 'text-warning'
              }`}
            >
              {formatINR(Math.abs(dashboardTotals.totalPendingWagesPaise))}
            </p>
          </article>

          <article className="bg-surface-container text-on-surface-container border border-outline-variant rounded-xl p-3.5 shadow-sm flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-1">
              <span className="font-label text-[12px] font-semibold text-secondary-text">
                Other Farm Expenses
              </span>
              <span className="material-symbols-outlined text-secondary-text text-[18px]" aria-hidden="true">
                receipt_long
              </span>
            </div>
            <p className="font-headline text-[20px] leading-[26px] font-bold text-on-surface-container tabular-nums">
              {formatINR(dashboardTotals.totalOtherExpensesPaise)}
            </p>
          </article>
        </div>

        {/* Total Recorded Farm Expenses Bar */}
        <div className="bg-surface-container border border-outline-variant rounded-xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="font-title text-[14px] font-semibold text-on-surface-container">
              Total Recorded Farm Expenses
            </span>
            <span className="text-[12px] text-secondary-text">
              Wages earned ({formatINR(dashboardTotals.totalLabourWagesEarnedPaise)}) + Other expenses ({formatINR(dashboardTotals.totalOtherExpensesPaise)})
            </span>
          </div>
          <span className="font-headline text-[20px] font-bold text-primary tabular-nums shrink-0">
            {formatINR(dashboardTotals.totalRecordedFarmExpensesPaise)}
          </span>
        </div>
      </section>

      {/* Primary Quick Actions */}
      <section aria-label="Quick actions" className="flex flex-col gap-3">
        <button
          type="button"
          onClick={() => onNavigate('attendance')}
          className="w-full text-left bg-primary text-on-primary rounded-xl p-4 flex items-center justify-between gap-3 shadow-sm hover:bg-on-primary-container transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-lg bg-on-primary/15 flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[24px] text-on-primary" aria-hidden="true">
                fact_check
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-title text-[18px] leading-[24px] font-bold text-on-primary">
                {isClosed ? 'View Attendance History' : 'Mark Attendance'}
              </span>
              <span className="font-body text-[14px] leading-[20px] text-on-primary/85">
                {isClosed
                  ? `Review saved attendance for ${selectedSeason.name}`
                  : 'Record today’s worker attendance'}
              </span>
            </div>
          </div>
          <span className="material-symbols-outlined text-[22px] text-on-primary shrink-0" aria-hidden="true">
            arrow_forward
          </span>
        </button>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('payments')}
            className="bg-surface-container border border-outline-variant rounded-xl p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-primary transition-colors min-h-[84px]"
          >
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">
              payments
            </span>
            <span className="font-label text-[13px] font-semibold text-on-surface-container">
              Pay Workers
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('expenses', { openAddExpense: !isClosed })}
            className="bg-surface-container border border-outline-variant rounded-xl p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-primary transition-colors min-h-[84px]"
          >
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">
              add_circle
            </span>
            <span className="font-label text-[13px] font-semibold text-on-surface-container">
              Add Expense
            </span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('workers')}
            className="bg-surface-container border border-outline-variant rounded-xl p-3 flex flex-col items-center justify-center gap-1.5 text-center hover:border-primary transition-colors min-h-[84px]"
          >
            <span className="material-symbols-outlined text-[22px] text-primary" aria-hidden="true">
              group
            </span>
            <span className="font-label text-[13px] font-semibold text-on-surface-container">
              View Workers
            </span>
          </button>
        </div>
      </section>

      {/* Today's Attendance Summary */}
      {hasAnySeasonData ? (
        <section className="bg-surface-container border border-outline-variant rounded-xl p-4 shadow-sm flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-title text-[16px] font-semibold text-on-surface-container">
              Today’s Attendance
            </h2>
            <span className="font-mono text-[13px] font-semibold text-primary tabular-nums">
              {formatDisplayDate(todayISO)}
            </span>
          </div>

          {hasTodayAttendance ? (
            <>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-success-container/50 rounded-lg p-2.5 flex flex-col gap-0.5">
                  <span className="font-headline text-[20px] font-bold text-on-success-container tabular-nums">
                    {dashboardTotals.presentTodayCount}
                  </span>
                  <span className="font-label text-[12px] font-semibold text-on-success-container">
                    Present
                  </span>
                </div>
                <div className="bg-warning-container/60 rounded-lg p-2.5 flex flex-col gap-0.5">
                  <span className="font-headline text-[20px] font-bold text-on-warning-container tabular-nums">
                    {dashboardTotals.halfDayTodayCount}
                  </span>
                  <span className="font-label text-[12px] font-semibold text-on-warning-container">
                    Half-Day
                  </span>
                </div>
                <div className="bg-error-container/50 rounded-lg p-2.5 flex flex-col gap-0.5">
                  <span className="font-headline text-[20px] font-bold text-on-error-container tabular-nums">
                    {dashboardTotals.absentTodayCount}
                  </span>
                  <span className="font-label text-[12px] font-semibold text-on-error-container">
                    Absent
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-outline-variant">
                <span className="font-body text-[14px] text-secondary-text">
                  Earned wages for today
                </span>
                <span className="font-title text-[18px] font-bold text-on-surface-container tabular-nums">
                  {formatINR(dashboardTotals.todayEarnedWagesPaise)}
                </span>
              </div>
            </>
          ) : (
            <div className="flex items-center justify-between gap-3 py-1">
              <span className="text-[14px] text-secondary-text">
                {isClosed
                  ? 'This season is closed.'
                  : 'No attendance marked for today yet.'}
              </span>
              {!isClosed && (
                <button
                  type="button"
                  onClick={() => onNavigate('attendance')}
                  className="text-[13px] font-semibold text-primary hover:underline shrink-0"
                >
                  Mark now
                </button>
              )}
            </div>
          )}
        </section>
      ) : (
        <section className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-3">
          <div className="w-12 h-12 rounded-full bg-primary-tint text-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[26px]" aria-hidden="true">
              person_add
            </span>
          </div>
          <div className="flex flex-col gap-1 max-w-xs">
            <h2 className="font-title text-[18px] font-bold text-on-surface-container">
              No records for {selectedSeason.name} yet
            </h2>
            <p className="font-body text-[14px] text-secondary-text text-pretty">
              Start by adding your farm workers and their daily wages, or mark today’s attendance.
            </p>
          </div>
          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('workers')}
              className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-label text-[13px] font-semibold"
            >
              Add Workers
            </button>
            {!isClosed && (
              <button
                type="button"
                onClick={() => onNavigate('attendance')}
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-lg bg-surface-container text-primary border border-primary font-label text-[13px] font-semibold"
              >
                Mark Attendance
              </button>
            )}
          </div>
        </section>
      )}

      {/* Recent Activity */}
      {recentActivity.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between">
            <h2 className="font-title text-[16px] font-semibold text-on-surface">
              Recent Activity
            </h2>
            <span className="font-label text-[12px] font-semibold text-on-surface-variant">
              {selectedSeason.name}
            </span>
          </div>

          <ul className="bg-surface-container border border-outline-variant rounded-xl divide-y divide-outline-variant">
            {recentActivity.map((item) => {
              const iconBg =
                item.kind === 'payment'
                  ? 'bg-success-container text-on-success-container'
                  : item.kind === 'attendance'
                    ? 'bg-primary-tint text-primary'
                    : 'bg-surface-container-low text-on-surface-variant';
              const iconName =
                item.kind === 'payment'
                  ? 'payments'
                  : item.kind === 'attendance'
                    ? 'fact_check'
                    : 'receipt_long';
              return (
                <li
                  key={item.id}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${iconBg}`}
                    >
                      <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                        {iconName}
                      </span>
                    </div>
                    <div className="flex flex-col min-w-0">
                      <span className="font-title text-[15px] font-semibold text-on-surface-container truncate">
                        {item.title}
                      </span>
                      <span className="font-body text-[13px] text-secondary-text truncate">
                        {item.subtitle}
                      </span>
                    </div>
                  </div>
                  <span
                    className={`font-label text-[15px] font-semibold tabular-nums shrink-0 ${
                      item.kind === 'payment' ? 'text-success' : 'text-on-surface-container'
                    }`}
                  >
                    {formatINR(item.amountPaise)}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
