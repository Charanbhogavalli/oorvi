import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildAttendanceDocId,
  calculateAttendanceWage,
  formatDisplayDate,
  formatINR,
  validateDateWithinSeason,
} from '../lib/calculations';
import {
  fetchAttendanceCorrections,
  saveDailyAttendanceSession,
} from '../services/firestoreService';
import type { AttendanceCorrection, AttendanceRecord, AttendanceType, Worker } from '../types/domain';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';

interface DailyAttendanceScreenProps {
  onBack: () => void;
}

function addDaysISO(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function DailyAttendanceScreen({ onBack }: DailyAttendanceScreenProps) {
  const { user } = useAuth();
  const { selectedSeason, workers, seasonAttendance, todayISO } = useFarmData();

  const initialDate = useMemo(() => {
    if (!selectedSeason) return todayISO;
    if (todayISO < selectedSeason.startDate) return selectedSeason.startDate;
    if (selectedSeason.endDate && todayISO > selectedSeason.endDate) return selectedSeason.endDate;
    return todayISO;
  }, [selectedSeason, todayISO]);

  const [workDate, setWorkDate] = useState(initialDate);
  const [workerSearch, setWorkerSearch] = useState('');
  const [draftChoices, setDraftChoices] = useState<Record<string, AttendanceType | undefined>>({});
  const [saving, setSaving] = useState(false);
  const [saveProgress, setSaveProgress] = useState<{ completed: number; total: number } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Correction confirmation dialog
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [correctionReason, setCorrectionReason] = useState('');

  // History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [auditAttendanceId, setAuditAttendanceId] = useState<string | null>(null);
  const [auditCorrections, setAuditCorrections] = useState<AttendanceCorrection[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  const lastContextKeyRef = useRef<string>('');

  useEffect(() => {
    setWorkDate(initialDate);
  }, [initialDate]);

  // Existing records for selected date & season
  const existingByWorker = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const rec of seasonAttendance) {
      if (rec.workDate === workDate) {
        map.set(rec.workerId, rec);
      }
    }
    return map;
  }, [seasonAttendance, workDate]);

  // Workers shown for this date: all active workers + any inactive worker who already has a record on this date
  const sessionWorkers = useMemo(() => {
    return workers.filter((w) => w.isActive || existingByWorker.has(w.id));
  }, [workers, existingByWorker]);

  const visibleWorkers = useMemo(() => {
    const q = workerSearch.trim().toLowerCase();
    if (!q) return sessionWorkers;
    return sessionWorkers.filter((w) => w.name.toLowerCase().includes(q));
  }, [sessionWorkers, workerSearch]);

  // Sync draft choices cleanly on date/season switch; preserve unsaved picks when snapshots stream on same date
  useEffect(() => {
    const contextKey = `${selectedSeason?.id ?? ''}__${workDate}`;
    const isNewContext = lastContextKeyRef.current !== contextKey;
    lastContextKeyRef.current = contextKey;

    if (isNewContext) {
      const next: Record<string, AttendanceType | undefined> = {};
      for (const w of sessionWorkers) {
        const saved = existingByWorker.get(w.id);
        if (saved) {
          next[w.id] = saved.attendanceType;
        }
      }
      setDraftChoices(next);
      setErrorMsg(null);
      setSuccessMsg(null);
      return;
    }

    setDraftChoices((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const w of sessionWorkers) {
        const saved = existingByWorker.get(w.id);
        if (saved && next[w.id] === undefined) {
          next[w.id] = saved.attendanceType;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [workDate, selectedSeason?.id, existingByWorker, sessionWorkers]);

  const dateValidation = useMemo(() => {
    if (!selectedSeason) return { valid: false, error: 'No season selected.' };
    return validateDateWithinSeason(workDate, selectedSeason);
  }, [workDate, selectedSeason]);

  const isClosed = selectedSeason?.status === 'closed';

  // Live totals from draft choices using central calculateAttendanceWage
  const summary = useMemo(() => {
    let present = 0;
    let half = 0;
    let absent = 0;
    let unmarked = 0;
    let totalPaise = 0;

    for (const w of sessionWorkers) {
      const choice = draftChoices[w.id];
      if (!choice) {
        unmarked++;
        continue;
      }
      const saved = existingByWorker.get(w.id);
      const effectiveRatePaise = saved ? saved.wageRatePaise : w.dailyWagePaise;
      const earned = calculateAttendanceWage(effectiveRatePaise, choice);
      totalPaise += earned;
      if (choice === 'full') present++;
      else if (choice === 'half') half++;
      else absent++;
    }

    return { present, half, absent, unmarked, totalPaise };
  }, [sessionWorkers, draftChoices, existingByWorker]);

  const pendingCorrections = useMemo(() => {
    const list: Array<{ worker: Worker; prev: AttendanceType; next: AttendanceType }> = [];
    for (const w of sessionWorkers) {
      const saved = existingByWorker.get(w.id);
      const next = draftChoices[w.id];
      if (saved && next && saved.attendanceType !== next) {
        list.push({ worker: w, prev: saved.attendanceType, next });
      }
    }
    return list;
  }, [sessionWorkers, existingByWorker, draftChoices]);

  const hasUnsavedNew = useMemo(() => {
    return sessionWorkers.some((w) => !existingByWorker.has(w.id) && Boolean(draftChoices[w.id]));
  }, [sessionWorkers, existingByWorker, draftChoices]);

  const hasAnyChange = pendingCorrections.length > 0 || hasUnsavedNew;

  const handleSetChoice = (workerId: string, choice: AttendanceType) => {
    if (isClosed) return;
    setSuccessMsg(null);
    setErrorMsg(null);
    setDraftChoices((prev) => ({ ...prev, [workerId]: choice }));
  };

  const handleMarkRemainingFull = () => {
    if (isClosed) return;
    setSuccessMsg(null);
    setErrorMsg(null);
    setDraftChoices((prev) => {
      const next = { ...prev };
      for (const w of sessionWorkers) {
        if (!next[w.id]) next[w.id] = 'full';
      }
      return next;
    });
  };

  const performSave = async (allowCorrection: boolean) => {
    if (!user || !selectedSeason) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    if (!dateValidation.valid) {
      setErrorMsg(dateValidation.error ?? 'Invalid attendance date.');
      return;
    }

    if (summary.unmarked > 0) {
      setErrorMsg(
        `Please select Full Day, Half Day, or Absent for all ${sessionWorkers.length} workers before saving.`
      );
      return;
    }

    const entries = sessionWorkers
      .filter((w) => {
        const saved = existingByWorker.get(w.id);
        const choice = draftChoices[w.id];
        return Boolean(choice) && (!saved || saved.attendanceType !== choice);
      })
      .map((w) => ({
        worker: w,
        attendanceType: draftChoices[w.id]!,
      }));

    if (entries.length === 0) {
      setSuccessMsg(`Attendance for ${formatDisplayDate(workDate)} is already up to date.`);
      return;
    }

    setSaving(true);
    setSaveProgress({ completed: 0, total: entries.length });
    try {
      const res = await saveDailyAttendanceSession(user.uid, {
        season: selectedSeason,
        workDate,
        entries,
        allowExplicitCorrection: allowCorrection,
        correctionReason: correctionReason.trim() || undefined,
        onProgress: (completed, total) => setSaveProgress({ completed, total }),
      });
      setConfirmOpen(false);
      setCorrectionReason('');
      setSuccessMsg(
        `Attendance saved for ${formatDisplayDate(workDate)} (${res.createdCount} new, ${res.updatedCount} updated).`
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save attendance.');
    } finally {
      setSaving(false);
      setSaveProgress(null);
    }
  };

  const handleSaveClick = () => {
    if (summary.unmarked > 0) {
      setErrorMsg(
        `Please select attendance for all ${summary.unmarked} unmarked worker${summary.unmarked === 1 ? '' : 's'} before saving.`
      );
      return;
    }
    if (pendingCorrections.length > 0) {
      setConfirmOpen(true);
      return;
    }
    void performSave(false);
  };

  // Attendance History grouped by date
  const historyDates = useMemo(() => {
    const byDate = new Map<
      string,
      { date: string; records: AttendanceRecord[]; totalPaise: number; corrections: number }
    >();
    for (const rec of seasonAttendance) {
      const item = byDate.get(rec.workDate) ?? {
        date: rec.workDate,
        records: [],
        totalPaise: 0,
        corrections: 0,
      };
      item.records.push(rec);
      item.totalPaise += rec.earnedWagePaise;
      item.corrections += rec.correctionCount ?? 0;
      byDate.set(rec.workDate, item);
    }
    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [seasonAttendance]);

  const openCorrectionAudit = async (attendanceId: string) => {
    if (!user) return;
    setAuditAttendanceId(attendanceId);
    setAuditLoading(true);
    try {
      const list = await fetchAttendanceCorrections(user.uid, attendanceId);
      setAuditCorrections(list);
    } catch {
      setAuditCorrections([]);
    } finally {
      setAuditLoading(false);
    }
  };

  const prevDate = addDaysISO(workDate, -1);
  const nextDate = addDaysISO(workDate, 1);
  const canPrev = selectedSeason ? prevDate >= selectedSeason.startDate : true;
  const effectiveTodayMax =
    selectedSeason && todayISO < selectedSeason.startDate ? selectedSeason.startDate : todayISO;
  const maxAllowedDate = selectedSeason?.endDate
    ? selectedSeason.endDate < effectiveTodayMax
      ? selectedSeason.endDate
      : effectiveTodayMax
    : effectiveTodayMax;
  const canNext = nextDate <= maxAllowedDate;

  return (
    <div className="min-h-screen flex flex-col max-w-md md:max-w-3xl lg:max-w-4xl mx-auto">
      {/* Contextual Task Header */}
      <header className="sticky top-0 z-30 bg-surface-container border-b border-outline-variant px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Home"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface hover:bg-surface-container-low transition-colors shrink-0"
          >
            <span className="material-symbols-outlined text-[22px]" aria-hidden="true">
              arrow_back
            </span>
          </button>
          <div className="flex flex-col min-w-0">
            <h1 className="font-title text-[18px] leading-tight font-bold text-on-surface truncate">
              Daily Attendance
            </h1>
            <span className="font-label text-[12px] font-semibold text-secondary-text truncate">
              {selectedSeason ? selectedSeason.name : 'No Season'}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className="inline-flex items-center gap-1 min-h-[40px] px-3 py-1.5 rounded-lg bg-primary-tint text-primary font-label text-[13px] font-semibold hover:bg-primary-container transition-colors shrink-0"
        >
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            history
          </span>
          <span>History</span>
        </button>
      </header>

      <main className="flex-1 px-4 pt-4 pb-44 flex flex-col gap-4">
        {!selectedSeason ? (
          <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center">
            <p className="text-[15px] text-secondary-text">
              Create or select a season first before recording attendance.
            </p>
          </div>
        ) : (
          <>
            {/* Date Selector Card */}
            <section
              className="bg-surface-container border border-outline-variant rounded-xl p-3 flex items-center justify-between gap-2"
              aria-label="Attendance date"
            >
              <button
                type="button"
                disabled={!canPrev}
                onClick={() => setWorkDate(prevDate)}
                aria-label="Previous day"
                className="w-10 h-10 rounded-lg flex items-center justify-center text-on-surface hover:bg-surface-container-low disabled:text-outline disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  chevron_left
                </span>
              </button>

              <div className="flex items-center gap-2">
                <span className="material-symbols-outlined text-primary text-[20px]" aria-hidden="true">
                  calendar_today
                </span>
                <input
                  type="date"
                  value={workDate}
                  min={selectedSeason.startDate}
                  max={maxAllowedDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  aria-label="Select attendance date"
                  className="font-title text-[15px] font-semibold text-on-surface-container bg-transparent border-none focus:outline-none tabular-nums"
                />
              </div>

              <button
                type="button"
                disabled={!canNext}
                onClick={() => setWorkDate(nextDate)}
                aria-label="Next day"
                className="w-10 h-10 rounded-lg flex items-center justify-center text-on-surface hover:bg-surface-container-low disabled:text-outline disabled:cursor-not-allowed"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  chevron_right
                </span>
              </button>
            </section>

            {isClosed && (
              <div className="bg-warning-container text-on-warning-container border border-warning/30 rounded-xl px-4 py-3 text-[13px] font-semibold">
                {selectedSeason.name} is closed. Attendance records are read-only.
              </div>
            )}

            {!isClosed && !dateValidation.valid && (
              <div role="alert" className="bg-error-container text-on-error-container rounded-xl px-4 py-3 text-[13px] font-semibold">
                {dateValidation.error}
              </div>
            )}

            {successMsg && (
              <div
                role="status"
                className="bg-success-container text-on-success-container border border-success/30 rounded-xl px-4 py-3 flex items-center gap-2.5"
              >
                <span
                  className="material-symbols-outlined text-[20px]"
                  style={{ fontVariationSettings: "'FILL' 1" }}
                  aria-hidden="true"
                >
                  check_circle
                </span>
                <span className="font-label text-[13px] font-semibold">{successMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-xl px-4 py-3 text-[13px] font-semibold"
              >
                {errorMsg}
              </div>
            )}

            {existingByWorker.size > 0 && !isClosed && (
              <div className="bg-primary-tint text-on-primary-container border border-primary/20 rounded-xl px-4 py-2.5 flex items-center justify-between gap-2 text-[13px]">
                <span>
                  Saved attendance loaded for {formatDisplayDate(workDate)}. Changes require confirmation.
                </span>
              </div>
            )}

            {!isClosed && sessionWorkers.length > 0 && summary.unmarked > 0 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] text-secondary-text">
                  {summary.unmarked} worker{summary.unmarked === 1 ? '' : 's'} not marked yet
                </span>
                <button
                  type="button"
                  onClick={handleMarkRemainingFull}
                  className="text-[13px] font-semibold text-primary hover:underline"
                >
                  Mark remaining Full Day
                </button>
              </div>
            )}

            {sessionWorkers.length > 8 && (
              <label className="relative flex items-center">
                <span
                  className="material-symbols-outlined text-secondary-text text-[20px] absolute left-3.5 pointer-events-none"
                  aria-hidden="true"
                >
                  search
                </span>
                <input
                  type="search"
                  value={workerSearch}
                  onChange={(e) => setWorkerSearch(e.target.value)}
                  placeholder={`Search ${sessionWorkers.length} workers by name`}
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2 rounded-xl bg-surface-container text-on-surface-container border border-outline-variant focus:border-primary focus:outline-none text-[15px]"
                />
              </label>
            )}

            {/* Active Workers List */}
            {sessionWorkers.length === 0 ? (
              <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-2">
                <span className="material-symbols-outlined text-secondary-text text-[28px]" aria-hidden="true">
                  group
                </span>
                <p className="font-title text-[16px] font-semibold text-on-surface">
                  No active workers found
                </p>
                <p className="text-[14px] text-secondary-text">
                  Add active workers in the Workers tab before marking daily attendance.
                </p>
              </div>
            ) : visibleWorkers.length === 0 ? (
              <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center text-[14px] text-secondary-text">
                No workers matching "{workerSearch}".
              </div>
            ) : (
              <section aria-label="Active workers attendance" className="flex flex-col gap-3">
                {visibleWorkers.map((worker) => {
                  const saved = existingByWorker.get(worker.id);
                  const choice = draftChoices[worker.id];
                  const ratePaise = saved ? saved.wageRatePaise : worker.dailyWagePaise;
                  const earnedPaise = choice ? calculateAttendanceWage(ratePaise, choice) : null;
                  const earnedClass =
                    choice === 'full'
                      ? 'text-success'
                      : choice === 'half'
                        ? 'text-warning'
                        : 'text-secondary-text';

                  return (
                    <article
                      key={worker.id}
                      className="bg-surface-container border border-outline-variant rounded-xl p-3.5 shadow-sm flex flex-col gap-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-col">
                          <div className="flex items-center gap-2">
                            <h2 className="font-title text-[16px] font-semibold text-on-surface-container">
                              {worker.name}
                            </h2>
                            {saved && (
                              <span className="text-[12px] text-secondary-text">
                                · Saved{saved.correctionCount > 0 ? ` (edited ${saved.correctionCount}×)` : ''}
                              </span>
                            )}
                          </div>
                          <span className="font-body text-[14px] text-secondary-text tabular-nums">
                            {saved ? 'Recorded rate' : 'Daily wage'}: {formatINR(ratePaise)}/day
                          </span>
                        </div>
                        <span className={`font-headline text-[20px] font-bold tabular-nums ${earnedClass}`}>
                          {earnedPaise !== null ? formatINR(earnedPaise) : '—'}
                        </span>
                      </div>

                      <div
                        className="grid grid-cols-3 gap-2"
                        role="group"
                        aria-label={`Attendance status for ${worker.name}`}
                      >
                        <button
                          type="button"
                          disabled={isClosed}
                          onClick={() => handleSetChoice(worker.id, 'full')}
                          className={`min-h-[44px] rounded-lg font-label text-[13px] font-semibold border transition-colors ${
                            choice === 'full'
                              ? 'bg-success text-on-success border-success'
                              : 'bg-surface-container text-on-surface-variant border-outline hover:border-success'
                          } disabled:opacity-60`}
                        >
                          Full Day
                        </button>
                        <button
                          type="button"
                          disabled={isClosed}
                          onClick={() => handleSetChoice(worker.id, 'half')}
                          className={`min-h-[44px] rounded-lg font-label text-[13px] font-semibold border transition-colors ${
                            choice === 'half'
                              ? 'bg-warning text-on-warning border-warning'
                              : 'bg-surface-container text-on-surface-variant border-outline hover:border-warning'
                          } disabled:opacity-60`}
                        >
                          Half Day
                        </button>
                        <button
                          type="button"
                          disabled={isClosed}
                          onClick={() => handleSetChoice(worker.id, 'absent')}
                          className={`min-h-[44px] rounded-lg font-label text-[13px] font-semibold border transition-colors ${
                            choice === 'absent'
                              ? 'bg-error text-on-error border-error'
                              : 'bg-surface-container text-on-surface-variant border-outline hover:border-error'
                          } disabled:opacity-60`}
                        >
                          Absent
                        </button>
                      </div>

                      {saved && saved.correctionCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            void openCorrectionAudit(
                              buildAttendanceDocId(selectedSeason.id, worker.id, workDate)
                            )
                          }
                          className="self-start text-[12px] font-semibold text-primary hover:underline"
                        >
                          View correction audit log
                        </button>
                      )}
                    </article>
                  );
                })}
              </section>
            )}
          </>
        )}
      </main>

      {/* Sticky Bottom Summary & Save Bar */}
      {selectedSeason && sessionWorkers.length > 0 && (
        <footer className="fixed bottom-0 left-0 right-0 z-30 bg-surface-container border-t border-outline-variant px-4 py-3">
          <div className="max-w-md md:max-w-3xl lg:max-w-4xl mx-auto flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2 text-sm flex-wrap">
              <div className="flex items-center gap-3">
                <span className="font-label text-[13px] font-semibold text-success tabular-nums">
                  {summary.present} Present
                </span>
                <span className="font-label text-[13px] font-semibold text-warning tabular-nums">
                  {summary.half} Half
                </span>
                <span className="font-label text-[13px] font-semibold text-error tabular-nums">
                  {summary.absent} Absent
                </span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-label text-[12px] font-semibold text-secondary-text">
                  Day Total:
                </span>
                <span className="font-headline text-[20px] font-bold text-on-surface-container tabular-nums">
                  {formatINR(summary.totalPaise)}
                </span>
              </div>
            </div>

            {!isClosed && (
              <button
                type="button"
                disabled={saving || !dateValidation.valid || (!hasAnyChange && summary.unmarked === 0)}
                onClick={handleSaveClick}
                className="w-full inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-[10px] bg-primary text-on-primary font-label text-[15px] font-semibold hover:bg-on-primary-container active:scale-[0.99] transition-colors disabled:opacity-50"
              >
                {saving
                  ? saveProgress
                    ? `Saving ${saveProgress.completed} / ${saveProgress.total} workers...`
                    : 'Saving Attendance...'
                  : pendingCorrections.length > 0
                    ? `Confirm Corrections (${pendingCorrections.length})`
                    : hasAnyChange
                      ? 'Save Attendance'
                      : 'Attendance Saved'}
              </button>
            )}
          </div>
        </footer>
      )}

      {/* Confirmation Dialog for Attendance Corrections */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="corr-confirm-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-4 shadow-xl">
            <h2 id="corr-confirm-title" className="font-headline text-[20px] font-bold text-on-surface">
              Confirm Attendance Correction
            </h2>
            <p className="text-[14px] text-on-surface-variant">
              You are modifying previously saved attendance for {formatDisplayDate(workDate)}. A
              permanent correction audit record will be saved.
            </p>
            {errorMsg && (
              <div
                role="alert"
                className="bg-error-container text-on-error-container border border-error/30 rounded-lg px-3 py-2 text-[13px] font-semibold"
              >
                {errorMsg}
              </div>
            )}
            <ul className="bg-surface-container-low border border-outline-variant rounded-xl divide-y divide-outline-variant text-[13px] max-h-48 overflow-y-auto">
              {pendingCorrections.map((c) => (
                <li key={c.worker.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <span className="font-semibold">{c.worker.name}</span>
                  <span className="capitalize">
                    {c.prev} → <strong>{c.next}</strong>
                  </span>
                </li>
              ))}
            </ul>
            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">
                Correction note (optional)
              </span>
              <input
                type="text"
                maxLength={200}
                value={correctionReason}
                onChange={(e) => setCorrectionReason(e.target.value)}
                placeholder="e.g. Worker stayed for afternoon shift"
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[14px]"
              />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void performSave(true)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px] disabled:opacity-60"
              >
                {saving ? 'Updating...' : 'Save Correction'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Attendance History Modal */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="att-history-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-lg p-5 flex flex-col gap-4 max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 id="att-history-title" className="font-headline text-[20px] font-bold text-on-surface">
                Attendance History
              </h2>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close history"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            {historyDates.length === 0 ? (
              <p className="text-[14px] text-secondary-text py-4 text-center">
                No attendance records saved in {selectedSeason?.name} yet.
              </p>
            ) : (
              <ul className="border border-outline-variant rounded-xl divide-y divide-outline-variant">
                {historyDates.map((day) => (
                  <li key={day.date}>
                    <button
                      type="button"
                      onClick={() => {
                        setWorkDate(day.date);
                        setHistoryOpen(false);
                      }}
                      className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-surface-container-low transition-colors"
                    >
                      <div className="flex flex-col">
                        <span className="font-title text-[15px] font-semibold text-on-surface">
                          {formatDisplayDate(day.date)}
                        </span>
                        <span className="text-[13px] text-secondary-text">
                          {day.records.length} workers
                          {day.corrections > 0 ? ` · ${day.corrections} corrections` : ''}
                        </span>
                      </div>
                      <span className="font-title text-[15px] font-bold text-primary tabular-nums">
                        {formatINR(day.totalPaise)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Correction Audit Modal */}
      {auditAttendanceId && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="audit-log-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-4 max-h-[80vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <h2 id="audit-log-title" className="font-headline text-[18px] font-bold text-on-surface">
                Correction History
              </h2>
              <button
                type="button"
                onClick={() => setAuditAttendanceId(null)}
                aria-label="Close audit log"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            {auditLoading ? (
              <p className="text-[14px] text-secondary-text">Loading audit entries...</p>
            ) : auditCorrections.length === 0 ? (
              <p className="text-[14px] text-secondary-text">No correction entries found.</p>
            ) : (
              <ul className="border border-outline-variant rounded-xl divide-y divide-outline-variant text-[13px]">
                {auditCorrections.map((corr) => (
                  <li key={corr.id} className="px-3.5 py-2.5 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="capitalize font-semibold">
                        {corr.previousType} → {corr.newType}
                      </span>
                      <span className="tabular-nums font-semibold">
                        {formatINR(corr.previousEarnedPaise)} → {formatINR(corr.newEarnedPaise)}
                      </span>
                    </div>
                    {corr.reason && (
                      <span className="text-secondary-text">Reason: {corr.reason}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
