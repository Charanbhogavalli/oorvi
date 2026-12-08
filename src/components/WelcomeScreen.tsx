import { useAuth } from './AuthContext';

export function OorviLogo({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="36" height="36" rx="10" fill="#014BAA" />
      <circle cx="18" cy="18" r="8.5" stroke="#FFFFFF" strokeWidth="3.5" />
      <path
        d="M18 9.5V14.5M18 21.5V26.5"
        stroke="#FFFFFF"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function WelcomeScreen() {
  const { signInWithGoogle, authLoading, authError, clearAuthError } = useAuth();

  return (
    <div className="min-h-screen bg-surface text-on-surface flex flex-col justify-between max-w-md md:max-w-lg mx-auto px-6 py-10">
      {/* Top Brand Mark */}
      <header className="pt-6 flex flex-col items-start gap-4">
        <div className="flex items-center gap-2.5" aria-label="OORVI">
          <OorviLogo size={36} />
          <span className="font-display text-[24px] leading-[30px] font-extrabold tracking-tight text-primary">
            OORVI
          </span>
        </div>
      </header>

      {/* Main Value Proposition */}
      <main className="my-auto py-8 flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h1 className="font-display text-[30px] leading-[36px] tracking-[-0.25px] font-extrabold text-on-surface text-balance">
            Your farm. Your finances. Your control.
          </h1>
          <p className="font-body text-[16px] leading-[24px] text-on-surface-variant text-pretty">
            A simple daily notebook for your farm labour attendance, worker wages, payments, and
            season expenses.
          </p>
        </div>

        {/* Minimal Feature Pillars */}
        <section
          className="bg-surface-container border border-outline-variant rounded-xl p-4 flex flex-col gap-3.5"
          aria-label="What OORVI helps you track"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-primary-tint text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                fact_check
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-title text-[16px] leading-[22px] font-semibold text-on-surface-container">
                Daily Labour Attendance
              </span>
              <span className="font-body text-[14px] leading-[20px] text-secondary-text">
                Mark full day, half day, or absent in seconds
              </span>
            </div>
          </div>

          <div className="h-px bg-outline-variant" />

          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-primary-tint text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                currency_rupee
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-title text-[16px] leading-[22px] font-semibold text-on-surface-container">
                Automatic Wage Ledger
              </span>
              <span className="font-body text-[14px] leading-[20px] text-secondary-text">
                Track earned wages, payments, and pending balances
              </span>
            </div>
          </div>

          <div className="h-px bg-outline-variant" />

          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded bg-primary-tint text-primary flex items-center justify-center shrink-0">
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                calendar_month
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-title text-[16px] leading-[22px] font-semibold text-on-surface-container">
                Season-by-Season Records
              </span>
              <span className="font-body text-[14px] leading-[20px] text-secondary-text">
                Keep Kharif, Rabi, and Summer books separate
              </span>
            </div>
          </div>
        </section>

        {authError && (
          <div
            role="alert"
            className="bg-error-container text-on-error-container border border-error/30 rounded-xl px-4 py-3 flex items-start justify-between gap-2 text-[14px]"
          >
            <span>{authError}</span>
            <button
              type="button"
              onClick={clearAuthError}
              className="text-on-error-container font-semibold underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}
      </main>

      {/* Primary & Secondary Actions */}
      <footer className="flex flex-col gap-3 pb-2">
        <button
          type="button"
          disabled={authLoading}
          onClick={() => void signInWithGoogle()}
          className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-6 py-3 rounded-[10px] bg-primary text-on-primary font-label text-[15px] font-semibold hover:bg-on-primary-container active:scale-[0.99] transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {authLoading ? 'Signing in...' : 'Get Started with Google'}
        </button>

        <button
          type="button"
          disabled={authLoading}
          onClick={() => void signInWithGoogle()}
          className="w-full inline-flex items-center justify-center min-h-[48px] px-6 py-3 rounded-[10px] bg-surface-container text-primary border border-primary font-label text-[15px] font-semibold hover:bg-primary-tint active:scale-[0.99] transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          Login
        </button>
      </footer>
    </div>
  );
}
