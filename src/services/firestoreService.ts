import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  buildAttendanceDocId,
  buildWorkerLedgerDocId,
  calculateAttendanceWage,
  validateDateWithinSeason,
  validatePaymentAgainstPending,
} from '../lib/calculations';
import type {
  AttendanceCorrection,
  AttendanceRecord,
  AttendanceType,
  ExpenseCategory,
  PaymentMethod,
  Season,
  UserProfile,
  Worker,
} from '../types/domain';

export function generateSafeId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw}`.slice(0, 64);
}

export async function ensureUserProfile(user: User): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists()) {
        const displayName = (user.displayName || user.email?.split('@')[0] || 'Farmer').trim().slice(0, 80);
        const profilePayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: displayName || 'Farmer',
          email: (user.email || '').slice(0, 160),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        tx.set(userRef, profilePayload);
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  updates: { displayName?: string; farmName?: string; activeSeasonId?: string }
): Promise<void> {
  const userRef = doc(db, 'users', uid);
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.displayName !== undefined) {
    const trimmed = updates.displayName.trim().slice(0, 80);
    if (trimmed) payload.displayName = trimmed;
  }
  if (updates.farmName !== undefined) {
    payload.farmName = updates.farmName.trim().slice(0, 100);
  }
  if (updates.activeSeasonId !== undefined) {
    payload.activeSeasonId = updates.activeSeasonId;
  }
  try {
    await updateDoc(userRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function createSeason(
  uid: string,
  input: { name: string; startDate: string; endDate?: string }
): Promise<string> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Season name is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
    throw new Error('Valid start date is required.');
  }
  if (input.endDate && input.endDate < input.startDate) {
    throw new Error('End date cannot be earlier than start date.');
  }

  const seasonId = generateSafeId('season');
  const seasonRef = doc(db, 'seasons', seasonId);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name,
    startDate: input.startDate,
    status: 'active',
    createdAt: serverTimestamp(),
  };
  if (input.endDate) {
    payload.endDate = input.endDate;
  }

  try {
    await setDoc(seasonRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `seasons/${seasonId}`);
  }

  // Persist user's newly created season as selected active season (best-effort)
  try {
    await updateUserProfile(uid, { activeSeasonId: seasonId });
  } catch {
    // Season was already persisted; FarmDataContext falls back to newest active season.
  }
  return seasonId;
}

export async function closeSeason(
  uid: string,
  season: Season,
  endDate: string
): Promise<void> {
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  if (season.status === 'closed') throw new Error('Season is already closed.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < season.startDate) {
    throw new Error(`Closing date must be on or after ${season.startDate}.`);
  }

  const seasonRef = doc(db, 'seasons', season.id);
  try {
    await updateDoc(seasonRef, {
      status: 'closed',
      endDate,
      closedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `seasons/${season.id}`);
  }
}

export async function createWorker(
  uid: string,
  input: {
    name: string;
    mobile?: string;
    dailyWagePaise: number;
    joiningDate: string;
    notes?: string;
  }
): Promise<string> {
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Worker name is required.');
  if (!Number.isSafeInteger(input.dailyWagePaise) || input.dailyWagePaise <= 0) {
    throw new Error('Daily wage must be a valid positive amount.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.joiningDate)) {
    throw new Error('Valid joining date is required.');
  }

  const workerId = generateSafeId('worker');
  const workerRef = doc(db, 'workers', workerId);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    name,
    dailyWagePaise: input.dailyWagePaise,
    joiningDate: input.joiningDate,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (input.mobile?.trim()) {
    payload.mobile = input.mobile.trim().slice(0, 20);
  }
  if (input.notes?.trim()) {
    payload.notes = input.notes.trim().slice(0, 300);
  }

  try {
    await setDoc(workerRef, payload);
    return workerId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `workers/${workerId}`);
  }
}

/**
 * Updates worker profile and current daily wage.
 * Never mutates historical attendance records.
 */
export async function updateWorker(
  uid: string,
  worker: Worker,
  input: {
    name: string;
    mobile?: string;
    dailyWagePaise: number;
    joiningDate: string;
    isActive: boolean;
    notes?: string;
  }
): Promise<void> {
  if (worker.ownerId !== uid) throw new Error('Unauthorized worker access.');
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Worker name is required.');
  if (!Number.isSafeInteger(input.dailyWagePaise) || input.dailyWagePaise <= 0) {
    throw new Error('Daily wage must be a valid positive amount.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.joiningDate)) {
    throw new Error('Valid joining date is required.');
  }

  const workerRef = doc(db, 'workers', worker.id);
  const payload: Record<string, unknown> = {
    name,
    dailyWagePaise: input.dailyWagePaise,
    joiningDate: input.joiningDate,
    isActive: input.isActive,
    mobile: input.mobile ? input.mobile.trim().slice(0, 20) : '',
    notes: input.notes ? input.notes.trim().slice(0, 300) : '',
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(workerRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workers/${worker.id}`);
  }
}

export async function saveWorkerAttendanceAtomic(
  uid: string,
  params: {
    season: Season;
    worker: Worker;
    workDate: string;
    attendanceType: AttendanceType;
    allowExplicitCorrection: boolean;
    correctionReason?: string;
  }
): Promise<{ status: 'created' | 'updated' | 'unchanged'; earnedWagePaise: number }> {
  const { season, worker, workDate, attendanceType, allowExplicitCorrection, correctionReason } = params;

  if (season.ownerId !== uid || worker.ownerId !== uid) {
    throw new Error('Unauthorized attendance operation.');
  }
  const dateCheck = validateDateWithinSeason(workDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Date is outside the active season.');
  }

  const attendanceId = buildAttendanceDocId(season.id, worker.id, workDate);
  const ledgerId = buildWorkerLedgerDocId(season.id, worker.id);
  const attRef = doc(db, 'attendance', attendanceId);
  const ledgerRef = doc(db, 'workerSeasonLedgers', ledgerId);

  try {
    return await runTransaction(db, async (tx) => {
      const [attSnap, ledgerSnap] = await Promise.all([tx.get(attRef), tx.get(ledgerRef)]);

      const prevEarned = ledgerSnap.exists()
        ? (ledgerSnap.data().totalEarnedPaise as number)
        : 0;
      const prevPaid = ledgerSnap.exists()
        ? (ledgerSnap.data().totalPaidPaise as number)
        : 0;

      if (!attSnap.exists()) {
        const wageRatePaise = worker.dailyWagePaise;
        const earnedWagePaise = calculateAttendanceWage(wageRatePaise, attendanceType);
        const newTotalEarned = prevEarned + earnedWagePaise;
        const newPending = newTotalEarned - prevPaid;

        tx.set(attRef, {
          ownerId: uid,
          seasonId: season.id,
          workerId: worker.id,
          workDate,
          attendanceType,
          wageRatePaise,
          earnedWagePaise,
          correctionCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (ledgerSnap.exists()) {
          tx.update(ledgerRef, {
            totalEarnedPaise: newTotalEarned,
            pendingPaise: newPending,
            updatedAt: serverTimestamp(),
          });
        } else {
          tx.set(ledgerRef, {
            ownerId: uid,
            seasonId: season.id,
            workerId: worker.id,
            totalEarnedPaise: newTotalEarned,
            totalPaidPaise: 0,
            pendingPaise: newTotalEarned,
            updatedAt: serverTimestamp(),
          });
        }

        return { status: 'created', earnedWagePaise };
      }

      // Existing attendance record found
      const existing = attSnap.data() as AttendanceRecord;
      if (existing.attendanceType === attendanceType) {
        return { status: 'unchanged', earnedWagePaise: existing.earnedWagePaise };
      }

      if (!allowExplicitCorrection) {
        throw new Error(
          `Attendance already exists for ${worker.name} on ${workDate}. Confirm correction to update it.`
        );
      }

      // Always recalculate using the stored historical wageRatePaise!
      const historicalRatePaise = existing.wageRatePaise;
      const newEarnedWagePaise = calculateAttendanceWage(historicalRatePaise, attendanceType);
      const delta = newEarnedWagePaise - existing.earnedWagePaise;
      const newTotalEarned = prevEarned + delta;
      const newPending = newTotalEarned - prevPaid;

      tx.update(attRef, {
        attendanceType,
        earnedWagePaise: newEarnedWagePaise,
        correctionCount: (existing.correctionCount ?? 0) + 1,
        updatedAt: serverTimestamp(),
      });

      tx.update(ledgerRef, {
        totalEarnedPaise: newTotalEarned,
        pendingPaise: newPending,
        updatedAt: serverTimestamp(),
      });

      const correctionId = generateSafeId('corr');
      const corrRef = doc(db, 'attendance', attendanceId, 'corrections', correctionId);
      const corrPayload: Record<string, unknown> = {
        ownerId: uid,
        seasonId: season.id,
        workerId: worker.id,
        workDate,
        previousType: existing.attendanceType,
        newType: attendanceType,
        previousEarnedPaise: existing.earnedWagePaise,
        newEarnedPaise: newEarnedWagePaise,
        wageRatePaise: historicalRatePaise,
        createdAt: serverTimestamp(),
      };
      if (correctionReason?.trim()) {
        corrPayload.reason = correctionReason.trim().slice(0, 200);
      }
      tx.set(corrRef, corrPayload);

      return { status: 'updated', earnedWagePaise: newEarnedWagePaise };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission-denied') && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `attendance/${attendanceId}`);
  }
}

export async function saveDailyAttendanceSession(
  uid: string,
  params: {
    season: Season;
    workDate: string;
    entries: Array<{ worker: Worker; attendanceType: AttendanceType }>;
    allowExplicitCorrection: boolean;
    correctionReason?: string;
    onProgress?: (completed: number, total: number) => void;
  }
): Promise<{ createdCount: number; updatedCount: number; unchangedCount: number }> {
  const { season, workDate, entries, allowExplicitCorrection, correctionReason, onProgress } =
    params;
  if (entries.length === 0) {
    throw new Error('No workers selected for attendance.');
  }
  const dateCheck = validateDateWithinSeason(workDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Selected date is outside the season range.');
  }

  let createdCount = 0;
  let updatedCount = 0;
  let unchangedCount = 0;
  let completed = 0;
  const total = entries.length;
  const CHUNK_SIZE = 5;

  // Each worker owns an independent attendance doc + workerSeasonLedger doc (zero lock contention)
  for (let i = 0; i < entries.length; i += CHUNK_SIZE) {
    const chunk = entries.slice(i, i + CHUNK_SIZE);
    const settled = await Promise.allSettled(
      chunk.map((entry) =>
        saveWorkerAttendanceAtomic(uid, {
          season,
          worker: entry.worker,
          workDate,
          attendanceType: entry.attendanceType,
          allowExplicitCorrection,
          correctionReason,
        })
      )
    );

    let firstFailure: unknown = null;
    for (const outcome of settled) {
      if (outcome.status === 'fulfilled') {
        const res = outcome.value;
        if (res.status === 'created') createdCount++;
        else if (res.status === 'updated') updatedCount++;
        else unchangedCount++;
        completed++;
      } else if (firstFailure === null) {
        firstFailure = outcome.reason;
      }
    }
    onProgress?.(completed, total);

    if (firstFailure !== null) {
      const detail =
        firstFailure instanceof Error ? firstFailure.message : 'Batch write failed.';
      if (completed > 0) {
        throw new Error(
          `Saved ${completed} of ${total} workers before an interruption (${detail}). Tap Save again to finish the remaining workers.`
        );
      }
      throw firstFailure;
    }
  }

  return { createdCount, updatedCount, unchangedCount };
}

export async function recordWorkerPaymentAtomic(
  uid: string,
  params: {
    season: Season;
    workerId: string;
    amountPaise: number;
    paymentDate: string;
    paymentMethod: PaymentMethod;
    note?: string;
    idempotencyKey: string;
  }
): Promise<{ paymentId: string; remainingPendingPaise: number; deduplicated: boolean }> {
  const { season, workerId, amountPaise, paymentDate, paymentMethod, note, idempotencyKey } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  const dateCheck = validateDateWithinSeason(paymentDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Payment date is outside the active season.');
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Payment amount must be greater than ₹0.');
  }

  const paymentRef = doc(db, 'payments', idempotencyKey);
  const ledgerId = buildWorkerLedgerDocId(season.id, workerId);
  const ledgerRef = doc(db, 'workerSeasonLedgers', ledgerId);

  try {
    return await runTransaction(db, async (tx) => {
      const [paySnap, ledgerSnap] = await Promise.all([tx.get(paymentRef), tx.get(ledgerRef)]);

      if (paySnap.exists()) {
        const currentPending = ledgerSnap.exists()
          ? (ledgerSnap.data().pendingPaise as number)
          : 0;
        return {
          paymentId: idempotencyKey,
          remainingPendingPaise: currentPending,
          deduplicated: true,
        };
      }

      const totalEarned = ledgerSnap.exists()
        ? (ledgerSnap.data().totalEarnedPaise as number)
        : 0;
      const totalPaid = ledgerSnap.exists()
        ? (ledgerSnap.data().totalPaidPaise as number)
        : 0;
      const pending = totalEarned - totalPaid;

      const check = validatePaymentAgainstPending(amountPaise, pending);
      if (!check.valid) {
        throw new Error(check.error || 'Invalid payment amount.');
      }

      const newTotalPaid = totalPaid + amountPaise;
      const newPending = totalEarned - newTotalPaid;

      const paymentPayload: Record<string, unknown> = {
        ownerId: uid,
        seasonId: season.id,
        workerId,
        amountPaise,
        paymentDate,
        paymentMethod,
        idempotencyKey,
        createdAt: serverTimestamp(),
      };
      if (note?.trim()) {
        paymentPayload.note = note.trim().slice(0, 200);
      }

      tx.set(paymentRef, paymentPayload);
      if (ledgerSnap.exists()) {
        tx.update(ledgerRef, {
          totalPaidPaise: newTotalPaid,
          pendingPaise: newPending,
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(ledgerRef, {
          ownerId: uid,
          seasonId: season.id,
          workerId,
          totalEarnedPaise: 0,
          totalPaidPaise: newTotalPaid,
          pendingPaise: newPending,
          updatedAt: serverTimestamp(),
        });
      }

      return {
        paymentId: idempotencyKey,
        remainingPendingPaise: newPending,
        deduplicated: false,
      };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission-denied') && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `payments/${idempotencyKey}`);
  }
}

export async function updateWorkerPaymentAtomic(
  uid: string,
  params: {
    season: Season;
    paymentId: string;
    amountPaise: number;
    paymentDate: string;
    paymentMethod: PaymentMethod;
    note?: string;
  }
): Promise<void> {
  const { season, paymentId, amountPaise, paymentDate, paymentMethod, note } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  const dateCheck = validateDateWithinSeason(paymentDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Payment date is outside the active season.');
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Payment amount must be greater than ₹0.');
  }

  const paymentRef = doc(db, 'payments', paymentId);

  try {
    await runTransaction(db, async (tx) => {
      const paySnap = await tx.get(paymentRef);
      if (!paySnap.exists()) throw new Error('Payment record not found.');
      const existing = paySnap.data();
      if (existing.ownerId !== uid || existing.seasonId !== season.id) {
        throw new Error('Unauthorized payment update.');
      }

      const ledgerRef = doc(
        db,
        'workerSeasonLedgers',
        buildWorkerLedgerDocId(season.id, existing.workerId as string)
      );
      const ledgerSnap = await tx.get(ledgerRef);
      if (!ledgerSnap.exists()) throw new Error('Worker ledger not found.');

      const ledgerData = ledgerSnap.data();
      const totalEarned = ledgerData.totalEarnedPaise as number;
      const currentPaid = ledgerData.totalPaidPaise as number;
      const oldAmount = existing.amountPaise as number;
      const newTotalPaid = currentPaid - oldAmount + amountPaise;
      const newPending = totalEarned - newTotalPaid;

      const updatePayload: Record<string, unknown> = {
        amountPaise,
        paymentDate,
        paymentMethod,
        note: note ? note.trim().slice(0, 200) : '',
      };

      tx.update(paymentRef, updatePayload);
      tx.update(ledgerRef, {
        totalPaidPaise: newTotalPaid,
        pendingPaise: newPending,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission-denied') && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `payments/${paymentId}`);
  }
}

export async function deleteWorkerPaymentAtomic(
  uid: string,
  params: {
    season: Season;
    paymentId: string;
  }
): Promise<void> {
  const { season, paymentId } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  if (season.status === 'closed') throw new Error('Cannot delete payment in a closed season.');

  const paymentRef = doc(db, 'payments', paymentId);
  try {
    await runTransaction(db, async (tx) => {
      const paySnap = await tx.get(paymentRef);
      if (!paySnap.exists()) throw new Error('Payment record not found.');
      const existing = paySnap.data();
      if (existing.ownerId !== uid || existing.seasonId !== season.id) {
        throw new Error('Unauthorized payment deletion.');
      }

      const ledgerRef = doc(
        db,
        'workerSeasonLedgers',
        buildWorkerLedgerDocId(season.id, existing.workerId as string)
      );
      const ledgerSnap = await tx.get(ledgerRef);
      if (!ledgerSnap.exists()) throw new Error('Worker ledger not found.');

      const ledgerData = ledgerSnap.data();
      const totalEarned = ledgerData.totalEarnedPaise as number;
      const currentPaid = ledgerData.totalPaidPaise as number;
      const oldAmount = existing.amountPaise as number;
      const newTotalPaid = Math.max(0, currentPaid - oldAmount);
      const newPending = totalEarned - newTotalPaid;

      tx.delete(paymentRef);
      tx.update(ledgerRef, {
        totalPaidPaise: newTotalPaid,
        pendingPaise: newPending,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission-denied') && !error.message.includes('Missing or insufficient permissions')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.DELETE, `payments/${paymentId}`);
  }
}

export async function createExpense(
  uid: string,
  params: {
    season: Season;
    amountPaise: number;
    category: ExpenseCategory;
    expenseDate: string;
    description?: string;
  }
): Promise<string> {
  const { season, amountPaise, category, expenseDate, description } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  const dateCheck = validateDateWithinSeason(expenseDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Expense date is outside the active season.');
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Expense amount must be greater than ₹0.');
  }

  const expenseId = generateSafeId('exp');
  const expenseRef = doc(db, 'expenses', expenseId);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    seasonId: season.id,
    amountPaise,
    category,
    expenseDate,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (description?.trim()) {
    payload.description = description.trim().slice(0, 240);
  }

  try {
    await setDoc(expenseRef, payload);
    return expenseId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `expenses/${expenseId}`);
  }
}

export async function updateExpense(
  uid: string,
  params: {
    season: Season;
    expenseId: string;
    amountPaise: number;
    category: ExpenseCategory;
    expenseDate: string;
    description?: string;
  }
): Promise<void> {
  const { season, expenseId, amountPaise, category, expenseDate, description } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  const dateCheck = validateDateWithinSeason(expenseDate, season);
  if (!dateCheck.valid) {
    throw new Error(dateCheck.error || 'Expense date is outside the active season.');
  }
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    throw new Error('Expense amount must be greater than ₹0.');
  }

  const expenseRef = doc(db, 'expenses', expenseId);
  try {
    await updateDoc(expenseRef, {
      amountPaise,
      category,
      expenseDate,
      description: description ? description.trim().slice(0, 240) : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `expenses/${expenseId}`);
  }
}

export async function deleteExpense(
  uid: string,
  params: {
    season: Season;
    expenseId: string;
  }
): Promise<void> {
  const { season, expenseId } = params;
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  if (season.status === 'closed') throw new Error('Cannot delete expense in a closed season.');

  const expenseRef = doc(db, 'expenses', expenseId);
  try {
    await deleteDoc(expenseRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `expenses/${expenseId}`);
  }
}

export async function fetchAttendanceCorrections(
  uid: string,
  attendanceId: string
): Promise<AttendanceCorrection[]> {
  const path = `attendance/${attendanceId}/corrections`;
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({
        id: d.id,
        ...(d.data() as Omit<AttendanceCorrection, 'id'>),
      }))
      .sort((a, b) => {
        const ta = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const tb = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return tb - ta;
      });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateSeasonDetails(
  uid: string,
  season: Season,
  input: { name: string; startDate: string; endDate?: string }
): Promise<void> {
  if (season.ownerId !== uid) throw new Error('Unauthorized season access.');
  if (season.status === 'closed') throw new Error('Closed seasons cannot be edited.');
  const name = input.name.trim().slice(0, 80);
  if (!name) throw new Error('Season name is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) {
    throw new Error('Valid start date is required.');
  }
  if (input.endDate && input.endDate < input.startDate) {
    throw new Error('End date cannot be earlier than start date.');
  }

  const seasonRef = doc(db, 'seasons', season.id);
  const payload: Record<string, unknown> = {
    name,
    startDate: input.startDate,
    endDate: input.endDate ? input.endDate : deleteField(),
  };
  try {
    await updateDoc(seasonRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `seasons/${season.id}`);
  }
}

export type { UserProfile };
