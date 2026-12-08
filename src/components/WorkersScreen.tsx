import React, { useMemo, useState } from 'react';
import {
  formatDisplayDate,
  formatINR,
  paiseToInputString,
  parseRupeesToPaise,
} from '../lib/calculations';
import { createWorker, updateWorker } from '../services/firestoreService';
import type { Worker } from '../types/domain';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';

interface WorkersScreenProps {
  onGoToPayWorker: (workerId: string) => void;
}

export function WorkersScreen({ onGoToPayWorker }: WorkersScreenProps) {
  const { user } = useAuth();
  const {
    loading,
    workers,
    selectedSeason,
    seasonAttendance,
    seasonPayments,
    getWorkerTotals,
    todayISO,
  } = useFarmData();

  const [filter, setFilter] = useState<'active' | 'inactive' | 'all'>('active');
  const [search, setSearch] = useState('');

  // Add Worker Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [addName, setAddName] = useState('');
  const [addMobile, setAddMobile] = useState('');
  const [addWage, setAddWage] = useState('');
  const [addJoiningDate, setAddJoiningDate] = useState(todayISO);
  const [addNotes, setAddNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Worker Profile / Edit Modal State
  const [selectedWorker, setSelectedWorker] = useState<Worker | null>(null);
  const [isEditingWorker, setIsEditingWorker] = useState(false);
  const [editName, setEditName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editWage, setEditWage] = useState('');
  const [editJoiningDate, setEditJoiningDate] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [editNotes, setEditNotes] = useState('');
  const [editError, setEditError] = useState<string | null>(null);

  const activeCount = useMemo(() => workers.filter((w) => w.isActive).length, [workers]);
  const inactiveCount = useMemo(() => workers.filter((w) => !w.isActive).length, [workers]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workers.filter((w) => {
      const matchesTab =
        filter === 'all' || (filter === 'active' ? w.isActive : !w.isActive);
      const matchesQuery =
        !q || w.name.toLowerCase().includes(q) || (w.mobile && w.mobile.toLowerCase().includes(q));
      return matchesTab && matchesQuery;
    });
  }, [workers, filter, search]);

  const openAddModal = () => {
    setAddName('');
    setAddMobile('');
    setAddWage('');
    setAddJoiningDate(todayISO);
    setAddNotes('');
    setFormError(null);
    setShowAddModal(true);
  };

  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFormError(null);

    const trimmedName = addName.trim();
    if (!trimmedName) {
      setFormError('Worker name is required.');
      return;
    }

    const wageResult = parseRupeesToPaise(addWage);
    if (!wageResult.valid || wageResult.paise === null) {
      setFormError(wageResult.error ?? 'Enter a valid daily wage.');
      return;
    }

    if (!addJoiningDate) {
      setFormError('Joining date is required.');
      return;
    }

    setSubmitting(true);
    try {
      await createWorker(user.uid, {
        name: trimmedName,
        mobile: addMobile.trim() || undefined,
        dailyWagePaise: wageResult.paise,
        joiningDate: addJoiningDate,
        notes: addNotes.trim() || undefined,
      });
      setShowAddModal(false);
      setBannerSuccess(`Added ${trimmedName} (${formatINR(wageResult.paise)}/day).`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save worker.');
    } finally {
      setSubmitting(false);
    }
  };

  const openWorkerProfile = (worker: Worker) => {
    setSelectedWorker(worker);
    setIsEditingWorker(false);
    setEditName(worker.name);
    setEditMobile(worker.mobile ?? '');
    setEditWage(paiseToInputString(worker.dailyWagePaise));
    setEditJoiningDate(worker.joiningDate);
    setEditIsActive(worker.isActive);
    setEditNotes(worker.notes ?? '');
    setEditError(null);
  };

  const handleUpdateWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedWorker) return;
    setEditError(null);

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError('Worker name is required.');
      return;
    }

    const wageResult = parseRupeesToPaise(editWage);
    if (!wageResult.valid || wageResult.paise === null) {
      setEditError(wageResult.error ?? 'Enter a valid daily wage.');
      return;
    }

    setSubmitting(true);
    try {
      await updateWorker(user.uid, selectedWorker, {
        name: trimmedName,
        mobile: editMobile.trim(),
        dailyWagePaise: wageResult.paise,
        joiningDate: editJoiningDate,
        isActive: editIsActive,
        notes: editNotes.trim(),
      });
      setSelectedWorker({
        ...selectedWorker,
        name: trimmedName,
        mobile: editMobile.trim(),
        dailyWagePaise: wageResult.paise,
        joiningDate: editJoiningDate,
        isActive: editIsActive,
        notes: editNotes.trim(),
      });
      setIsEditingWorker(false);
      setBannerSuccess(`Updated profile for ${trimmedName}.`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update worker.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedWorkerTotals = useMemo(() => {
    if (!selectedWorker) return { totalEarnedPaise: 0, totalPaidPaise: 0, pendingPaise: 0 };
    return getWorkerTotals(selectedWorker.id);
  }, [selectedWorker, getWorkerTotals]);

  const selectedWorkerAttendance = useMemo(() => {
    if (!selectedWorker) return [];
    return seasonAttendance
      .filter((a) => a.workerId === selectedWorker.id)
      .slice(0, 10);
  }, [selectedWorker, seasonAttendance]);

  const selectedWorkerPayments = useMemo(() => {
    if (!selectedWorker) return [];
    return seasonPayments
      .filter((p) => p.workerId === selectedWorker.id)
      .slice(0, 10);
  }, [selectedWorker, seasonPayments]);

  return (
    <div className="flex flex-col gap-4">
      {/* Page Title & Add Worker CTA */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col">
          <h1 className="font-headline text-[24px] leading-[30px] font-bold text-on-surface">
            Workers
          </h1>
          <span className="font-body text-[14px] text-on-surface-variant">
            Individual daily wages &amp; balances
            {selectedSeason ? ` · ${selectedSeason.name}` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-on-primary-container transition-colors shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            person_add
          </span>
          <span>Add Worker</span>
        </button>
      </div>

      {bannerSuccess && (
        <div
          role="status"
          className="bg-success-container text-on-success-container border border-success/30 rounded-xl px-4 py-3 flex items-center justify-between gap-2 text-[14px]"
        >
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              check_circle
            </span>
            <span>{bannerSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerSuccess(null)}
            className="text-[12px] font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Search Bar */}
      <label className="flex flex-col gap-1.5 w-full">
        <span className="sr-only">Search workers</span>
        <div className="relative flex items-center">
          <span
            className="material-symbols-outlined text-secondary-text text-[20px] absolute left-3.5 pointer-events-none"
            aria-hidden="true"
          >
            search
          </span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search workers by name"
            className="w-full min-h-[48px] pl-10 pr-3.5 py-2.5 rounded-xl bg-surface-container text-on-surface-container border border-outline focus:border-primary focus:ring-2 focus:ring-primary/20 focus:outline-none font-body text-[16px] placeholder:text-secondary-text"
          />
        </div>
      </label>

      {/* Active / Inactive Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Filter workers by status">
        {(
          [
            { id: 'active', label: `Active (${activeCount})` },
            { id: 'inactive', label: `Inactive (${inactiveCount})` },
            { id: 'all', label: `All (${workers.length})` },
          ] as const
        ).map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-4 py-1.5 rounded-full font-label text-[13px] font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-primary text-on-primary border-primary'
                  : 'bg-surface-container text-on-surface-variant border-outline-variant hover:border-primary'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Worker List */}
      {loading ? (
        <div className="flex flex-col gap-3 animate-pulse">
          <div className="h-20 bg-surface-container rounded-xl border border-outline-variant" />
          <div className="h-20 bg-surface-container rounded-xl border border-outline-variant" />
        </div>
      ) : workers.length === 0 ? (
        <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-3">
          <span className="material-symbols-outlined text-primary text-[32px]" aria-hidden="true">
            group_add
          </span>
          <div className="flex flex-col gap-1 max-w-xs">
            <h2 className="font-title text-[16px] font-semibold text-on-surface-container">
              No workers added yet
            </h2>
            <p className="text-[14px] text-secondary-text">
              Add your farm workers with their individual daily wage rates to start tracking attendance.
            </p>
          </div>
          <button
            type="button"
            onClick={openAddModal}
            className="min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-label text-[14px] font-semibold"
          >
            Add First Worker
          </button>
        </div>
      ) : filteredWorkers.length === 0 ? (
        <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-2">
          <span className="material-symbols-outlined text-secondary-text text-[28px]" aria-hidden="true">
            search_off
          </span>
          <p className="font-title text-[16px] font-semibold text-on-surface-container">
            No matching workers found
          </p>
          <p className="font-body text-[14px] text-secondary-text">
            Try another name or switch the Active/Inactive filter.
          </p>
        </div>
      ) : (
        <section className="flex flex-col gap-3" aria-label="Worker directory">
          {filteredWorkers.map((worker) => {
            const totals = getWorkerTotals(worker.id);
            const hasPending = totals.pendingPaise > 0;
            return (
              <button
                key={worker.id}
                type="button"
                onClick={() => openWorkerProfile(worker)}
                className={`w-full text-left bg-surface-container text-on-surface-container border border-outline-variant rounded-xl p-4 shadow-sm hover:border-primary transition-colors ${
                  worker.isActive ? '' : 'opacity-80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-title text-[16px] font-semibold text-on-surface-container truncate">
                        {worker.name}
                      </h2>
                      <span
                        className={`text-[12px] font-semibold ${
                          worker.isActive ? 'text-success' : 'text-secondary-text'
                        }`}
                      >
                        · {worker.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                    <span className="font-body text-[14px] text-secondary-text tabular-nums">
                      Daily wage: {formatINR(worker.dailyWagePaise)}/day
                      {worker.mobile ? ` · ${worker.mobile}` : ''}
                    </span>
                  </div>

                  <div className="flex flex-col items-end shrink-0">
                    <span
                      className={`font-title text-[16px] font-bold tabular-nums ${
                        hasPending
                          ? 'text-warning'
                          : totals.pendingPaise < 0
                            ? 'text-primary'
                            : 'text-success'
                      }`}
                    >
                      {formatINR(Math.abs(totals.pendingPaise))}
                    </span>
                    <span className="font-label text-[12px] font-semibold text-secondary-text">
                      {hasPending ? 'Pending' : totals.pendingPaise < 0 ? 'Advance' : 'Settled'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </section>
      )}

      {/* Add Worker Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-worker-title"
        >
          <form
            onSubmit={handleAddWorker}
            className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-4 max-h-[90vh] overflow-y-auto shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="add-worker-title" className="font-headline text-[20px] font-bold text-on-surface">
                Add Worker
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close modal"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            {formError && (
              <div role="alert" className="bg-error-container text-on-error-container rounded-lg px-3.5 py-2.5 text-[14px]">
                {formError}
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Worker Name *</span>
              <input
                type="text"
                required
                maxLength={80}
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder="e.g. Ravi Kumar"
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] focus:border-primary focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Daily Wage (₹) *</span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={addWage}
                  onChange={(e) => setAddWage(e.target.value)}
                  placeholder="500"
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] tabular-nums focus:border-primary focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Joining Date *</span>
                <input
                  type="date"
                  required
                  value={addJoiningDate}
                  onChange={(e) => setAddJoiningDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] focus:border-primary focus:outline-none"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Mobile Number (optional)</span>
              <input
                type="tel"
                maxLength={20}
                value={addMobile}
                onChange={(e) => setAddMobile(e.target.value)}
                placeholder="9876543210"
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] focus:border-primary focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Notes (optional)</span>
              <textarea
                rows={2}
                maxLength={300}
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
                placeholder="Work specialization or remarks"
                className="px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] focus:border-primary focus:outline-none"
              />
            </label>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline text-on-surface font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Worker'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Worker Profile & Edit Modal */}
      {selectedWorker && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="worker-profile-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-lg p-5 flex flex-col gap-4 max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col">
                <h2 id="worker-profile-title" className="font-headline text-[20px] font-bold text-on-surface">
                  {selectedWorker.name}
                </h2>
                <span className="text-[13px] text-secondary-text">
                  {selectedWorker.isActive ? 'Active Worker' : 'Inactive Worker'} · Joined{' '}
                  {formatDisplayDate(selectedWorker.joiningDate)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedWorker(null)}
                aria-label="Close profile"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            {!isEditingWorker ? (
              <>
                <div className="grid grid-cols-3 gap-2.5 text-center">
                  <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3">
                    <div className="text-[12px] text-secondary-text font-semibold">Earned</div>
                    <div className="font-headline text-[17px] font-bold text-on-surface tabular-nums">
                      {formatINR(selectedWorkerTotals.totalEarnedPaise)}
                    </div>
                  </div>
                  <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3">
                    <div className="text-[12px] text-secondary-text font-semibold">Paid</div>
                    <div className="font-headline text-[17px] font-bold text-success tabular-nums">
                      {formatINR(selectedWorkerTotals.totalPaidPaise)}
                    </div>
                  </div>
                  <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3">
                    <div className="text-[12px] text-secondary-text font-semibold">
                      {selectedWorkerTotals.pendingPaise < 0 ? 'Advance' : 'Pending'}
                    </div>
                    <div
                      className={`font-headline text-[17px] font-bold tabular-nums ${
                        selectedWorkerTotals.pendingPaise > 0
                          ? 'text-warning'
                          : selectedWorkerTotals.pendingPaise < 0
                            ? 'text-primary'
                            : 'text-success'
                      }`}
                    >
                      {formatINR(Math.abs(selectedWorkerTotals.pendingPaise))}
                    </div>
                  </div>
                </div>

                <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3.5 flex flex-col gap-1.5 text-[14px]">
                  <div className="flex justify-between">
                    <span className="text-secondary-text">Current Daily Wage</span>
                    <span className="font-semibold tabular-nums">
                      {formatINR(selectedWorker.dailyWagePaise)}/day
                    </span>
                  </div>
                  {selectedWorker.mobile && (
                    <div className="flex justify-between">
                      <span className="text-secondary-text">Mobile</span>
                      <span className="font-semibold">{selectedWorker.mobile}</span>
                    </div>
                  )}
                  {selectedWorker.notes && (
                    <div className="pt-1 text-on-surface-variant text-[13px]">
                      Notes: {selectedWorker.notes}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingWorker(true)}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline text-on-surface font-semibold text-[14px]"
                  >
                    Edit Profile &amp; Wage
                  </button>
                  {selectedSeason?.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => {
                        const id = selectedWorker.id;
                        setSelectedWorker(null);
                        onGoToPayWorker(id);
                      }}
                      className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px]"
                    >
                      {selectedWorkerTotals.pendingPaise > 0 ? 'Pay Worker' : 'Pay / Advance'}
                    </button>
                  )}
                </div>

                {/* Recent Season Records */}
                {selectedSeason && (
                  <div className="flex flex-col gap-3 pt-1">
                    <div>
                      <h3 className="font-title text-[14px] font-semibold text-on-surface mb-1.5">
                        Attendance in {selectedSeason.name}
                      </h3>
                      {selectedWorkerAttendance.length === 0 ? (
                        <p className="text-[13px] text-secondary-text">
                          No attendance recorded in this season.
                        </p>
                      ) : (
                        <ul className="border border-outline-variant rounded-xl divide-y divide-outline-variant text-[13px]">
                          {selectedWorkerAttendance.map((att) => (
                            <li key={att.id} className="px-3 py-2 flex items-center justify-between">
                              <span>
                                {formatDisplayDate(att.workDate)} ·{' '}
                                <span className="capitalize font-semibold">{att.attendanceType}</span>
                                {' '}(Rate: {formatINR(att.wageRatePaise)})
                              </span>
                              <span className="font-semibold tabular-nums">
                                {formatINR(att.earnedWagePaise)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <h3 className="font-title text-[14px] font-semibold text-on-surface mb-1.5">
                        Payments in {selectedSeason.name}
                      </h3>
                      {selectedWorkerPayments.length === 0 ? (
                        <p className="text-[13px] text-secondary-text">
                          No payments recorded in this season.
                        </p>
                      ) : (
                        <ul className="border border-outline-variant rounded-xl divide-y divide-outline-variant text-[13px]">
                          {selectedWorkerPayments.map((pay) => (
                            <li key={pay.id} className="px-3 py-2 flex items-center justify-between">
                              <span>
                                {formatDisplayDate(pay.paymentDate)} · {pay.paymentMethod.toUpperCase()}
                              </span>
                              <span className="font-semibold text-success tabular-nums">
                                {formatINR(pay.amountPaise)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <form onSubmit={handleUpdateWorker} className="flex flex-col gap-3.5">
                {editError && (
                  <div role="alert" className="bg-error-container text-on-error-container rounded-lg px-3.5 py-2.5 text-[14px]">
                    {editError}
                  </div>
                )}

                <div className="bg-primary-tint text-on-primary-container rounded-lg px-3 py-2 text-[12px]">
                  Updating a worker’s daily wage applies only to future attendance. Previously saved
                  attendance records keep their recorded rate.
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[13px] font-semibold text-on-surface-variant">Worker Name *</span>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                  />
                </label>

                <div className="grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] font-semibold text-on-surface-variant">Daily Wage (₹) *</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      required
                      value={editWage}
                      onChange={(e) => setEditWage(e.target.value)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px] tabular-nums"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-[13px] font-semibold text-on-surface-variant">Joining Date *</span>
                    <input
                      type="date"
                      required
                      value={editJoiningDate}
                      onChange={(e) => setEditJoiningDate(e.target.value)}
                      className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                    />
                  </label>
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-[13px] font-semibold text-on-surface-variant">Mobile Number</span>
                  <input
                    type="tel"
                    maxLength={20}
                    value={editMobile}
                    onChange={(e) => setEditMobile(e.target.value)}
                    className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                  />
                </label>

                <label className="flex items-center gap-2.5 py-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsActive}
                    onChange={(e) => setEditIsActive(e.target.checked)}
                    className="w-4 h-4 rounded border-outline text-primary focus:ring-primary"
                  />
                  <span className="text-[14px] font-semibold text-on-surface">
                    Active worker (appears in daily attendance list)
                  </span>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[13px] font-semibold text-on-surface-variant">Notes</span>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                  />
                </label>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsEditingWorker(false)}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline text-on-surface font-semibold text-[14px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px] disabled:opacity-60"
                  >
                    {submitting ? 'Saving...' : 'Update Worker'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
