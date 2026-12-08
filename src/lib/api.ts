import { clearLegacyAuthStorage } from './cookies';

export const CLASS_OPTIONS = [
  'N1',
  'N2',
  'N3',
  'P1',
  'P2',
  'P3',
  'P4',
  'P5',
  'P6',
  'S4 (H&P)',
  'S5 (H&P)',
  'S6 (H&P)',
] as const;

export const STREAM_OPTIONS = ['Stream 2', 'Stream 1', 'A', 'B'] as const;

export function getSubjectsForClass(className: string): string[] {
  if (className.startsWith('N')) {
    return ['Early Literacy', 'Numeracy Foundations', 'Kinyarwanda Songs & Speech', 'Creative Arts'];
  }
  if (className.startsWith('P')) {
    return ['Mathematics', 'English', 'Kinyarwanda', 'Science & Elementary Tech', 'Social & Religious Studies'];
  }
  return [
    'History & Political Thought',
    'Geography & Environment',
    'Economics & Public Policy',
    'Literature in English',
    'Kinyarwanda & Culture',
    'General Studies & Communication',
    'Entrepreneurship',
  ];
}

// Legacy localStorage tokens are purged on startup; persistent authentication uses HttpOnly server-side session cookies.
clearLegacyAuthStorage();

let memoryToken: string | null = null;

export function getStoredToken(): string | null {
  return memoryToken;
}

export function setStoredToken(token: string | null): void {
  memoryToken = token;
  if (!token) {
    clearLegacyAuthStorage();
  }
}

export const DATA_ENTERED_EVENT = 'gsk:data-entered';

const DEFAULT_TIMEOUT_MS = 18_000;
const UPLOAD_TIMEOUT_MS = 45_000;
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface ApiFetchOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

export async function apiFetch<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'XMLHttpRequest');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const method = (options.method || 'GET').toUpperCase();
  const bodyLength = typeof options.body === 'string' ? options.body.length : 0;
  const timeoutMs =
    options.timeoutMs ?? (bodyLength > 100_000 ? UPLOAD_TIMEOUT_MS : DEFAULT_TIMEOUT_MS);
  const maxRetries =
    options.retries ?? (method === 'GET' || method === 'HEAD' ? 2 : 0);

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(path, {
        ...options,
        signal: controller.signal,
        cache: options.cache ?? 'no-store',
        headers,
        credentials: 'include',
      });
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }

      if (TRANSIENT_STATUSES.has(res.status) && attempt < maxRetries) {
        await delayMs(400 * Math.pow(2, attempt) + Math.floor(Math.random() * 150));
        continue;
      }

      const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
      if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      if (
        typeof window !== 'undefined' &&
        method !== 'GET' &&
        method !== 'HEAD' &&
        !path.startsWith('/api/auth/logout')
      ) {
        window.dispatchEvent(
          new CustomEvent(DATA_ENTERED_EVENT, {
            detail: { path, method, timestamp: Date.now() },
          })
        );
      }

      return data;
    } catch (err) {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
      lastError = err;

      if (externalSignal?.aborted) {
        throw err;
      }

      const isNetworkOrTimeout =
        err instanceof DOMException && err.name === 'AbortError'
          ? true
          : err instanceof TypeError;

      if (isNetworkOrTimeout && attempt < maxRetries) {
        await delayMs(450 * Math.pow(2, attempt) + Math.floor(Math.random() * 150));
        continue;
      }

      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error('Network request timed out. Please check your connection and try again.');
      }
      throw err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

export function subscribeNetworkStatus(onChange: (online: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handleOnline = () => onChange(true);
  const handleOffline = () => onChange(false);
  window.addEventListener('online', handleOnline);
  window.addEventListener('offline', handleOffline);
  return () => {
    window.removeEventListener('online', handleOnline);
    window.removeEventListener('offline', handleOffline);
  };
}

export function formatRwf(amount: number): string {
  return `${new Intl.NumberFormat('en-US').format(Math.round(amount))} RWF`;
}

export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}
