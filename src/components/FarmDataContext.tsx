import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  calculateAllWorkerTotals,
  calculateSeasonTotals,
  getLocalTodayISO,
  type SeasonDashboardTotals,
  type WorkerTotals,
} from '../lib/calculations';
import { updateUserProfile } from '../services/firestoreService';
import type {
  AttendanceRecord,
  FarmExpense,
  Season,
  Worker,
  WorkerPayment,
  WorkerSeasonLedger,
} from '../types/domain';
import { useAuth } from './AuthContext';

interface FarmDataContextValue {
  loading: boolean;
  seasons: Season[];
  selectedSeason: Season | null;
  selectSeason: (seasonId: string) => Promise<void>;
  workers: Worker[];
  seasonAttendance: AttendanceRecord[];
  seasonPayments: WorkerPayment[];
  seasonExpenses: FarmExpense[];
  seasonLedgers: WorkerSeasonLedger[];
  dashboardTotals: SeasonDashboardTotals;
  getWorkerTotals: (workerId: string) => WorkerTotals;
  todayISO: string;
}

const FarmDataContext = createContext<FarmDataContextValue | null>(null);

const EMPTY_TOTALS: SeasonDashboardTotals = {
  totalLabourWagesEarnedPaise: 0,
  totalWorkerPaymentsPaise: 0,
  totalPendingWagesPaise: 0,
  totalOtherExpensesPaise: 0,
  totalRecordedFarmExpensesPaise: 0,
  presentTodayCount: 0,
  halfDayTodayCount: 0,
  absentTodayCount: 0,
  todayEarnedWagesPaise: 0,
};

export function FarmDataProvider({ children }: { children: React.ReactNode }) {
  const { authReady, user, profile } = useAuth();
  const uid = user?.uid ?? null;

  const [seasons, setSeasons] = useState<Season[]>([]);
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [allAttendance, setAllAttendance] = useState<AttendanceRecord[]>([]);
  const [allPayments, setAllPayments] = useState<WorkerPayment[]>([]);
  const [allExpenses, setAllExpenses] = useState<FarmExpense[]>([]);
  const [allLedgers, setAllLedgers] = useState<WorkerSeasonLedger[]>([]);

  const [seasonsLoaded, setSeasonsLoaded] = useState(false);
  const [workersLoaded, setWorkersLoaded] = useState(false);
  const [attLoaded, setAttLoaded] = useState(false);
  const [payLoaded, setPayLoaded] = useState(false);
  const [expLoaded, setExpLoaded] = useState(false);

  const [localSeasonId, setLocalSeasonId] = useState<string | null>(null);
  const todayISO = getLocalTodayISO();

  useEffect(() => {
    if (!authReady || !uid) {
      setSeasons([]);
      setWorkers([]);
      setAllAttendance([]);
      setAllPayments([]);
      setAllExpenses([]);
      setAllLedgers([]);
      setSeasonsLoaded(false);
      setWorkersLoaded(false);
      setAttLoaded(false);
      setPayLoaded(false);
      setExpLoaded(false);
      setLocalSeasonId(null);
      return;
    }

    const unsubSeasons = onSnapshot(
      query(collection(db, 'seasons'), where('ownerId', '==', uid), limit(200)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Season, 'id'>) }))
          .sort((a, b) => b.startDate.localeCompare(a.startDate));
        setSeasons(list);
        setSeasonsLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'seasons')
    );

    const unsubWorkers = onSnapshot(
      query(collection(db, 'workers'), where('ownerId', '==', uid), limit(500)),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Worker, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setWorkers(list);
        setWorkersLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'workers')
    );

    const unsubAtt = onSnapshot(
      query(collection(db, 'attendance'), where('ownerId', '==', uid), limit(10000)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<AttendanceRecord, 'id'>),
        }));
        setAllAttendance(list);
        setAttLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'attendance')
    );

    const unsubPay = onSnapshot(
      query(collection(db, 'payments'), where('ownerId', '==', uid), limit(5000)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WorkerPayment, 'id'>),
        }));
        setAllPayments(list);
        setPayLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'payments')
    );

    const unsubExp = onSnapshot(
      query(collection(db, 'expenses'), where('ownerId', '==', uid), limit(5000)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<FarmExpense, 'id'>),
        }));
        setAllExpenses(list);
        setExpLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'expenses')
    );

    const unsubLedgers = onSnapshot(
      query(collection(db, 'workerSeasonLedgers'), where('ownerId', '==', uid), limit(2000)),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<WorkerSeasonLedger, 'id'>),
        }));
        setAllLedgers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'workerSeasonLedgers')
    );

    return () => {
      unsubSeasons();
      unsubWorkers();
      unsubAtt();
      unsubPay();
      unsubExp();
      unsubLedgers();
    };
  }, [authReady, uid]);

  // Resolve selected season: user override -> profile.activeSeasonId -> first active season -> first season
  const selectedSeason = useMemo(() => {
    if (seasons.length === 0) return null;
    const preferredId = localSeasonId ?? profile?.activeSeasonId ?? null;
    if (preferredId) {
      const match = seasons.find((s) => s.id === preferredId);
      if (match) return match;
    }
    return seasons.find((s) => s.status === 'active') ?? seasons[0];
  }, [seasons, localSeasonId, profile?.activeSeasonId]);

  const selectSeason = async (seasonId: string) => {
    setLocalSeasonId(seasonId);
    if (uid) {
      await updateUserProfile(uid, { activeSeasonId: seasonId });
    }
  };

  // Strict season-isolated slices
  const seasonAttendance = useMemo(() => {
    if (!uid || !selectedSeason) return [];
    return allAttendance
      .filter((r) => r.ownerId === uid && r.seasonId === selectedSeason.id)
      .sort((a, b) => b.workDate.localeCompare(a.workDate));
  }, [allAttendance, uid, selectedSeason]);

  const seasonPayments = useMemo(() => {
    if (!uid || !selectedSeason) return [];
    return allPayments
      .filter((p) => p.ownerId === uid && p.seasonId === selectedSeason.id)
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
  }, [allPayments, uid, selectedSeason]);

  const seasonExpenses = useMemo(() => {
    if (!uid || !selectedSeason) return [];
    return allExpenses
      .filter((e) => e.ownerId === uid && e.seasonId === selectedSeason.id)
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
  }, [allExpenses, uid, selectedSeason]);

  const seasonLedgers = useMemo(() => {
    if (!uid || !selectedSeason) return [];
    return allLedgers.filter((l) => l.ownerId === uid && l.seasonId === selectedSeason.id);
  }, [allLedgers, uid, selectedSeason]);

  const dashboardTotals = useMemo(() => {
    if (!uid || !selectedSeason) return EMPTY_TOTALS;
    return calculateSeasonTotals({
      ownerId: uid,
      seasonId: selectedSeason.id,
      attendanceRecords: seasonAttendance,
      payments: seasonPayments,
      expenses: seasonExpenses,
      todayDate: todayISO,
    });
  }, [uid, selectedSeason, seasonAttendance, seasonPayments, seasonExpenses, todayISO]);

  const workerTotalsMap = useMemo(() => {
    if (!uid || !selectedSeason) return new Map<string, WorkerTotals>();
    return calculateAllWorkerTotals({
      ownerId: uid,
      seasonId: selectedSeason.id,
      attendanceRecords: seasonAttendance,
      payments: seasonPayments,
    });
  }, [uid, selectedSeason, seasonAttendance, seasonPayments]);

  const getWorkerTotals = (workerId: string): WorkerTotals => {
    return (
      workerTotalsMap.get(workerId) ?? {
        totalEarnedPaise: 0,
        totalPaidPaise: 0,
        pendingPaise: 0,
      }
    );
  };

  const loading = !(seasonsLoaded && workersLoaded && attLoaded && payLoaded && expLoaded);

  return (
    <FarmDataContext.Provider
      value={{
        loading,
        seasons,
        selectedSeason,
        selectSeason,
        workers,
        seasonAttendance,
        seasonPayments,
        seasonExpenses,
        seasonLedgers,
        dashboardTotals,
        getWorkerTotals,
        todayISO,
      }}
    >
      {children}
    </FarmDataContext.Provider>
  );
}

export function useFarmData(): FarmDataContextValue {
  const ctx = useContext(FarmDataContext);
  if (!ctx) {
    throw new Error('useFarmData must be used inside FarmDataProvider');
  }
  return ctx;
}
