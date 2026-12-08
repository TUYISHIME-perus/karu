import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cookie,
  Globe,
  Laptop,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, formatDateShort } from '../lib/api';
import { getCookieConsent, setCookieConsentCookie } from '../lib/cookies';
import { useLanguage } from '../lib/i18n';
import type { CookieConsentChoice, UserSessionInfo } from '../types/school';

interface SessionsModalProps {
  open: boolean;
  onClose: () => void;
  onSignedOutCurrent: () => void;
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function ActiveSessionsPanel({
  onSignedOutCurrent,
}: {
  onSignedOutCurrent: () => void;
}) {
  const { lang } = useLanguage();
  const [sessions, setSessions] = useState<UserSessionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revokingOthers, setRevokingOthers] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cookieChoice, setCookieChoice] = useState<CookieConsentChoice>(
    () => getCookieConsent() || 'all'
  );
  const [savingCookies, setSavingCookies] = useState(false);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        currentSessionId: string | null;
        sessions: UserSessionInfo[];
      }>('/api/auth/sessions');
      setSessions(Array.isArray(res.sessions) ? res.sessions : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load active sessions.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  async function handleRevokeSession(session: UserSessionInfo) {
    setBusyId(session.id);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; signedOutCurrent: boolean }>(
        `/api/auth/sessions/${encodeURIComponent(session.id)}`,
        { method: 'DELETE' }
      );
      if (res.signedOutCurrent) {
        onSignedOutCurrent();
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      setNotice(`Signed out session on ${session.deviceLabel}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke session.');
    } finally {
      setBusyId(null);
    }
  }

  async function handleLogoutOthers() {
    setRevokingOthers(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; revokedCount: number }>('/api/auth/logout-all', {
        method: 'POST',
        body: JSON.stringify({ includeCurrent: false }),
      });
      await loadSessions();
      setNotice(
        res.revokedCount > 0
          ? `Signed out ${res.revokedCount} other active ${res.revokedCount === 1 ? 'session' : 'sessions'}.`
          : 'No other active sessions were signed in.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out other sessions.');
    } finally {
      setRevokingOthers(false);
    }
  }

  async function handleUpdateCookieChoice(choice: CookieConsentChoice) {
    setSavingCookies(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/public/cookie-consent', {
        method: 'POST',
        body: JSON.stringify({ choice, lang }),
      });
      setCookieConsentCookie(choice);
      setCookieChoice(choice);
      setNotice(
        choice === 'all'
          ? 'Cookie settings updated: session and language cookies enabled.'
          : 'Cookie settings updated: essential session cookies only.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update cookie preference.');
    } finally {
      setSavingCookies(false);
    }
  }

  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-serif text-base font-semibold text-[#1C1917] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#14532D]" />
            Active Login Sessions
          </h3>
          <p className="text-xs text-stone-500 mt-0.5">
            Each sign-in is backed by a server-verified HttpOnly cookie session. Revoking a session signs that device out immediately.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSessions()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {otherSessionsCount > 0 && (
            <button
              type="button"
              onClick={() => void handleLogoutOthers()}
              disabled={revokingOthers}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer disabled:opacity-60"
            >
              <LogOut className="w-3.5 h-3.5" />
              {revokingOthers ? 'Signing out...' : `Sign Out ${otherSessionsCount} Other`}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="p-3 text-xs text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-stone-500 py-4">Loading active sessions...</p>
      ) : sessions.length === 0 ? (
        <p className="text-xs text-stone-500 py-4">No active server sessions found.</p>
      ) : (
        <div className="divide-y divide-stone-200 border border-stone-200 rounded-lg bg-[#FAF9F6]">
          {sessions.map((s) => {
            const isMobile = s.os === 'Android' || s.os === 'iOS';
            return (
              <div
                key={s.id}
                className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-white border border-stone-200 flex items-center justify-center text-[#14532D] shrink-0">
                    {isMobile ? <Smartphone className="w-4 h-4" /> : <Laptop className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[#1C1917]">{s.deviceLabel}</span>
                      {s.isCurrent && (
                        <span className="px-2 py-0.5 text-[10px] font-medium bg-[#14532D] text-white rounded">
                          This Session
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-stone-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className="inline-flex items-center gap-1">
                        <Globe className="w-3 h-3" />
                        {s.ipAddress}
                      </span>
                      <span>Last active {formatDateTime(s.lastActiveAt)}</span>
                      <span>Expires {formatDateShort(s.expiresAt)}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRevokeSession(s)}
                  disabled={busyId === s.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 hover:border-red-300 hover:text-red-700 rounded-md cursor-pointer self-start sm:self-auto shrink-0 disabled:opacity-60"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {busyId === s.id ? 'Ending...' : s.isCurrent ? 'Sign Out' : 'Revoke'}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="p-4 bg-[#FAF9F6] border border-stone-200 rounded-lg space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#1C1917]">
          <Cookie className="w-4 h-4 text-[#14532D]" />
          Browser Cookie Preferences
        </div>
        <p className="text-xs text-stone-600 leading-relaxed">
          {lang === 'kiny' ? (
            <>
              Cookies z’ingenzi za{' '}
              <code className="font-mono text-[11px] bg-white px-1 py-0.5 border border-stone-200 rounded">
                HttpOnly
              </code>{' '}
              (<code className="font-mono text-[11px]">gsk_session</code>) zituma konti yawe ikomeza
              kwinjira mu mutekano udashyize ijambo ry’ibanga mu bubiko bwa murandasi.
            </>
          ) : (
            <>
              Essential{' '}
              <code className="font-mono text-[11px] bg-white px-1 py-0.5 border border-stone-200 rounded">
                HttpOnly
              </code>{' '}
              session cookies (<code className="font-mono text-[11px]">gsk_session</code>) keep your
              account signed in securely without storing login tokens in browser storage.
            </>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={savingCookies}
            onClick={() => void handleUpdateCookieChoice('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
              cookieChoice === 'all'
                ? 'bg-[#14532D] text-white border-[#14532D]'
                : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
            }`}
          >
            Session + Language Cookies
          </button>
          <button
            type="button"
            disabled={savingCookies}
            onClick={() => void handleUpdateCookieChoice('essential')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border cursor-pointer transition-colors ${
              cookieChoice === 'essential'
                ? 'bg-[#14532D] text-white border-[#14532D]'
                : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
            }`}
          >
            Essential Session Cookie Only
          </button>
        </div>
      </div>
    </div>
  );
}

export function SessionsModal({ open, onClose, onSignedOutCurrent }: SessionsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Active Sessions and Cookies"
    >
      <div className="bg-white border border-stone-200 rounded-lg max-w-2xl w-full shadow-xl overflow-hidden my-6">
        <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-[#14532D]">
            <ShieldCheck className="w-5 h-5" />
            <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
              Sessions &amp; Cookie Security
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sessions dialog"
            className="p-1.5 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-200/60 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 max-h-[80vh] overflow-y-auto">
          <ActiveSessionsPanel onSignedOutCurrent={onSignedOutCurrent} />
        </div>
      </div>
    </div>
  );
}
