import { useState } from 'react';
import { Cookie, ShieldCheck, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getCookieConsent, setCookieConsentCookie } from '../lib/cookies';
import { useLanguage } from '../lib/i18n';
import type { CookieConsentChoice } from '../types/school';

interface CookieConsentBannerProps {
  forceOpen?: boolean;
  onDismissForce?: () => void;
}

export function CookieConsentBanner({
  forceOpen = false,
  onDismissForce,
}: CookieConsentBannerProps) {
  const { lang } = useLanguage();
  const [savedChoice, setSavedChoice] = useState<CookieConsentChoice | null>(() =>
    getCookieConsent()
  );
  const [saving, setSaving] = useState(false);

  const visible = forceOpen || savedChoice === null;
  if (!visible) return null;

  async function saveChoice(choice: CookieConsentChoice) {
    setSaving(true);
    setCookieConsentCookie(choice);
    setSavedChoice(choice);
    try {
      await apiFetch('/api/public/cookie-consent', {
        method: 'POST',
        body: JSON.stringify({ choice, lang }),
      });
    } catch {
      // Cookie is already saved locally; ignore transient offline failure
    } finally {
      setSaving(false);
      onDismissForce?.();
    }
  }

  return (
    <div
      role="region"
      aria-label="Cookie and session preferences"
      className="fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-40 bg-white border border-stone-200 rounded-lg shadow-lg p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-[#14532D]">
          <Cookie className="w-4 h-4 shrink-0" />
          <span className="font-serif text-sm font-semibold text-[#1C1917]">
            Cookies &amp; Secure Sessions
          </span>
        </div>
        {forceOpen && onDismissForce && (
          <button
            type="button"
            onClick={onDismissForce}
            aria-label="Close cookie preferences"
            className="p-1 text-stone-400 hover:text-stone-700 rounded cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <p className="text-xs text-stone-600 leading-relaxed">
        {lang === 'kiny' ? (
          <>
            GS Karuganda ikoresha cookies z’ingenzi za{' '}
            <span className="font-medium text-[#1C1917]">HttpOnly</span> (
            <code className="font-mono text-[11px]">gsk_session</code>,{' '}
            <code className="font-mono text-[11px]">gsk_visitor</code>) mu kwinjira mu marembo no
            gukomeza ubufasha bw’abasuye urubuga, hamwe na cookie yo guhitamo ururimi (
            <code className="font-mono text-[11px]">gsk_lang</code>) yibuka Icyongereza cyangwa
            Ikinyarwanda.
          </>
        ) : (
          <>
            GS Karuganda uses essential <span className="font-medium text-[#1C1917]">HttpOnly</span>{' '}
            session cookies (<code className="font-mono text-[11px]">gsk_session</code>,{' '}
            <code className="font-mono text-[11px]">gsk_visitor</code>) for portal login and
            visitor support continuity, plus an optional cookie (
            <code className="font-mono text-[11px]">gsk_lang</code>) to remember your
            English/Kinyarwanda preference.
          </>
        )}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="inline-flex items-center gap-1 text-[11px] text-stone-500">
          <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
          No tracking ads
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveChoice('essential')}
            className="px-3 py-1.5 text-xs font-medium text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-md cursor-pointer disabled:opacity-60"
          >
            Essential Only
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveChoice('all')}
            className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-60"
          >
            Accept Cookies
          </button>
        </div>
      </div>
    </div>
  );
}
