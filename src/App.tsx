/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { AdminTab } from './components/AdminDashboard';
import type { AuthModalMode } from './components/AuthModal';
import { PublicSite } from './components/PublicSite';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const ParentPortal = lazy(() =>
  import('./components/ParentPortal').then((m) => ({ default: m.ParentPortal }))
);
const StudentPortal = lazy(() =>
  import('./components/StudentPortal').then((m) => ({ default: m.StudentPortal }))
);
const TeacherPortal = lazy(() =>
  import('./components/TeacherPortal').then((m) => ({ default: m.TeacherPortal }))
);
import {
  apiFetch,
  DATA_ENTERED_EVENT,
  setStoredToken,
  subscribeNetworkStatus,
} from './lib/api';
import {
  fetchPublicCloudStateOnce,
  mergeOverviewWithCloud,
  subscribeToPublicCloudState,
  type CloudPublicSnapshot,
} from './lib/firebasePublicSync';
import { LanguageProvider } from './lib/i18n';
import type { PublicOverviewResponse, UserProfile } from './types/school';

const SYSTEM_REFRESH_INTERVAL_MS = 12000;
const SESSION_VIEW_KEY = 'gsk_active_view';
const SESSION_ADMIN_TAB_KEY = 'gsk_admin_tab';
const OVERVIEW_CACHE_KEY = 'gsk_overview_cache_v2';

function readCachedOverview(): PublicOverviewResponse | null {
  try {
    const raw = window.localStorage.getItem(OVERVIEW_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PublicOverviewResponse;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedOverview(data: PublicOverviewResponse): void {
  try {
    window.localStorage.setItem(OVERVIEW_CACHE_KEY, JSON.stringify(data));
  } catch {
    // Ignore quota or storage restriction issues
  }
}

const VALID_ADMIN_TABS = new Set<AdminTab>([
  'overview',
  'classes',
  'students',
  'attendance',
  'grades',
  'deliberation',
  'fees',
  'admissions',
  'announcements',
  'media',
  'contacts',
  'chat',
  'friends-chat',
  'teachers',
  'parents',
  'logs',
  'account',
]);

function readInitialView(): 'public' | 'portal' {
  try {
    return window.sessionStorage.getItem(SESSION_VIEW_KEY) === 'portal' ? 'portal' : 'public';
  } catch {
    return 'public';
  }
}

function readInitialAdminTab(): AdminTab {
  try {
    const raw = window.sessionStorage.getItem(SESSION_ADMIN_TAB_KEY) as AdminTab | null;
    if (raw && VALID_ADMIN_TABS.has(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read issues
  }
  return 'overview';
}

export default function App() {
  const [expressOverview, setExpressOverview] = useState<PublicOverviewResponse | null>(
    readCachedOverview
  );
  const [cloudSnapshot, setCloudSnapshot] = useState<CloudPublicSnapshot | null>(null);
  const overview = useMemo(
    () => mergeOverviewWithCloud(expressOverview, cloudSnapshot),
    [expressOverview, cloudSnapshot]
  );
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [view, setView] = useState<'public' | 'portal'>(readInitialView);
  const [adminInitialTab, setAdminInitialTab] = useState<AdminTab>(readInitialAdminTab);
  const [authModalMode, setAuthModalMode] = useState<AuthModalMode | null>(null);
  const [systemRefreshTick, setSystemRefreshTick] = useState(0);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const currentUserRef = useRef<UserProfile | null>(null);
  const serverBootIdRef = useRef<string | null>(null);
  const lastDbVersionRef = useRef<number | null>(null);
  const syncInFlightRef = useRef(false);
  const lastFaviconLogoRef = useRef<string | null>(null);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_VIEW_KEY, view);
    } catch {
      // Ignore storage write issues
    }
  }, [view]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(SESSION_ADMIN_TAB_KEY, adminInitialTab);
    } catch {
      // Ignore storage write issues
    }
  }, [adminInitialTab]);

  useEffect(() => {
    const logoUrl = overview?.homeMedia?.logoImageUrl?.trim() || '';
    if (lastFaviconLogoRef.current === logoUrl) return;
    lastFaviconLogoRef.current = logoUrl;
    const applyFaviconHref = (href: string, type?: string) => {
      const rels = ['icon', 'shortcut icon', 'apple-touch-icon'];
      for (const rel of rels) {
        let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
        if (!link) {
          link = document.createElement('link');
          link.rel = rel;
          document.head.appendChild(link);
        }
        if (type) {
          link.type = type;
        } else {
          link.removeAttribute('type');
        }
        link.href = href;
      }
    };

    if (!logoUrl) {
      applyFaviconHref('/school-favicon.svg', 'image/svg+xml');
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (cancelled) return;
      try {
        const size = 64;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          applyFaviconHref(logoUrl);
          return;
        }
        ctx.clearRect(0, 0, size, size);
        ctx.save();
        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);

        const scale = Math.max(size / img.width, size / img.height);
        const drawW = img.width * scale;
        const drawH = img.height * scale;
        ctx.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
        ctx.restore();

        ctx.beginPath();
        ctx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(20, 83, 45, 0.35)';
        ctx.lineWidth = 2;
        ctx.stroke();

        applyFaviconHref(canvas.toDataURL('image/png'), 'image/png');
      } catch {
        applyFaviconHref(logoUrl);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        applyFaviconHref('/api/public/favicon');
      }
    };
    img.src = logoUrl;

    return () => {
      cancelled = true;
    };
  }, [overview?.homeMedia?.logoImageUrl]);

  useEffect(() => {
    if (overview) {
      writeCachedOverview(overview);
    }
  }, [overview]);

  useEffect(() => {
    const unsubscribe = subscribeToPublicCloudState(
      (snap) => {
        if (snap) {
          setCloudSnapshot(snap);
        }
      },
      (err) => {
        console.error('Public cloud sync permission error:', err);
      }
    );
    return () => unsubscribe();
  }, []);

  async function refreshOverview() {
    try {
      const [data, latestCloud] = await Promise.all([
        apiFetch<PublicOverviewResponse>('/api/public/overview'),
        fetchPublicCloudStateOnce().catch(() => null),
      ]);
      if (data.serverBootId) {
        serverBootIdRef.current = data.serverBootId;
      }
      if (typeof data.dbVersion === 'number') {
        lastDbVersionRef.current = data.dbVersion;
      }
      setExpressOverview(data);
      if (latestCloud) {
        setCloudSnapshot(latestCloud);
      }
    } catch {
      // Public site degrades cleanly if initial overview fetch is delayed
    }
  }

  async function refreshCurrentSessionSilently() {
    const active = currentUserRef.current;
    if (!active) return;
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      if (JSON.stringify(res.user) !== JSON.stringify(active)) {
        setCurrentUser(res.user);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      if (
        msg.includes('authentication') ||
        msg.includes('not signed in') ||
        msg.includes('session') ||
        msg.includes('expired') ||
        msg.includes('removed') ||
        msg.includes('401') ||
        msg.includes('403')
      ) {
        setStoredToken(null);
        setCurrentUser(null);
        setView('public');
      }
    }
  }

  useEffect(() => {
    void refreshOverview();
    const wantsLoginRoute =
      window.location.pathname === '/login' || window.location.hash === '#login';
    const wantsAdminRoute =
      window.location.pathname === '/admin' || window.location.hash === '#admin';
    const wantsSignupRoute =
      window.location.pathname === '/signup' || window.location.hash === '#signup';
    const wantsStudentSignupRoute =
      window.location.pathname === '/student-signup' || window.location.hash === '#student-signup';
    const wantsTeacherSignupRoute =
      window.location.pathname === '/teacher-signup' || window.location.hash === '#teacher-signup';
    void (async () => {
      try {
        const res = await apiFetch<{ user: UserProfile }>('/api/auth/me');
        setCurrentUser(res.user);
        if (wantsLoginRoute) {
          setView('portal');
        } else if (wantsAdminRoute && res.user.role === 'admin') {
          setView('portal');
        }
      } catch {
        setStoredToken(null);
        setCurrentUser(null);
        setView('public');
        if (wantsLoginRoute || wantsAdminRoute) {
          setAuthModalMode('signin');
        } else if (wantsStudentSignupRoute) {
          setAuthModalMode('student-signup');
        } else if (wantsTeacherSignupRoute) {
          setAuthModalMode('teacher-signup');
        } else if (wantsSignupRoute) {
          setAuthModalMode('signup');
        }
      }
    })();
  }, []);

  useEffect(() => {
    let dataEnteredTimer: number | null = null;

    const triggerSystemRefresh = async (force = false) => {
      if (document.visibilityState === 'hidden' || syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      try {
        if (force) {
          await Promise.all([refreshOverview(), refreshCurrentSessionSilently()]);
          setSystemRefreshTick((prev) => prev + 1);
          return;
        }
        const versionInfo = await apiFetch<{ serverBootId: string; dbVersion: number }>(
          '/api/sync/version'
        );
        const bootChanged =
          Boolean(serverBootIdRef.current) &&
          Boolean(versionInfo.serverBootId) &&
          serverBootIdRef.current !== versionInfo.serverBootId;
        const dbChanged =
          lastDbVersionRef.current !== null &&
          versionInfo.dbVersion !== lastDbVersionRef.current;

        if (!serverBootIdRef.current && versionInfo.serverBootId) {
          serverBootIdRef.current = versionInfo.serverBootId;
        }
        if (lastDbVersionRef.current === null) {
          lastDbVersionRef.current = versionInfo.dbVersion;
        }

        if (bootChanged || dbChanged) {
          if (versionInfo.serverBootId) {
            serverBootIdRef.current = versionInfo.serverBootId;
          }
          lastDbVersionRef.current = versionInfo.dbVersion;
          await Promise.all([refreshOverview(), refreshCurrentSessionSilently()]);
          setSystemRefreshTick((prev) => prev + 1);
        }
      } catch {
        // Fallback gently if sync/version is transiently unreachable
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const handleInterval = () => {
      void triggerSystemRefresh(false);
    };
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void triggerSystemRefresh(false);
      }
    };
    const handleDataEntered = () => {
      if (dataEnteredTimer !== null) {
        window.clearTimeout(dataEnteredTimer);
      }
      dataEnteredTimer = window.setTimeout(() => {
        dataEnteredTimer = null;
        void triggerSystemRefresh(true);
      }, 120);
    };

    const timer = window.setInterval(handleInterval, SYSTEM_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener(DATA_ENTERED_EVENT, handleDataEntered);
    const unsubscribeNetwork = subscribeNetworkStatus((online) => {
      setIsOnline(online);
      if (online) {
        void triggerSystemRefresh(true);
      }
    });

    return () => {
      window.clearInterval(timer);
      if (dataEnteredTimer !== null) {
        window.clearTimeout(dataEnteredTimer);
      }
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener(DATA_ENTERED_EVENT, handleDataEntered);
      unsubscribeNetwork();
    };
  }, []);

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during logout
    }
    setStoredToken(null);
    setCurrentUser(null);
    setAdminInitialTab('overview');
    setView('public');
    try {
      window.sessionStorage.removeItem(SESSION_VIEW_KEY);
      window.sessionStorage.removeItem(SESSION_ADMIN_TAB_KEY);
    } catch {
      // Ignore storage cleanup issues
    }
  }

  function handleAuthSuccess(user: UserProfile) {
    setCurrentUser(user);
    setAuthModalMode(null);
    setAdminInitialTab('overview');
    setView('portal');
  }

  async function handleManualPublicRefresh() {
    await Promise.all([refreshOverview(), refreshCurrentSessionSilently()]);
    setSystemRefreshTick((prev) => prev + 1);
  }

  function renderContent() {
    if (view === 'portal' && currentUser) {
      if (currentUser.role === 'admin') {
        return (
          <AdminDashboard
            user={currentUser}
            initialTab={adminInitialTab}
            logoUrl={overview?.homeMedia?.logoImageUrl}
            cloudOverview={cloudSnapshot?.overview || null}
            refreshTick={systemRefreshTick}
            onTabChange={(tab) => setAdminInitialTab(tab)}
            onBackToSite={() => setView('public')}
            onLogout={handleLogout}
            onPublicDataChanged={refreshOverview}
            onUserUpdate={(updated) => setCurrentUser(updated)}
          />
        );
      }
      if (currentUser.role === 'teacher') {
        return (
          <TeacherPortal
            user={currentUser}
            logoUrl={overview?.homeMedia?.logoImageUrl}
            homeMedia={overview?.homeMedia}
            refreshTick={systemRefreshTick}
            onBackToSite={() => setView('public')}
            onLogout={handleLogout}
            onUserUpdate={(updated) => setCurrentUser(updated)}
          />
        );
      }
      if (currentUser.role === 'student') {
        return (
          <StudentPortal
            user={currentUser}
            logoUrl={overview?.homeMedia?.logoImageUrl}
            homeMedia={overview?.homeMedia}
            refreshTick={systemRefreshTick}
            onBackToSite={() => setView('public')}
            onLogout={handleLogout}
            onUserUpdated={(updated) => setCurrentUser(updated)}
          />
        );
      }
      return (
        <ParentPortal
          user={currentUser}
          logoUrl={overview?.homeMedia?.logoImageUrl}
          homeMedia={overview?.homeMedia}
          classes={overview?.classes}
          refreshTick={systemRefreshTick}
          onBackToSite={() => setView('public')}
          onLogout={handleLogout}
          onUserUpdate={(updated) => setCurrentUser(updated)}
        />
      );
    }

    return (
      <>
        <PublicSite
          overview={overview}
          currentUser={currentUser}
          refreshTick={systemRefreshTick}
          onRefresh={handleManualPublicRefresh}
          onOpenAuth={(mode) => setAuthModalMode(mode)}
          onOpenPortal={() => {
            setView('portal');
          }}
          onOpenFriendsChat={() => {
            if (!currentUser) return;
            if (currentUser.role === 'admin') {
              setAdminInitialTab('friends-chat');
            } else if (currentUser.role === 'teacher') {
              try {
                window.sessionStorage.setItem(`gsk_teacher_tab_${currentUser.id}`, 'friends-chat');
              } catch {
                // Ignore storage errors
              }
            } else if (currentUser.role === 'student') {
              try {
                window.sessionStorage.setItem(`gsk_student_tab_${currentUser.id}`, 'friends-chat');
              } catch {
                // Ignore storage errors
              }
            } else {
              try {
                window.sessionStorage.setItem(`gsk_parent_tab_${currentUser.id}`, 'friends');
              } catch {
                // Ignore storage errors
              }
            }
            setView('portal');
          }}
          onOpenAdminAnnouncements={() => {
            setAdminInitialTab('announcements');
            setView('portal');
          }}
          onOpenAdminContacts={() => {
            setAdminInitialTab('contacts');
            setView('portal');
          }}
          onOpenAdminMedia={() => {
            setAdminInitialTab('media');
            setView('portal');
          }}
          onOpenAdminChat={() => {
            setAdminInitialTab('chat');
            setView('portal');
          }}
        />
        {authModalMode && (
          <AuthModal
            initialMode={authModalMode}
            availableClasses={overview?.classes?.map((c) => c.name)}
            logoUrl={overview?.homeMedia?.logoImageUrl}
            onClose={() => setAuthModalMode(null)}
            onSuccess={handleAuthSuccess}
          />
        )}
      </>
    );
  }

  return (
    <LanguageProvider>
      {!isOnline && (
        <div
          role="status"
          className="bg-amber-900 text-amber-50 text-xs font-medium text-center px-4 py-2"
        >
          Network connection interrupted — GS Karuganda will reconnect automatically when internet returns.
        </div>
      )}
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#FAF9F6] flex items-center justify-center text-xs font-medium text-stone-600">
            Loading GS Karuganda...
          </div>
        }
      >
        {renderContent()}
      </Suspense>
    </LanguageProvider>
  );
}
