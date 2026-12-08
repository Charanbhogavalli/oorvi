# OORVI Security Specification & Payload-First Threat Model

## 1. Data Invariants
1. **Strict Ownership**: Every document in `workers`, `seasons`, `attendance`, `workerSeasonLedgers`, `payments`, and `expenses` belongs to exactly one `ownerId` matching `request.auth.uid` (with `email_verified == true`).
2. **No Cross-User Queries**: Every `allow list` rule enforces `resource.data.ownerId == request.auth.uid`.
3. **Closed Season Immutability**: Once a `season` has `status == 'closed'`, no new `attendance`, `payments`, `expenses`, or `workerSeasonLedgers` mutations may occur for that season, and the closed season cannot be reopened or modified.
4. **Season Date Boundaries**: `workDate`, `paymentDate`, and `expenseDate` must fall within `[season.startDate, season.endDate]` (if `endDate` is set).
5. **Integer Paise Only**: All monetary fields (`dailyWagePaise`, `wageRatePaise`, `earnedWagePaise`, `amountPaise`, `totalEarnedPaise`, `totalPaidPaise`, `pendingPaise`) must be strict Firestore integers (`is int`), never floats.
6. **Unique Daily Attendance**: `attendanceId` must equal `seasonId + '_' + workerId + '_' + workDate`, preventing duplicate records for the same worker, date, and season.
7. **Wage Snapshot Integrity**: On attendance update, `wageRatePaise`, `seasonId`, `workerId`, `workDate`, `ownerId`, and `createdAt` are immutable.
8. **Advance Support & Atomic Ledger Sync**: Every payment `create`, `update`, and `delete` must atomically update `workerSeasonLedgers/{seasonId}_{workerId}` such that `pendingPaise == totalEarnedPaise - totalPaidPaise` (negative `pendingPaise` represents an advance balance, while `totalEarnedPaise >= 0` and `totalPaidPaise >= 0`).

## 2. The "Dirty Dozen" Attack Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-User Worker Read/Write**: Farmer B tries to read or create a worker with `ownerId: FarmerA`.
2. **Unverified Email Spoof**: User with `email_verified: false` tries to create a season or payment.
3. **Ghost Field Injection (Shadow Update)**: Creating a worker with extra field `isAdmin: true` or `bonusPaise: 5000`.
4. **ID Poisoning**: Creating a document with an oversized (>128 chars) or invalid-character document ID (`../../etc`).
5. **Float Money Injection**: Submitting `dailyWagePaise: 500.5` or `amountPaise: 250.25`.
6. **Ledger Balance Tampering**: Attempting to write `pendingPaise != totalEarnedPaise - totalPaidPaise` or negative `amountPaise` / `totalPaidPaise`.
7. **Unbacked Payment (Sync Bypass)**: Creating a `payments/{id}` document without atomically updating `workerSeasonLedgers/{seasonId}_{workerId}` in the same transaction.
8. **Closed Season Write**: Recording attendance, payment, or expense against a season with `status == 'closed'`.
9. **Out-of-Range Season Date**: Recording attendance with `workDate: '2026-01-01'` when season `startDate` is `'2026-06-01'`.
10. **Duplicate Attendance Creation**: Creating a second attendance document with an arbitrary ID not matching `${seasonId}_${workerId}_${workDate}`.
11. **Tampering with Historical Wage Rate**: Updating an existing attendance record to change `wageRatePaise` or `createdAt`.
12. **Blanket List Scraping**: Listing `workers` or `payments` without filtering `ownerId == request.auth.uid`, or listing `/users`.
