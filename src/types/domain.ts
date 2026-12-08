export type AttendanceType = 'full' | 'half' | 'absent';
export type SeasonStatus = 'active' | 'closed';
export type PaymentMethod = 'cash' | 'upi' | 'other';

export const EXPENSE_CATEGORIES = [
  'Seeds',
  'Fertilisers',
  'Pesticides',
  'Fuel',
  'Electricity',
  'Irrigation',
  'Transport',
  'Machinery rental',
  'Maintenance',
  'Other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  farmName?: string;
  activeSeasonId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Worker {
  id: string;
  ownerId: string;
  name: string;
  mobile?: string;
  dailyWagePaise: number;
  joiningDate: string; // YYYY-MM-DD
  isActive: boolean;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Season {
  id: string;
  ownerId: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  status: SeasonStatus;
  createdAt?: unknown;
  closedAt?: unknown;
}

export interface AttendanceRecord {
  id: string; // Deterministic: `${seasonId}_${workerId}_${workDate}`
  ownerId: string;
  seasonId: string;
  workerId: string;
  workDate: string; // YYYY-MM-DD
  attendanceType: AttendanceType;
  wageRatePaise: number;
  earnedWagePaise: number;
  correctionCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceCorrection {
  id: string;
  ownerId: string;
  seasonId: string;
  workerId: string;
  workDate: string;
  previousType: AttendanceType;
  newType: AttendanceType;
  previousEarnedPaise: number;
  newEarnedPaise: number;
  wageRatePaise: number;
  reason?: string;
  createdAt?: unknown;
}

export interface WorkerSeasonLedger {
  id: string; // Deterministic: `${seasonId}_${workerId}`
  ownerId: string;
  seasonId: string;
  workerId: string;
  totalEarnedPaise: number;
  totalPaidPaise: number;
  pendingPaise: number;
  updatedAt?: unknown;
}

export interface WorkerPayment {
  id: string; // idempotencyKey
  ownerId: string;
  seasonId: string;
  workerId: string;
  amountPaise: number;
  paymentDate: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  note?: string;
  idempotencyKey: string;
  createdAt?: unknown;
}

export interface FarmExpense {
  id: string;
  ownerId: string;
  seasonId: string;
  amountPaise: number;
  category: ExpenseCategory;
  expenseDate: string; // YYYY-MM-DD
  description?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
