import React, { useState } from 'react';
import { useAuth } from './AuthContext';
import { useFarmData } from './FarmDataContext';
import { OorviLogo } from './WelcomeScreen';

export type AppRoute =
  | 'home'
  | 'workers'
  | 'expenses'
  | 'seasons'
  | 'attendance'
  | 'payments';

interface AppShellProps {
  route: AppRoute;
  onNavigate: (route: AppRoute) => void;
  children: React.ReactNode;
  hideBottomNav?: boolean;
  customHeader?: React.ReactNode;
}

export function AppShell({
  route,
  onNavigate,
  children,
  hideBottomNav = false,
  customHeader,
}: AppShellProps) {
  const { user, profile, logout } = useAuth();
  const { seasons, selectedSeason, selectSeason } = useFarmData();

  const [seasonDropdownOpen, setSeasonDropdownOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const activeTab: AppRoute =
    route === 'attendance' ? 'home' : route === 'payments' ? 'workers' : route;

  return (
    <div className="min-h-screen flex flex-col max-w-md md:max-w-3xl lg:max-w-4xl mx-auto">
      {customHeader ? (
        customHeader
      ) : (
        <header className="sticky top-0 z-30 bg-surface-container border-b border-outline-variant px-4 py-3 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className="flex items-center gap-2 text-left shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded"
            aria-label="OORVI Home"
          >
            <OorviLogo size={28} />
            <span className="font-display text-[20px] leading-[26px] font-extrabold tracking-tight text-primary">
              OORVI
            </span>
          </button>

          <div className="flex items-center gap-2 shrink-0 relative">
            {/* Season Switcher */}
            <button
              type="button"
              onClick={() => setSeasonDropdownOpen((v) => !v)}
              aria-label="Select agricultural season"
              aria-expanded={seasonDropdownOpen}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-full bg-primary-tint text-primary border border-primary/20 font-label text-[13px] font-semibold hover:bg-primary-container transition-colors whitespace-nowrap shrink-0"
            >
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                calendar_month
              </span>
              <span className="max-w-[130px] truncate">
                {selectedSeason ? selectedSeason.name : 'No Season'}
              </span>
              <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                expand_more
              </span>
            </button>

            {seasonDropdownOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setSeasonDropdownOpen(false)}
                />
                <div className="absolute right-12 top-12 z-50 w-64 bg-surface-container border border-outline-variant rounded-xl shadow-lg p-2 flex flex-col gap-1">
                  <div className="px-2.5 py-1.5 text-[12px] font-semibold text-secondary-text">
                    Switch Season
                  </div>
                  {seasons.length === 0 ? (
                    <div className="px-2.5 py-2 text-[13px] text-secondary-text">
                      No seasons created yet.
                    </div>
                  ) : (
                    seasons.map((s) => {
                      const isSelected = selectedSeason?.id === s.id;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            void selectSeason(s.id);
                            setSeasonDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-[14px] transition-colors ${
                            isSelected
                              ? 'bg-primary-tint text-primary font-semibold'
                              : 'text-on-surface hover:bg-surface-container-low'
                          }`}
                        >
                          <span className="truncate">{s.name}</span>
                          <span
                            className={`text-[12px] shrink-0 ${
                              s.status === 'active' ? 'text-success font-semibold' : 'text-secondary-text'
                            }`}
                          >
                            {s.status === 'active' ? 'Active' : 'Closed'}
                          </span>
                        </button>
                      );
                    })
                  )}
                  <div className="h-px bg-outline-variant my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setSeasonDropdownOpen(false);
                      onNavigate('seasons');
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-[13px] font-semibold text-primary hover:bg-primary-tint flex items-center gap-1.5"
                  >
                    <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                      settings
                    </span>
                    Manage Seasons
                  </button>
                </div>
              </>
            )}

            {/* Profile Button */}
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              aria-label="Open profile and account"
              className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-surface-container text-on-surface border border-outline-variant hover:bg-surface-container-low transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                person
              </span>
            </button>
          </div>
        </header>
      )}

      <main className={`flex-1 px-4 pt-5 flex flex-col gap-5 ${hideBottomNav ? 'pb-36' : 'pb-24'}`}>
        {children}
      </main>

      {!hideBottomNav && (
        <nav
          aria-label="Primary navigation"
          className="fixed bottom-0 left-0 right-0 z-30 bg-surface-container border-t border-outline-variant"
        >
          <div className="max-w-md md:max-w-3xl lg:max-w-4xl mx-auto grid grid-cols-4">
            {(
              [
                { id: 'home', label: 'Home', icon: 'home' },
                { id: 'workers', label: 'Workers', icon: 'group' },
                { id: 'expenses', label: 'Expenses', icon: 'receipt_long' },
                { id: 'seasons', label: 'Seasons', icon: 'calendar_month' },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onNavigate(tab.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center min-h-[56px] py-2 gap-0.5 transition-colors ${
                    active ? 'text-primary' : 'text-secondary-text hover:text-on-surface'
                  }`}
                >
                  <span
                    className="material-symbols-outlined text-[22px]"
                    style={active ? { fontVariationSettings: "'FILL' 1" } : undefined}
                    aria-hidden="true"
                  >
                    {tab.icon}
                  </span>
                  <span className="font-label text-[12px] leading-[16px] font-semibold">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {/* Account & Sign Out Modal */}
      {profileOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-dialog-title"
        >
          <div className="bg-surface-container border border-outline-variant rounded-2xl w-full max-w-sm p-5 flex flex-col gap-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <h2
                  id="profile-dialog-title"
                  className="font-headline text-[20px] font-bold text-on-surface"
                >
                  Farmer Account
                </h2>
                <p className="text-[14px] text-secondary-text">
                  Signed in with Google
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProfileOpen(false)}
                aria-label="Close account modal"
                className="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-container-low text-on-surface"
              >
                <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
                  close
                </span>
              </button>
            </div>

            <div className="bg-surface-container-low border border-outline-variant rounded-xl p-3.5 flex flex-col gap-1">
              <span className="font-title text-[16px] font-semibold text-on-surface">
                {profile?.displayName || user?.displayName || 'Farmer'}
              </span>
              <span className="text-[14px] text-secondary-text break-all">
                {user?.email}
              </span>
              <span className="text-[13px] text-on-surface-variant pt-1">
                Active book: {selectedSeason ? selectedSeason.name : 'None selected'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                void logout();
              }}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-lg bg-error text-on-error font-label text-[15px] font-semibold hover:opacity-95 transition-opacity flex items-center justify-center gap-2"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                logout
              </span>
              Sign Out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
