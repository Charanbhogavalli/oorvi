import React, { useEffect, useState } from 'react';
import { formatDisplayDate, formatINR } from '../lib/calculations';
import { closeSeason, createSeason } from '../services/firestoreService';
import type { Season } from '../types/domain';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';

interface SeasonsScreenProps {
  openCreateInitially?: boolean;
  onConsumedInitialOpen?: () => void;
}

export function SeasonsScreen({
  openCreateInitially = false,
  onConsumedInitialOpen,
}: SeasonsScreenProps) {
  const { user } = useAuth();
  const { loading, seasons, selectedSeason, selectSeason, dashboardTotals, todayISO } =
    useFarmData();

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [seasonName, setSeasonName] = useState('');
  const [startDate, setStartDate] = useState(todayISO);
  const [endDate, setEndDate] = useState('');

  const [seasonToClose, setSeasonToClose] = useState<Season | null>(null);
  const [closeEndDate, setCloseEndDate] = useState(todayISO);

  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (openCreateInitially) {
      openCreate();
      onConsumedInitialOpen?.();
    }
  }, [openCreateInitially]);

  const openCreate = () => {
    setSeasonName('');
    setStartDate(todayISO);
    setEndDate('');
    setModalError(null);
    setErrorMsg(null);
    setShowCreateModal(true);
  };

  const handleCreateSeason = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setModalError(null);

    const trimmed = seasonName.trim();
    if (!trimmed) {
      setModalError('Season name is required.');
      return;
    }
    if (!startDate) {
      setModalError('Start date is required.');
      return;
    }
    if (endDate && endDate < startDate) {
      setModalError('End date cannot be earlier than start date.');
      return;
    }

    setSubmitting(true);
    try {
      await createSeason(user.uid, {
        name: trimmed,
        startDate,
        endDate: endDate || undefined,
      });
      setShowCreateModal(false);
      setSuccessMsg(`Created season "${trimmed}". Attendance, payments, and expenses start fresh at ₹0.`);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create season.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseSeason = async () => {
    if (!user || !seasonToClose) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await closeSeason(user.uid, seasonToClose, closeEndDate);
      setSuccessMsg(`Closed season "${seasonToClose.name}". Historical records remain preserved.`);
      setSeasonToClose(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to close season.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col">
          <h1 className="font-headline text-[24px] leading-[30px] font-bold text-on-surface">
            Seasons
          </h1>
          <span className="font-body text-[14px] text-on-surface-variant">
            Separate seasonal notebooks &amp; history
          </span>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-on-primary-container transition-colors shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            add
          </span>
          <span>New Season</span>
        </button>
      </div>

      {successMsg && (
        <div
          role="status"
          className="bg-success-container text-on-success-container border border-success/30 rounded-xl px-4 py-3 flex items-center justify-between gap-2 text-[14px]"
        >
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-[12px] font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="bg-error-container text-on-error-container border border-error/30 rounded-xl px-4 py-3 text-[14px]"
        >
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="h-36 bg-surface-container rounded-xl border border-outline-variant animate-pulse" />
      ) : seasons.length === 0 ? (
        <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-3">
          <span className="material-symbols-outlined text-primary text-[32px]" aria-hidden="true">
            calendar_month
          </span>
          <h2 className="font-title text-[18px] font-bold text-on-surface">
            No seasons yet
          </h2>
          <p className="text-[14px] text-secondary-text max-w-xs">
            Create your first agricultural season (like Kharif 2026) to start tracking attendance and
            expenses.
          </p>
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[44px] px-5 py-2.5 rounded-lg bg-primary text-on-primary font-semibold text-[14px]"
          >
            Create Season
          </button>
        </div>
      ) : (
        <>
          {/* Selected Season Summary */}
          {selectedSeason && (
            <section className="bg-surface-container border border-outline-variant rounded-xl p-4 shadow-sm flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="font-headline text-[20px] font-bold text-on-surface">
                      {selectedSeason.name}
                    </h2>
                    <span
                      className={`text-[12px] font-semibold ${
                        selectedSeason.status === 'active' ? 'text-success' : 'text-secondary-text'
                      }`}
                    >
                      · {selectedSeason.status === 'active' ? 'Active' : 'Closed'}
                    </span>
                  </div>
                  <p className="text-[13px] text-secondary-text">
                    Starts {formatDisplayDate(selectedSeason.startDate)}
                    {selectedSeason.endDate ? ` · Ends ${formatDisplayDate(selectedSeason.endDate)}` : ''}
                  </p>
                </div>

                {selectedSeason.status === 'active' && (
                  <button
                    type="button"
                    onClick={() => {
                      setModalError(null);
                      setSeasonToClose(selectedSeason);
                      setCloseEndDate(
                        todayISO >= selectedSeason.startDate ? todayISO : selectedSeason.startDate
                      );
                    }}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-warning text-warning font-label text-[12px] font-semibold hover:bg-warning-container/40 shrink-0"
                  >
                    Close Season
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 text-[13px] pt-1">
                <div className="bg-surface-container-low rounded-lg p-3">
                  <div className="text-secondary-text">Labour Wages Earned</div>
                  <div className="font-title text-[16px] font-bold tabular-nums">
                    {formatINR(dashboardTotals.totalLabourWagesEarnedPaise)}
                  </div>
                </div>
                <div className="bg-surface-container-low rounded-lg p-3">
                  <div className="text-secondary-text">Worker Payments</div>
                  <div className="font-title text-[16px] font-bold text-success tabular-nums">
                    {formatINR(dashboardTotals.totalWorkerPaymentsPaise)}
                  </div>
                </div>
                <div className="bg-surface-container-low rounded-lg p-3">
                  <div className="text-secondary-text">
                    {dashboardTotals.totalPendingWagesPaise < 0 ? 'Advance Paid' : 'Pending Wages'}
                  </div>
                  <div
                    className={`font-title text-[16px] font-bold tabular-nums ${
                      dashboardTotals.totalPendingWagesPaise < 0 ? 'text-primary' : 'text-warning'
                    }`}
                  >
                    {formatINR(Math.abs(dashboardTotals.totalPendingWagesPaise))}
                  </div>
                </div>
                <div className="bg-surface-container-low rounded-lg p-3">
                  <div className="text-secondary-text">Other Expenses</div>
                  <div className="font-title text-[16px] font-bold tabular-nums">
                    {formatINR(dashboardTotals.totalOtherExpensesPaise)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-outline-variant text-[14px]">
                <span className="font-semibold text-on-surface">Total Recorded Farm Expenses</span>
                <span className="font-headline text-[18px] font-bold text-primary tabular-nums">
                  {formatINR(dashboardTotals.totalRecordedFarmExpensesPaise)}
                </span>
              </div>
            </section>
          )}

          {/* All Seasons List */}
          <section className="flex flex-col gap-2.5">
            <h2 className="font-title text-[16px] font-semibold text-on-surface">
              All Season Books
            </h2>
            <ul className="bg-surface-container border border-outline-variant rounded-xl divide-y divide-outline-variant">
              {seasons.map((s) => {
                const isSelected = selectedSeason?.id === s.id;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => void selectSeason(s.id)}
                      className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 transition-colors ${
                        isSelected ? 'bg-primary-tint/50' : 'hover:bg-surface-container-low'
                      }`}
                    >
                      <div className="flex flex-col">
                        <div className="flex items-center gap-2">
                          <span className="font-title text-[15px] font-semibold text-on-surface">
                            {s.name}
                          </span>
                          <span
                            className={`text-[12px] font-semibold ${
                              s.status === 'active' ? 'text-success' : 'text-secondary-text'
                            }`}
                          >
                            · {s.status === 'active' ? 'Active' : 'Closed'}
                          </span>
                        </div>
                        <span className="text-[13px] text-secondary-text">
                          {formatDisplayDate(s.startDate)}
                          {s.endDate ? ` – ${formatDisplayDate(s.endDate)}` : ' – Present'}
                        </span>
                      </div>
                      <span className="text-[13px] font-semibold text-primary shrink-0">
                        {isSelected ? 'Selected' : 'Open Book'}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}

      {/* Create Season Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-season-title"
        >
          <form
            onSubmit={handleCreateSeason}
            className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="create-season-title" className="font-headline text-[20px] font-bold text-on-surface">
                Create New Season
              </h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Close modal"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            <div className="bg-primary-tint text-on-primary-container rounded-lg px-3 py-2 text-[12px]">
              Existing worker profiles and current daily wages are kept automatically. New season
              attendance, payments, and expenses start fresh at ₹0.
            </div>

            {modalError && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-lg px-3 py-2 text-[13px]"
              >
                {modalError}
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Season Name *</span>
              <input
                type="text"
                required
                maxLength={80}
                value={seasonName}
                onChange={(e) => setSeasonName(e.target.value)}
                placeholder="e.g. Kharif 2026 or Rabi 2026–27"
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Start Date *</span>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">
                  End Date (optional)
                </span>
                <input
                  type="date"
                  min={startDate}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                />
              </label>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px] disabled:opacity-60"
              >
                {submitting ? 'Creating...' : 'Create Season'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Close Season Modal */}
      {seasonToClose && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="close-season-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-4 shadow-xl">
            <h2 id="close-season-title" className="font-headline text-[20px] font-bold text-on-surface">
              Close {seasonToClose.name}?
            </h2>
            <p className="text-[14px] text-on-surface-variant">
              Closing a season locks its attendance, payments, and expenses against normal editing.
              All historical records remain permanently viewable.
            </p>
            {modalError && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-lg px-3 py-2 text-[13px]"
              >
                {modalError}
              </div>
            )}
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Closing Date *</span>
              <input
                type="date"
                min={seasonToClose.startDate}
                value={closeEndDate}
                onChange={(e) => setCloseEndDate(e.target.value)}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSeasonToClose(null)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleCloseSeason()}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-warning text-on-warning font-semibold text-[14px]"
              >
                {submitting ? 'Closing...' : 'Close Season'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
