import type { CookieConsentChoice } from '../types/school';

export const LANG_COOKIE_NAME = 'gsk_lang';
export const CONSENT_COOKIE_NAME = 'gsk_cookie_consent';
const LEGACY_TOKEN_STORAGE_KEY = 'gsk_auth_token';

export function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const pairs = document.cookie ? document.cookie.split(';') : [];
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key === name) {
      const raw = pair.slice(idx + 1).trim();
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export function setCookie(name: string, value: string, maxAgeDays = 180): void {
  if (typeof document === 'undefined') return;
  const maxAgeSeconds = Math.max(0, Math.floor(maxAgeDays * 24 * 60 * 60));
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${maxAgeSeconds}`,
    isHttps ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  document.cookie = parts.join('; ');
}

export function deleteCookie(name: string): void {
  if (typeof document === 'undefined') return;
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const parts = [
    `${name}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    isHttps ? 'Secure; SameSite=None; Partitioned' : 'SameSite=Lax',
  ];
  document.cookie = parts.join('; ');
}

export function getLanguageCookie(): 'eng' | 'kiny' | null {
  const val = getCookie(LANG_COOKIE_NAME);
  if (val === 'kiny') return 'kiny';
  if (val === 'eng') return 'eng';
  return null;
}

export function setLanguageCookie(lang: 'eng' | 'kiny'): void {
  setCookie(LANG_COOKIE_NAME, lang, 180);
}

export function getCookieConsent(): CookieConsentChoice | null {
  const val = getCookie(CONSENT_COOKIE_NAME);
  if (val === 'all' || val === 'essential') return val;
  return null;
}

export function setCookieConsentCookie(choice: CookieConsentChoice): void {
  setCookie(CONSENT_COOKIE_NAME, choice, 180);
}

export function clearLegacyAuthStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY);
  } catch {
    // Ignore storage cleanup restriction
  }
}
