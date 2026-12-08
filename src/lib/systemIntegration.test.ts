import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAttendanceDocId,
  buildWorkerLedgerDocId,
  calculateAllWorkerTotals,
  calculateAttendanceWage,
  calculateSeasonTotals,
  calculateWorkerTotals,
  formatINR,
  rupeesToPaise,
} from './calculations';
import {
  EXPENSE_CATEGORIES,
  type AttendanceCorrection,
  type AttendanceRecord,
  type AttendanceType,
  type FarmExpense,
  type PaymentMethod,
  type Season,
  type Worker,
  type WorkerPayment,
  type WorkerSeasonLedger,
} from '../types/domain';

// -----------------------------------------------------------------------------
// Rules-Enforcing In-Memory Firestore Simulator (mirrors firestore.rules)
// -----------------------------------------------------------------------------
const SERVER_TS_SENTINEL = Symbol('serverTimestamp');
const DELETE_FIELD_SENTINEL = Symbol('deleteField');

interface MockDocRef {
  path: string;
  id: string;
  collectionName: string;
}

interface MockQuery {
  collectionPath: string;
  filters: Array<{ field: string; op: string; value: unknown }>;
  limitCount?: number;
}

const simState = vi.hoisted(() => {
  const store = new Map<string, Record<string, unknown>>();
  let currentAuth: { uid: string; emailVerified: boolean; email: string } | null = {
    uid: 'EsnWI9CAVeTSvqzlcPl2X39Daxh1',
    emailVerified: true,
    email: 'charanbhogavalli04116@gmail.com',
  };
  let clockSeconds = 1796716800; // 2026-12-08
  let writeCallCounter = 0;
  let failOnWriteCallNumber: number | null = null;

  const isValidId = (id: string) =>
    typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
  const isValidDateStr = (d: unknown) =>
    typeof d === 'string' && d.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const isTimestamp = (v: unknown) =>
    typeof v === 'object' && v !== null && 'seconds' in v && typeof (v as { seconds: unknown }).seconds === 'number';

  const makeTimestamp = () => {
    clockSeconds += 1;
    return { seconds: clockSeconds, nanoseconds: 0 };
  };

  function resolveSentinels(
    obj: Record<string, unknown>,
    nowTs: { seconds: number; nanoseconds: number },
    base?: Record<string, unknown>
  ): Record<string, unknown> {
    const out: Record<string, unknown> = base ? { ...base } : {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === SERVER_TS_SENTINEL) {
        out[k] = nowTs;
      } else if (v === DELETE_FIELD_SENTINEL) {
        delete out[k];
      } else if (v !== undefined) {
        out[k] = v;
      }
    }
    return out;
  }

  function hasOnly(data: Record<string, unknown>, allowed: string[]) {
    return Object.keys(data).every((k) => allowed.includes(k));
  }

  function hasAll(data: Record<string, unknown>, required: string[]) {
    return required.every((k) => k in data && data[k] !== undefined);
  }

  function assertSignedIn() {
    if (!currentAuth || !currentAuth.emailVerified) {
      throw new Error('FirebaseError: Missing or insufficient permissions.');
    }
    return currentAuth.uid;
  }

  function validateCommit(
    staged: Map<string, Record<string, unknown> | null>,
    getOps: string[]
  ) {
    const uid = assertSignedIn();

    const getBefore = (path: string) => store.get(path) ?? null;
    const getAfter = (path: string) => {
      if (staged.has(path)) return staged.get(path) ?? null;
      return store.get(path) ?? null;
    };

    // Enforce allow get: (resource == null || existing().ownerId == uid)
    for (const path of getOps) {
      const parts = path.split('/');
      const docId = parts[parts.length - 1];
      if (!isValidId(docId)) {
        throw new Error('FirebaseError: Missing or insufficient permissions.');
      }
      const before = getBefore(path);
      if (parts.length === 2 && parts[0] === 'users') {
        if (docId !== uid) throw new Error('FirebaseError: Missing or insufficient permissions.');
      } else if (parts.length === 4 && parts[0] === 'attendance' && parts[2] === 'corrections') {
        const parent = getBefore(`attendance/${parts[1]}`);
        if (!parent || parent.ownerId !== uid) {
          throw new Error('FirebaseError: Missing or insufficient permissions.');
        }
      } else if (before !== null && before.ownerId !== uid) {
        throw new Error('FirebaseError: Missing or insufficient permissions.');
      }
    }

    const assertActiveSeasonInRange = (seasonId: string, dateStr: string) => {
      const s = getBefore(`seasons/${seasonId}`);
      if (!s) throw new Error('FirebaseError: Missing or insufficient permissions (missing season).');
      if (s.ownerId !== uid || s.status !== 'active') {
        throw new Error('FirebaseError: Missing or insufficient permissions (season closed or unowned).');
      }
      if (dateStr < (s.startDate as string)) {
        throw new Error('FirebaseError: Missing or insufficient permissions (before season start).');
      }
      if (typeof s.endDate === 'string' && dateStr > s.endDate) {
        throw new Error('FirebaseError: Missing or insufficient permissions (after season end).');
      }
    };

    const assertWorkerOwned = (workerId: string) => {
      const w = getBefore(`workers/${workerId}`);
      if (!w || w.ownerId !== uid) {
        throw new Error('FirebaseError: Missing or insufficient permissions (unowned worker).');
      }
    };

    for (const [path, after] of staged.entries()) {
      const before = getBefore(path);
      const parts = path.split('/');
      const col = parts[0];
      const docId = parts[parts.length - 1];
      if (!isValidId(docId)) {
        throw new Error(`FirebaseError: Missing or insufficient permissions (invalid id: ${docId}).`);
      }

      // Check simulated network/transient failure hook for scale testing
      writeCallCounter += 1;
      if (failOnWriteCallNumber !== null && writeCallCounter === failOnWriteCallNumber) {
        throw new Error('Simulated transient network interruption during batch write.');
      }

      if (parts.length === 4 && col === 'attendance' && parts[2] === 'corrections') {
        if (!after || before !== null) {
          throw new Error('FirebaseError: Missing or insufficient permissions.');
        }
        const required = [
          'ownerId', 'seasonId', 'workerId', 'workDate', 'previousType', 'newType',
          'previousEarnedPaise', 'newEarnedPaise', 'wageRatePaise', 'createdAt',
        ];
        if (!hasAll(after, required) || !hasOnly(after, [...required, 'reason'])) {
          throw new Error('FirebaseError: Invalid correction schema.');
        }
        if (
          after.ownerId !== uid ||
          parts[1] !== `${after.seasonId}_${after.workerId}_${after.workDate}`
        ) {
          throw new Error('FirebaseError: Missing or insufficient permissions (correction mismatch).');
        }
        const parentAfter = getAfter(`attendance/${parts[1]}`);
        if (!parentAfter || parentAfter.ownerId !== uid) {
          throw new Error('FirebaseError: Missing or insufficient permissions (correction parent).');
        }
        continue;
      }

      if (col === 'users') {
        if (!after) throw new Error('FirebaseError: Cannot delete user profile.');
        if (docId !== uid || after.uid !== uid) {
          throw new Error('FirebaseError: Missing or insufficient permissions.');
        }
        continue;
      }

      if (col === 'workers') {
        if (!after) throw new Error('FirebaseError: Cannot delete worker.');
        const req = ['ownerId', 'name', 'dailyWagePaise', 'joiningDate', 'isActive', 'createdAt', 'updatedAt'];
        if (!hasAll(after, req) || !hasOnly(after, [...req, 'mobile', 'notes'])) {
          throw new Error('FirebaseError: Invalid worker schema.');
        }
        if (after.ownerId !== uid || !isValidDateStr(after.joiningDate)) {
          throw new Error('FirebaseError: Missing or insufficient permissions (worker).');
        }
        if (before && before.ownerId !== uid) {
          throw new Error('FirebaseError: Missing or insufficient permissions.');
        }
        continue;
      }

      if (col === 'seasons') {
        if (!after) throw new Error('FirebaseError: Cannot delete season.');
        const req = ['ownerId', 'name', 'startDate', 'status', 'createdAt'];
        if (!hasAll(after, req) || !hasOnly(after, [...req, 'endDate', 'closedAt'])) {
          throw new Error('FirebaseError: Invalid season schema.');
        }
        if (after.ownerId !== uid || !isValidDateStr(after.startDate)) {
          throw new Error('FirebaseError: Missing or insufficient permissions.');
        }
        if (before) {
          if (before.ownerId !== uid || before.status !== 'active') {
            throw new Error('FirebaseError: Closed seasons cannot be modified.');
          }
        }
        continue;
      }

      if (col === 'workerSeasonLedgers') {
        if (!after) throw new Error('FirebaseError: Cannot delete ledger.');
        const req = ['ownerId', 'seasonId', 'workerId', 'totalEarnedPaise', 'totalPaidPaise', 'pendingPaise', 'updatedAt'];
        if (!hasAll(after, req) || !hasOnly(after, req)) {
          throw new Error('FirebaseError: Invalid ledger schema.');
        }
        if (
          after.ownerId !== uid ||
          docId !== `${after.seasonId}_${after.workerId}` ||
          !Number.isSafeInteger(after.totalEarnedPaise) ||
          (after.totalEarnedPaise as number) < 0 ||
          !Number.isSafeInteger(after.totalPaidPaise) ||
          (after.totalPaidPaise as number) < 0 ||
          !Number.isSafeInteger(after.pendingPaise) ||
          after.pendingPaise !== (after.totalEarnedPaise as number) - (after.totalPaidPaise as number) ||
          !isTimestamp(after.updatedAt)
        ) {
          throw new Error('FirebaseError: Ledger invariant violated.');
        }
        assertWorkerOwned(after.workerId as string);
        const s = getBefore(`seasons/${after.seasonId}`);
        if (!s || s.ownerId !== uid || s.status !== 'active') {
          throw new Error('FirebaseError: Season closed or unowned.');
        }
        continue;
      }

      if (col === 'attendance') {
        if (!after) throw new Error('FirebaseError: Cannot delete attendance.');
        const req = [
          'ownerId', 'seasonId', 'workerId', 'workDate', 'attendanceType',
          'wageRatePaise', 'earnedWagePaise', 'correctionCount', 'createdAt', 'updatedAt',
        ];
        if (!hasAll(after, req) || !hasOnly(after, req)) {
          throw new Error('FirebaseError: Invalid attendance schema.');
        }
        if (
          after.ownerId !== uid ||
          docId !== `${after.seasonId}_${after.workerId}_${after.workDate}` ||
          !isValidDateStr(after.workDate)
        ) {
          throw new Error('FirebaseError: Invalid attendance ID or owner.');
        }
        const rate = after.wageRatePaise as number;
        const earned = after.earnedWagePaise as number;
        const t = after.attendanceType as AttendanceType;
        const expectedHalf = earned * 2 === rate || earned * 2 === rate + 1;
        if (
          (t === 'full' && earned !== rate) ||
          (t === 'half' && !expectedHalf) ||
          (t === 'absent' && earned !== 0)
        ) {
          throw new Error('FirebaseError: Earned wage does not match rate rule.');
        }

        const ledgerKey = `workerSeasonLedgers/${after.seasonId}_${after.workerId}`;
        const ledgerAfter = getAfter(ledgerKey);
        const ledgerBefore = getBefore(ledgerKey);
        if (!ledgerAfter) {
          throw new Error('FirebaseError: Missing atomic ledger sync on attendance.');
        }

        if (!before) {
          assertWorkerOwned(after.workerId as string);
          assertActiveSeasonInRange(after.seasonId as string, after.workDate as string);
          const prevEarned = ledgerBefore ? (ledgerBefore.totalEarnedPaise as number) : 0;
          if (ledgerAfter.totalEarnedPaise !== prevEarned + earned) {
            throw new Error('FirebaseError: Ledger earned mismatch on attendance create.');
          }
        } else {
          if (before.ownerId !== uid || !ledgerBefore) {
            throw new Error('FirebaseError: Missing or insufficient permissions.');
          }
          assertActiveSeasonInRange(before.seasonId as string, before.workDate as string);
          if (
            after.wageRatePaise !== before.wageRatePaise ||
            after.correctionCount !== (before.correctionCount as number) + 1
          ) {
            throw new Error('FirebaseError: Attendance correction invariant violated.');
          }
          const delta = earned - (before.earnedWagePaise as number);
          if (ledgerAfter.totalEarnedPaise !== (ledgerBefore.totalEarnedPaise as number) + delta) {
            throw new Error('FirebaseError: Ledger earned mismatch on attendance update.');
          }
        }
        continue;
      }

      if (col === 'payments') {
        const ledgerKey = before
          ? `workerSeasonLedgers/${before.seasonId}_${before.workerId}`
          : `workerSeasonLedgers/${after?.seasonId}_${after?.workerId}`;
        const ledgerBefore = getBefore(ledgerKey);
        const ledgerAfter = getAfter(ledgerKey);

        if (!after) {
          // Delete payment
          if (!before || before.ownerId !== uid || !ledgerBefore || !ledgerAfter) {
            throw new Error('FirebaseError: Missing or insufficient permissions.');
          }
          assertActiveSeasonInRange(before.seasonId as string, before.paymentDate as string);
          if (
            ledgerAfter.totalPaidPaise !== (ledgerBefore.totalPaidPaise as number) - (before.amountPaise as number) ||
            ledgerAfter.totalEarnedPaise !== ledgerBefore.totalEarnedPaise
          ) {
            throw new Error('FirebaseError: Ledger sync violated on payment delete.');
          }
          continue;
        }

        const req = ['ownerId', 'seasonId', 'workerId', 'amountPaise', 'paymentDate', 'paymentMethod', 'idempotencyKey', 'createdAt'];
        if (!hasAll(after, req) || !hasOnly(after, [...req, 'note'])) {
          throw new Error('FirebaseError: Invalid payment schema.');
        }
        if (after.ownerId !== uid || docId !== after.idempotencyKey) {
          throw new Error('FirebaseError: Invalid payment ID or owner.');
        }
        assertActiveSeasonInRange(after.seasonId as string, after.paymentDate as string);

        if (!before) {
          assertWorkerOwned(after.workerId as string);
          if (!ledgerAfter) {
            throw new Error('FirebaseError: Missing atomic ledger on payment create.');
          }
          if (ledgerBefore) {
            if (
              ledgerAfter.totalPaidPaise !== (ledgerBefore.totalPaidPaise as number) + (after.amountPaise as number) ||
              ledgerAfter.totalEarnedPaise !== ledgerBefore.totalEarnedPaise
            ) {
              throw new Error('FirebaseError: Ledger mismatch on payment create.');
            }
          } else {
            // Advance before attendance
            if (ledgerAfter.totalEarnedPaise !== 0 || ledgerAfter.totalPaidPaise !== after.amountPaise) {
              throw new Error('FirebaseError: Initial advance ledger mismatch.');
            }
          }
        } else {
          if (before.ownerId !== uid || !ledgerBefore || !ledgerAfter) {
            throw new Error('FirebaseError: Missing or insufficient permissions.');
          }
          const deltaPaid = (after.amountPaise as number) - (before.amountPaise as number);
          if (
            ledgerAfter.totalPaidPaise !== (ledgerBefore.totalPaidPaise as number) + deltaPaid ||
            ledgerAfter.totalEarnedPaise !== ledgerBefore.totalEarnedPaise
          ) {
            throw new Error('FirebaseError: Ledger mismatch on payment update.');
          }
        }
        continue;
      }

      if (col === 'expenses') {
        if (!after) {
          if (!before || before.ownerId !== uid) {
            throw new Error('FirebaseError: Missing or insufficient permissions.');
          }
          assertActiveSeasonInRange(before.seasonId as string, before.expenseDate as string);
          continue;
        }
        const req = ['ownerId', 'seasonId', 'amountPaise', 'category', 'expenseDate', 'createdAt', 'updatedAt'];
        if (!hasAll(after, req) || !hasOnly(after, [...req, 'description'])) {
          throw new Error('FirebaseError: Invalid expense schema.');
        }
        if (
          after.ownerId !== uid ||
          !EXPENSE_CATEGORIES.includes(after.category as (typeof EXPENSE_CATEGORIES)[number]) ||
          !Number.isSafeInteger(after.amountPaise) ||
          (after.amountPaise as number) <= 0
        ) {
          throw new Error('FirebaseError: Invalid expense data.');
        }
        assertActiveSeasonInRange(after.seasonId as string, after.expenseDate as string);
      }
    }
  }

  return {
    store,
    reset() {
      store.clear();
      writeCallCounter = 0;
      failOnWriteCallNumber = null;
      currentAuth = {
        uid: 'EsnWI9CAVeTSvqzlcPl2X39Daxh1',
        emailVerified: true,
        email: 'charanbhogavalli04116@gmail.com',
      };
    },
    setAuth(uid: string | null, emailVerified = true) {
      currentAuth = uid
        ? { uid, emailVerified, email: `${uid}@example.com` }
        : null;
    },
    injectFailureOnWrite(callNum: number | null) {
      writeCallCounter = 0;
      failOnWriteCallNumber = callNum;
    },
    async executeTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const staged = new Map<string, Record<string, unknown> | null>();
      const getOps: string[] = [];
      const nowTs = makeTimestamp();

      const tx = {
        async get(ref: MockDocRef) {
          getOps.push(ref.path);
          const data = store.get(ref.path) ?? null;
          return {
            exists: () => data !== null,
            id: ref.id,
            data: () => (data ? { ...data } : undefined),
          };
        },
        set(ref: MockDocRef, data: Record<string, unknown>) {
          staged.set(ref.path, resolveSentinels(data, nowTs));
        },
        update(ref: MockDocRef, updates: Record<string, unknown>) {
          const base = staged.get(ref.path) ?? store.get(ref.path);
          if (!base) {
            throw new Error(`No document to update: ${ref.path}`);
          }
          staged.set(ref.path, resolveSentinels(updates, nowTs, base));
        },
        delete(ref: MockDocRef) {
          staged.set(ref.path, null);
        },
      };

      const result = await fn(tx);
      validateCommit(staged, getOps);

      // Atomic commit after all rules pass
      for (const [k, v] of staged.entries()) {
        if (v === null) store.delete(k);
        else store.set(k, v);
      }
      return result;
    },
    async runSingleOp(
      op: 'set' | 'update' | 'delete',
      ref: MockDocRef,
      data?: Record<string, unknown>
    ) {
      await this.executeTransaction(async (tx: unknown) => {
        const t = tx as {
          get: (r: MockDocRef) => Promise<unknown>;
          set: (r: MockDocRef, d: Record<string, unknown>) => void;
          update: (r: MockDocRef, d: Record<string, unknown>) => void;
          delete: (r: MockDocRef) => void;
        };
        if (op === 'set' && data) t.set(ref, data);
        else if (op === 'update' && data) {
          await t.get(ref);
          t.update(ref, data);
        } else if (op === 'delete') {
          await t.get(ref);
          t.delete(ref);
        }
      });
    },
    queryDocs(q: MockQuery) {
      const uid = assertSignedIn();
      const prefix = `${q.collectionPath}/`;
      const results: Array<{ id: string; data: () => Record<string, unknown> }> = [];
      for (const [path, doc] of store.entries()) {
        if (!path.startsWith(prefix)) continue;
        const remainder = path.slice(prefix.length);
        if (remainder.includes('/')) continue; // direct children only
        if (doc.ownerId !== uid) continue;
        let matches = true;
        for (const f of q.filters) {
          if (f.op === '==' && doc[f.field] !== f.value) {
            matches = false;
            break;
          }
        }
        if (matches) {
          results.push({ id: remainder, data: () => ({ ...doc }) });
        }
        if (q.limitCount && results.length >= q.limitCount) break;
      }
      return { docs: results };
    },
  };
});

vi.mock('../lib/firebase', () => ({
  db: { __isMockDb: true },
  auth: { currentUser: { uid: 'EsnWI9CAVeTSvqzlcPl2X39Daxh1', email: 'charanbhogavalli04116@gmail.com', emailVerified: true } },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError(error: unknown) {
    if (error instanceof Error) throw error;
    throw new Error(String(error));
  },
}));

vi.mock('firebase/firestore', () => ({
  doc(_db: unknown, ...segments: string[]): MockDocRef {
    const path = segments.join('/');
    return {
      path,
      id: segments[segments.length - 1],
      collectionName: segments.slice(0, -1).join('/'),
    };
  },
  collection(_db: unknown, ...segments: string[]) {
    return { path: segments.join('/') };
  },
  query(col: { path: string }, ...constraints: Array<Record<string, unknown>>): MockQuery {
    const q: MockQuery = { collectionPath: col.path, filters: [] };
    for (const c of constraints) {
      if (c.kind === 'where') {
        q.filters.push({ field: c.field as string, op: c.op as string, value: c.value });
      } else if (c.kind === 'limit') {
        q.limitCount = c.count as number;
      }
    }
    return q;
  },
  where(field: string, op: string, value: unknown) {
    return { kind: 'where', field, op, value };
  },
  limit(count: number) {
    return { kind: 'limit', count };
  },
  orderBy(field: string, dir = 'asc') {
    return { kind: 'orderBy', field, dir };
  },
  serverTimestamp: () => SERVER_TS_SENTINEL,
  deleteField: () => DELETE_FIELD_SENTINEL,
  runTransaction: (_db: unknown, fn: (tx: unknown) => Promise<unknown>) =>
    simState.executeTransaction(fn),
  setDoc: (ref: MockDocRef, data: Record<string, unknown>) =>
    simState.runSingleOp('set', ref, data),
  updateDoc: (ref: MockDocRef, data: Record<string, unknown>) =>
    simState.runSingleOp('update', ref, data),
  deleteDoc: (ref: MockDocRef) => simState.runSingleOp('delete', ref),
  getDocs: async (q: MockQuery) => simState.queryDocs(q),
}));

import {
  closeSeason,
  createExpense,
  createSeason,
  createWorker,
  deleteExpense,
  deleteWorkerPaymentAtomic,
  ensureUserProfile,
  fetchAttendanceCorrections,
  generateSafeId,
  recordWorkerPaymentAtomic,
  saveDailyAttendanceSession,
  saveWorkerAttendanceAtomic,
  updateExpense,
  updateSeasonDetails,
  updateWorker,
  updateWorkerPaymentAtomic,
} from '../services/firestoreService';

const OWNER_UID = 'EsnWI9CAVeTSvqzlcPl2X39Daxh1';

function readCollection<T>(prefix: string): Array<T & { id: string }> {
  const out: Array<T & { id: string }> = [];
  for (const [k, v] of simState.store.entries()) {
    if (k.startsWith(`${prefix}/`)) {
      const id = k.slice(prefix.length + 1);
      if (!id.includes('/')) {
        out.push({ id, ...(v as T) });
      }
    }
  }
  return out;
}

function isoDateOffset(start: string, dayIndex: number): string {
  const [y, m, d] = start.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dayIndex));
  return dt.toISOString().slice(0, 10);
}

describe('OORVI 50-Worker Full Integration & System Stress Tests', () => {
  beforeEach(() => {
    simState.reset();
  });

  it('System Test 1 — Full 50-worker, 30-day multi-situation season lifecycle with advances, mid-season wage hikes, corrections, and all 10 expense categories', async () => {
    await ensureUserProfile({
      uid: OWNER_UID,
      displayName: 'Charan Farm',
      email: 'charanbhogavalli04116@gmail.com',
    } as never);

    const seasonId = await createSeason(OWNER_UID, {
      name: 'Kharif 2026 Full Scale',
      startDate: '2026-06-01',
    });
    const seasonDoc = simState.store.get(`seasons/${seasonId}`)!;
    const season: Season = { id: seasonId, ...(seasonDoc as Omit<Season, 'id'>) };

    // 1. Create 50 workers with diverse real-world wages (including odd paise like ₹501, ₹475.50, ₹555)
    const workers: Worker[] = [];
    for (let i = 0; i < 50; i++) {
      const wageRupees =
        i % 5 === 0
          ? 501 // odd rupee half-day test (₹250.50)
          : i % 5 === 1
            ? '475.50' // fractional wage (₹237.75 half-day)
            : 400 + (i % 12) * 50; // ₹400 .. ₹950
      const wId = await createWorker(OWNER_UID, {
        name: `Worker ${String(i + 1).padStart(2, '0')}`,
        mobile: `9800000${String(i).padStart(3, '0')}`,
        dailyWagePaise: rupeesToPaise(wageRupees),
        joiningDate: '2026-05-25',
        notes: i % 4 === 0 ? 'Irrigation & transplanting' : 'General field work',
      });
      const stored = simState.store.get(`workers/${wId}`)!;
      workers.push({ id: wId, ...(stored as Omit<Worker, 'id'>) });
    }
    expect(workers).toHaveLength(50);

    // 2. Difficult scenario: Pre-work advances paid BEFORE any attendance exists (for workers 0..9)
    for (let i = 0; i < 10; i++) {
      const advAmount = rupeesToPaise(2000 + i * 250);
      const res = await recordWorkerPaymentAtomic(OWNER_UID, {
        season,
        workerId: workers[i].id,
        amountPaise: advAmount,
        paymentDate: '2026-06-01',
        paymentMethod: i % 2 === 0 ? 'cash' : 'upi',
        note: 'Pre-season advance',
        idempotencyKey: `adv_pre_${i}`,
      });
      expect(res.deduplicated).toBe(false);
      expect(res.remainingPendingPaise).toBe(-advAmount);

      const ledger = simState.store.get(
        `workerSeasonLedgers/${buildWorkerLedgerDocId(seasonId, workers[i].id)}`
      )!;
      expect(ledger.totalEarnedPaise).toBe(0);
      expect(ledger.totalPaidPaise).toBe(advAmount);
      expect(ledger.pendingPaise).toBe(-advAmount);
    }

    // 3. Record 30 days of attendance across all 50 workers = 1,500 attendance docs via chunked batching
    let latestProgress = 0;
    for (let day = 0; day < 30; day++) {
      const workDate = isoDateOffset('2026-06-01', day);

      // Day 15: Mid-season wage hike (+₹100/day) for workers 20..29 & mark workers 47..49 inactive on day 20
      if (day === 15) {
        for (let i = 20; i < 30; i++) {
          const newWage = workers[i].dailyWagePaise + rupeesToPaise(100);
          await updateWorker(OWNER_UID, workers[i], {
            name: workers[i].name,
            mobile: workers[i].mobile,
            dailyWagePaise: newWage,
            joiningDate: workers[i].joiningDate,
            isActive: true,
            notes: 'Mid-season hike applied',
          });
          workers[i] = { ...workers[i], dailyWagePaise: newWage };
        }
      }
      if (day === 20) {
        for (let i = 47; i < 50; i++) {
          await updateWorker(OWNER_UID, workers[i], {
            name: workers[i].name,
            dailyWagePaise: workers[i].dailyWagePaise,
            joiningDate: workers[i].joiningDate,
            isActive: false,
          });
          workers[i] = { ...workers[i], isActive: false };
        }
      }

      const activeSet = workers.filter((w) => w.isActive);
      const entries = activeSet.map((w, idx) => {
        const mod = (day + idx) % 6;
        const attendanceType: AttendanceType =
          mod === 0 ? 'absent' : mod === 1 || mod === 2 ? 'half' : 'full';
        return { worker: w, attendanceType };
      });

      const batchRes = await saveDailyAttendanceSession(OWNER_UID, {
        season,
        workDate,
        entries,
        allowExplicitCorrection: false,
        onProgress: (completed) => {
          latestProgress = completed;
        },
      });
      expect(batchRes.createdCount).toBe(activeSet.length);
      expect(latestProgress).toBe(activeSet.length);
    }

    const allAttendance = readCollection<Omit<AttendanceRecord, 'id'>>('attendance');
    // 20 days * 50 workers + 10 days * 47 workers = 1,470 records
    expect(allAttendance).toHaveLength(1470);

    // 4. Difficult scenario: Correct an old attendance record AFTER mid-season wage hike!
    // Worker 20 had a wage hike on day 15. On day 4 (2026-06-05), worker 20 was recorded before the hike.
    // Changing attendance on 2026-06-05 MUST use the historical wageRatePaise stored on that record!
    const hikeWorker = workers[20];
    const corrDate = '2026-06-05';
    const attId = buildAttendanceDocId(seasonId, hikeWorker.id, corrDate);
    const beforeCorr = simState.store.get(`attendance/${attId}`)!;
    const historicalRate = beforeCorr.wageRatePaise as number;
    expect(historicalRate).toBeLessThan(hikeWorker.dailyWagePaise);

    const nextType: AttendanceType =
      beforeCorr.attendanceType === 'full' ? 'half' : 'full';

    // Without explicit correction flag, must reject overwriting existing attendance
    await expect(
      saveWorkerAttendanceAtomic(OWNER_UID, {
        season,
        worker: hikeWorker,
        workDate: corrDate,
        attendanceType: nextType,
        allowExplicitCorrection: false,
      })
    ).rejects.toThrow(/Confirm correction/);

    // With explicit correction flag, must succeed with historical rate + audit subcollection entry
    const corrResult = await saveWorkerAttendanceAtomic(OWNER_UID, {
      season,
      worker: hikeWorker,
      workDate: corrDate,
      attendanceType: nextType,
      allowExplicitCorrection: true,
      correctionReason: 'Corrected shift hours after field check',
    });
    expect(corrResult.status).toBe('updated');
    expect(corrResult.earnedWagePaise).toBe(
      calculateAttendanceWage(historicalRate, nextType)
    );

    const auditLogs = await fetchAttendanceCorrections(OWNER_UID, attId);
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].wageRatePaise).toBe(historicalRate);
    expect(auditLogs[0].reason).toBe('Corrected shift hours after field check');

    // 5. Difficult scenario: Payments covering exact settlements, partial payouts, overpayments (advances), edits, deletes, & idempotency retries
    // Workers 10..24: settle exact pending wages (0 pending)
    // Workers 25..39: pay 50% partial wages (positive pending)
    // Workers 40..46: pay pending + ₹1,500 advance (negative pending = advance)
    for (let i = 10; i < 47; i++) {
      const ledger = simState.store.get(
        `workerSeasonLedgers/${buildWorkerLedgerDocId(seasonId, workers[i].id)}`
      )!;
      const pending = ledger.pendingPaise as number;
      if (i < 25 && pending > 0) {
        const key = `pay_settle_${i}`;
        await recordWorkerPaymentAtomic(OWNER_UID, {
          season,
          workerId: workers[i].id,
          amountPaise: pending,
          paymentDate: '2026-06-30',
          paymentMethod: 'upi',
          note: 'Full month settlement',
          idempotencyKey: key,
        });
        // Retry with same idempotencyKey: MUST deduplicate without double paying!
        const dup = await recordWorkerPaymentAtomic(OWNER_UID, {
          season,
          workerId: workers[i].id,
          amountPaise: pending,
          paymentDate: '2026-06-30',
          paymentMethod: 'upi',
          idempotencyKey: key,
        });
        expect(dup.deduplicated).toBe(true);
      } else if (i >= 25 && i < 40 && pending > 100) {
        await recordWorkerPaymentAtomic(OWNER_UID, {
          season,
          workerId: workers[i].id,
          amountPaise: Math.floor(pending / 2),
          paymentDate: '2026-06-30',
          paymentMethod: 'cash',
          idempotencyKey: `pay_partial_${i}`,
        });
      } else if (i >= 40) {
        await recordWorkerPaymentAtomic(OWNER_UID, {
          season,
          workerId: workers[i].id,
          amountPaise: Math.max(0, pending) + rupeesToPaise(1500),
          paymentDate: '2026-06-30',
          paymentMethod: 'other',
          note: 'Festival advance',
          idempotencyKey: `pay_adv_${i}`,
        });
      }
    }

    // Edit & Delete payment recalculates advance cleanly
    await updateWorkerPaymentAtomic(OWNER_UID, {
      season,
      paymentId: 'pay_adv_40',
      amountPaise: rupeesToPaise(5000),
      paymentDate: '2026-06-29',
      paymentMethod: 'cash',
      note: 'Adjusted advance amount',
    });
    const extraPayId = generateSafeId('pay');
    await recordWorkerPaymentAtomic(OWNER_UID, {
      season,
      workerId: workers[41].id,
      amountPaise: rupeesToPaise(300),
      paymentDate: '2026-06-30',
      paymentMethod: 'cash',
      idempotencyKey: extraPayId,
    });
    await deleteWorkerPaymentAtomic(OWNER_UID, { season, paymentId: extraPayId });

    // 6. All 10 controlled expense categories (create, edit, delete)
    let expectedOtherExpenses = 0;
    const createdExpenseIds: string[] = [];
    for (let c = 0; c < EXPENSE_CATEGORIES.length; c++) {
      const amount = rupeesToPaise(`${1000 + c * 250}.50`);
      const expId = await createExpense(OWNER_UID, {
        season,
        amountPaise: amount,
        category: EXPENSE_CATEGORIES[c],
        expenseDate: isoDateOffset('2026-06-01', c * 2),
        description: `${EXPENSE_CATEGORIES[c]} batch #${c + 1}`,
      });
      createdExpenseIds.push(expId);
      expectedOtherExpenses += amount;
    }
    // Edit first expense + delete last expense
    const updatedSeedAmt = rupeesToPaise('1750.25');
    expectedOtherExpenses =
      expectedOtherExpenses -
      rupeesToPaise('1000.50') +
      updatedSeedAmt -
      rupeesToPaise(`${1000 + 9 * 250}.50`);

    await updateExpense(OWNER_UID, {
      season,
      expenseId: createdExpenseIds[0],
      amountPaise: updatedSeedAmt,
      category: 'Seeds',
      expenseDate: '2026-06-02',
      description: 'Updated hybrid paddy seeds',
    });
    await deleteExpense(OWNER_UID, {
      season,
      expenseId: createdExpenseIds[createdExpenseIds.length - 1],
    });

    // 7. Cross-verify central financial engine vs every persisted WorkerSeasonLedger
    const finalAttendance = readCollection<Omit<AttendanceRecord, 'id'>>('attendance');
    const finalPayments = readCollection<Omit<WorkerPayment, 'id'>>('payments');
    const finalExpenses = readCollection<Omit<FarmExpense, 'id'>>('expenses');
    const finalLedgers = readCollection<Omit<WorkerSeasonLedger, 'id'>>('workerSeasonLedgers');

    expect(finalLedgers).toHaveLength(50);

    const workerMap = calculateAllWorkerTotals({
      ownerId: OWNER_UID,
      seasonId,
      attendanceRecords: finalAttendance,
      payments: finalPayments,
    });

    for (const w of workers) {
      const single = calculateWorkerTotals({
        ownerId: OWNER_UID,
        workerId: w.id,
        seasonId,
        attendanceRecords: finalAttendance,
        payments: finalPayments,
      });
      const batched = workerMap.get(w.id)!;
      const ledger = finalLedgers.find((l) => l.workerId === w.id)!;

      expect(batched).toEqual(single);
      expect(ledger.totalEarnedPaise).toBe(single.totalEarnedPaise);
      expect(ledger.totalPaidPaise).toBe(single.totalPaidPaise);
      expect(ledger.pendingPaise).toBe(single.pendingPaise);
      expect(Number.isSafeInteger(ledger.pendingPaise)).toBe(true);
    }

    const summary = calculateSeasonTotals({
      ownerId: OWNER_UID,
      seasonId,
      attendanceRecords: finalAttendance,
      payments: finalPayments,
      expenses: finalExpenses,
      todayDate: '2026-06-30',
    });

    expect(summary.totalOtherExpensesPaise).toBe(expectedOtherExpenses);
    // Critical financial invariant: NEVER double-count payments/advances into totalRecordedFarmExpensesPaise!
    expect(summary.totalRecordedFarmExpensesPaise).toBe(
      summary.totalLabourWagesEarnedPaise + summary.totalOtherExpensesPaise
    );
    expect(summary.totalPendingWagesPaise).toBe(
      summary.totalLabourWagesEarnedPaise - summary.totalWorkerPaymentsPaise
    );
    expect(summary.presentTodayCount + summary.halfDayTodayCount + summary.absentTodayCount).toBe(47);
  });

  it('System Test 2 — Partial 50-worker batch failure & clean idempotent resume without double-counting', async () => {
    const seasonId = await createSeason(OWNER_UID, {
      name: 'Interruption Test Season',
      startDate: '2026-06-01',
    });
    const season: Season = {
      id: seasonId,
      ...(simState.store.get(`seasons/${seasonId}`) as Omit<Season, 'id'>),
    };

    const workers: Worker[] = [];
    for (let i = 0; i < 50; i++) {
      const wId = await createWorker(OWNER_UID, {
        name: `Batch Worker ${i + 1}`,
        dailyWagePaise: rupeesToPaise(500),
        joiningDate: '2026-06-01',
      });
      workers.push({
        id: wId,
        ...(simState.store.get(`workers/${wId}`) as Omit<Worker, 'id'>),
      });
    }

    const workDate = '2026-06-10';
    const entries = workers.map((w) => ({ worker: w, attendanceType: 'full' as const }));

    // Each worker writes 2 docs (attendance + ledger = 10 writes per chunk of 5).
    // Fail on write call 21 (first worker of chunk 3; the other 4 parallel workers in chunk 3 commit -> 14 total saved).
    simState.injectFailureOnWrite(21);

    await expect(
      saveDailyAttendanceSession(OWNER_UID, {
        season,
        workDate,
        entries,
        allowExplicitCorrection: false,
      })
    ).rejects.toThrow(/Saved 14 of 50 workers before an interruption/);

    simState.injectFailureOnWrite(null);

    // Retry only unsaved workers (simulating DailyAttendanceScreen delta filter)
    const remainingEntries = entries.filter(
      (e) => !simState.store.has(`attendance/${buildAttendanceDocId(seasonId, e.worker.id, workDate)}`)
    );
    expect(remainingEntries).toHaveLength(36);

    const retryRes = await saveDailyAttendanceSession(OWNER_UID, {
      season,
      workDate,
      entries: remainingEntries,
      allowExplicitCorrection: false,
    });
    expect(retryRes.createdCount).toBe(36);

    const att = readCollection<Omit<AttendanceRecord, 'id'>>('attendance');
    expect(att).toHaveLength(50);
    const totals = calculateSeasonTotals({
      ownerId: OWNER_UID,
      seasonId,
      attendanceRecords: att,
      payments: [],
      expenses: [],
      todayDate: workDate,
    });
    expect(totals.totalLabourWagesEarnedPaise).toBe(50 * rupeesToPaise(500));
  });

  it('System Test 3 — Attendance correction reducing wages below paid amount converts Pending -> Advance cleanly', async () => {
    const seasonId = await createSeason(OWNER_UID, {
      name: 'Advance Reversal Check',
      startDate: '2026-06-01',
    });
    const season: Season = {
      id: seasonId,
      ...(simState.store.get(`seasons/${seasonId}`) as Omit<Season, 'id'>),
    };
    const wId = await createWorker(OWNER_UID, {
      name: 'Raju',
      dailyWagePaise: rupeesToPaise(600),
      joiningDate: '2026-06-01',
    });
    const worker: Worker = {
      id: wId,
      ...(simState.store.get(`workers/${wId}`) as Omit<Worker, 'id'>),
    };

    await saveWorkerAttendanceAtomic(OWNER_UID, {
      season,
      worker,
      workDate: '2026-06-02',
      attendanceType: 'full',
      allowExplicitCorrection: false,
    });
    await recordWorkerPaymentAtomic(OWNER_UID, {
      season,
      workerId: wId,
      amountPaise: rupeesToPaise(600),
      paymentDate: '2026-06-02',
      paymentMethod: 'cash',
      idempotencyKey: 'pay_full_raju',
    });

    // Later realize worker only worked half day (₹300 earned vs ₹600 paid -> ₹300 advance!)
    await saveWorkerAttendanceAtomic(OWNER_UID, {
      season,
      worker,
      workDate: '2026-06-02',
      attendanceType: 'half',
      allowExplicitCorrection: true,
      correctionReason: 'Worked half shift only',
    });

    const ledger = simState.store.get(`workerSeasonLedgers/${buildWorkerLedgerDocId(seasonId, wId)}`)!;
    expect(ledger.totalEarnedPaise).toBe(30000);
    expect(ledger.totalPaidPaise).toBe(60000);
    expect(ledger.pendingPaise).toBe(-30000); // Advance balance ₹300
  });

  it('System Test 4 — Closed-season immutability, multi-season isolation, date-bounds, & cross-user security rules', async () => {
    const kharifId = await createSeason(OWNER_UID, {
      name: 'Kharif 2026',
      startDate: '2026-06-01',
    });
    let kharif: Season = {
      id: kharifId,
      ...(simState.store.get(`seasons/${kharifId}`) as Omit<Season, 'id'>),
    };
    const wId = await createWorker(OWNER_UID, {
      name: 'Sita',
      dailyWagePaise: rupeesToPaise(500),
      joiningDate: '2026-06-01',
    });
    const sita: Worker = {
      id: wId,
      ...(simState.store.get(`workers/${wId}`) as Omit<Worker, 'id'>),
    };

    // Out-of-season date before startDate must fail
    await expect(
      saveWorkerAttendanceAtomic(OWNER_UID, {
        season: kharif,
        worker: sita,
        workDate: '2026-05-31',
        attendanceType: 'full',
        allowExplicitCorrection: false,
      })
    ).rejects.toThrow(/before the season start date/);

    await saveWorkerAttendanceAtomic(OWNER_UID, {
      season: kharif,
      worker: sita,
      workDate: '2026-06-15',
      attendanceType: 'full',
      allowExplicitCorrection: false,
    });
    const expId = await createExpense(OWNER_UID, {
      season: kharif,
      amountPaise: rupeesToPaise(3000),
      category: 'Irrigation',
      expenseDate: '2026-06-15',
    });
    await recordWorkerPaymentAtomic(OWNER_UID, {
      season: kharif,
      workerId: wId,
      amountPaise: rupeesToPaise(200),
      paymentDate: '2026-06-16',
      paymentMethod: 'cash',
      idempotencyKey: 'pay_sita_kharif',
    });

    // Close Kharif 2026
    await closeSeason(OWNER_UID, kharif, '2026-10-31');
    kharif = {
      id: kharifId,
      ...(simState.store.get(`seasons/${kharifId}`) as Omit<Season, 'id'>),
    };
    expect(kharif.status).toBe('closed');

    // All mutations to closed Kharif 2026 must be blocked
    await expect(
      saveWorkerAttendanceAtomic(OWNER_UID, {
        season: kharif,
        worker: sita,
        workDate: '2026-06-16',
        attendanceType: 'full',
        allowExplicitCorrection: false,
      })
    ).rejects.toThrow(/closed/);
    await expect(
      recordWorkerPaymentAtomic(OWNER_UID, {
        season: kharif,
        workerId: wId,
        amountPaise: rupeesToPaise(100),
        paymentDate: '2026-06-20',
        paymentMethod: 'cash',
        idempotencyKey: 'pay_closed_fail',
      })
    ).rejects.toThrow(/closed/);
    await expect(
      deleteWorkerPaymentAtomic(OWNER_UID, { season: kharif, paymentId: 'pay_sita_kharif' })
    ).rejects.toThrow(/closed/);
    await expect(
      createExpense(OWNER_UID, {
        season: kharif,
        amountPaise: rupeesToPaise(500),
        category: 'Fuel',
        expenseDate: '2026-06-20',
      })
    ).rejects.toThrow(/closed/);
    await expect(
      deleteExpense(OWNER_UID, { season: kharif, expenseId: expId })
    ).rejects.toThrow(/closed/);
    await expect(
      updateSeasonDetails(OWNER_UID, kharif, {
        name: 'Tampered',
        startDate: '2026-06-01',
      })
    ).rejects.toThrow(/Closed seasons/);

    // Create Rabi 2026-27 -> strictly starts at ₹0 while Kharif remains intact
    const rabiId = await createSeason(OWNER_UID, {
      name: 'Rabi 2026-27',
      startDate: '2026-11-01',
      endDate: '2027-03-31',
    });
    const rabi: Season = {
      id: rabiId,
      ...(simState.store.get(`seasons/${rabiId}`) as Omit<Season, 'id'>),
    };

    const allAtt = readCollection<Omit<AttendanceRecord, 'id'>>('attendance');
    const allPay = readCollection<Omit<WorkerPayment, 'id'>>('payments');
    const allExp = readCollection<Omit<FarmExpense, 'id'>>('expenses');

    const rabiStartTotals = calculateSeasonTotals({
      ownerId: OWNER_UID,
      seasonId: rabiId,
      attendanceRecords: allAtt,
      payments: allPay,
      expenses: allExp,
      todayDate: '2026-11-01',
    });
    expect(rabiStartTotals.totalLabourWagesEarnedPaise).toBe(0);
    expect(rabiStartTotals.totalWorkerPaymentsPaise).toBe(0);
    expect(rabiStartTotals.totalOtherExpensesPaise).toBe(0);
    expect(rabiStartTotals.totalRecordedFarmExpensesPaise).toBe(0);

    // Date beyond Rabi endDate rejected
    await expect(
      createExpense(OWNER_UID, {
        season: rabi,
        amountPaise: rupeesToPaise(100),
        category: 'Other',
        expenseDate: '2027-04-01',
      })
    ).rejects.toThrow(/after the season end date/);

    // Cross-owner security: another authenticated user cannot touch OWNER_UID's season or worker
    simState.setAuth('attacker_uid', true);
    await expect(
      updateWorker(
        'attacker_uid',
        { ...sita, ownerId: 'attacker_uid' }, // spoofed local ownerId in request
        {
          name: 'Hijacked',
          dailyWagePaise: rupeesToPaise(1),
          joiningDate: '2026-06-01',
          isActive: false,
        }
      )
    ).rejects.toThrow(/Missing or insufficient permissions/);

    // Unverified email user blocked
    simState.setAuth(OWNER_UID, false);
    await expect(
      createWorker(OWNER_UID, {
        name: 'Blocked Unverified',
        dailyWagePaise: rupeesToPaise(500),
        joiningDate: '2026-11-01',
      })
    ).rejects.toThrow(/Missing or insufficient permissions/);
  });
});
