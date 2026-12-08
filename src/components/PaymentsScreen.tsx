import React, { useEffect, useMemo, useState } from 'react';
import {
  formatDisplayDate,
  formatINR,
  paiseToInputString,
  parseRupeesToPaise,
  validateDateWithinSeason,
  validatePaymentAgainstPending,
} from '../lib/calculations';
import {
  deleteWorkerPaymentAtomic,
  generateSafeId,
  recordWorkerPaymentAtomic,
  updateWorkerPaymentAtomic,
} from '../services/firestoreService';
import type { PaymentMethod, Worker, WorkerPayment } from '../types/domain';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';

interface PaymentsScreenProps {
  initialWorkerId?: string | null;
  onBack: () => void;
}

export function PaymentsScreen({ initialWorkerId, onBack }: PaymentsScreenProps) {
  const { user } = useAuth();
  const { selectedSeason, workers, seasonPayments, getWorkerTotals, todayISO } = useFarmData();

  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(initialWorkerId ?? null);
  const [amountInput, setAmountInput] = useState('');
  const [paymentDate, setPaymentDate] = useState(todayISO);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [note, setNote] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateSafeId('pay'));

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [workerSearch, setWorkerSearch] = useState('');

  // Edit / Delete payment state
  const [editingPayment, setEditingPayment] = useState<WorkerPayment | null>(null);
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editMethod, setEditMethod] = useState<PaymentMethod>('cash');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmDeletePayment, setConfirmDeletePayment] = useState<WorkerPayment | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (initialWorkerId) {
      setSelectedWorkerId(initialWorkerId);
    }
  }, [initialWorkerId]);

  useEffect(() => {
    if (!selectedSeason) return;
    if (todayISO < selectedSeason.startDate) setPaymentDate(selectedSeason.startDate);
    else if (selectedSeason.endDate && todayISO > selectedSeason.endDate)
      setPaymentDate(selectedSeason.endDate);
    else setPaymentDate(todayISO);
  }, [selectedSeason, todayISO]);

  const workerRows = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    return workers
      .map((w) => ({
        worker: w,
        totals: getWorkerTotals(w.id),
      }))
      .filter((row) => row.totals.totalEarnedPaise > 0 || row.totals.totalPaidPaise > 0 || row.worker.isActive)
      .filter((row) => !q || row.worker.name.toLowerCase().includes(q))
      .sort((a, b) => b.totals.pendingPaise - a.totals.pendingPaise);
  }, [workers, getWorkerTotals, workerSearch]);

  const selectedWorker = useMemo(
    () => workers.find((w) => w.id === selectedWorkerId) ?? null,
    [workers, selectedWorkerId]
  );

  const selectedTotals = useMemo(() => {
    if (!selectedWorkerId) return { totalEarnedPaise: 0, totalPaidPaise: 0, pendingPaise: 0 };
    return getWorkerTotals(selectedWorkerId);
  }, [selectedWorkerId, getWorkerTotals]);

  const workerMap = useMemo(() => {
    const map = new Map<string, Worker>();
    for (const w of workers) map.set(w.id, w);
    return map;
  }, [workers]);

  const isClosed = selectedSeason?.status === 'closed';

  const handleSelectWorker = (workerId: string) => {
    setSelectedWorkerId(workerId);
    setAmountInput('');
    setNote('');
    setErrorMsg(null);
    setSuccessMsg(null);
    setIdempotencyKey(generateSafeId('pay'));
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedSeason || !selectedWorker) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (isClosed) {
      setErrorMsg('Cannot record payments in a closed season.');
      return;
    }

    const dateCheck = validateDateWithinSeason(paymentDate, selectedSeason);
    if (!dateCheck.valid) {
      setErrorMsg(dateCheck.error ?? 'Invalid payment date.');
      return;
    }

    const parsed = parseRupeesToPaise(amountInput);
    if (!parsed.valid || parsed.paise === null) {
      setErrorMsg(parsed.error ?? 'Enter a valid payment amount.');
      return;
    }

    const pendingCheck = validatePaymentAgainstPending(parsed.paise, selectedTotals.pendingPaise);
    if (!pendingCheck.valid) {
      setErrorMsg(pendingCheck.error ?? 'Payment exceeds pending wages.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await recordWorkerPaymentAtomic(user.uid, {
        season: selectedSeason,
        workerId: selectedWorker.id,
        amountPaise: parsed.paise,
        paymentDate,
        paymentMethod,
        note: note.trim() || undefined,
        idempotencyKey,
      });

      setAmountInput('');
      setNote('');
      setIdempotencyKey(generateSafeId('pay'));
      const rem = result.remainingPendingPaise;
      const balanceText =
        rem > 0
          ? `Remaining pending: ${formatINR(rem)}.`
          : rem < 0
            ? `Advance balance: ${formatINR(Math.abs(rem))}.`
            : 'Account settled (₹0 pending).';
      setSuccessMsg(`Paid ${formatINR(parsed.paise)} to ${selectedWorker.name}. ${balanceText}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment failed. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (pay: WorkerPayment) => {
    setEditingPayment(pay);
    setEditAmount(paiseToInputString(pay.amountPaise));
    setEditDate(pay.paymentDate);
    setEditMethod(pay.paymentMethod);
    setEditNote(pay.note ?? '');
    setEditError(null);
    setErrorMsg(null);
  };

  const handleSaveEditPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedSeason || !editingPayment) return;
    setEditError(null);

    const parsed = parseRupeesToPaise(editAmount);
    if (!parsed.valid || parsed.paise === null) {
      setEditError(parsed.error ?? 'Enter a valid payment amount.');
      return;
    }

    const dateCheck = validateDateWithinSeason(editDate, selectedSeason);
    if (!dateCheck.valid) {
      setEditError(dateCheck.error ?? 'Invalid payment date.');
      return;
    }

    setSubmitting(true);
    try {
      await updateWorkerPaymentAtomic(user.uid, {
        season: selectedSeason,
        paymentId: editingPayment.id,
        amountPaise: parsed.paise,
        paymentDate: editDate,
        paymentMethod: editMethod,
        note: editNote.trim(),
      });
      setEditingPayment(null);
      setSuccessMsg('Payment updated and balance recalculated.');
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeletePayment = async () => {
    if (!user || !selectedSeason || !confirmDeletePayment) return;
    setSubmitting(true);
    setDeleteError(null);
    setErrorMsg(null);
    try {
      await deleteWorkerPaymentAtomic(user.uid, {
        season: selectedSeason,
        paymentId: confirmDeletePayment.id,
      });
      setConfirmDeletePayment(null);
      setSuccessMsg('Payment deleted and pending balance recalculated.');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete payment.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col max-w-md md:max-w-3xl lg:max-w-4xl mx-auto">
      <header className="sticky top-0 z-30 bg-surface-container border-b border-outline-variant px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Home"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface hover:bg-surface-container-low shrink-0"
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              arrow_back
            </span>
          </button>
          <div className="flex flex-col min-w-0">
            <h1 className="font-title text-[18px] leading-tight font-bold text-on-surface truncate">
              Worker Payments
            </h1>
            <span className="font-label text-[12px] font-semibold text-secondary-text truncate">
              {selectedSeason ? selectedSeason.name : 'No Season'}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 pt-4 pb-16 flex flex-col gap-5">
        {!selectedSeason ? (
          <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center text-secondary-text">
            Create or select a season first before recording payments.
          </div>
        ) : (
          <>
            {isClosed && (
              <div className="bg-warning-container text-on-warning-container border border-warning/30 rounded-xl px-4 py-3 text-[13px] font-semibold">
                {selectedSeason.name} is closed. Payments cannot be added or modified.
              </div>
            )}

            {successMsg && (
              <div
                role="status"
                className="bg-success-container text-on-success-container border border-success/30 rounded-xl px-4 py-3 flex items-center gap-2 text-[14px]"
              >
                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                  check_circle
                </span>
                <span>{successMsg}</span>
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

            {/* Pending Workers Selector */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-title text-[16px] font-semibold text-on-surface">
                  Select Worker
                </h2>
                {workers.length > 8 && (
                  <input
                    type="search"
                    value={workerSearch}
                    onChange={(e) => setWorkerSearch(e.target.value)}
                    placeholder="Filter by name..."
                    aria-label="Filter workers"
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-outline-variant bg-surface-container text-[13px] w-44 focus:border-primary focus:outline-none"
                  />
                )}
              </div>
              {workerRows.length === 0 ? (
                <div className="bg-surface-container border border-outline-variant rounded-xl p-5 text-center text-[14px] text-secondary-text">
                  No workers found in this season.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {workerRows.map(({ worker, totals }) => {
                    const isSelected = selectedWorkerId === worker.id;
                    return (
                      <button
                        key={worker.id}
                        type="button"
                        onClick={() => handleSelectWorker(worker.id)}
                        className={`text-left bg-surface-container border rounded-xl p-3.5 flex items-center justify-between gap-2 transition-colors ${
                          isSelected
                            ? 'border-primary ring-2 ring-primary/20'
                            : 'border-outline-variant hover:border-primary'
                        }`}
                      >
                        <div className="flex flex-col min-w-0">
                          <span className="font-title text-[15px] font-semibold text-on-surface truncate">
                            {worker.name}
                          </span>
                          <span className="text-[12px] text-secondary-text tabular-nums">
                            Earned {formatINR(totals.totalEarnedPaise)} · Paid{' '}
                            {formatINR(totals.totalPaidPaise)}
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-title text-[15px] font-bold tabular-nums ${
                              totals.pendingPaise > 0
                                ? 'text-warning'
                                : totals.pendingPaise < 0
                                  ? 'text-primary'
                                  : 'text-success'
                            }`}
                          >
                            {formatINR(Math.abs(totals.pendingPaise))}
                          </div>
                          <div className="text-[11px] font-semibold text-secondary-text">
                            {totals.pendingPaise > 0
                              ? 'Pending'
                              : totals.pendingPaise < 0
                                ? 'Advance'
                                : 'Settled'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Payment Form */}
            {selectedWorker && (
              <section className="bg-surface-container border border-outline-variant rounded-xl p-4 flex flex-col gap-4 shadow-sm">
                <div className="flex items-center justify-between gap-2 border-b border-outline-variant pb-3">
                  <div>
                    <h2 className="font-headline text-[18px] font-bold text-on-surface">
                      Pay {selectedWorker.name}
                    </h2>
                    <p className="text-[13px] text-secondary-text">
                      Season: {selectedSeason.name}
                    </p>
                  </div>
                  {selectedTotals.pendingPaise > 0 && !isClosed && (
                    <button
                      type="button"
                      onClick={() => setAmountInput(paiseToInputString(selectedTotals.pendingPaise))}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-primary-tint text-primary text-[12px] font-semibold"
                    >
                      Pay Full Pending
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-surface-container-low rounded-lg p-2.5">
                    <div className="text-[11px] font-semibold text-secondary-text">Earned</div>
                    <div className="font-title text-[15px] font-bold tabular-nums">
                      {formatINR(selectedTotals.totalEarnedPaise)}
                    </div>
                  </div>
                  <div className="bg-surface-container-low rounded-lg p-2.5">
                    <div className="text-[11px] font-semibold text-secondary-text">Paid</div>
                    <div className="font-title text-[15px] font-bold text-success tabular-nums">
                      {formatINR(selectedTotals.totalPaidPaise)}
                    </div>
                  </div>
                  <div className="bg-surface-container-low rounded-lg p-2.5">
                    <div className="text-[11px] font-semibold text-secondary-text">
                      {selectedTotals.pendingPaise < 0 ? 'Advance' : 'Pending'}
                    </div>
                    <div
                      className={`font-title text-[15px] font-bold tabular-nums ${
                        selectedTotals.pendingPaise > 0
                          ? 'text-warning'
                          : selectedTotals.pendingPaise < 0
                            ? 'text-primary'
                            : 'text-success'
                      }`}
                    >
                      {formatINR(Math.abs(selectedTotals.pendingPaise))}
                    </div>
                  </div>
                </div>

                {isClosed ? (
                  <p className="text-[14px] text-secondary-text font-semibold text-center py-2">
                    Season is closed. New payments and advances cannot be recorded.
                  </p>
                ) : (
                  <form onSubmit={handleSubmitPayment} className="flex flex-col gap-3">
                    {selectedTotals.pendingPaise <= 0 && (
                      <div className="bg-primary-tint text-on-primary-container rounded-lg px-3 py-2 text-[12px]">
                        {selectedTotals.pendingPaise < 0
                          ? `Current advance balance is ${formatINR(Math.abs(selectedTotals.pendingPaise))}. Any additional payment adds to the advance and adjusts against future wages.`
                          : `No pending wages right now. Any payment recorded will count as an advance and adjust automatically against future wages in ${selectedSeason.name}.`}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-[13px] font-semibold text-on-surface-variant">
                          Amount (₹) *
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          disabled={isClosed}
                          value={amountInput}
                          onChange={(e) => setAmountInput(e.target.value)}
                          placeholder={
                            selectedTotals.pendingPaise > 0
                              ? paiseToInputString(selectedTotals.pendingPaise)
                              : '500'
                          }
                          className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] tabular-nums"
                        />
                      </label>

                      <label className="flex flex-col gap-1">
                        <span className="text-[13px] font-semibold text-on-surface-variant">
                          Payment Date *
                        </span>
                        <input
                          type="date"
                          required
                          disabled={isClosed}
                          min={selectedSeason.startDate}
                          max={
                            selectedSeason.endDate ??
                            (todayISO >= selectedSeason.startDate ? todayISO : selectedSeason.startDate)
                          }
                          value={paymentDate}
                          onChange={(e) => setPaymentDate(e.target.value)}
                          className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                        />
                      </label>
                    </div>

                    {(() => {
                      const preview = parseRupeesToPaise(amountInput);
                      if (!preview.valid || preview.paise === null) return null;
                      const after = selectedTotals.pendingPaise - preview.paise;
                      if (selectedTotals.pendingPaise > 0 && after < 0) {
                        return (
                          <div className="bg-primary-tint text-on-primary-container rounded-lg px-3 py-2 text-[12px]">
                            {formatINR(selectedTotals.pendingPaise)} settles pending wages, and{' '}
                            <strong>{formatINR(Math.abs(after))}</strong> will be recorded as an advance.
                          </div>
                        );
                      }
                      return null;
                    })()}

                    <div className="flex flex-col gap-1">
                      <span className="text-[13px] font-semibold text-on-surface-variant">
                        Payment Method *
                      </span>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            { id: 'cash', label: 'Cash' },
                            { id: 'upi', label: 'UPI' },
                            { id: 'other', label: 'Other' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            disabled={isClosed}
                            onClick={() => setPaymentMethod(m.id)}
                            className={`min-h-[44px] rounded-lg font-label text-[13px] font-semibold border transition-colors ${
                              paymentMethod === m.id
                                ? 'bg-primary text-on-primary border-primary'
                                : 'bg-surface-container text-on-surface-variant border-outline'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <label className="flex flex-col gap-1">
                      <span className="text-[13px] font-semibold text-on-surface-variant">
                        Note (optional)
                      </span>
                      <input
                        type="text"
                        maxLength={200}
                        disabled={isClosed}
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        placeholder="e.g. Weekly settlement or advance"
                        className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[14px]"
                      />
                    </label>

                    <button
                      type="submit"
                      disabled={submitting || isClosed}
                      className="w-full min-h-[48px] px-6 py-3 rounded-[10px] bg-primary text-on-primary font-label text-[15px] font-semibold hover:bg-on-primary-container transition-colors disabled:opacity-50"
                    >
                      {submitting
                        ? 'Recording...'
                        : selectedTotals.pendingPaise <= 0
                          ? 'Record Advance'
                          : 'Record Payment'}
                    </button>
                  </form>
                )}
              </section>
            )}

            {/* Payment History */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-[16px] font-semibold text-on-surface">
                  Payment History
                </h2>
                <span className="text-[12px] font-semibold text-secondary-text">
                  {seasonPayments.length} {seasonPayments.length === 1 ? 'record' : 'records'}
                </span>
              </div>

              {seasonPayments.length === 0 ? (
                <div className="bg-surface-container border border-outline-variant rounded-xl p-5 text-center text-[14px] text-secondary-text">
                  No payments recorded in {selectedSeason.name} yet.
                </div>
              ) : (
                <ul className="bg-surface-container border border-outline-variant rounded-xl divide-y divide-outline-variant">
                  {seasonPayments.map((pay) => {
                    const w = workerMap.get(pay.workerId);
                    return (
                      <li key={pay.id} className="px-4 py-3 flex items-center justify-between gap-3">
                        <div className="flex flex-col min-w-0">
                          <span className="font-title text-[15px] font-semibold text-on-surface truncate">
                            {w?.name ?? 'Worker'}
                          </span>
                          <span className="text-[13px] text-secondary-text truncate">
                            {formatDisplayDate(pay.paymentDate)} · {pay.paymentMethod.toUpperCase()}
                            {pay.note ? ` · ${pay.note}` : ''}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-title text-[15px] font-bold text-success tabular-nums">
                            {formatINR(pay.amountPaise)}
                          </span>
                          {!isClosed && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(pay)}
                                aria-label="Edit payment"
                                className="w-9 h-9 rounded-lg flex items-center justify-center text-secondary-text hover:bg-surface-container-low hover:text-primary"
                              >
                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                  edit
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setConfirmDeletePayment(pay);
                                }}
                                aria-label="Delete payment"
                                className="w-9 h-9 rounded-lg flex items-center justify-center text-secondary-text hover:bg-error-container hover:text-on-error-container"
                              >
                                <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                                  delete
                                </span>
                              </button>
                            </>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </>
        )}
      </main>

      {/* Edit Payment Modal */}
      {editingPayment && selectedSeason && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-pay-title"
        >
          <form
            onSubmit={handleSaveEditPayment}
            className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-3.5 shadow-xl"
          >
            <h2 id="edit-pay-title" className="font-headline text-[20px] font-bold text-on-surface">
              Edit Payment
            </h2>

            {editError && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-lg px-3 py-2 text-[13px]"
              >
                {editError}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Amount (₹) *</span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Date *</span>
                <input
                  type="date"
                  required
                  min={selectedSeason.startDate}
                  max={
                    selectedSeason.endDate ??
                    (todayISO >= selectedSeason.startDate ? todayISO : selectedSeason.startDate)
                  }
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['cash', 'upi', 'other'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setEditMethod(m)}
                  className={`min-h-[40px] rounded-lg text-[13px] font-semibold border uppercase ${
                    editMethod === m
                      ? 'bg-primary text-on-primary border-primary'
                      : 'bg-surface-container text-on-surface-variant border-outline'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Note</span>
              <input
                type="text"
                maxLength={200}
                value={editNote}
                onChange={(e) => setEditNote(e.target.value)}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[14px]"
              />
            </label>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingPayment(null)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px]"
              >
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Payment Dialog */}
      {confirmDeletePayment && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-pay-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-sm p-5 flex flex-col gap-4 shadow-xl">
            <h2 id="del-pay-title" className="font-headline text-[18px] font-bold text-on-surface">
              Delete Payment?
            </h2>
            <p className="text-[14px] text-on-surface-variant">
              Deleting this {formatINR(confirmDeletePayment.amountPaise)} payment will recalculate
              the worker’s pending or advance balance.
            </p>
            {deleteError && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-lg px-3 py-2 text-[13px]"
              >
                {deleteError}
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeletePayment(null)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDeletePayment()}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-error text-on-error font-semibold text-[14px]"
              >
                {submitting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
