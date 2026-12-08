import React, { useEffect, useMemo, useState } from 'react';
import {
  formatDisplayDate,
  formatINR,
  paiseToInputString,
  parseRupeesToPaise,
  validateDateWithinSeason,
} from '../lib/calculations';
import { createExpense, deleteExpense, updateExpense } from '../services/firestoreService';
import { EXPENSE_CATEGORIES, type ExpenseCategory, type FarmExpense } from '../types/domain';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';

interface ExpensesScreenProps {
  openAddInitially?: boolean;
  onConsumedInitialOpen?: () => void;
}

export function ExpensesScreen({
  openAddInitially = false,
  onConsumedInitialOpen,
}: ExpensesScreenProps) {
  const { user } = useAuth();
  const { loading, selectedSeason, seasonExpenses, dashboardTotals, todayISO } = useFarmData();

  const [categoryFilter, setCategoryFilter] = useState<'all' | ExpenseCategory>('all');
  const [showModal, setShowModal] = useState(false);
  const [editingExpense, setEditingExpense] = useState<FarmExpense | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<FarmExpense | null>(null);

  const [amountInput, setAmountInput] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Seeds');
  const [expenseDate, setExpenseDate] = useState(todayISO);
  const [description, setDescription] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isClosed = selectedSeason?.status === 'closed';

  useEffect(() => {
    if (openAddInitially && selectedSeason && !isClosed) {
      openAddModal();
      onConsumedInitialOpen?.();
    }
  }, [openAddInitially, selectedSeason?.id, isClosed]);

  const defaultDateInSeason = useMemo(() => {
    if (!selectedSeason) return todayISO;
    if (todayISO < selectedSeason.startDate) return selectedSeason.startDate;
    if (selectedSeason.endDate && todayISO > selectedSeason.endDate) return selectedSeason.endDate;
    return todayISO;
  }, [selectedSeason, todayISO]);

  const openAddModal = () => {
    setEditingExpense(null);
    setAmountInput('');
    setCategory('Seeds');
    setExpenseDate(defaultDateInSeason);
    setDescription('');
    setErrorMsg(null);
    setShowModal(true);
  };

  const openEditModal = (exp: FarmExpense) => {
    setEditingExpense(exp);
    setAmountInput(paiseToInputString(exp.amountPaise));
    setCategory(exp.category);
    setExpenseDate(exp.expenseDate);
    setDescription(exp.description ?? '');
    setErrorMsg(null);
    setShowModal(true);
  };

  const filteredExpenses = useMemo(() => {
    if (categoryFilter === 'all') return seasonExpenses;
    return seasonExpenses.filter((e) => e.category === categoryFilter);
  }, [seasonExpenses, categoryFilter]);

  const categoryTotals = useMemo(() => {
    const map = new Map<ExpenseCategory, number>();
    for (const exp of seasonExpenses) {
      map.set(exp.category, (map.get(exp.category) ?? 0) + exp.amountPaise);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [seasonExpenses]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !selectedSeason) return;
    setErrorMsg(null);

    if (isClosed) {
      setErrorMsg('Cannot modify expenses in a closed season.');
      return;
    }

    const parsed = parseRupeesToPaise(amountInput);
    if (!parsed.valid || parsed.paise === null) {
      setErrorMsg(parsed.error ?? 'Enter a valid expense amount.');
      return;
    }

    const dateCheck = validateDateWithinSeason(expenseDate, selectedSeason);
    if (!dateCheck.valid) {
      setErrorMsg(dateCheck.error ?? 'Date is outside the active season.');
      return;
    }

    setSubmitting(true);
    try {
      if (editingExpense) {
        await updateExpense(user.uid, {
          season: selectedSeason,
          expenseId: editingExpense.id,
          amountPaise: parsed.paise,
          category,
          expenseDate,
          description: description.trim(),
        });
        setSuccessMsg(`Updated ${category} expense (${formatINR(parsed.paise)}).`);
      } else {
        await createExpense(user.uid, {
          season: selectedSeason,
          amountPaise: parsed.paise,
          category,
          expenseDate,
          description: description.trim() || undefined,
        });
        setSuccessMsg(`Saved ${category} expense (${formatINR(parsed.paise)}).`);
      }
      setShowModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save expense.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!user || !selectedSeason || !confirmDelete) return;
    setSubmitting(true);
    setDeleteError(null);
    try {
      await deleteExpense(user.uid, {
        season: selectedSeason,
        expenseId: confirmDelete.id,
      });
      setConfirmDelete(null);
      setSuccessMsg('Expense deleted and season total recalculated.');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Failed to delete expense.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-col">
          <h1 className="font-headline text-[24px] leading-[30px] font-bold text-on-surface">
            Expenses
          </h1>
          <span className="font-body text-[14px] text-on-surface-variant">
            {selectedSeason ? `${selectedSeason.name} · Non-labour costs` : 'Select a season'}
          </span>
        </div>

        {selectedSeason && !isClosed && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2.5 rounded-lg bg-primary text-on-primary font-label text-[13px] font-semibold hover:bg-on-primary-container transition-colors shrink-0"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            <span>Add Expense</span>
          </button>
        )}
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

      {!selectedSeason ? (
        <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center text-secondary-text">
          Create or select a season first to track expenses.
        </div>
      ) : loading ? (
        <div className="h-32 bg-surface-container rounded-xl border border-outline-variant animate-pulse" />
      ) : (
        <>
          {/* Expense Summary Card */}
          <section className="bg-surface-container border border-outline-variant rounded-xl p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] text-secondary-text font-semibold">
                Total Other Farm Expenses
              </span>
              <span className="font-headline text-[22px] font-bold text-on-surface tabular-nums">
                {formatINR(dashboardTotals.totalOtherExpensesPaise)}
              </span>
            </div>

            <div className="h-px bg-outline-variant" />

            <div className="flex items-center justify-between text-[13px]">
              <span className="text-secondary-text">Labour Wages Earned</span>
              <span className="font-semibold tabular-nums">
                {formatINR(dashboardTotals.totalLabourWagesEarnedPaise)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[14px]">
              <span className="font-semibold text-on-surface">
                Total Recorded Farm Expenses
              </span>
              <span className="font-headline text-[17px] font-bold text-primary tabular-nums">
                {formatINR(dashboardTotals.totalRecordedFarmExpensesPaise)}
              </span>
            </div>
          </section>

          {/* Category Breakdown */}
          {categoryTotals.length > 0 && (
            <section className="bg-surface-container border border-outline-variant rounded-xl p-4 flex flex-col gap-2.5">
              <h2 className="font-title text-[15px] font-semibold text-on-surface">
                By Category
              </h2>
              <div className="flex flex-col gap-2">
                {categoryTotals.map(([cat, total]) => (
                  <div key={cat} className="flex items-center justify-between text-[14px]">
                    <span className="text-on-surface-variant">{cat}</span>
                    <span className="font-semibold tabular-nums">{formatINR(total)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Category Filter */}
          {seasonExpenses.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCategoryFilter('all')}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-[13px] font-semibold border whitespace-nowrap shrink-0 ${
                  categoryFilter === 'all'
                    ? 'bg-primary text-on-primary border-primary'
                    : 'bg-surface-container text-on-surface-variant border-outline-variant'
                }`}
              >
                All ({seasonExpenses.length})
              </button>
              {EXPENSE_CATEGORIES.filter((c) => seasonExpenses.some((e) => e.category === c)).map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-[13px] font-semibold border whitespace-nowrap shrink-0 ${
                      categoryFilter === cat
                        ? 'bg-primary text-on-primary border-primary'
                        : 'bg-surface-container text-on-surface-variant border-outline-variant'
                    }`}
                  >
                    {cat}
                  </button>
                )
              )}
            </div>
          )}

          {/* Expense History List */}
          {filteredExpenses.length === 0 ? (
            <div className="bg-surface-container border border-outline-variant rounded-xl p-6 text-center flex flex-col items-center gap-2">
              <span className="material-symbols-outlined text-secondary-text text-[28px]" aria-hidden="true">
                receipt_long
              </span>
              <p className="font-title text-[16px] font-semibold text-on-surface">
                No expenses recorded yet
              </p>
              <p className="text-[14px] text-secondary-text">
                Track seeds, fertilisers, fuel, electricity, irrigation, and equipment rentals for{' '}
                {selectedSeason.name}.
              </p>
            </div>
          ) : (
            <ul className="bg-surface-container border border-outline-variant rounded-xl divide-y divide-outline-variant">
              {filteredExpenses.map((exp) => (
                <li key={exp.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="flex flex-col min-w-0">
                    <span className="font-title text-[15px] font-semibold text-on-surface truncate">
                      {exp.category}
                      {exp.description ? ` · ${exp.description}` : ''}
                    </span>
                    <span className="text-[13px] text-secondary-text">
                      {formatDisplayDate(exp.expenseDate)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-title text-[15px] font-bold text-on-surface tabular-nums">
                      {formatINR(exp.amountPaise)}
                    </span>
                    {!isClosed && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(exp)}
                          aria-label="Edit expense"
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
                            setConfirmDelete(exp);
                          }}
                          aria-label="Delete expense"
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
              ))}
            </ul>
          )}
        </>
      )}

      {/* Add / Edit Expense Modal */}
      {showModal && selectedSeason && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="expense-modal-title"
        >
          <form
            onSubmit={handleSubmit}
            className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-md p-5 flex flex-col gap-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 id="expense-modal-title" className="font-headline text-[20px] font-bold text-on-surface">
                {editingExpense ? 'Edit Expense' : 'Add Expense'}
              </h2>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            {errorMsg && (
              <div role="alert" className="bg-error-container text-on-error-container rounded-lg px-3.5 py-2.5 text-[14px]">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[13px] font-semibold text-on-surface-variant">Amount (₹) *</span>
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="2500"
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
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">Category *</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[15px]"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[13px] font-semibold text-on-surface-variant">
                Description (optional)
              </span>
              <input
                type="text"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. 5 Urea bags"
                className="min-h-[44px] px-3 py-2 rounded-lg border border-outline bg-surface-container text-[14px]"
              />
            </label>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg bg-primary text-on-primary font-semibold text-[14px] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Expense'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirm Delete Expense */}
      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-exp-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-sm p-5 flex flex-col gap-4 shadow-xl">
            <h2 id="del-exp-title" className="font-headline text-[18px] font-bold text-on-surface">
              Delete Expense?
            </h2>
            <p className="text-[14px] text-on-surface-variant">
              Remove {confirmDelete.category} ({formatINR(confirmDelete.amountPaise)}) from{' '}
              {selectedSeason?.name}?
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
                onClick={() => setConfirmDelete(null)}
                className="flex-1 min-h-[44px] px-4 py-2 rounded-lg border border-outline font-semibold text-[14px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleDelete()}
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
