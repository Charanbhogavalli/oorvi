import { useState } from 'react';
import { AppShell, type AppRoute } from './components/AppShell';
import { AuthProvider, useAuth } from './components/AuthContext';
import { DailyAttendanceScreen } from './components/DailyAttendanceScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExpensesScreen } from './components/ExpensesScreen';
import { FarmDataProvider } from './components/FarmDataContext';
import { HomeDashboardScreen } from './components/HomeDashboardScreen';
import { PaymentsScreen } from './components/PaymentsScreen';
import { SeasonsScreen } from './components/SeasonsScreen';
import { OorviLogo, WelcomeScreen } from './components/WelcomeScreen';
import { WorkersScreen } from './components/WorkersScreen';

function AuthenticatedApp() {
  const [route, setRoute] = useState<AppRoute>('home');
  const [paymentWorkerId, setPaymentWorkerId] = useState<string | null>(null);
  const [openAddExpense, setOpenAddExpense] = useState(false);
  const [openCreateSeason, setOpenCreateSeason] = useState(false);

  const handleNavigate = (
    nextRoute: AppRoute,
    options?: { openAddExpense?: boolean; openCreateSeason?: boolean }
  ) => {
    setOpenAddExpense(Boolean(options?.openAddExpense));
    setOpenCreateSeason(Boolean(options?.openCreateSeason));
    if (nextRoute !== 'payments') {
      setPaymentWorkerId(null);
    }
    setRoute(nextRoute);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  if (route === 'attendance') {
    return <DailyAttendanceScreen onBack={() => handleNavigate('home')} />;
  }

  if (route === 'payments') {
    return (
      <PaymentsScreen
        initialWorkerId={paymentWorkerId}
        onBack={() => handleNavigate('home')}
      />
    );
  }

  return (
    <AppShell route={route} onNavigate={(r) => handleNavigate(r)}>
      {route === 'home' && <HomeDashboardScreen onNavigate={handleNavigate} />}
      {route === 'workers' && (
        <WorkersScreen
          onGoToPayWorker={(workerId) => {
            setPaymentWorkerId(workerId);
            setRoute('payments');
            window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
          }}
        />
      )}
      {route === 'expenses' && (
        <ExpensesScreen
          openAddInitially={openAddExpense}
          onConsumedInitialOpen={() => setOpenAddExpense(false)}
        />
      )}
      {route === 'seasons' && (
        <SeasonsScreen
          openCreateInitially={openCreateSeason}
          onConsumedInitialOpen={() => setOpenCreateSeason(false)}
        />
      )}
    </AppShell>
  );
}

function RootRouter() {
  const { authReady, user } = useAuth();

  if (!authReady) {
    return (
      <div className="min-h-screen bg-surface text-on-surface flex flex-col items-center justify-center gap-3 p-6">
        <OorviLogo size={40} />
        <p className="font-title text-[16px] font-semibold text-primary">Loading OORVI...</p>
      </div>
    );
  }

  if (!user) {
    return <WelcomeScreen />;
  }

  return (
    <FarmDataProvider>
      <AuthenticatedApp />
    </FarmDataProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <RootRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
