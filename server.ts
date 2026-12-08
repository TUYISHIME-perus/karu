import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import compression from 'compression';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import dotenv from 'dotenv';
import { WebSocket, WebSocketServer } from 'ws';
import {
  computeGradeLetter,
  computeStudentDisciplineSummary,
  createDefaultClasses,
  createDefaultCombinations,
  createDefaultContacts,
  createDefaultHomeMedia,
  getDb,
  getDbVersion,
  getSubjectsForLevel,
  getUploadsDir,
  hashPassword,
  inferLevelFromClass,
  pruneExpiredSessions,
  revokeUserSessions,
  saveDb,
  saveUploadedPhoto,
  toPublicChatThread,
  toPublicSession,
  toPublicUser,
  verifyPassword,
  type SchoolDatabase,
  type StoredChatThread,
  type StoredSession,
  type StoredUser,
} from './server/db.ts';
import {
  getEmailApiStatus,
  sendAdmissionConfirmationEmail,
  sendAdmissionDecisionEmail,
  sendCustomAdminEmail,
  sendFeePaymentReceiptEmail,
  sendTeacherStatusEmail,
  sendVerificationCodeEmail,
  sendWelcomeEmail,
  type EmailProviderName,
} from './server/emailService.ts';
import {
  CAMIS_DECISIONS,
  DISCIPLINE_MAX_SCORE,
  TEACHER_STAFF_ROLES,
  type AcademicTerm,
  type ActiveCallSession,
  type ActivityLogEntry,
  type AdmissionApplication,
  type Announcement,
  type AttendanceRecord,
  type AttendanceStatus,
  type CamisDecision,
  type ChatDirectoryPerson,
  type ChatMessage,
  type ChatSmsDelivery,
  type ChatThread,
  type CookieConsentChoice,
  type DirectChatMessage,
  type DirectConversation,
  type FeePayment,
  type FriendRequest,
  type GradeRecord,
  type SchoolClass,
  type SchoolCombination,
  type SchoolContactEntry,
  type SchoolLevel,
  type Student,
  type StudentNewsCategory,
  type StudentNewsItem,
  type TeacherStaffRole,
  type TuitionOverviewItem,
  type UserProfile,
  type UserRole,
} from './src/types/school.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const SERVER_BOOT_ID = crypto.randomUUID();
const SESSION_COOKIE_NAME = 'gsk_session';
const VISITOR_COOKIE_NAME = 'gsk_visitor';
const LANG_COOKIE_NAME = 'gsk_lang';
const CONSENT_COOKIE_NAME = 'gsk_cookie_consent';
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TTL_SECONDS = Math.floor(TOKEN_TTL_MS / 1000);
const PREFERENCE_COOKIE_TTL_SECONDS = 180 * 24 * 60 * 60;
const VISITOR_COOKIE_TTL_SECONDS = 30 * 24 * 60 * 60;
const MAX_SESSIONS_PER_USER = 15;
const SESSION_TOUCH_INTERVAL_MS = 60_000;

let FIREBASE_PROJECT_ID = 'xanthic-synthesizer-ckx2q';
try {
  const fbCfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(fbCfgPath)) {
    const parsedCfg = JSON.parse(fs.readFileSync(fbCfgPath, 'utf-8')) as { projectId?: string };
    if (parsedCfg.projectId && parsedCfg.projectId.trim()) {
      FIREBASE_PROJECT_ID = parsedCfg.projectId.trim();
    }
  }
} catch {
  // Use default projectId if config file cannot be parsed
}

function isHttpsRequest(req: http.IncomingMessage | Request): boolean {
  const expressReq = req as Request;
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(expressReq.secure) || fwdProto.includes('https');
}

function appendCookie(
  res: Response,
  req: Request,
  name: string,
  value: string,
  options: { httpOnly?: boolean; maxAgeSeconds?: number; clear?: boolean } = {}
): void {
  const isHttps = isHttpsRequest(req);
  const parts: string[] = [
    `${name}=${options.clear ? '' : encodeURIComponent(value)}`,
    'Path=/',
  ];
  if (options.clear) {
    parts.push('Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  } else if (typeof options.maxAgeSeconds === 'number') {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);
  }
  if (options.httpOnly) {
    parts.push('HttpOnly');
  }
  if (isHttps) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function parseCookieMap(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

function parseClientDevice(userAgentRaw: unknown): {
  browser: string;
  os: string;
  deviceLabel: string;
} {
  const ua = String(userAgentRaw || '').slice(0, 300);
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/curl\//i.test(ua)) browser = 'CLI / curl';

  let os = 'Unknown OS';
  if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows NT/i.test(ua)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return {
    browser,
    os,
    deviceLabel: os === 'Unknown OS' ? browser : `${browser} on ${os}`,
  };
}

function normalizeClientIp(req: Request): string {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0]?.trim();
  const raw = fwd || req.ip || req.socket?.remoteAddress || 'unknown';
  return raw.replace(/^::ffff:/, '').slice(0, 48);
}

interface SessionPayload {
  sid: string;
  uid: string;
  role: UserRole;
  exp: number;
}

interface AuthenticatedRequest extends Request {
  currentUser?: UserProfile;
  currentSessionId?: string;
  authSource?: 'bearer' | 'cookie' | 'none';
}

function signToken(payload: SessionPayload, secret: string): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string, secret: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as SessionPayload;
    if (!parsed.sid || !parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractAuthContext(req: Request): {
  token: string | null;
  source: 'bearer' | 'cookie' | 'none';
} {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) {
      return { token: bearer, source: 'bearer' };
    }
  }
  const cookies = parseCookieMap(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: null, source: 'none' };
}

function findActiveSession(
  db: SchoolDatabase,
  payload: SessionPayload
): { session: StoredSession; user: StoredUser } | null {
  if (!Array.isArray(db.sessions)) {
    db.sessions = [];
    return null;
  }
  const session = db.sessions.find(
    (s) => s.id === payload.sid && s.userId === payload.uid
  );
  if (!session) return null;
  const expMs = Date.parse(session.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    return null;
  }
  const user = db.users.find((u) => u.id === payload.uid);
  if (!user) return null;
  return { session, user };
}

function createUserSession(
  db: SchoolDatabase,
  user: StoredUser,
  req: Request
): { session: StoredSession; token: string } {
  pruneExpiredSessions(db);
  if (!Array.isArray(db.sessions)) {
    db.sessions = [];
  }
  const existingForUser = db.sessions
    .filter((s) => s.userId === user.id)
    .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt));
  if (existingForUser.length >= MAX_SESSIONS_PER_USER) {
    const dropIds = new Set(existingForUser.slice(MAX_SESSIONS_PER_USER - 1).map((s) => s.id));
    db.sessions = db.sessions.filter((s) => !dropIds.has(s.id));
    closeSocketsForSessions(Array.from(dropIds));
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresMs = nowMs + TOKEN_TTL_MS;
  const device = parseClientDevice(req.headers['user-agent']);
  const session: StoredSession = {
    id: `ses-${crypto.randomUUID()}`,
    userId: user.id,
    role: user.role,
    deviceLabel: device.deviceLabel,
    browser: device.browser,
    os: device.os,
    ipAddress: normalizeClientIp(req),
    createdAt: nowIso,
    lastActiveAt: nowIso,
    expiresAt: new Date(expiresMs).toISOString(),
  };

  db.sessions.unshift(session);
  saveDb(db, { bumpVersion: false });

  const token = signToken(
    { sid: session.id, uid: user.id, role: user.role, exp: expiresMs },
    db.sessionSecret
  );
  return { session, token };
}

const sessionSockets = new Map<string, Set<WebSocket>>();

function registerSessionSocket(sessionId: string, ws: WebSocket): void {
  let set = sessionSockets.get(sessionId);
  if (!set) {
    set = new Set();
    sessionSockets.set(sessionId, set);
  }
  set.add(ws);
}

function unregisterSessionSocket(sessionId: string, ws: WebSocket): void {
  const set = sessionSockets.get(sessionId);
  if (!set) return;
  set.delete(ws);
  if (set.size === 0) {
    sessionSockets.delete(sessionId);
  }
}

function closeSocketsForSessions(sessionIds: string[]): void {
  for (const sid of sessionIds) {
    const set = sessionSockets.get(sid);
    if (!set) continue;
    for (const sock of set) {
      try {
        sock.close(4401, 'Session ended.');
      } catch {
        // Ignore socket close failures
      }
    }
    sessionSockets.delete(sid);
  }
}

const recentHttpUserActivity = new Map<string, number>();

function attachUser(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const db = getDb();
  const { token, source } = extractAuthContext(req);
  req.authSource = source;
  if (!token) {
    next();
    return;
  }
  const payload = verifyToken(token, db.sessionSecret);
  if (!payload) {
    next();
    return;
  }
  const active = findActiveSession(db, payload);
  if (active) {
    req.currentUser = toPublicUser(active.user);
    req.currentSessionId = active.session.id;
    const nowMs = Date.now();
    recentHttpUserActivity.set(active.user.id, nowMs);
    const lastActiveMs = Date.parse(active.session.lastActiveAt);
    if (!Number.isFinite(lastActiveMs) || nowMs - lastActiveMs > SESSION_TOUCH_INTERVAL_MS) {
      active.session.lastActiveAt = new Date(nowMs).toISOString();
      active.session.expiresAt = new Date(nowMs + TOKEN_TTL_MS).toISOString();
      saveDb(db, { bumpVersion: false });
    }
  }
  next();
}

function hasValidCsrfOriginOrHeader(req: Request): boolean {
  const requestedWith = String(req.headers['x-requested-with'] || '').trim();
  if (requestedWith.length > 0) {
    return true;
  }
  const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    ?.trim()
    .toLowerCase();
  if (!expectedHost) {
    return false;
  }
  const originHeader = String(req.headers.origin || '').trim();
  const refererHeader = String(req.headers.referer || '').trim();
  const candidate = originHeader || refererHeader;
  if (!candidate) {
    return false;
  }
  try {
    const parsed = new URL(candidate);
    const expectedHostname = expectedHost.split(':')[0];
    return parsed.host.toLowerCase() === expectedHost || parsed.hostname.toLowerCase() === expectedHostname;
  } catch {
    return false;
  }
}

function requireCsrfForCookieMutations(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }
  const cookies = parseCookieMap(req.headers.cookie);
  const hasSessionCookie = Boolean(cookies[SESSION_COOKIE_NAME]);
  const hasExplicitBearer = Boolean(
    req.headers.authorization && req.headers.authorization.startsWith('Bearer ')
  );
  if (
    (req.authSource === 'cookie' || (hasSessionCookie && !hasExplicitBearer)) &&
    !hasValidCsrfOriginOrHeader(req)
  ) {
    res.status(403).json({
      error: 'Cross-site request blocked. Missing valid Origin or X-Requested-With header.',
    });
    return;
  }
  next();
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  next();
}

function isRootDirector(user: { id?: string; email?: string } | null | undefined): boolean {
  if (!user) return false;
  const targetEmail = (process.env.ADMIN_EMAIL || 'elietuyishime01@gmail.com').trim().toLowerCase();
  return user.id === 'usr-admin-1' || (user.email || '').toLowerCase() === targetEmail;
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.currentUser.role !== 'admin') {
    res.status(403).json({ error: 'Administrator privileges required for this action.' });
    return;
  }
  next();
}

function requireAdminOrDOS(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const isAdmin = req.currentUser.role === 'admin';
  const isApprovedDOS =
    req.currentUser.role === 'teacher' &&
    req.currentUser.teacherStatus === 'Approved' &&
    req.currentUser.staffRole === 'Director of Studies';
  if (!isAdmin && !isApprovedDOS) {
    res.status(403).json({
      error: 'Administrator or approved Director of Studies privileges required for this action.',
    });
    return;
  }
  next();
}

function requireApprovedDODOrAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const isAdmin = req.currentUser.role === 'admin';
  const isApprovedDOD =
    req.currentUser.role === 'teacher' &&
    req.currentUser.teacherStatus === 'Approved' &&
    req.currentUser.staffRole === 'Director of Discipline';
  if (!isAdmin && !isApprovedDOD) {
    res.status(403).json({
      error: 'Director of the School or approved Director of Discipline privileges required.',
    });
    return;
  }
  next();
}

function requireApprovedTeacher(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.currentUser) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  if (req.currentUser.role !== 'teacher' && req.currentUser.role !== 'admin') {
    res.status(403).json({ error: 'Teacher account required for this action.' });
    return;
  }
  if (req.currentUser.role === 'teacher' && req.currentUser.teacherStatus !== 'Approved') {
    res.status(403).json({
      error: 'Administrator approval is required before accessing student marks.',
    });
    return;
  }
  next();
}

function generateNextRegNo(students: Student[]): string {
  const year = new Date().getFullYear();
  let maxNum = 0;
  for (const s of students) {
    const match = s.regNo.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `GSK-${year}-${String(maxNum + 1).padStart(3, '0')}`;
}

function generateNextTrackingCode(admissions: AdmissionApplication[]): string {
  const year = new Date().getFullYear();
  let maxNum = 100;
  for (const adm of admissions) {
    const match = adm.trackingCode.match(/(\d+)$/);
    if (match) {
      const n = Number.parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `GSK-ADM-${year}-${String(maxNum + 1).padStart(3, '0')}`;
}

function recordActivity(
  db: ReturnType<typeof getDb>,
  actor: { id?: string; fullName?: string; role?: string } | undefined,
  action: string,
  details: string
): void {
  if (!Array.isArray(db.activityLogs)) {
    db.activityLogs = [];
  }
  const entry: ActivityLogEntry = {
    id: `log-${crypto.randomUUID().slice(0, 10)}`,
    actorId: actor?.id || 'system',
    actorName: actor?.fullName || 'System',
    actorRole: (actor?.role as ActivityLogEntry['actorRole']) || 'system',
    action,
    details,
    createdAt: new Date().toISOString(),
  };
  db.activityLogs.unshift(entry);
  if (db.activityLogs.length > 300) {
    db.activityLogs = db.activityLogs.slice(0, 300);
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(compression({ threshold: 1024 }));
  app.use(express.json({ limit: '80mb' }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self)');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    next();
  });
  app.use(
    '/uploads',
    express.static(getUploadsDir(), { etag: true, lastModified: true, maxAge: '365d', immutable: true })
  );
  app.use(attachUser);
  app.use('/api', requireCsrfForCookieMutations);

  let cachedOverviewVersion = -1;
  let cachedOverviewPayload: Record<string, unknown> | null = null;

  // --- Email Verification Helpers (Pre-Signup) ---
  const EMAIL_VERIFY_TTL_MS = 15 * 60 * 1000;
  const EMAIL_VERIFY_TOKEN_TTL_MS = 30 * 60 * 1000;
  const EMAIL_VERIFY_COOLDOWN_MS = 15 * 1000;
  const pendingEmailVerifications = new Map<
    string,
    { codeHash: string; expiresAt: number; lastSentAt: number; attempts: number }
  >();

  function hashEmailCode(email: string, code: string): string {
    return crypto.createHash('sha256').update(`${email.toLowerCase()}:${code}`).digest('hex');
  }

  let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

  async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
    const now = Date.now();
    if (cachedGoogleCerts && now < cachedGoogleCerts.expiresAt) {
      return cachedGoogleCerts.certs;
    }
    const resp = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { signal: AbortSignal.timeout(8000) }
    );
    if (!resp.ok) {
      throw new Error(`Unable to fetch Google verification certificates (HTTP ${resp.status}).`);
    }
    const certs = (await resp.json()) as Record<string, string>;
    const cc = String(resp.headers.get('cache-control') || '');
    const maxAgeMatch = cc.match(/max-age=(\d+)/i);
    const maxAgeSec = maxAgeMatch ? Math.max(60, Number.parseInt(maxAgeMatch[1], 10)) : 3600;
    cachedGoogleCerts = {
      certs,
      expiresAt: now + maxAgeSec * 1000,
    };
    return certs;
  }

  async function verifyFirebaseGoogleIdToken(idToken: string): Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    fullName?: string;
    photoUrl?: string;
  }> {
    const parts = idToken.trim().split('.');
    if (parts.length !== 3) {
      throw new Error('Invalid Google authentication token format.');
    }
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    let header: { alg?: string; kid?: string };
    let payload: {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };
    try {
      header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf-8')) as {
        alg?: string;
        kid?: string;
      };
      payload = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as typeof payload;
    } catch {
      throw new Error('Malformed Google authentication token.');
    }
    if (header.alg !== 'RS256' || !header.kid) {
      throw new Error('Unsupported Google token signing algorithm.');
    }
    const certs = await getGoogleSecureTokenCerts();
    const pem = certs[header.kid];
    if (!pem) {
      throw new Error('Google verification certificate not found for token.');
    }
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${encodedHeader}.${encodedPayload}`);
    verifier.end();
    const sigValid = verifier.verify(pem, Buffer.from(encodedSig, 'base64url'));
    if (!sigValid) {
      throw new Error('Google authentication signature verification failed.');
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
    if (payload.aud !== FIREBASE_PROJECT_ID || payload.iss !== expectedIssuer) {
      throw new Error('Google token project mismatch.');
    }
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
      throw new Error('Google token missing valid user subject.');
    }
    if (!payload.exp || payload.exp <= nowSec) {
      throw new Error('Google verification session expired. Please sign in with Gmail again.');
    }
    if (payload.iat && payload.iat > nowSec + 300) {
      throw new Error('Google token timestamp is invalid.');
    }
    const email = String(payload.email || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('Google account did not return a valid email address.');
    }
    if (payload.email_verified !== true) {
      throw new Error('Please use a verified Gmail / Google account email address.');
    }
    return {
      uid: payload.sub,
      email,
      emailVerified: true,
      fullName: typeof payload.name === 'string' ? payload.name.trim() : undefined,
      photoUrl: typeof payload.picture === 'string' ? payload.picture.trim() : undefined,
    };
  }

  function signEmailVerifyToken(email: string, secret: string, firebaseUid?: string): string {
    const payload = {
      purpose: 'email_verify',
      email: email.toLowerCase(),
      ...(firebaseUid ? { firebaseUid } : {}),
      exp: Date.now() + EMAIL_VERIFY_TOKEN_TTL_MS,
    };
    const data = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
    return `${data}.${sig}`;
  }

  function verifyEmailVerifyToken(
    token: string,
    expectedEmail: string,
    secret: string
  ): { ok: true; firebaseUid?: string } | { ok: false } {
    const parts = token.split('.');
    if (parts.length !== 2) return { ok: false };
    const [data, sig] = parts;
    if (!data || !sig) return { ok: false };
    const expectedSig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { ok: false };
    }
    try {
      const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf-8')) as {
        purpose?: string;
        email?: string;
        firebaseUid?: string;
        exp?: number;
      };
      if (
        parsed.purpose === 'email_verify' &&
        parsed.email === expectedEmail.toLowerCase() &&
        Boolean(parsed.exp && Date.now() <= parsed.exp)
      ) {
        return { ok: true, firebaseUid: parsed.firebaseUid };
      }
      return { ok: false };
    } catch {
      return { ok: false };
    }
  }

  function consumeEmailVerificationProof(
    email: string,
    emailVerificationToken: string,
    verificationCode: string,
    secret: string
  ): { ok: true; firebaseUid?: string } | { ok: false } {
    const cleanEmail = email.trim().toLowerCase();
    if (emailVerificationToken) {
      const tokenResult = verifyEmailVerifyToken(emailVerificationToken, cleanEmail, secret);
      if (tokenResult.ok) {
        pendingEmailVerifications.delete(cleanEmail);
        return tokenResult;
      }
    }
    if (verificationCode) {
      const pending = pendingEmailVerifications.get(cleanEmail);
      if (pending && Date.now() <= pending.expiresAt && pending.attempts < 5) {
        const expectedBuf = Buffer.from(pending.codeHash);
        const givenBuf = Buffer.from(hashEmailCode(cleanEmail, verificationCode));
        if (expectedBuf.length === givenBuf.length && crypto.timingSafeEqual(expectedBuf, givenBuf)) {
          pendingEmailVerifications.delete(cleanEmail);
          return { ok: true };
        }
        pending.attempts += 1;
      }
    }
    return { ok: false };
  }

  async function dispatchVerificationEmail(
    email: string,
    code: string,
    fullName?: string
  ): Promise<{
    sent: boolean;
    deliveryMode: 'inbox' | 'preview' | 'blocked';
    provider: EmailProviderName;
    emailId?: string;
    sandboxRestricted?: boolean;
    warning?: string;
    previewCode?: string;
  }> {
    const result = await sendVerificationCodeEmail({ to: email, code, fullName });
    if (result.sent) {
      return {
        sent: true,
        deliveryMode: 'inbox',
        provider: result.provider,
        emailId: result.id,
      };
    }
    if (result.provider === 'not_configured') {
      return {
        sent: true,
        deliveryMode: 'preview',
        provider: result.provider,
        warning: result.error,
        previewCode: code,
      };
    }
    return {
      sent: false,
      deliveryMode: 'blocked',
      provider: result.provider,
      sandboxRestricted: Boolean(result.sandboxRestricted),
      warning: result.error || 'Email delivery failed for this recipient.',
    };
  }

  // --- Public & Network/RTC Config Routes ---
  app.get('/api/sync/version', (_req, res) => {
    res.json({
      serverBootId: SERVER_BOOT_ID,
      dbVersion: getDbVersion(),
    });
  });

  app.get('/api/rtc/ice-config', (_req, res) => {
    const iceServers: Array<{
      urls: string | string[];
      username?: string;
      credential?: string;
    }> = [
      {
        urls: [
          'stun:stun.l.google.com:19302',
          'stun:stun1.l.google.com:19302',
          'stun:stun2.l.google.com:19302',
          'stun:stun3.l.google.com:19302',
          'stun:stun4.l.google.com:19302',
          'stun:stun.cloudflare.com:3478',
        ],
      },
    ];
    const turnUrlsRaw = (process.env.TURN_URLS || '').trim();
    if (turnUrlsRaw) {
      const urls = turnUrlsRaw
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);
      if (urls.length > 0) {
        const turnServer: {
          urls: string[];
          username?: string;
          credential?: string;
        } = { urls };
        if (process.env.TURN_USERNAME?.trim()) {
          turnServer.username = process.env.TURN_USERNAME.trim();
        }
        if (process.env.TURN_CREDENTIAL?.trim()) {
          turnServer.credential = process.env.TURN_CREDENTIAL.trim();
        }
        iceServers.push(turnServer);
      }
    }
    res.json({ iceServers, iceCandidatePoolSize: 8 });
  });

  let cachedFaviconKey = '';
  let cachedFaviconContentType = 'image/svg+xml';
  let cachedFaviconBuffer: Buffer | null = null;

  app.get(['/api/public/favicon', '/favicon.ico'], (req, res) => {
    const db = getDb();
    const dbVer = getDbVersion();
    const logoUrl = (db.homeMedia?.logoImageUrl || '').trim();
    const cacheKey = `${dbVer}:${logoUrl}`;
    const etag = `"gsk-fav-${dbVer}"`;

    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.setHeader('ETag', etag);

    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    if (cachedFaviconBuffer && cachedFaviconKey === cacheKey) {
      res.setHeader('Content-Type', cachedFaviconContentType);
      res.send(cachedFaviconBuffer);
      return;
    }

    const storeAndSend = (contentType: string, buf: Buffer) => {
      cachedFaviconKey = cacheKey;
      cachedFaviconContentType = contentType;
      cachedFaviconBuffer = buf;
      res.setHeader('Content-Type', contentType);
      res.send(buf);
    };

    if (logoUrl.startsWith('/uploads/')) {
      const safeName = path.basename(logoUrl.split('?')[0]);
      if (safeName) {
        const uploadsRoot = path.resolve(getUploadsDir());
        const targetPath = path.resolve(uploadsRoot, safeName);
        if (targetPath.startsWith(uploadsRoot + path.sep) && fs.existsSync(targetPath)) {
          const ext = path.extname(targetPath).toLowerCase();
          const mime =
            ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : ext === '.svg'
                  ? 'image/svg+xml'
                  : ext === '.gif'
                    ? 'image/gif'
                    : 'image/jpeg';
          storeAndSend(mime, fs.readFileSync(targetPath));
          return;
        }
      }
    }

    const dataMatch = logoUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (dataMatch) {
      storeAndSend(dataMatch[1], Buffer.from(dataMatch[2], 'base64'));
      return;
    }

    const fallbackCandidates = [
      path.resolve(process.cwd(), 'public', 'school-favicon.svg'),
      path.resolve(process.cwd(), 'dist', 'school-favicon.svg'),
    ];
    for (const candidate of fallbackCandidates) {
      if (fs.existsSync(candidate)) {
        storeAndSend('image/svg+xml', fs.readFileSync(candidate));
        return;
      }
    }

    storeAndSend(
      'image/svg+xml',
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="#14532D"/><circle cx="32" cy="20" r="3" fill="#FBBF24"/></svg>',
        'utf-8'
      )
    );
  });

  function computeLivePublicStats(db: SchoolDatabase) {
    const activeStudents = (db.students || []).filter((s) => s.status === 'Active');
    const activeStudentIds = new Set(activeStudents.map((s) => s.id));

    const studentScores = new Map<string, { sum: number; count: number }>();
    for (const g of db.grades || []) {
      if (activeStudentIds.size > 0 && !activeStudentIds.has(g.studentId)) continue;
      const pct = g.maxScore > 0 ? (g.score / g.maxScore) * 100 : g.score;
      const cur = studentScores.get(g.studentId) || { sum: 0, count: 0 };
      cur.sum += pct;
      cur.count += 1;
      studentScores.set(g.studentId, cur);
    }
    const evaluatedStudentIds = new Set<string>(studentScores.keys());
    for (const v of db.deliberationVerdicts || []) {
      if (activeStudentIds.size === 0 || activeStudentIds.has(v.studentId)) {
        evaluatedStudentIds.add(v.studentId);
      }
    }

    let nationalPassRate = '0%';
    if (evaluatedStudentIds.size > 0) {
      let passedCount = 0;
      for (const sid of evaluatedStudentIds) {
        const verdicts = (db.deliberationVerdicts || []).filter((v) => v.studentId === sid);
        const latestVerdict = verdicts[verdicts.length - 1];
        if (latestVerdict) {
          if (latestVerdict.decision === 'Promoted on First Setting') {
            passedCount += 1;
          }
        } else {
          const agg = studentScores.get(sid);
          const avg = agg && agg.count > 0 ? agg.sum / agg.count : 0;
          if (avg >= 50) {
            passedCount += 1;
          }
        }
      }
      const rate = Math.round((passedCount / evaluatedStudentIds.size) * 1000) / 10;
      nationalPassRate = Number.isInteger(rate) ? `${rate}%` : `${rate.toFixed(1)}%`;
    }

    const educatorsCount = (db.users || []).filter(
      (u) => u.role === 'teacher' && u.teacherStatus === 'Approved'
    ).length;

    const activeClassNames = new Set<string>();
    for (const s of activeStudents) {
      if (s.className?.trim()) {
        activeClassNames.add(s.className.trim());
      }
    }
    for (const c of db.classes || []) {
      if (
        !c.id.startsWith('cls-default-') ||
        Boolean(c.classTeacher?.trim()) ||
        Boolean(c.room?.trim())
      ) {
        if (c.name?.trim()) {
          activeClassNames.add(c.name.trim());
        }
      }
    }
    const customCombinations = (db.combinations || []).filter((c) => c.id !== 'comb-hp').length;
    const classesCount = activeClassNames.size + customCombinations;

    return {
      enrolledStudents: activeStudents.length,
      nationalPassRate,
      educatorsCount,
      classesCount,
    };
  }

  app.get('/api/public/overview', (_req, res) => {
    const currentVersion = getDbVersion();
    if (cachedOverviewPayload && cachedOverviewVersion === currentVersion) {
      res.json(cachedOverviewPayload);
      return;
    }
    const db = getDb();
    const publishedAnnouncements = db.announcements
      .filter((a) => a.published)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    const publicHomeMedia = {
      ...db.homeMedia,
      galleryEnabledForVisitors: true,
      morePhotosUrl: db.homeMedia.morePhotosUrl || '',
      galleryPhotos: (db.homeMedia.galleryPhotos || []).map((p) => ({
        ...p,
        visibleToVisitors: true,
      })),
    };

    cachedOverviewPayload = {
      serverBootId: SERVER_BOOT_ID,
      dbVersion: currentVersion,
      schoolName: 'GS Karuganda',
      motto: 'Excellence, Discipline & Community Service',
      location: 'Karuganda Sector, Rwanda',
      stats: computeLivePublicStats(db),
      announcements: publishedAnnouncements,
      homeMedia: publicHomeMedia,
      tuitionOverview: db.tuitionOverview,
      contacts: db.contacts,
      classes: db.classes,
      combinations: db.combinations,
    };
    cachedOverviewVersion = currentVersion;
    res.json(cachedOverviewPayload);
  });

  app.get('/api/public/cookies', (req: AuthenticatedRequest, res) => {
    const cookies = parseCookieMap(req.headers.cookie);
    const consent =
      cookies[CONSENT_COOKIE_NAME] === 'all' || cookies[CONSENT_COOKIE_NAME] === 'essential'
        ? (cookies[CONSENT_COOKIE_NAME] as CookieConsentChoice)
        : null;
    const lang = cookies[LANG_COOKIE_NAME] === 'kiny' ? 'kiny' : 'eng';
    res.json({
      consent,
      lang,
      hasActiveSession: Boolean(req.currentUser && req.currentSessionId),
      hasVisitorCookie: Boolean(cookies[VISITOR_COOKIE_NAME]),
    });
  });

  app.post('/api/public/cookie-consent', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const choice: CookieConsentChoice = body.choice === 'essential' ? 'essential' : 'all';
    appendCookie(res, req, CONSENT_COOKIE_NAME, choice, {
      httpOnly: false,
      maxAgeSeconds: PREFERENCE_COOKIE_TTL_SECONDS,
    });
    const lang = body.lang === 'kiny' ? 'kiny' : body.lang === 'eng' ? 'eng' : undefined;
    if (lang) {
      appendCookie(res, req, LANG_COOKIE_NAME, lang, {
        httpOnly: false,
        maxAgeSeconds: PREFERENCE_COOKIE_TTL_SECONDS,
      });
    }
    res.json({ ok: true, consent: choice, lang });
  });

  app.post('/api/admissions', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const studentFirstName = String(body.studentFirstName || '').trim();
    const studentLastName = String(body.studentLastName || '').trim();
    const dateOfBirth = String(body.dateOfBirth || '').trim();
    const gender = body.gender === 'Male' ? 'Male' : 'Female';
    const applyingClass = String(body.applyingClass || '').trim();
    const previousSchool = String(body.previousSchool || '').trim();
    const parentName = String(body.parentName || '').trim();
    const parentPhone = String(body.parentPhone || '').trim();
    const parentEmail = String(body.parentEmail || '').trim().toLowerCase();
    const notes = String(body.notes || '').trim();

    if (!studentFirstName || !studentLastName || !applyingClass || !parentName || !parentPhone) {
      res.status(400).json({ error: 'Please complete all required learner and parent contact fields.' });
      return;
    }
    if (parentEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(parentEmail)) {
      res.status(400).json({ error: 'Please enter a valid parent email address.' });
      return;
    }

    const db = getDb();
    const application: AdmissionApplication = {
      id: `adm-${crypto.randomUUID().slice(0, 8)}`,
      trackingCode: generateNextTrackingCode(db.admissions),
      studentFirstName,
      studentLastName,
      dateOfBirth: dateOfBirth || '2014-01-01',
      gender,
      applyingClass,
      previousSchool: previousSchool || 'Not specified',
      parentName,
      parentPhone,
      parentEmail,
      notes,
      status: 'Pending',
      submittedAt: new Date().toISOString(),
    };

    db.admissions.unshift(application);
    saveDb(db);

    if (parentEmail) {
      void sendAdmissionConfirmationEmail({
        to: parentEmail,
        parentName,
        studentName: `${studentFirstName} ${studentLastName}`,
        applyingClass,
        trackingCode: application.trackingCode,
      }).catch(() => undefined);
    }

    res.status(201).json({ application });
  });

  app.get('/api/admissions/track/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const db = getDb();
    const found = db.admissions.find((a) => a.trackingCode.toUpperCase() === code);
    if (!found) {
      res.status(404).json({ error: 'No admission application found for that tracking reference.' });
      return;
    }
    res.json({
      trackingCode: found.trackingCode,
      studentName: `${found.studentFirstName} ${found.studentLastName}`,
      applyingClass: found.applyingClass,
      status: found.status,
      submittedAt: found.submittedAt,
      reviewedAt: found.reviewedAt,
      enrolledStudentRegNo: found.enrolledStudentRegNo,
    });
  });

  // --- Auth Routes ---
  app.post('/api/auth/send-verification-code', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = String(body.email || '').trim().toLowerCase();
    const fullName = String(body.fullName || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid email address before requesting a code.' });
      return;
    }

    const db = getDb();
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      return;
    }

    const existing = pendingEmailVerifications.get(email);
    const now = Date.now();
    if (existing && now - existing.lastSentAt < EMAIL_VERIFY_COOLDOWN_MS) {
      const waitSec = Math.ceil((EMAIL_VERIFY_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
      res.status(429).json({ error: `Please wait ${waitSec}s before requesting another code.` });
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    pendingEmailVerifications.set(email, {
      codeHash: hashEmailCode(email, code),
      expiresAt: now + EMAIL_VERIFY_TTL_MS,
      lastSentAt: now,
      attempts: 0,
    });

    const delivery = await dispatchVerificationEmail(email, code, fullName);
    if (!delivery.sent) {
      pendingEmailVerifications.delete(email);
      res.json({
        sent: false,
        email,
        deliveryMode: delivery.deliveryMode,
        provider: delivery.provider,
        sandboxRestricted: Boolean(delivery.sandboxRestricted),
        ...(delivery.warning ? { warning: delivery.warning } : {}),
      });
      return;
    }

    res.json({
      sent: true,
      email,
      expiresInSeconds: Math.floor(EMAIL_VERIFY_TTL_MS / 1000),
      deliveryMode: delivery.deliveryMode,
      provider: delivery.provider,
      ...(delivery.emailId ? { emailId: delivery.emailId } : {}),
      ...(delivery.warning ? { warning: delivery.warning } : {}),
      ...(delivery.previewCode ? { previewCode: delivery.previewCode } : {}),
    });
  });

  app.post('/api/auth/verify-email-code', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const email = String(body.email || '').trim().toLowerCase();
    const code = String(body.code || '').trim();

    if (!email || !code) {
      res.status(400).json({ error: 'Email address and 6-digit verification code are required.' });
      return;
    }

    const pending = pendingEmailVerifications.get(email);
    if (!pending) {
      res.status(400).json({ error: 'No verification code found for this email. Click Send Code first.' });
      return;
    }
    if (Date.now() > pending.expiresAt) {
      pendingEmailVerifications.delete(email);
      res.status(400).json({ error: 'Verification code expired. Please request a new code.' });
      return;
    }
    if (pending.attempts >= 5) {
      pendingEmailVerifications.delete(email);
      res.status(429).json({ error: 'Too many invalid attempts. Please request a new code.' });
      return;
    }

    const expectedBuf = Buffer.from(pending.codeHash);
    const givenBuf = Buffer.from(hashEmailCode(email, code));
    if (expectedBuf.length !== givenBuf.length || !crypto.timingSafeEqual(expectedBuf, givenBuf)) {
      pending.attempts += 1;
      res.status(400).json({ error: 'Incorrect verification code. Please check the 6 digits and try again.' });
      return;
    }

    pendingEmailVerifications.delete(email);
    const db = getDb();
    const emailVerificationToken = signEmailVerifyToken(email, db.sessionSecret);
    res.json({ verified: true, email, emailVerificationToken });
  });

  app.post('/api/auth/verify-google-email', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const idToken = String(body.idToken || '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'Google ID token is required to verify your Gmail address.' });
      return;
    }
    try {
      const verifiedGoogle = await verifyFirebaseGoogleIdToken(idToken);
      const db = getDb();
      if (db.users.some((u) => u.email.toLowerCase() === verifiedGoogle.email)) {
        res.status(409).json({
          error: 'An account with this Gmail already exists. Please use Sign In instead.',
        });
        return;
      }
      pendingEmailVerifications.delete(verifiedGoogle.email);
      const emailVerificationToken = signEmailVerifyToken(
        verifiedGoogle.email,
        db.sessionSecret,
        verifiedGoogle.uid
      );
      res.json({
        verified: true,
        email: verifiedGoogle.email,
        fullName: verifiedGoogle.fullName || '',
        photoUrl: verifiedGoogle.photoUrl || '',
        firebaseUid: verifiedGoogle.uid,
        emailVerificationToken,
      });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Unable to verify Gmail sign-in.',
      });
    }
  });

  app.post('/api/auth/signup', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.fullName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const studentRegNo = String(body.studentRegNo || '').trim().toUpperCase();
    const photoInput = String(body.photoDataUrl || '').trim();
    const emailVerificationToken = String(body.emailVerificationToken || '').trim();
    const verificationCode = String(body.verificationCode || '').trim();

    if (!fullName || !email || !phone || !password) {
      res.status(400).json({ error: 'Full name, email, phone number, and password are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const db = getDb();
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      return;
    }
    const emailProof = consumeEmailVerificationProof(
      email,
      emailVerificationToken,
      verificationCode,
      db.sessionSecret
    );
    if (!emailProof.ok) {
      res.status(400).json({
        error: 'Please verify your email address via Gmail Sign-In or verification code before creating your account.',
      });
      return;
    }

    const savedParentPhoto = saveUploadedPhoto(photoInput, 'parent');
    if (!savedParentPhoto) {
      res.status(400).json({ error: 'Please upload a valid parent profile photo (JPG, PNG, or WebP).' });
      return;
    }

    const linkedStudentIds: string[] = [];
    if (studentRegNo) {
      const matched = db.students.find((s) => s.regNo.toUpperCase() === studentRegNo);
      if (!matched) {
        res.status(400).json({
          error: `Student registration number "${studentRegNo}" was not found. Leave it blank to link later inside your Parent Portal.`,
        });
        return;
      }
      linkedStudentIds.push(matched.id);
    }

    const newUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      email,
      fullName,
      phone,
      role: 'parent' as const,
      photoUrl: savedParentPhoto,
      linkedStudentIds,
      emailVerified: true,
      ...(emailProof.firebaseUid ? { firebaseUid: emailProof.firebaseUid } : {}),
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    db.users.push(newUser);
    saveDb(db);

    const { session, token } = createUserSession(db, newUser, req);
    appendCookie(res, req, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAgeSeconds: SESSION_TTL_SECONDS,
    });

    void sendWelcomeEmail({
      to: email,
      fullName,
      roleLabel: 'Parent / Guardian',
      studentRegNo: studentRegNo || undefined,
    }).catch(() => undefined);

    res.status(201).json({ token, sessionId: session.id, user: toPublicUser(newUser) });
  });

  app.post('/api/auth/signup-teacher', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const fullName = String(body.fullName || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const subjectSpecialty = String(body.subjectSpecialty || '').trim();
    const preferredClass = String(body.preferredClass || '').trim();
    const rawStaffRole = String(body.staffRole || '').trim();
    const staffRole: TeacherStaffRole = (TEACHER_STAFF_ROLES as readonly string[]).includes(
      rawStaffRole
    )
      ? (rawStaffRole as TeacherStaffRole)
      : 'Just Teacher';
    const photoInput = String(body.photoDataUrl || '').trim();
    const emailVerificationToken = String(body.emailVerificationToken || '').trim();
    const verificationCode = String(body.verificationCode || '').trim();

    if (!fullName || !email || !phone || !password) {
      res.status(400).json({ error: 'Full name, email, phone number, and password are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const db = getDb();
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      return;
    }
    const emailProof = consumeEmailVerificationProof(
      email,
      emailVerificationToken,
      verificationCode,
      db.sessionSecret
    );
    if (!emailProof.ok) {
      res.status(400).json({
        error: 'Please verify your email address via Gmail Sign-In or verification code before registering.',
      });
      return;
    }

    const savedPhoto = photoInput ? saveUploadedPhoto(photoInput, 'teacher') : null;
    const newTeacher = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      email,
      fullName,
      phone,
      role: 'teacher' as const,
      staffRole,
      photoUrl: savedPhoto || undefined,
      linkedStudentIds: [],
      teacherStatus: 'Pending' as const,
      subjectSpecialty: subjectSpecialty || undefined,
      preferredClass: preferredClass || undefined,
      emailVerified: true,
      ...(emailProof.firebaseUid ? { firebaseUid: emailProof.firebaseUid } : {}),
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    db.users.push(newTeacher);
    saveDb(db);

    const { session, token } = createUserSession(db, newTeacher, req);
    appendCookie(res, req, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAgeSeconds: SESSION_TTL_SECONDS,
    });

    void sendWelcomeEmail({
      to: email,
      fullName,
      roleLabel: staffRole,
      pendingApproval: true,
    }).catch(() => undefined);

    res.status(201).json({ token, sessionId: session.id, user: toPublicUser(newTeacher) });
  });

  app.post('/api/auth/signup-student', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const regNo = String(body.regNo || '').trim().toUpperCase();
    const studentNameHint = String(body.studentName || '').trim().toLowerCase();
    const email = String(body.email || '').trim().toLowerCase();
    const phone = String(body.phone || '').trim();
    const password = String(body.password || '');
    const photoInput = String(body.photoDataUrl || '').trim();
    const emailVerificationToken = String(body.emailVerificationToken || '').trim();
    const verificationCode = String(body.verificationCode || '').trim();

    if (!regNo || !studentNameHint || !email || !password) {
      res.status(400).json({
        error: 'Student Registration Number, full name, verified email, and password are required.',
      });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (password.length < 6) {
      res.status(400).json({ error: 'Password must be at least 6 characters long.' });
      return;
    }

    const db = getDb();
    if (db.users.some((u) => u.email.toLowerCase() === email)) {
      res.status(409).json({ error: 'An account with this email already exists. Please sign in instead.' });
      return;
    }
    const emailProof = consumeEmailVerificationProof(
      email,
      emailVerificationToken,
      verificationCode,
      db.sessionSecret
    );
    if (!emailProof.ok) {
      res.status(400).json({
        error: 'Please verify your email address via Gmail Sign-In or verification code before creating your student account.',
      });
      return;
    }

    const student = db.students.find((s) => s.regNo.toUpperCase() === regNo);
    if (!student) {
      res.status(404).json({
        error: `No enrolled learner found with registration number "${regNo}". Ask the Director or Registrar for your Reg. No.`,
      });
      return;
    }

    const fullName = `${student.firstName} ${student.lastName}`.toLowerCase();
    const reverseName = `${student.lastName} ${student.firstName}`.toLowerCase();
    if (
      !fullName.includes(studentNameHint) &&
      !reverseName.includes(studentNameHint) &&
      student.firstName.toLowerCase() !== studentNameHint &&
      student.lastName.toLowerCase() !== studentNameHint
    ) {
      res.status(403).json({
        error: 'Learner name verification did not match that registration number.',
      });
      return;
    }

    const alreadyLinkedStudentUser = db.users.find(
      (u) => u.role === 'student' && u.linkedStudentIds.includes(student.id)
    );
    if (alreadyLinkedStudentUser) {
      res.status(409).json({
        error: `A Student Portal account already exists for ${student.regNo}. Please sign in with your email or registration number.`,
      });
      return;
    }

    const savedPhoto = photoInput ? saveUploadedPhoto(photoInput, 'student') : null;
    const newStudentUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      email,
      fullName: `${student.firstName} ${student.lastName}`,
      phone: phone || student.guardianPhone || '+250 788 000 000',
      role: 'student' as const,
      photoUrl: savedPhoto || student.photoUrl || undefined,
      linkedStudentIds: [student.id],
      preferredClass: student.className,
      emailVerified: true,
      ...(emailProof.firebaseUid ? { firebaseUid: emailProof.firebaseUid } : {}),
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(password),
    };

    db.users.push(newStudentUser);
    recordActivity(
      db,
      { id: newStudentUser.id, fullName: newStudentUser.fullName, role: 'student' },
      'Student Account Registered',
      `Created Student Portal account for ${newStudentUser.fullName} (${student.regNo})`
    );
    saveDb(db);

    const { session, token } = createUserSession(db, newStudentUser, req);
    appendCookie(res, req, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAgeSeconds: SESSION_TTL_SECONDS,
    });

    void sendWelcomeEmail({
      to: email,
      fullName: newStudentUser.fullName,
      roleLabel: 'Student Portal',
      studentRegNo: student.regNo,
    }).catch(() => undefined);

    res.status(201).json({ token, sessionId: session.id, user: toPublicUser(newStudentUser) });
  });

  app.post('/api/auth/login', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const rawIdentifier = String(body.identifier || body.email || '').trim();
    const password = String(body.password || '');

    if (!rawIdentifier || !password) {
      res.status(400).json({ error: 'Email, phone number, or Student Reg. No. and password are required.' });
      return;
    }

    const emailLookup = rawIdentifier.toLowerCase();
    const regNoLookup = rawIdentifier.toUpperCase();
    const phoneLookup = rawIdentifier.replace(/[\s\-()]/g, '');

    const db = getDb();
    const matchedStudentByReg = db.students.find((s) => s.regNo.toUpperCase() === regNoLookup);
    const matchesIdentifier = (u: { email: string; phone: string; role?: string; linkedStudentIds?: string[] }) =>
      u.email.toLowerCase() === emailLookup ||
      (phoneLookup.length >= 6 && u.phone.replace(/[\s\-()]/g, '') === phoneLookup) ||
      (Boolean(matchedStudentByReg) &&
        u.role === 'student' &&
        Array.isArray(u.linkedStudentIds) &&
        u.linkedStudentIds.includes(matchedStudentByReg!.id));

    const user = db.users.find(matchesIdentifier);
    if (!user) {
      const archivedTeacher = (db.deletedTeachers || []).find(matchesIdentifier);
      if (archivedTeacher && verifyPassword(password, archivedTeacher.passwordHash)) {
        res.status(403).json({
          error:
            'This teacher account has been deactivated. Please ask the School Administrator to restore it from Deleted Teachers Archive.',
        });
        return;
      }
      res.status(401).json({ error: 'Invalid credentials. Please check your email/Reg. No. and password.' });
      return;
    }

    if (!verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid credentials. Please check your email/Reg. No. and password.' });
      return;
    }

    const { session, token } = createUserSession(db, user, req);
    appendCookie(res, req, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAgeSeconds: SESSION_TTL_SECONDS,
    });

    res.json({ token, sessionId: session.id, user: toPublicUser(user) });
  });

  app.post('/api/auth/login-google', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const idToken = String(body.idToken || '').trim();
    if (!idToken) {
      res.status(400).json({ error: 'Google ID token is required.' });
      return;
    }
    try {
      const verifiedGoogle = await verifyFirebaseGoogleIdToken(idToken);
      const db = getDb();
      const user = db.users.find(
        (u) =>
          u.email.toLowerCase() === verifiedGoogle.email ||
          (u.firebaseUid && u.firebaseUid === verifiedGoogle.uid)
      );
      if (!user) {
        const archivedTeacher = (db.deletedTeachers || []).find(
          (u) =>
            u.email.toLowerCase() === verifiedGoogle.email ||
            (u.firebaseUid && u.firebaseUid === verifiedGoogle.uid)
        );
        if (archivedTeacher) {
          res.status(403).json({
            error:
              'This teacher account has been deactivated. Please ask the School Administrator to restore it from Deleted Teachers Archive.',
          });
          return;
        }
        res.status(404).json({
          error: `No GS Karuganda account found for ${verifiedGoogle.email}. Please register as Parent, Student, or Teacher first.`,
        });
        return;
      }

      let changed = false;
      if (!user.firebaseUid) {
        user.firebaseUid = verifiedGoogle.uid;
        changed = true;
      }
      if (!user.emailVerified) {
        user.emailVerified = true;
        changed = true;
      }
      if (changed) {
        saveDb(db, { bumpVersion: false });
      }

      const { session, token } = createUserSession(db, user, req);
      appendCookie(res, req, SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        maxAgeSeconds: SESSION_TTL_SECONDS,
      });

      res.json({ token, sessionId: session.id, user: toPublicUser(user) });
    } catch (err) {
      res.status(401).json({
        error: err instanceof Error ? err.message : 'Unable to sign in with Gmail.',
      });
    }
  });

  app.post('/api/auth/logout', (req: AuthenticatedRequest, res) => {
    const db = getDb();
    let targetSid = req.currentSessionId;
    if (!targetSid) {
      const { token } = extractAuthContext(req);
      const parsed = token ? verifyToken(token, db.sessionSecret) : null;
      if (parsed?.sid) targetSid = parsed.sid;
    }
    if (targetSid && Array.isArray(db.sessions)) {
      const before = db.sessions.length;
      db.sessions = db.sessions.filter((s) => s.id !== targetSid);
      if (db.sessions.length !== before) {
        saveDb(db, { bumpVersion: false });
      }
      closeSocketsForSessions([targetSid]);
    }
    appendCookie(res, req, SESSION_COOKIE_NAME, '', {
      httpOnly: true,
      clear: true,
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', (req: AuthenticatedRequest, res) => {
    if (!req.currentUser || !req.currentSessionId) {
      res.status(401).json({ error: 'Not signed in.' });
      return;
    }
    const db = getDb();
    const session = (db.sessions || []).find(
      (s) => s.id === req.currentSessionId && s.userId === req.currentUser!.id
    );
    res.json({
      user: req.currentUser,
      sessionId: req.currentSessionId,
      session: session ? toPublicSession(session, req.currentSessionId) : undefined,
    });
  });

  app.get('/api/auth/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = getDb();
    if (pruneExpiredSessions(db)) {
      saveDb(db, { bumpVersion: false });
    }
    const sessions = (db.sessions || [])
      .filter((s) => s.userId === req.currentUser!.id)
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map((s) => toPublicSession(s, req.currentSessionId));
    res.json({
      currentSessionId: req.currentSessionId || null,
      sessions,
    });
  });

  app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const targetId = String(req.params.id || '').trim();
    const db = getDb();
    if (!Array.isArray(db.sessions)) {
      db.sessions = [];
    }
    const idx = db.sessions.findIndex(
      (s) => s.id === targetId && s.userId === req.currentUser!.id
    );
    if (idx === -1) {
      res.status(404).json({ error: 'Active session not found.' });
      return;
    }
    const [removed] = db.sessions.splice(idx, 1);
    saveDb(db, { bumpVersion: false });
    closeSocketsForSessions([removed.id]);

    const signedOutCurrent = Boolean(req.currentSessionId && removed.id === req.currentSessionId);
    if (signedOutCurrent) {
      appendCookie(res, req, SESSION_COOKIE_NAME, '', {
        httpOnly: true,
        clear: true,
      });
    }
    res.json({ ok: true, signedOutCurrent });
  });

  app.post('/api/auth/logout-all', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const includeCurrent = body.includeCurrent === true;
    const db = getDb();
    const revokedIds = revokeUserSessions(
      db,
      req.currentUser!.id,
      includeCurrent ? undefined : req.currentSessionId
    );
    if (revokedIds.length > 0) {
      saveDb(db, { bumpVersion: false });
      closeSocketsForSessions(revokedIds);
    }
    if (includeCurrent) {
      appendCookie(res, req, SESSION_COOKIE_NAME, '', {
        httpOnly: true,
        clear: true,
      });
    }
    res.json({
      ok: true,
      revokedCount: revokedIds.length,
      signedOutCurrent: includeCurrent,
    });
  });

  // Update Admin / Director Login Email & Password (requires verifying current email & current password)
  app.patch('/api/admin/credentials', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const currentEmail = String(body.currentEmail || '').trim().toLowerCase();
    const currentPassword = String(body.currentPassword || '');
    const rawNewEmail = typeof body.newEmail === 'string' ? body.newEmail.trim().toLowerCase() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const syncPublicEmail = body.syncPublicEmail === true;

    if (!currentEmail || !currentPassword) {
      res.status(400).json({
        error: 'Please enter both your current email address and current password.',
      });
      return;
    }

    const db = getDb();
    const adminUser = db.users.find(
      (u) => u.id === req.currentUser!.id && u.role === 'admin'
    );
    if (!adminUser) {
      res.status(404).json({ error: 'Administrator account not found.' });
      return;
    }

    if (
      adminUser.email.toLowerCase() !== currentEmail ||
      !verifyPassword(currentPassword, adminUser.passwordHash)
    ) {
      res.status(401).json({
        error: 'Current email or current password does not match your account.',
      });
      return;
    }

    const changingEmail = Boolean(rawNewEmail && rawNewEmail !== adminUser.email.toLowerCase());
    const changingPassword = Boolean(newPassword);

    if (!changingEmail && !changingPassword) {
      res.status(400).json({
        error: 'Enter a new email address and/or a new password to update.',
      });
      return;
    }

    if (changingEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawNewEmail)) {
        res.status(400).json({ error: 'Please provide a valid new email address.' });
        return;
      }
      const conflict =
        db.users.some((u) => u.id !== adminUser.id && u.email.toLowerCase() === rawNewEmail) ||
        (db.deletedTeachers || []).some((u) => u.email.toLowerCase() === rawNewEmail);
      if (conflict) {
        res.status(409).json({ error: 'This email address is already registered to another account.' });
        return;
      }
    }

    if (changingPassword && newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters long.' });
      return;
    }

    const previousEmail = adminUser.email;
    if (changingEmail) {
      adminUser.email = rawNewEmail;
      if (syncPublicEmail) {
        if (!db.contacts) {
          db.contacts = createDefaultContacts();
        }
        db.contacts.primaryEmail = rawNewEmail;
      }
    }
    if (changingPassword) {
      adminUser.passwordHash = hashPassword(newPassword);
    }
    db.directorV1Migrated = true;
    db.adminCredentialsCustomized = true;

    const changeParts: string[] = [];
    if (changingEmail) {
      changeParts.push(`login email updated from ${previousEmail} to ${adminUser.email}`);
    }
    if (changingPassword) {
      changeParts.push('password updated');
    }
    recordActivity(
      db,
      toPublicUser(adminUser),
      'Director Credentials Updated',
      changeParts.join('; ')
    );
    const revokedIds = revokeUserSessions(db, adminUser.id);
    closeSocketsForSessions(revokedIds);
    saveDb(db);

    const { session, token } = createUserSession(db, adminUser, req);
    appendCookie(res, req, SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      maxAgeSeconds: SESSION_TTL_SECONDS,
    });

    res.json({
      token,
      sessionId: session.id,
      user: toPublicUser(adminUser),
      contacts: db.contacts,
    });
  });

  // --- Student Portal Routes (Strictly scoped to the authenticated learner) ---
  app.get('/api/student/overview', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    if (me.role !== 'student' && me.role !== 'admin') {
      res.status(403).json({ error: 'Student Portal access requires a student account.' });
      return;
    }

    const db = getDb();
    const user = db.users.find((u) => u.id === me.id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const requestedStudentId =
      me.role === 'admin' && typeof req.query.studentId === 'string'
        ? req.query.studentId.trim()
        : '';
    const targetStudentId = requestedStudentId || user.linkedStudentIds[0];
    const student = targetStudentId ? db.students.find((s) => s.id === targetStudentId) : undefined;

    if (!student) {
      res.status(404).json({
        error: 'Your student profile is not linked to an active school record. Contact the Director or Registrar.',
      });
      return;
    }

    const grades = db.grades.filter((g) => g.studentId === student.id);
    const attendance = db.attendance
      .filter((a) => a.studentId === student.id)
      .sort((a, b) => b.date.localeCompare(a.date));
    const payments = db.payments
      .filter((p) => p.studentId === student.id)
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
    const studentNews = (db.studentNews || [])
      .filter((n) => n.studentId === student.id && n.visibleToParent)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const present = attendance.filter((a) => a.status === 'Present').length;
    const absent = attendance.filter((a) => a.status === 'Absent').length;
    const late = attendance.filter((a) => a.status === 'Late').length;
    const total = attendance.length;
    const rate = total > 0 ? Math.round(((present + late * 0.5) / total) * 100) : 100;
    const termAverage =
      grades.length > 0
        ? Math.round((grades.reduce((acc, g) => acc + g.score, 0) / grades.length) * 10) / 10
        : 0;

    const discipline = (['Term I', 'Term II', 'Term III'] as AcademicTerm[]).map((term) =>
      computeStudentDisciplineSummary(db, student, term)
    );
    const deliberationVerdicts = (db.deliberationVerdicts || []).filter(
      (v) => v.studentId === student.id
    );

    const publishedAnnouncements = db.announcements
      .filter((a) => a.published)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    res.json({
      bundle: {
        student,
        grades,
        attendance,
        payments,
        studentNews,
        discipline,
        deliberationVerdicts,
        attendanceSummary: { present, absent, late, total, rate },
        termAverage,
      },
      announcements: publishedAnnouncements,
      classes: db.classes,
      contacts: db.contacts,
    });
  });

  app.patch('/api/student/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    if (me.role !== 'student' && me.role !== 'admin') {
      res.status(403).json({ error: 'Student account required.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const user = db.users.find((u) => u.id === me.id);
    if (!user) {
      res.status(404).json({ error: 'Student account not found.' });
      return;
    }

    const phone = typeof body.phone === 'string' ? body.phone.trim() : user.phone;
    const email =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : user.email.toLowerCase();

    if (!phone || !email) {
      res.status(400).json({ error: 'Phone number and email address are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (
      email !== user.email.toLowerCase() &&
      db.users.some((u) => u.id !== user.id && u.email.toLowerCase() === email)
    ) {
      res.status(409).json({ error: 'Another account already uses this email address.' });
      return;
    }
    const emailChanged = email !== user.email.toLowerCase();
    const passwordChanged = typeof body.newPassword === 'string' && body.newPassword.length > 0;
    if (passwordChanged) {
      if (String(body.newPassword).length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters long.' });
        return;
      }
      user.passwordHash = hashPassword(String(body.newPassword));
    }

    user.phone = phone;
    user.email = email;
    if (typeof body.photoDataUrl === 'string' && body.photoDataUrl.trim()) {
      const saved = saveUploadedPhoto(body.photoDataUrl, 'student');
      if (saved) {
        user.photoUrl = saved;
        const linkedStudent = db.students.find((s) => user.linkedStudentIds.includes(s.id));
        if (linkedStudent && !linkedStudent.photoUrl) {
          linkedStudent.photoUrl = saved;
        }
      }
    }

    if (passwordChanged || emailChanged) {
      const revokedIds = revokeUserSessions(db, user.id, req.currentSessionId);
      closeSocketsForSessions(revokedIds);
    }
    saveDb(db);
    res.json({ user: toPublicUser(user) });
  });

  // --- Parent Portal Routes ---
  app.get('/api/parent/children', requireAuth, (req: AuthenticatedRequest, res) => {
    const db = getDb();
    const user = db.users.find((u) => u.id === req.currentUser!.id);
    if (!user) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const linkedStudents = db.students.filter((s) => user.linkedStudentIds.includes(s.id));
    const bundles = linkedStudents.map((student) => {
      const grades = db.grades.filter((g) => g.studentId === student.id);
      const attendance = db.attendance
        .filter((a) => a.studentId === student.id)
        .sort((a, b) => b.date.localeCompare(a.date));
      const payments = db.payments
        .filter((p) => p.studentId === student.id)
        .sort((a, b) => b.paidAt.localeCompare(a.paidAt));
      const studentNews = (db.studentNews || [])
        .filter((n) => n.studentId === student.id && n.visibleToParent)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      const present = attendance.filter((a) => a.status === 'Present').length;
      const absent = attendance.filter((a) => a.status === 'Absent').length;
      const late = attendance.filter((a) => a.status === 'Late').length;
      const total = attendance.length;
      const rate = total > 0 ? Math.round(((present + late * 0.5) / total) * 100) : 100;

      const termAverage =
        grades.length > 0
          ? Math.round((grades.reduce((acc, g) => acc + g.score, 0) / grades.length) * 10) / 10
          : 0;

      const discipline = (['Term I', 'Term II', 'Term III'] as AcademicTerm[]).map((term) =>
        computeStudentDisciplineSummary(db, student, term)
      );
      const deliberationVerdicts = (db.deliberationVerdicts || []).filter(
        (v) => v.studentId === student.id
      );

      return {
        student,
        grades,
        attendance,
        payments,
        studentNews,
        discipline,
        deliberationVerdicts,
        attendanceSummary: { present, absent, late, total, rate },
        termAverage,
      };
    });

    const publishedAnnouncements = db.announcements
      .filter((a) => a.published)
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));

    res.json({ children: bundles, announcements: publishedAnnouncements });
  });

  app.post('/api/parent/link-student', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const regNo = String(body.regNo || '').trim().toUpperCase();
    const studentNameHint = String(body.studentName || '').trim().toLowerCase();

    if (!regNo || !studentNameHint) {
      res.status(400).json({ error: 'Please provide both the Student Registration Number and Child Name.' });
      return;
    }

    const db = getDb();
    const student = db.students.find((s) => s.regNo.toUpperCase() === regNo);
    if (!student) {
      res.status(404).json({ error: `No student found with registration number ${regNo}.` });
      return;
    }

    const fullName = `${student.firstName} ${student.lastName}`.toLowerCase();
    const reverseName = `${student.lastName} ${student.firstName}`.toLowerCase();
    if (
      !fullName.includes(studentNameHint) &&
      !reverseName.includes(studentNameHint) &&
      student.firstName.toLowerCase() !== studentNameHint &&
      student.lastName.toLowerCase() !== studentNameHint
    ) {
      res.status(403).json({
        error: 'Student name verification did not match that registration number. Please check with the school registrar.',
      });
      return;
    }

    const user = db.users.find((u) => u.id === req.currentUser!.id);
    if (!user) {
      res.status(404).json({ error: 'Parent user not found.' });
      return;
    }

    if (!user.linkedStudentIds.includes(student.id)) {
      user.linkedStudentIds.push(student.id);
      saveDb(db);
    }

    res.json({ user: toPublicUser(user), linkedStudent: student });
  });

  // --- Admin Student Management System Routes ---
  app.get('/api/admin/dashboard', requireAdmin, (_req, res) => {
    const db = getDb();
    const activeStudents = db.students.filter((s) => s.status === 'Active');
    const pendingAdmissions = db.admissions.filter((a) => a.status === 'Pending');

    const dates = [...new Set(db.attendance.map((a) => a.date))].sort();
    const latestDate = dates[dates.length - 1] || new Date().toISOString().slice(0, 10);
    const latestAttendance = db.attendance.filter((a) => a.date === latestDate);
    const presentCount = latestAttendance.filter((a) => a.status === 'Present' || a.status === 'Late').length;
    const attendanceRate =
      latestAttendance.length > 0 ? Math.round((presentCount / latestAttendance.length) * 100) : 100;

    const totalFeesExpected = activeStudents.reduce((acc, s) => acc + s.termFeeTotal, 0);
    const totalFeesCollected = activeStudents.reduce((acc, s) => acc + s.termFeePaid, 0);
    const feeCollectionRate =
      totalFeesExpected > 0 ? Math.round((totalFeesCollected / totalFeesExpected) * 100) : 100;

    const classBreakdownMap = new Map<string, number>();
    for (const s of activeStudents) {
      classBreakdownMap.set(s.className, (classBreakdownMap.get(s.className) || 0) + 1);
    }
    const classBreakdown = [...classBreakdownMap.entries()]
      .map(([className, count]) => ({ className, count }))
      .sort((a, b) => a.className.localeCompare(b.className));

    res.json({
      kpis: {
        totalActiveStudents: activeStudents.length,
        attendanceRate,
        latestAttendanceDate: latestDate,
        totalFeesExpected,
        totalFeesCollected,
        feeCollectionRate,
        pendingAdmissionsCount: pendingAdmissions.length,
        registeredParentsCount: db.users.filter((u) => u.role === 'parent').length,
      },
      classBreakdown,
      recentAdmissions: db.admissions.slice(0, 5),
    });
  });

  app.get('/api/admin/logs', requireAdmin, (_req, res) => {
    const db = getDb();
    const logs = Array.isArray(db.activityLogs) ? db.activityLogs : [];
    res.json({ logs });
  });

  app.get('/api/admin/students', requireAdminOrDOS, (_req, res) => {
    const db = getDb();
    res.json({ students: db.students });
  });

  app.post('/api/admin/students', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const firstName = String(body.firstName || '').trim();
    const lastName = String(body.lastName || '').trim();
    const gender = body.gender === 'Male' ? 'Male' : 'Female';
    const dateOfBirth = String(body.dateOfBirth || '').trim() || '2014-01-01';
    const className = String(body.className || '').trim() || 'P1';
    const stream = String(body.stream || 'A').trim().toUpperCase();
    const rawGuardianName = String(body.guardianName || '').trim();
    const rawGuardianPhone = String(body.guardianPhone || '').trim();
    const guardianName = rawGuardianName || 'Parent / Guardian';
    const guardianPhone = rawGuardianPhone || 'N/A';
    const guardianEmail = String(body.guardianEmail || '').trim().toLowerCase();
    const address = String(body.address || '').trim() || 'Karuganda Sector';
    const detailsNote = String(body.detailsNote || '').trim();
    const rawFeeTotal =
      body.termFeeTotal !== undefined && body.termFeeTotal !== null && body.termFeeTotal !== ''
        ? Number(body.termFeeTotal)
        : Number.NaN;
    const termFeePaid = Math.max(0, Math.round(Number(body.termFeePaid) || 0));
    const studentPhotoInput = String(body.studentPhoto || '').trim();
    const guardianPhotoInput = String(body.guardianPhoto || '').trim();

    if (!firstName || !lastName) {
      res.status(400).json({ error: 'Student first name and last name are required.' });
      return;
    }

    let savedStudentPhoto: string | undefined;
    if (studentPhotoInput) {
      const saved = saveUploadedPhoto(studentPhotoInput, 'student');
      if (!saved) {
        res.status(400).json({ error: 'Invalid student photo format or size.' });
        return;
      }
      savedStudentPhoto = saved;
    }

    let savedGuardianPhoto: string | undefined;
    if (guardianPhotoInput) {
      const saved = saveUploadedPhoto(guardianPhotoInput, 'guardian');
      if (!saved) {
        res.status(400).json({ error: 'Invalid parent/guardian photo format or size.' });
        return;
      }
      savedGuardianPhoto = saved;
    }

    const db = getDb();
    const matchedClass = db.classes.find((c) => c.name === className);
    const level = matchedClass ? matchedClass.level : inferLevelFromClass(className);
    const matchedComb = db.combinations.find(
      (c) =>
        c.name.toLowerCase() === level.toLowerCase() ||
        (matchedClass?.combination && c.name.toLowerCase() === matchedClass.combination.toLowerCase())
    );
    const isCombinationLevel = level !== 'Nursery' && level !== 'Primary';
    const resolvedFee =
      !Number.isNaN(rawFeeTotal) && rawFeeTotal >= 0
        ? Math.round(rawFeeTotal)
        : matchedClass?.defaultTermFee ??
          matchedComb?.defaultTermFee ??
          (isCombinationLevel ? 85000 : level === 'Nursery' ? 35000 : 45000);
    const student: Student = {
      id: `stu-${crypto.randomUUID().slice(0, 8)}`,
      regNo: generateNextRegNo(db.students),
      firstName,
      lastName,
      gender,
      dateOfBirth,
      level,
      className,
      stream:
        isCombinationLevel && (!body.stream || String(body.stream).trim() === 'A')
          ? matchedClass?.stream || matchedComb?.stream || 'Stream 2'
          : stream,
      combination: isCombinationLevel
        ? matchedClass?.combination || matchedComb?.name || level
        : undefined,
      photoUrl: savedStudentPhoto,
      guardianName,
      guardianPhone,
      guardianEmail: guardianEmail || undefined,
      guardianPhotoUrl: savedGuardianPhoto,
      address,
      detailsNote: detailsNote || undefined,
      status: 'Active',
      enrolledDate: new Date().toISOString().slice(0, 10),
      termFeeTotal: resolvedFee,
      termFeePaid,
    };

    db.students.unshift(student);
    recordActivity(
      db,
      req.currentUser,
      'Student Enrolled',
      `${student.firstName} ${student.lastName} (${student.regNo}) enrolled in ${student.className}`
    );
    saveDb(db);
    res.status(201).json({ student });
  });

  app.patch('/api/admin/students/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const student = db.students.find((s) => s.id === id);
    if (!student) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }

    if (typeof body.firstName === 'string' && body.firstName.trim()) student.firstName = body.firstName.trim();
    if (typeof body.lastName === 'string' && body.lastName.trim()) student.lastName = body.lastName.trim();
    if (body.gender === 'Male' || body.gender === 'Female') student.gender = body.gender;
    if (typeof body.dateOfBirth === 'string' && body.dateOfBirth.trim()) student.dateOfBirth = body.dateOfBirth.trim();
    if (typeof body.className === 'string' && body.className.trim()) {
      student.className = body.className.trim();
      const matchedClass = db.classes.find((c) => c.name === student.className);
      student.level = matchedClass ? matchedClass.level : inferLevelFromClass(student.className);
      const isCombinationLevel = student.level !== 'Nursery' && student.level !== 'Primary';
      student.combination = isCombinationLevel
        ? matchedClass?.combination || student.level
        : undefined;
    }
    if (typeof body.stream === 'string' && body.stream.trim()) student.stream = body.stream.trim();
    if (typeof body.guardianName === 'string' && body.guardianName.trim()) student.guardianName = body.guardianName.trim();
    if (typeof body.guardianPhone === 'string' && body.guardianPhone.trim()) student.guardianPhone = body.guardianPhone.trim();
    if (typeof body.guardianEmail === 'string') student.guardianEmail = body.guardianEmail.trim() || undefined;
    if (typeof body.address === 'string' && body.address.trim()) student.address = body.address.trim();
    if (typeof body.detailsNote === 'string') student.detailsNote = body.detailsNote.trim() || undefined;
    if (body.status === 'Active' || body.status === 'Graduated' || body.status === 'Transferred') {
      student.status = body.status;
    }
    if (typeof body.termFeeTotal === 'number' && body.termFeeTotal >= 0) student.termFeeTotal = body.termFeeTotal;
    if (typeof body.studentPhoto === 'string' && body.studentPhoto.trim()) {
      const updated = saveUploadedPhoto(body.studentPhoto, 'student');
      if (!updated) {
        res.status(400).json({ error: 'Invalid student photo format or size.' });
        return;
      }
      student.photoUrl = updated;
    }
    if (typeof body.guardianPhoto === 'string' && body.guardianPhoto.trim()) {
      const updated = saveUploadedPhoto(body.guardianPhoto, 'guardian');
      if (!updated) {
        res.status(400).json({ error: 'Invalid parent/guardian photo format or size.' });
        return;
      }
      student.guardianPhotoUrl = updated;
    }

    recordActivity(
      db,
      req.currentUser,
      'Student Updated',
      `Updated student record for ${student.firstName} ${student.lastName} (${student.regNo})`
    );
    saveDb(db);
    res.json({ student });
  });

  app.delete('/api/admin/students/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.students.findIndex((s) => s.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }

    const [removedStudent] = db.students.splice(idx, 1);
    db.attendance = db.attendance.filter((a) => a.studentId !== id);
    db.grades = db.grades.filter((g) => g.studentId !== id);
    db.payments = db.payments.filter((p) => p.studentId !== id);
    db.studentNews = (db.studentNews || []).filter((n) => n.studentId !== id);
    db.studentDisciplineDeductions = (db.studentDisciplineDeductions || []).filter(
      (d) => d.studentId !== id
    );
    db.deliberationVerdicts = (db.deliberationVerdicts || []).filter(
      (v) => v.studentId !== id
    );
    db.users.forEach((u) => {
      u.linkedStudentIds = u.linkedStudentIds.filter((sid) => sid !== id);
    });

    recordActivity(
      db,
      req.currentUser,
      'Student Deleted',
      `Removed ${removedStudent.firstName} ${removedStudent.lastName} (${removedStudent.regNo})`
    );
    saveDb(db);
    res.json({ ok: true });
  });

  // Student Details & News Management (Admin)
  app.get('/api/admin/student-news', requireAdmin, (_req, res) => {
    const db = getDb();
    const sorted = [...(db.studentNews || [])].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
    res.json({ studentNews: sorted });
  });

  app.get('/api/admin/students/:id/news', requireAdmin, (req, res) => {
    const id = req.params.id;
    const db = getDb();
    const student = db.students.find((s) => s.id === id);
    if (!student) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }
    const news = (db.studentNews || [])
      .filter((n) => n.studentId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({ student, news });
  });

  app.post('/api/admin/students/:id/news', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    const visibleToParent = body.visibleToParent !== false;
    const rawCat = String(body.category || '');
    const validCategories: StudentNewsCategory[] = [
      'Academic Progress',
      'Conduct & Character',
      'Achievement',
      'Health & Welfare',
      'General Update',
    ];
    const category: StudentNewsCategory = validCategories.includes(rawCat as StudentNewsCategory)
      ? (rawCat as StudentNewsCategory)
      : 'General Update';

    if (!title || !content) {
      res.status(400).json({ error: 'News headline and details content are required.' });
      return;
    }

    const db = getDb();
    const student = db.students.find((s) => s.id === id);
    if (!student) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }

    const newsItem: StudentNewsItem = {
      id: `snews-${crypto.randomUUID().slice(0, 8)}`,
      studentId: id,
      title,
      category,
      content,
      visibleToParent,
      authorName: req.currentUser!.fullName,
      createdAt: new Date().toISOString(),
    };
    db.studentNews.unshift(newsItem);
    recordActivity(
      db,
      req.currentUser,
      'Student News Posted',
      `Posted "${newsItem.title}" for ${student.firstName} ${student.lastName}`
    );
    saveDb(db);
    const news = db.studentNews
      .filter((n) => n.studentId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.status(201).json({ newsItem, news });
  });

  app.patch('/api/admin/student-news/:newsId', requireAdmin, (req: AuthenticatedRequest, res) => {
    const newsId = req.params.newsId;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const item = (db.studentNews || []).find((n) => n.id === newsId);
    if (!item) {
      res.status(404).json({ error: 'Student news entry not found.' });
      return;
    }

    if (typeof body.title === 'string' && body.title.trim()) item.title = body.title.trim();
    if (typeof body.content === 'string' && body.content.trim()) item.content = body.content.trim();
    if (typeof body.visibleToParent === 'boolean') item.visibleToParent = body.visibleToParent;
    const rawCat = String(body.category || '');
    const validCategories: StudentNewsCategory[] = [
      'Academic Progress',
      'Conduct & Character',
      'Achievement',
      'Health & Welfare',
      'General Update',
    ];
    if (validCategories.includes(rawCat as StudentNewsCategory)) {
      item.category = rawCat as StudentNewsCategory;
    }

    recordActivity(db, req.currentUser, 'Student News Updated', `Updated "${item.title}"`);
    saveDb(db);
    res.json({ newsItem: item });
  });

  app.delete('/api/admin/student-news/:newsId', requireAdmin, (req: AuthenticatedRequest, res) => {
    const newsId = req.params.newsId;
    const db = getDb();
    const idx = (db.studentNews || []).findIndex((n) => n.id === newsId);
    if (idx === -1) {
      res.status(404).json({ error: 'Student news entry not found.' });
      return;
    }
    const [removed] = db.studentNews.splice(idx, 1);
    recordActivity(db, req.currentUser, 'Student News Deleted', `Deleted "${removed.title}"`);
    saveDb(db);
    res.json({ ok: true });
  });

  // Attendance
  app.get('/api/admin/attendance', requireAdmin, (req, res) => {
    const date = String(req.query.date || new Date().toISOString().slice(0, 10));
    const className = String(req.query.className || '');
    const db = getDb();

    const students = db.students.filter(
      (s) => s.status === 'Active' && (!className || className === 'ALL' || s.className === className)
    );
    const records = db.attendance.filter((a) => a.date === date);

    res.json({ date, students, records });
  });

  app.post('/api/admin/attendance/batch', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      date?: string;
      entries?: Array<{ studentId: string; status: AttendanceStatus; note?: string }>;
    };
    const date = String(body.date || '').trim();
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (!date || entries.length === 0) {
      res.status(400).json({ error: 'Date and attendance entries are required.' });
      return;
    }

    const db = getDb();
    for (const entry of entries) {
      const student = db.students.find((s) => s.id === entry.studentId);
      if (!student) continue;
      const existing = db.attendance.find((a) => a.studentId === entry.studentId && a.date === date);
      if (existing) {
        existing.status = entry.status;
        existing.note = entry.note;
        existing.className = student.className;
      } else {
        const rec: AttendanceRecord = {
          id: `att-${entry.studentId}-${date}`,
          studentId: entry.studentId,
          className: student.className,
          date,
          status: entry.status,
          note: entry.note,
        };
        db.attendance.push(rec);
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Admin Attendance Saved',
      `Recorded ${entries.length} attendance entries for ${date}`
    );
    saveDb(db);
    res.json({ ok: true, count: entries.length });
  });

  // Grades
  app.get('/api/admin/grades', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({ grades: db.grades, students: db.students });
  });

  app.post('/api/admin/grades/batch', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      term?: AcademicTerm;
      subject?: string;
      entries?: Array<{ studentId: string; score: number; remark?: string }>;
    };
    const term: AcademicTerm = body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const subject = String(body.subject || '').trim();
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (!subject || entries.length === 0) {
      res.status(400).json({ error: 'Subject and at least one score entry are required.' });
      return;
    }

    const db = getDb();
    const nowIso = new Date().toISOString();

    for (const entry of entries) {
      const score = Math.max(0, Math.min(100, Math.round(Number(entry.score))));
      if (Number.isNaN(score)) continue;
      const computed = computeGradeLetter(score);
      const existing = db.grades.find(
        (g) => g.studentId === entry.studentId && g.term === term && g.subject === subject
      );
      if (existing) {
        existing.score = score;
        existing.gradeLetter = computed.gradeLetter;
        existing.remark = entry.remark?.trim() || computed.remark;
        existing.updatedAt = nowIso;
      } else {
        const record: GradeRecord = {
          id: `grd-${crypto.randomUUID().slice(0, 8)}`,
          studentId: entry.studentId,
          term,
          academicYear: '2026',
          subject,
          score,
          maxScore: 100,
          gradeLetter: computed.gradeLetter,
          remark: entry.remark?.trim() || computed.remark,
          updatedAt: nowIso,
        };
        db.grades.push(record);
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Admin Grades Saved',
      `Saved ${entries.length} score(s) for ${subject} (${term})`
    );
    saveDb(db);
    res.json({ ok: true, grades: db.grades });
  });

  // Fees
  app.get('/api/admin/fees', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({
      students: db.students,
      payments: db.payments.sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
    });
  });

  app.post('/api/admin/fees/payment', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const studentId = String(body.studentId || '').trim();
    const amount = Math.round(Number(body.amount));
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const method =
      body.method === 'Mobile Money' || body.method === 'Cash Office' ? body.method : 'Bank Slip';
    const reference = String(body.reference || '').trim() || `GSK-${Date.now().toString().slice(-6)}`;

    if (!studentId || Number.isNaN(amount) || amount <= 0) {
      res.status(400).json({ error: 'Valid student and positive payment amount are required.' });
      return;
    }

    const db = getDb();
    const student = db.students.find((s) => s.id === studentId);
    if (!student) {
      res.status(404).json({ error: 'Student not found.' });
      return;
    }

    const payment: FeePayment = {
      id: `pay-${crypto.randomUUID().slice(0, 8)}`,
      studentId,
      amount,
      term,
      method,
      reference,
      paidAt: new Date().toISOString(),
      recordedBy: req.currentUser!.fullName,
    };

    student.termFeePaid += amount;
    db.payments.unshift(payment);
    recordActivity(
      db,
      req.currentUser,
      'Tuition Payment Recorded',
      `Recorded ${amount.toLocaleString()} RWF (${method}) for ${student.firstName} ${student.lastName}`
    );
    saveDb(db);

    const linkedParentEmail =
      student.guardianEmail ||
      db.users.find((u) => u.role === 'parent' && u.linkedStudentIds.includes(student.id))?.email;
    if (linkedParentEmail) {
      void sendFeePaymentReceiptEmail({
        to: linkedParentEmail,
        guardianName: student.guardianName,
        studentName: `${student.firstName} ${student.lastName}`,
        regNo: student.regNo,
        amountRwf: amount,
        term,
        method,
        reference,
        remainingBalanceRwf: student.termFeeTotal - student.termFeePaid,
      }).catch(() => undefined);
    }

    res.status(201).json({ payment, student });
  });

  // Admissions management
  app.get('/api/admin/admissions', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({ admissions: db.admissions });
  });

  app.patch('/api/admin/admissions/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const status = body.status;
    const enrollNow = Boolean(body.enrollNow);

    if (status !== 'Pending' && status !== 'Approved' && status !== 'Waitlisted' && status !== 'Declined') {
      res.status(400).json({ error: 'Invalid admission status.' });
      return;
    }

    const db = getDb();
    const appItem = db.admissions.find((a) => a.id === id);
    if (!appItem) {
      res.status(404).json({ error: 'Admission application not found.' });
      return;
    }

    appItem.status = status;
    appItem.reviewedAt = new Date().toISOString();

    let createdStudent: Student | null = null;
    if (status === 'Approved' && enrollNow && !appItem.enrolledStudentRegNo) {
      const matchedClass = db.classes.find((c) => c.name === appItem.applyingClass);
      const level = matchedClass ? matchedClass.level : inferLevelFromClass(appItem.applyingClass);
      const isCombinationLevel = level !== 'Nursery' && level !== 'Primary';
      const fee =
        matchedClass?.defaultTermFee ||
        (isCombinationLevel ? 85000 : level === 'Nursery' ? 35000 : 45000);
      createdStudent = {
        id: `stu-${crypto.randomUUID().slice(0, 8)}`,
        regNo: generateNextRegNo(db.students),
        firstName: appItem.studentFirstName,
        lastName: appItem.studentLastName,
        gender: appItem.gender,
        dateOfBirth: appItem.dateOfBirth,
        level,
        className: appItem.applyingClass,
        stream: matchedClass?.subClass || matchedClass?.stream || (isCombinationLevel ? 'Stream 2' : 'A'),
        combination: isCombinationLevel ? matchedClass?.combination || level : undefined,
        guardianName: appItem.parentName,
        guardianPhone: appItem.parentPhone,
        guardianEmail: appItem.parentEmail || undefined,
        address: 'Karuganda Sector',
        status: 'Active',
        enrolledDate: new Date().toISOString().slice(0, 10),
        termFeeTotal: fee,
        termFeePaid: 0,
      };
      db.students.unshift(createdStudent);
      appItem.enrolledStudentRegNo = createdStudent.regNo;
    }

    recordActivity(
      db,
      req.currentUser,
      'Admission Reviewed',
      `${appItem.trackingCode} (${appItem.studentFirstName} ${appItem.studentLastName}) marked ${status}${createdStudent ? ` & enrolled as ${createdStudent.regNo}` : ''}`
    );
    saveDb(db);

    if (appItem.parentEmail) {
      void sendAdmissionDecisionEmail({
        to: appItem.parentEmail,
        parentName: appItem.parentName,
        studentName: `${appItem.studentFirstName} ${appItem.studentLastName}`,
        applyingClass: appItem.applyingClass,
        trackingCode: appItem.trackingCode,
        status,
        enrolledStudentRegNo: createdStudent?.regNo,
      }).catch(() => undefined);
    }

    res.json({ application: appItem, createdStudent });
  });

  // Announcements management
  app.get('/api/admin/announcements', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({
      announcements: db.announcements.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)),
    });
  });

  app.post('/api/admin/announcements', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const title = String(body.title || '').trim();
    const category =
      body.category === 'Admissions' || body.category === 'Calendar' || body.category === 'Community'
        ? body.category
        : 'Academics';
    const summary = String(body.summary || '').trim();
    const content = String(body.body || '').trim();
    const published = body.published !== false;

    if (!title || !summary || !content) {
      res.status(400).json({ error: 'Title, summary, and full notice body are required.' });
      return;
    }

    const db = getDb();
    const item: Announcement = {
      id: `ann-${crypto.randomUUID().slice(0, 8)}`,
      title,
      category,
      summary,
      body: content,
      published,
      publishedAt: new Date().toISOString(),
      authorName: req.currentUser!.fullName,
    };

    db.announcements.unshift(item);
    recordActivity(db, req.currentUser, 'Announcement Created', `${title} (${published ? 'Published' : 'Draft'})`);
    saveDb(db);
    res.status(201).json({ announcement: item });
  });

  app.patch('/api/admin/announcements/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const item = db.announcements.find((a) => a.id === id);
    if (!item) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    if (typeof body.published === 'boolean') item.published = body.published;
    if (
      body.category === 'Academics' ||
      body.category === 'Admissions' ||
      body.category === 'Calendar' ||
      body.category === 'Community'
    ) {
      item.category = body.category;
    }
    if (typeof body.title === 'string' && body.title.trim()) item.title = body.title.trim();
    if (typeof body.summary === 'string' && body.summary.trim()) item.summary = body.summary.trim();
    if (typeof body.body === 'string' && body.body.trim()) item.body = body.body.trim();
    recordActivity(db, req.currentUser, 'Announcement Updated', `Updated "${item.title}"`);
    saveDb(db);
    res.json({ announcement: item });
  });

  app.delete('/api/admin/announcements/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.announcements.findIndex((a) => a.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const [removed] = db.announcements.splice(idx, 1);
    recordActivity(db, req.currentUser, 'Announcement Deleted', `Deleted "${removed.title}"`);
    saveDb(db);
    res.json({ ok: true });
  });

  // Registered Parents Directory (Admin view)
  app.get('/api/admin/parents', requireAdmin, (_req, res) => {
    const db = getDb();
    const parents = db.users
      .filter((u) => u.role === 'parent')
      .map((u) => {
        const profile = toPublicUser(u);
        const linkedStudents = db.students.filter((s) => profile.linkedStudentIds.includes(s.id));
        return { ...profile, linkedStudents };
      });
    res.json({ parents });
  });

  // Delete / Reset Student Portal User Account (Admin only; keeps student enrollment data intact)
  app.delete('/api/admin/student-users/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.users.findIndex((u) => u.id === id && u.role === 'student');
    if (idx === -1) {
      res.status(404).json({ error: 'Student portal account not found.' });
      return;
    }
    if (isRootDirector(db.users[idx])) {
      res.status(403).json({ error: 'The Director of the School account cannot be removed.' });
      return;
    }
    const [removed] = db.users.splice(idx, 1);
    const revokedIds = revokeUserSessions(db, removed.id);
    closeSocketsForSessions(revokedIds);
    recordActivity(
      db,
      req.currentUser,
      'Student Portal Account Removed',
      `Removed student portal login for ${removed.fullName} (${removed.email})`
    );
    saveDb(db);
    res.json({ ok: true });
  });

  // Teachers Directory, Approval & Soft-Delete / Restore Workflow (Admin)
  app.get('/api/admin/teachers', requireAdmin, (_req, res) => {
    const db = getDb();
    const statusOrder: Record<string, number> = { Pending: 0, Approved: 1, Declined: 2 };
    const teachers = db.users
      .filter((u) => u.role === 'teacher')
      .map((u) => toPublicUser(u))
      .sort((a, b) => {
        const sa = statusOrder[a.teacherStatus || 'Pending'] ?? 9;
        const sb = statusOrder[b.teacherStatus || 'Pending'] ?? 9;
        if (sa !== sb) return sa - sb;
        return b.createdAt.localeCompare(a.createdAt);
      });
    const deletedTeachers = (db.deletedTeachers || [])
      .map((u) => toPublicUser(u))
      .sort((a, b) => (b.deletedAt || b.createdAt).localeCompare(a.deletedAt || a.createdAt));
    res.json({ teachers, deletedTeachers });
  });

  app.patch('/api/admin/teachers/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const nextStatus = body.teacherStatus;
    if (nextStatus !== 'Pending' && nextStatus !== 'Approved' && nextStatus !== 'Declined') {
      res.status(400).json({ error: 'Invalid teacher approval status.' });
      return;
    }
    const db = getDb();
    const teacher = db.users.find((u) => u.id === id && u.role === 'teacher');
    if (!teacher) {
      res.status(404).json({ error: 'Teacher account not found.' });
      return;
    }
    teacher.teacherStatus = nextStatus;
    if (nextStatus === 'Declined') {
      const revokedIds = revokeUserSessions(db, teacher.id);
      closeSocketsForSessions(revokedIds);
    }
    recordActivity(
      db,
      req.currentUser,
      `Teacher ${nextStatus}`,
      `Set ${teacher.fullName} (${teacher.email}) status to ${nextStatus}`
    );
    saveDb(db);

    if (nextStatus === 'Approved' || nextStatus === 'Declined') {
      void sendTeacherStatusEmail({
        to: teacher.email,
        fullName: teacher.fullName,
        staffRole: teacher.staffRole || 'Teacher',
        status: nextStatus,
      }).catch(() => undefined);
    }

    res.json({ teacher: toPublicUser(teacher) });
  });

  // Admin Email API Status & Transactional Dispatch (Resend)
  app.get('/api/admin/email/status', requireAdmin, (_req, res) => {
    res.json(getEmailApiStatus());
  });

  app.post('/api/admin/email/send', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const to = String(body.to || '').trim().toLowerCase();
    const subject = String(body.subject || '').trim();
    const message = String(body.message || '').trim();

    if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
      res.status(400).json({ error: 'Please enter a valid recipient email address.' });
      return;
    }
    if (!subject || subject.length > 180) {
      res.status(400).json({ error: 'Please enter a subject (max 180 characters).' });
      return;
    }
    if (!message || message.length > 6000) {
      res.status(400).json({ error: 'Please enter a message (max 6000 characters).' });
      return;
    }

    const result = await sendCustomAdminEmail({
      to,
      subject,
      message,
      senderName: req.currentUser?.fullName || 'Director of the School',
    });

    if (!result.sent) {
      res.status(result.provider === 'not_configured' ? 503 : 502).json({
        sent: false,
        provider: result.provider,
        fromAddress: result.fromAddress,
        sandboxRestricted: Boolean(result.sandboxRestricted),
        error: result.error || 'Email delivery failed.',
      });
      return;
    }

    const db = getDb();
    recordActivity(
      db,
      req.currentUser,
      'Email Sent via Email API',
      `Sent "${subject}" to ${to} (${result.provider}: ${result.id || 'ok'})`
    );
    saveDb(db);

    res.json({
      sent: true,
      id: result.id,
      provider: result.provider,
      fromAddress: result.fromAddress,
    });
  });

  app.delete('/api/admin/teachers/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.users.findIndex((u) => u.id === id && u.role === 'teacher');
    if (idx === -1) {
      res.status(404).json({ error: 'Teacher account not found.' });
      return;
    }
    if (isRootDirector(db.users[idx])) {
      res.status(403).json({ error: 'The Director of the School account cannot be removed.' });
      return;
    }
    if (!Array.isArray(db.deletedTeachers)) {
      db.deletedTeachers = [];
    }
    const [removed] = db.users.splice(idx, 1);
    const revokedIds = revokeUserSessions(db, removed.id);
    closeSocketsForSessions(revokedIds);
    removed.deletedAt = new Date().toISOString();
    removed.deletedBy = req.currentUser?.fullName || 'Administrator';
    db.deletedTeachers.unshift(removed);
    recordActivity(
      db,
      req.currentUser,
      'Teacher Archived',
      `Moved teacher ${removed.fullName} (${removed.email}) to Deleted Archive`
    );
    saveDb(db);
    res.json({
      ok: true,
      deletedTeacher: toPublicUser(removed),
      deletedTeachers: db.deletedTeachers.map((u) => toPublicUser(u)),
    });
  });

  app.post('/api/admin/teachers/:id/restore', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    if (!Array.isArray(db.deletedTeachers)) {
      db.deletedTeachers = [];
    }
    const idx = db.deletedTeachers.findIndex((u) => u.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Deleted teacher record not found.' });
      return;
    }
    const candidate = db.deletedTeachers[idx];
    if (db.users.some((u) => u.email.toLowerCase() === candidate.email.toLowerCase())) {
      res.status(409).json({
        error: `Cannot restore because an active account with email "${candidate.email}" already exists.`,
      });
      return;
    }
    const [restored] = db.deletedTeachers.splice(idx, 1);
    delete restored.deletedAt;
    delete restored.deletedBy;
    db.users.push(restored);
    recordActivity(
      db,
      req.currentUser,
      'Teacher Restored',
      `Restored ${restored.fullName} (${restored.email}) from Deleted Archive`
    );
    saveDb(db);
    res.json({
      ok: true,
      teacher: toPublicUser(restored),
      deletedTeachers: db.deletedTeachers.map((u) => toPublicUser(u)),
    });
  });

  app.delete('/api/admin/teachers/:id/permanent', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    if (!Array.isArray(db.deletedTeachers)) {
      db.deletedTeachers = [];
    }
    const idx = db.deletedTeachers.findIndex((u) => u.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Deleted teacher record not found.' });
      return;
    }
    const [removed] = db.deletedTeachers.splice(idx, 1);
    recordActivity(
      db,
      req.currentUser,
      'Teacher Permanently Deleted',
      `Permanently deleted ${removed.fullName} (${removed.email})`
    );
    saveDb(db);
    res.json({
      ok: true,
      deletedTeachers: db.deletedTeachers.map((u) => toPublicUser(u)),
    });
  });

  // Teacher Self-Service Profile Update (Pending or Approved)
  app.patch('/api/teacher/profile', requireAuth, (req: AuthenticatedRequest, res) => {
    const current = req.currentUser!;
    if (current.role !== 'teacher' && current.role !== 'admin') {
      res.status(403).json({ error: 'Teacher account required for this action.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const user = db.users.find((u) => u.id === current.id);
    if (!user) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : user.fullName;
    const phone = typeof body.phone === 'string' ? body.phone.trim() : user.phone;
    const email =
      typeof body.email === 'string' ? body.email.trim().toLowerCase() : user.email.toLowerCase();

    if (!fullName || !phone || !email) {
      res.status(400).json({ error: 'Full name, phone number, and email are required.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (
      email !== user.email.toLowerCase() &&
      db.users.some((u) => u.id !== user.id && u.email.toLowerCase() === email)
    ) {
      res.status(409).json({ error: 'Another account already uses this email address.' });
      return;
    }

    const emailChanged = email !== user.email.toLowerCase();
    const passwordChanged = typeof body.newPassword === 'string' && body.newPassword.length > 0;
    if (passwordChanged) {
      if (String(body.newPassword).length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters long.' });
        return;
      }
      user.passwordHash = hashPassword(String(body.newPassword));
    }

    user.fullName = fullName;
    user.phone = phone;
    user.email = email;
    if (typeof body.staffRole === 'string') {
      const candidateRole = body.staffRole.trim();
      if ((TEACHER_STAFF_ROLES as readonly string[]).includes(candidateRole)) {
        user.staffRole = candidateRole as TeacherStaffRole;
      }
    }
    if (typeof body.subjectSpecialty === 'string') {
      user.subjectSpecialty = body.subjectSpecialty.trim() || undefined;
    }
    if (typeof body.preferredClass === 'string') {
      user.preferredClass = body.preferredClass.trim() || undefined;
    }
    if (typeof body.photoDataUrl === 'string' && body.photoDataUrl.trim()) {
      const saved = saveUploadedPhoto(body.photoDataUrl, 'teacher');
      if (saved) user.photoUrl = saved;
    }

    if (passwordChanged || emailChanged) {
      const revokedIds = revokeUserSessions(db, user.id, req.currentSessionId);
      closeSocketsForSessions(revokedIds);
    }
    saveDb(db);
    res.json({ user: toPublicUser(user) });
  });

  // Approved Teacher Workspace & Marks Matrix Endpoints
  app.get('/api/teacher/workspace', requireApprovedTeacher, (_req, res) => {
    const db = getDb();
    if (!Array.isArray(db.classes)) {
      db.classes = createDefaultClasses();
      saveDb(db);
    }
    res.json({
      classes: db.classes,
      students: db.students.filter((s) => s.status === 'Active'),
      grades: db.grades,
      studentDisciplineDeductions: db.studentDisciplineDeductions || [],
      classDeliberationDeductions: db.classDeliberationDeductions || [],
      deliberationVerdicts: db.deliberationVerdicts || [],
    });
  });

  app.get('/api/teacher/attendance', requireApprovedTeacher, (req, res) => {
    const date = String(req.query.date || new Date().toISOString().slice(0, 10));
    const className = String(req.query.className || '');
    const db = getDb();
    const records = db.attendance.filter(
      (a) => a.date === date && (!className || a.className === className)
    );
    res.json({ date, records });
  });

  app.post('/api/teacher/attendance/batch', requireApprovedTeacher, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      date?: string;
      term?: AcademicTerm;
      entries?: Array<{
        studentId: string;
        status: AttendanceStatus;
        note?: string;
        disciplineDeduction?: number;
        disciplineReason?: string;
      }>;
    };
    const date = String(body.date || '').trim();
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (!date || entries.length === 0) {
      res.status(400).json({ error: 'Date and attendance entries are required.' });
      return;
    }

    const db = getDb();
    if (!Array.isArray(db.studentDisciplineDeductions)) {
      db.studentDisciplineDeductions = [];
    }
    const nowIso = new Date().toISOString();
    const actorName = req.currentUser?.fullName || 'Teacher';
    let disciplineCount = 0;

    for (const entry of entries) {
      const student = db.students.find((s) => s.id === entry.studentId);
      if (!student) continue;

      const existing = db.attendance.find((a) => a.studentId === entry.studentId && a.date === date);
      if (existing) {
        existing.status = entry.status;
        existing.note = entry.note;
        existing.className = student.className;
      } else {
        db.attendance.push({
          id: `att-${entry.studentId}-${date}`,
          studentId: entry.studentId,
          className: student.className,
          date,
          status: entry.status,
          note: entry.note,
        });
      }

      if (entry.disciplineDeduction !== undefined && entry.disciplineDeduction !== null) {
        const parsed = Math.round(Number(entry.disciplineDeduction));
        if (!Number.isNaN(parsed)) {
          const pointsRemoved = Math.max(0, Math.min(DISCIPLINE_MAX_SCORE, parsed));
          const reason = String(entry.disciplineReason || '').trim() || undefined;
          const idx = db.studentDisciplineDeductions.findIndex(
            (d) => d.studentId === entry.studentId && d.term === term
          );
          if (pointsRemoved === 0) {
            if (idx >= 0) db.studentDisciplineDeductions.splice(idx, 1);
          } else {
            disciplineCount += 1;
            if (idx >= 0) {
              db.studentDisciplineDeductions[idx].pointsRemoved = pointsRemoved;
              db.studentDisciplineDeductions[idx].reason = reason;
              db.studentDisciplineDeductions[idx].updatedBy = actorName;
              db.studentDisciplineDeductions[idx].updatedAt = nowIso;
            } else {
              db.studentDisciplineDeductions.push({
                id: `disc-${crypto.randomUUID().slice(0, 8)}`,
                studentId: entry.studentId,
                term,
                academicYear: '2026',
                pointsRemoved,
                reason,
                updatedBy: actorName,
                updatedAt: nowIso,
              });
            }
          }
        }
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Teacher Attendance & Conduct Saved',
      `${entries.length} attendance record(s) on ${date}${disciplineCount > 0 ? ` (${disciplineCount} indiscipline deduction(s) in ${term})` : ''}`
    );
    saveDb(db);
    res.json({
      ok: true,
      count: entries.length,
      studentDisciplineDeductions: db.studentDisciplineDeductions,
    });
  });

  app.post('/api/teacher/grades/matrix', requireApprovedTeacher, (req: AuthenticatedRequest, res) => {
    if (
      req.currentUser?.role === 'teacher' &&
      req.currentUser?.staffRole === 'Director of Discipline'
    ) {
      res.status(403).json({
        error:
          'Director of Discipline has view-only access to classes and cannot add or edit subject marks.',
      });
      return;
    }

    const body = req.body as {
      term?: AcademicTerm;
      className?: string;
      entries?: Array<{ studentId: string; subject: string; score: number; remark?: string }>;
    };
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (entries.length === 0) {
      res.status(400).json({ error: 'Please enter at least one student mark before saving.' });
      return;
    }

    const db = getDb();
    const nowIso = new Date().toISOString();
    let savedCount = 0;

    for (const entry of entries) {
      const studentId = String(entry.studentId || '').trim();
      const subject = String(entry.subject || '').trim();
      if (!studentId || !subject) continue;
      const student = db.students.find((s) => s.id === studentId);
      if (!student) continue;

      const score = Math.max(0, Math.min(100, Math.round(Number(entry.score))));
      if (Number.isNaN(score)) continue;

      const computed = computeGradeLetter(score);
      const existing = db.grades.find(
        (g) => g.studentId === studentId && g.term === term && g.subject === subject
      );
      if (existing) {
        existing.score = score;
        existing.gradeLetter = computed.gradeLetter;
        existing.remark = entry.remark?.trim() || computed.remark;
        existing.updatedAt = nowIso;
      } else {
        db.grades.push({
          id: `grd-${crypto.randomUUID().slice(0, 8)}`,
          studentId,
          term,
          academicYear: '2026',
          subject,
          score,
          maxScore: 100,
          gradeLetter: computed.gradeLetter,
          remark: entry.remark?.trim() || computed.remark,
          updatedAt: nowIso,
        });
      }
      savedCount += 1;
    }

    recordActivity(
      db,
      req.currentUser,
      'Marks Matrix Updated',
      `Saved ${savedCount} subject mark(s) for ${body.className || 'class'} (${term})`
    );
    saveDb(db);
    res.json({ ok: true, count: savedCount, grades: db.grades });
  });

  // Teacher Discipline Mark Deductions (per student & term)
  app.post('/api/teacher/discipline', requireApprovedTeacher, (req: AuthenticatedRequest, res) => {
    const body = req.body as {
      term?: AcademicTerm;
      entries?: Array<{ studentId: string; pointsRemoved: number; reason?: string }>;
    };
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const entries = Array.isArray(body.entries) ? body.entries : [];

    if (entries.length === 0) {
      res.status(400).json({ error: 'No student discipline records provided.' });
      return;
    }

    const db = getDb();
    if (!Array.isArray(db.studentDisciplineDeductions)) {
      db.studentDisciplineDeductions = [];
    }
    const nowIso = new Date().toISOString();
    const actorName = req.currentUser?.fullName || 'Teacher';

    for (const entry of entries) {
      const studentId = String(entry.studentId || '').trim();
      if (!studentId) continue;
      const student = db.students.find((s) => s.id === studentId);
      if (!student) continue;

      const parsed = Math.round(Number(entry.pointsRemoved));
      if (Number.isNaN(parsed)) continue;
      const pointsRemoved = Math.max(0, Math.min(DISCIPLINE_MAX_SCORE, parsed));
      const reason = String(entry.reason || '').trim() || undefined;

      const idx = db.studentDisciplineDeductions.findIndex(
        (d) => d.studentId === studentId && d.term === term
      );
      if (pointsRemoved === 0) {
        if (idx >= 0) db.studentDisciplineDeductions.splice(idx, 1);
      } else if (idx >= 0) {
        db.studentDisciplineDeductions[idx].pointsRemoved = pointsRemoved;
        db.studentDisciplineDeductions[idx].reason = reason;
        db.studentDisciplineDeductions[idx].updatedBy = actorName;
        db.studentDisciplineDeductions[idx].updatedAt = nowIso;
      } else {
        db.studentDisciplineDeductions.push({
          id: `disc-${crypto.randomUUID().slice(0, 8)}`,
          studentId,
          term,
          academicYear: '2026',
          pointsRemoved,
          reason,
          updatedBy: actorName,
          updatedAt: nowIso,
        });
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Teacher Discipline Updated',
      `Updated discipline records for ${entries.length} student(s) (${term})`
    );
    saveDb(db);
    res.json({
      ok: true,
      studentDisciplineDeductions: db.studentDisciplineDeductions,
    });
  });

  // Director of Discipline (DOD) Cross-Class Command Endpoints
  app.get('/api/teacher/dod/overview', requireApprovedDODOrAdmin, (_req, res) => {
    const db = getDb();
    if (!Array.isArray(db.classes)) {
      db.classes = createDefaultClasses();
      saveDb(db);
    }
    const activeStudents = db.students.filter((s) => s.status === 'Active');
    const conductNews = (db.studentNews || [])
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 120);
    const recentAttendance = db.attendance
      .slice()
      .sort((a, b) => b.date.localeCompare(a.date));

    res.json({
      classes: db.classes,
      students: activeStudents,
      grades: db.grades,
      attendance: recentAttendance,
      studentDisciplineDeductions: db.studentDisciplineDeductions || [],
      classDeliberationDeductions: db.classDeliberationDeductions || [],
      deliberationVerdicts: db.deliberationVerdicts || [],
      studentNews: conductNews,
    });
  });

  app.post('/api/teacher/dod/student-news', requireApprovedTeacher, (req: AuthenticatedRequest, res) => {
    const current = req.currentUser!;
    const isAuthorized =
      current.role === 'admin' ||
      (current.role === 'teacher' &&
        current.teacherStatus === 'Approved' &&
        (current.staffRole === 'Director of Discipline' || current.staffRole === 'Director of Studies'));
    if (!isAuthorized) {
      res.status(403).json({
        error: 'Approved Director of Discipline, Director of Studies, or Director of the School privileges required.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const studentId = String(body.studentId || '').trim();
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    const visibleToParent = body.visibleToParent !== false;
    const rawCat = String(body.category || '');
    const validCategories: StudentNewsCategory[] = [
      'Academic Progress',
      'Conduct & Character',
      'Achievement',
      'Health & Welfare',
      'General Update',
    ];
    const category: StudentNewsCategory = validCategories.includes(rawCat as StudentNewsCategory)
      ? (rawCat as StudentNewsCategory)
      : 'Conduct & Character';

    if (!studentId || !title || !content) {
      res.status(400).json({ error: 'Student, bulletin headline, and details are required.' });
      return;
    }

    const db = getDb();
    const student = db.students.find((s) => s.id === studentId);
    if (!student) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }

    const newsItem: StudentNewsItem = {
      id: `snews-${crypto.randomUUID().slice(0, 8)}`,
      studentId,
      title,
      category,
      content,
      visibleToParent,
      authorName: `${current.fullName} (${current.role === 'admin' ? 'Director of School' : current.staffRole || 'Staff'})`,
      createdAt: new Date().toISOString(),
    };
    db.studentNews.unshift(newsItem);
    recordActivity(
      db,
      current,
      'Conduct & Student Bulletin Posted',
      `Posted "${newsItem.title}" for ${student.firstName} ${student.lastName}`
    );
    saveDb(db);
    res.status(201).json({ newsItem });
  });

  // Admin & DOS Deliberation & Discipline Management
  app.get('/api/admin/deliberation', requireAdminOrDOS, (_req, res) => {
    const db = getDb();
    res.json({
      studentDisciplineDeductions: db.studentDisciplineDeductions || [],
      classDeliberationDeductions: db.classDeliberationDeductions || [],
      deliberationVerdicts: db.deliberationVerdicts || [],
    });
  });

  app.post('/api/admin/deliberation/class-deduction', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const className = String(body.className || '').trim();
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const rawPoints = Math.round(Number(body.pointsRemoved));
    const reason = String(body.reason || '').trim() || undefined;

    if (!className) {
      res.status(400).json({ error: 'Class selection is required.' });
      return;
    }
    if (Number.isNaN(rawPoints) || rawPoints < 0 || rawPoints > DISCIPLINE_MAX_SCORE) {
      res.status(400).json({
        error: `Marks to remove must be between 0 and ${DISCIPLINE_MAX_SCORE}.`,
      });
      return;
    }

    const db = getDb();
    if (!db.classes.some((c) => c.name === className)) {
      res.status(404).json({ error: `Class "${className}" was not found.` });
      return;
    }
    if (!Array.isArray(db.classDeliberationDeductions)) {
      db.classDeliberationDeductions = [];
    }

    const idx = db.classDeliberationDeductions.findIndex(
      (d) => d.className === className && d.term === term
    );
    const nowIso = new Date().toISOString();
    const actorName = req.currentUser?.fullName || 'Administrator';

    if (rawPoints === 0) {
      if (idx >= 0) db.classDeliberationDeductions.splice(idx, 1);
    } else if (idx >= 0) {
      db.classDeliberationDeductions[idx].pointsRemoved = rawPoints;
      db.classDeliberationDeductions[idx].reason = reason;
      db.classDeliberationDeductions[idx].updatedBy = actorName;
      db.classDeliberationDeductions[idx].updatedAt = nowIso;
    } else {
      db.classDeliberationDeductions.push({
        id: `delib-${crypto.randomUUID().slice(0, 8)}`,
        className,
        term,
        academicYear: '2026',
        pointsRemoved: rawPoints,
        reason,
        updatedBy: actorName,
        updatedAt: nowIso,
      });
    }

    recordActivity(
      db,
      req.currentUser,
      'Class Deliberation Deduction',
      `Set class-wide deduction of -${rawPoints} discipline pts for ${className} (${term})`
    );
    saveDb(db);
    res.json({
      ok: true,
      classDeliberationDeductions: db.classDeliberationDeductions,
    });
  });

  app.post('/api/admin/deliberation/student-deduction', requireApprovedDODOrAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const studentId = String(body.studentId || '').trim();
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const rawPoints = Math.round(Number(body.pointsRemoved));
    const reason = String(body.reason || '').trim() || undefined;

    if (!studentId) {
      res.status(400).json({ error: 'Student ID is required.' });
      return;
    }
    if (Number.isNaN(rawPoints) || rawPoints < 0 || rawPoints > DISCIPLINE_MAX_SCORE) {
      res.status(400).json({
        error: `Marks to remove must be between 0 and ${DISCIPLINE_MAX_SCORE}.`,
      });
      return;
    }

    const db = getDb();
    const targetStudent = db.students.find((s) => s.id === studentId);
    if (!targetStudent) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }
    if (!Array.isArray(db.studentDisciplineDeductions)) {
      db.studentDisciplineDeductions = [];
    }

    const idx = db.studentDisciplineDeductions.findIndex(
      (d) => d.studentId === studentId && d.term === term
    );
    const nowIso = new Date().toISOString();
    const actorName = req.currentUser?.fullName || 'Administrator';

    if (rawPoints === 0) {
      if (idx >= 0) db.studentDisciplineDeductions.splice(idx, 1);
    } else if (idx >= 0) {
      db.studentDisciplineDeductions[idx].pointsRemoved = rawPoints;
      db.studentDisciplineDeductions[idx].reason = reason;
      db.studentDisciplineDeductions[idx].updatedBy = actorName;
      db.studentDisciplineDeductions[idx].updatedAt = nowIso;
    } else {
      db.studentDisciplineDeductions.push({
        id: `disc-${crypto.randomUUID().slice(0, 8)}`,
        studentId,
        term,
        academicYear: '2026',
        pointsRemoved: rawPoints,
        reason,
        updatedBy: actorName,
        updatedAt: nowIso,
      });
    }

    recordActivity(
      db,
      req.currentUser,
      'Student Discipline Updated',
      `Set deduction of -${rawPoints} discipline pts for ${targetStudent.firstName} ${targetStudent.lastName} (${term})`
    );
    saveDb(db);
    res.json({
      ok: true,
      studentDisciplineDeductions: db.studentDisciplineDeductions,
    });
  });

  app.post('/api/admin/deliberation/verdict', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const studentId = String(body.studentId || '').trim();
    const term: AcademicTerm =
      body.term === 'Term I' || body.term === 'Term III' ? body.term : 'Term II';
    const rawDecision = String(body.decision || '').trim();
    const comment = String(body.comment || '').trim() || undefined;

    if (!studentId) {
      res.status(400).json({ error: 'Student ID is required.' });
      return;
    }

    const db = getDb();
    const targetStudent = db.students.find((s) => s.id === studentId);
    if (!targetStudent) {
      res.status(404).json({ error: 'Student record not found.' });
      return;
    }
    if (!Array.isArray(db.deliberationVerdicts)) {
      db.deliberationVerdicts = [];
    }

    const idx = db.deliberationVerdicts.findIndex(
      (v) => v.studentId === studentId && v.term === term
    );
    const nowIso = new Date().toISOString();
    const actorName = req.currentUser?.fullName || 'Administrator';

    if (rawDecision === 'AUTO' || rawDecision === '') {
      if (idx >= 0) db.deliberationVerdicts.splice(idx, 1);
    } else {
      if (!(CAMIS_DECISIONS as readonly string[]).includes(rawDecision)) {
        res.status(400).json({ error: 'Invalid CAMIS deliberation decision.' });
        return;
      }
      const decision = rawDecision as CamisDecision;
      if (idx >= 0) {
        db.deliberationVerdicts[idx].decision = decision;
        db.deliberationVerdicts[idx].comment = comment;
        db.deliberationVerdicts[idx].updatedBy = actorName;
        db.deliberationVerdicts[idx].updatedAt = nowIso;
      } else {
        db.deliberationVerdicts.push({
          id: `verd-${crypto.randomUUID().slice(0, 8)}`,
          studentId,
          term,
          academicYear: '2026',
          decision,
          comment,
          updatedBy: actorName,
          updatedAt: nowIso,
        });
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'CAMIS Deliberation Verdict',
      `Set CAMIS verdict for ${targetStudent.firstName} ${targetStudent.lastName} (${term}) to ${rawDecision || 'AUTO'}`
    );
    saveDb(db);
    res.json({
      ok: true,
      deliberationVerdicts: db.deliberationVerdicts,
    });
  });

  // Homepage Photos & Gallery Management (Admin)
  app.get('/api/admin/home-media', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({ homeMedia: db.homeMedia });
  });

  app.put('/api/admin/home-media', requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const defaults = createDefaultHomeMedia();

    const applyPhotoSlot = (
      incoming: unknown,
      current: string,
      fallbackDefault: string,
      prefix: string
    ): { ok: true; url: string } | { ok: false; error: string } => {
      if (typeof incoming !== 'string') return { ok: true, url: current };
      const val = incoming.trim();
      if (!val) return { ok: true, url: fallbackDefault };
      if (val.startsWith('/uploads/')) {
        return { ok: true, url: val };
      }
      const saved = saveUploadedPhoto(val, prefix);
      if (!saved) {
        return {
          ok: false,
          error: 'Please upload a valid JPG, PNG, WebP, or GIF image under 16 MB.',
        };
      }
      return { ok: true, url: saved };
    };

    const nextLogo = applyPhotoSlot(
      body.logoImageUrl,
      db.homeMedia.logoImageUrl || '',
      defaults.logoImageUrl || '',
      'home-logo'
    );
    if (!nextLogo.ok) {
      res.status(400).json({ error: nextLogo.error });
      return;
    }
    const nextHero = applyPhotoSlot(
      body.heroImageUrl,
      db.homeMedia.heroImageUrl,
      defaults.heroImageUrl,
      'home-hero'
    );
    if (!nextHero.ok) {
      res.status(400).json({ error: nextHero.error });
      return;
    }
    const nextPrimary = applyPhotoSlot(
      body.primaryImageUrl,
      db.homeMedia.primaryImageUrl,
      defaults.primaryImageUrl,
      'home-primary'
    );
    if (!nextPrimary.ok) {
      res.status(400).json({ error: nextPrimary.error });
      return;
    }
    const nextHumanities = applyPhotoSlot(
      body.humanitiesImageUrl,
      db.homeMedia.humanitiesImageUrl,
      defaults.humanitiesImageUrl,
      'home-humanities'
    );
    if (!nextHumanities.ok) {
      res.status(400).json({ error: nextHumanities.error });
      return;
    }
    const nextLibrary = applyPhotoSlot(
      body.libraryImageUrl,
      db.homeMedia.libraryImageUrl,
      defaults.libraryImageUrl,
      'home-library'
    );
    if (!nextLibrary.ok) {
      res.status(400).json({ error: nextLibrary.error });
      return;
    }

    db.homeMedia.logoImageUrl = nextLogo.url;
    db.homeMedia.heroImageUrl = nextHero.url;
    db.homeMedia.primaryImageUrl = nextPrimary.url;
    db.homeMedia.humanitiesImageUrl = nextHumanities.url;
    db.homeMedia.libraryImageUrl = nextLibrary.url;

    if (typeof body.morePhotosUrl === 'string') {
      const trimmedUrl = body.morePhotosUrl.trim();
      if (trimmedUrl && !/^https?:\/\//i.test(trimmedUrl)) {
        res.status(400).json({ error: 'More Photos URL must start with https:// or http://' });
        return;
      }
      db.homeMedia.morePhotosUrl = trimmedUrl;
    }

    if (typeof body.morePhotosLabel === 'string' && body.morePhotosLabel.trim()) {
      db.homeMedia.morePhotosLabel = body.morePhotosLabel.trim();
    }

    db.homeMedia.galleryEnabledForVisitors = true;

    recordActivity(db, (req as AuthenticatedRequest).currentUser, 'Home Media & Logo Updated', 'Updated campus photos and/or official school logo');
    saveDb(db);
    res.json({ homeMedia: db.homeMedia });
  });

  app.post('/api/admin/home-media/gallery', requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const title = String(body.title || '').trim();
    const caption = String(body.caption || '').trim();
    const imageInput = String(body.imageDataUrl || '').trim();

    if (!title || !imageInput) {
      res.status(400).json({ error: 'Photo title and image upload are required.' });
      return;
    }

    const savedUrl = saveUploadedPhoto(imageInput, 'gallery');
    if (!savedUrl) {
      res.status(400).json({ error: 'Please upload a valid JPG, PNG, WebP, or GIF photo.' });
      return;
    }

    const db = getDb();
    const newPhoto = {
      id: `gal-${crypto.randomUUID().slice(0, 8)}`,
      title,
      caption,
      imageUrl: savedUrl,
      uploadedAt: new Date().toISOString(),
      visibleToVisitors: true,
    };
    db.homeMedia.galleryEnabledForVisitors = true;
    db.homeMedia.galleryPhotos.unshift(newPhoto);
    recordActivity(
      db,
      (req as AuthenticatedRequest).currentUser,
      'Campus Gallery Photo Added',
      `Published gallery photo "${title}" for all users`
    );
    saveDb(db);
    res.status(201).json({ photo: newPhoto, homeMedia: db.homeMedia });
  });

  app.patch('/api/admin/home-media/gallery/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const photo = db.homeMedia.galleryPhotos.find((p) => p.id === id);
    if (!photo) {
      res.status(404).json({ error: 'Gallery photo not found.' });
      return;
    }
    if (typeof body.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
      const savedUrl = saveUploadedPhoto(body.imageDataUrl.trim(), 'gallery');
      if (!savedUrl) {
        res.status(400).json({ error: 'Please upload a valid JPG, PNG, WebP, or GIF photo.' });
        return;
      }
      photo.imageUrl = savedUrl;
    }
    photo.visibleToVisitors = true;
    if (typeof body.title === 'string' && body.title.trim()) {
      photo.title = body.title.trim();
    }
    if (typeof body.caption === 'string') {
      photo.caption = body.caption.trim();
    }
    photo.editedAt = new Date().toISOString();
    db.homeMedia.galleryEnabledForVisitors = true;
    recordActivity(
      db,
      (req as AuthenticatedRequest).currentUser,
      'Campus Gallery Photo Updated',
      `Edited gallery photo "${photo.title}"`
    );
    saveDb(db);
    res.json({ photo, homeMedia: db.homeMedia });
  });

  app.delete('/api/admin/home-media/gallery/:id', requireAdmin, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.homeMedia.galleryPhotos.findIndex((p) => p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Gallery photo not found.' });
      return;
    }
    const [removed] = db.homeMedia.galleryPhotos.splice(idx, 1);
    recordActivity(db, req.currentUser, 'Campus Gallery Photo Deleted', `Removed "${removed.title}"`);
    saveDb(db);
    res.json({ ok: true, homeMedia: db.homeMedia });
  });

  // Homepage Term Tuition Overview Management (Admin)
  app.get('/api/admin/tuition-overview', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({ tuitionOverview: db.tuitionOverview });
  });

  app.post('/api/admin/tuition-overview', requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const label = String(body.label || '').trim();
    const amountRwf = Math.round(Number(body.amountRwf));
    const periodLabel = String(body.periodLabel || '').trim() || '/ term';
    const note = String(body.note || '').trim();

    if (!label) {
      res.status(400).json({ error: 'Program or class level label is required.' });
      return;
    }
    if (Number.isNaN(amountRwf) || amountRwf < 0) {
      res.status(400).json({ error: 'Please enter a valid tuition amount in RWF.' });
      return;
    }

    const db = getDb();
    const item: TuitionOverviewItem = {
      id: `tui-${crypto.randomUUID().slice(0, 8)}`,
      label,
      amountRwf,
      periodLabel,
      note: note || undefined,
    };
    db.tuitionOverview.push(item);
    saveDb(db);
    res.status(201).json({ item, tuitionOverview: db.tuitionOverview });
  });

  app.patch('/api/admin/tuition-overview/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const item = db.tuitionOverview.find((t) => t.id === id);
    if (!item) {
      res.status(404).json({ error: 'Tuition overview item not found.' });
      return;
    }

    if (typeof body.label === 'string' && body.label.trim()) {
      item.label = body.label.trim();
    }
    if (body.amountRwf !== undefined) {
      const amount = Math.round(Number(body.amountRwf));
      if (Number.isNaN(amount) || amount < 0) {
        res.status(400).json({ error: 'Please enter a valid tuition amount in RWF.' });
        return;
      }
      item.amountRwf = amount;
    }
    if (typeof body.periodLabel === 'string' && body.periodLabel.trim()) {
      item.periodLabel = body.periodLabel.trim();
    }
    if (typeof body.note === 'string') {
      item.note = body.note.trim() || undefined;
    }

    saveDb(db);
    res.json({ item, tuitionOverview: db.tuitionOverview });
  });

  app.delete('/api/admin/tuition-overview/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const db = getDb();
    const idx = db.tuitionOverview.findIndex((t) => t.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Tuition overview item not found.' });
      return;
    }
    db.tuitionOverview.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true, tuitionOverview: db.tuitionOverview });
  });

  // School Classes Management (Admin & Approved Director of Studies)
  app.get('/api/admin/classes', requireAdminOrDOS, (_req, res) => {
    const db = getDb();
    if (!Array.isArray(db.classes)) {
      db.classes = createDefaultClasses();
      saveDb(db);
    }
    res.json({ classes: db.classes });
  });

  app.post('/api/admin/classes', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const baseNameInput = String(body.name || '').trim();
    const rawLevel = String(body.level || '').trim();
    const db = getDb();
    if (!Array.isArray(db.classes)) {
      db.classes = createDefaultClasses();
    }
    if (!Array.isArray(db.combinations) || db.combinations.length === 0) {
      db.combinations = createDefaultCombinations();
    }
    const level: SchoolLevel = rawLevel || inferLevelFromClass(baseNameInput);
    const matchedComb = db.combinations.find(
      (c) => c.name.toLowerCase() === level.toLowerCase() || c.code.toLowerCase() === level.toLowerCase()
    );
    const isCombinationLevel = level !== 'Nursery' && level !== 'Primary';
    const explicitStream = String(body.stream || '').trim();
    const combination = isCombinationLevel
      ? String(body.combination || matchedComb?.name || level).trim()
      : String(body.combination || '').trim() || undefined;
    const defaultTermFee = Math.max(
      0,
      Math.round(
        Number(body.defaultTermFee) ||
          matchedComb?.defaultTermFee ||
          (level === 'Nursery' ? 35000 : level === 'Primary' ? 45000 : 85000)
      )
    );
    const rawSubjects = Array.isArray(body.subjects)
      ? body.subjects.map((s) => String(s).trim()).filter(Boolean)
      : typeof body.subjects === 'string'
        ? body.subjects
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    const subjects =
      rawSubjects.length > 0 ? rawSubjects : getSubjectsForLevel(level, db.combinations);
    const classTeacher = String(body.classTeacher || '').trim() || undefined;
    const room = String(body.room || '').trim() || undefined;

    if (!baseNameInput) {
      res.status(400).json({ error: 'Class name is required.' });
      return;
    }

    // Parse optional single subClass and/or batch subClasses (e.g. "A, B, C" or ["A", "B"])
    const rawSubInputs: string[] = [];
    if (Array.isArray(body.subClasses)) {
      for (const entry of body.subClasses) {
        const cleaned = String(entry || '').trim();
        if (cleaned) rawSubInputs.push(cleaned);
      }
    } else if (typeof body.subClasses === 'string' && body.subClasses.trim()) {
      for (const entry of body.subClasses.split(',')) {
        const cleaned = entry.trim();
        if (cleaned) rawSubInputs.push(cleaned);
      }
    }
    if (typeof body.subClass === 'string' && body.subClass.trim()) {
      for (const entry of body.subClass.split(',')) {
        const cleaned = entry.trim();
        if (cleaned) rawSubInputs.push(cleaned);
      }
    }

    const uniqueSubClasses: string[] = [];
    const seenSubs = new Set<string>();
    for (const sub of rawSubInputs) {
      const key = sub.toLowerCase();
      if (!seenSubs.has(key)) {
        seenSubs.add(key);
        uniqueSubClasses.push(sub);
      }
    }

    const nowIso = new Date().toISOString();
    const createdClasses: SchoolClass[] = [];

    if (uniqueSubClasses.length > 0) {
      const explicitBase = String(body.baseClass || '').trim() || baseNameInput;
      for (const sub of uniqueSubClasses) {
        const fullName = explicitBase.toLowerCase().endsWith(` ${sub.toLowerCase()}`)
          ? explicitBase
          : `${explicitBase} ${sub}`;
        if (db.classes.some((c) => c.name.toLowerCase() === fullName.toLowerCase())) {
          res.status(409).json({ error: `A class named "${fullName}" already exists.` });
          return;
        }
        if (createdClasses.some((c) => c.name.toLowerCase() === fullName.toLowerCase())) {
          continue;
        }
        createdClasses.push({
          id: `cls-${crypto.randomUUID().slice(0, 8)}`,
          name: fullName,
          baseClass: explicitBase,
          subClass: sub,
          level,
          stream:
            uniqueSubClasses.length === 1 && explicitStream
              ? explicitStream
              : sub || matchedComb?.stream || (isCombinationLevel ? 'Stream 2' : 'A'),
          combination,
          defaultTermFee,
          subjects: [...subjects],
          classTeacher,
          room,
          createdAt: nowIso,
        });
      }
    } else {
      if (db.classes.some((c) => c.name.toLowerCase() === baseNameInput.toLowerCase())) {
        res.status(409).json({ error: `A class named "${baseNameInput}" already exists.` });
        return;
      }
      const explicitBase = String(body.baseClass || '').trim() || undefined;
      createdClasses.push({
        id: `cls-${crypto.randomUUID().slice(0, 8)}`,
        name: baseNameInput,
        baseClass: explicitBase,
        level,
        stream: explicitStream || matchedComb?.stream || (isCombinationLevel ? 'Stream 2' : 'A'),
        combination,
        defaultTermFee,
        subjects: [...subjects],
        classTeacher,
        room,
        createdAt: nowIso,
      });
    }

    db.classes.push(...createdClasses);
    recordActivity(
      db,
      req.currentUser,
      'Class Created',
      `Created ${createdClasses.map((c) => c.name).join(', ')}`
    );
    saveDb(db);
    res.status(201).json({
      schoolClass: createdClasses[0],
      createdClasses,
      classes: db.classes,
    });
  });

  app.patch('/api/admin/classes/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const schoolClass = (db.classes || []).find((c) => c.id === id);
    if (!schoolClass) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }

    const oldName = schoolClass.name;
    const oldSubClass = schoolClass.subClass;
    const incomingSub =
      typeof body.subClass === 'string' ? body.subClass.trim() : schoolClass.subClass || '';
    const incomingBase =
      typeof body.baseClass === 'string' ? body.baseClass.trim() : schoolClass.baseClass || '';

    let nextName = typeof body.name === 'string' ? body.name.trim() : oldName;
    if (!nextName && incomingBase) {
      nextName = incomingSub ? `${incomingBase} ${incomingSub}` : incomingBase;
    }
    if (!nextName) {
      res.status(400).json({ error: 'Class name cannot be empty.' });
      return;
    }
    if (
      nextName.toLowerCase() !== oldName.toLowerCase() &&
      db.classes.some((c) => c.id !== id && c.name.toLowerCase() === nextName.toLowerCase())
    ) {
      res.status(409).json({ error: `Another class named "${nextName}" already exists.` });
      return;
    }

    if (typeof body.level === 'string' && body.level.trim()) {
      schoolClass.level = body.level.trim();
    }
    if (typeof body.baseClass === 'string') {
      schoolClass.baseClass = incomingBase || undefined;
    }
    if (typeof body.subClass === 'string') {
      schoolClass.subClass = incomingSub || undefined;
    }
    if (typeof body.stream === 'string' && body.stream.trim()) {
      schoolClass.stream = body.stream.trim();
    } else if (typeof body.subClass === 'string' && incomingSub && incomingSub !== oldSubClass) {
      schoolClass.stream = incomingSub;
    }
    const isCombinationLevel = schoolClass.level !== 'Nursery' && schoolClass.level !== 'Primary';
    if (typeof body.combination === 'string') {
      schoolClass.combination = body.combination.trim() || (isCombinationLevel ? schoolClass.level : undefined);
    } else if (isCombinationLevel) {
      schoolClass.combination = schoolClass.level;
    } else {
      schoolClass.combination = undefined;
    }
    if (body.defaultTermFee !== undefined) {
      const fee = Math.round(Number(body.defaultTermFee));
      if (!Number.isNaN(fee) && fee >= 0) {
        schoolClass.defaultTermFee = fee;
      }
    }
    if (Array.isArray(body.subjects)) {
      const cleaned = body.subjects.map((s) => String(s).trim()).filter(Boolean);
      if (cleaned.length > 0) schoolClass.subjects = cleaned;
    } else if (typeof body.subjects === 'string') {
      const cleaned = body.subjects
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (cleaned.length > 0) schoolClass.subjects = cleaned;
    }
    if (typeof body.classTeacher === 'string') {
      schoolClass.classTeacher = body.classTeacher.trim() || undefined;
    }
    if (typeof body.room === 'string') {
      schoolClass.room = body.room.trim() || undefined;
    }

    schoolClass.name = nextName;

    // Cascade rename, stream & level updates to students, attendance, and admissions
    for (const s of db.students) {
      if (s.className === oldName) {
        s.className = nextName;
        s.level = schoolClass.level;
        if (schoolClass.subClass) {
          s.stream = schoolClass.subClass;
        }
        s.combination = isCombinationLevel ? schoolClass.combination || schoolClass.level : undefined;
      }
    }
    if (oldName !== nextName) {
      for (const att of db.attendance) {
        if (att.className === oldName) {
          att.className = nextName;
        }
      }
      for (const adm of db.admissions) {
        if (adm.applyingClass === oldName) {
          adm.applyingClass = nextName;
        }
      }
      for (const delib of db.classDeliberationDeductions || []) {
        if (delib.className === oldName) {
          delib.className = nextName;
        }
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Class Updated',
      oldName !== nextName ? `Renamed "${oldName}" to "${nextName}"` : `Updated class "${nextName}"`
    );
    saveDb(db);
    res.json({ schoolClass, classes: db.classes });
  });

  app.delete('/api/admin/classes/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = (req.body || {}) as Record<string, unknown>;
    const moveToClassName = String(body.moveToClassName || req.query.moveTo || '').trim();
    const db = getDb();

    if (!Array.isArray(db.classes) || db.classes.length <= 1) {
      res.status(400).json({ error: 'At least one class must remain in the school.' });
      return;
    }

    const idx = db.classes.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Class not found.' });
      return;
    }

    const targetClass = db.classes[idx];
    const enrolledStudents = db.students.filter((s) => s.className === targetClass.name);

    if (enrolledStudents.length > 0) {
      if (!moveToClassName) {
        res.status(400).json({
          error: `Class "${targetClass.name}" has ${enrolledStudents.length} enrolled student(s). Choose a destination class to move them to before deleting.`,
        });
        return;
      }
      const destClass = db.classes.find(
        (c) => c.id !== id && c.name.toLowerCase() === moveToClassName.toLowerCase()
      );
      if (!destClass) {
        res.status(400).json({ error: 'Selected destination class was not found.' });
        return;
      }
      const destIsCombination = destClass.level !== 'Nursery' && destClass.level !== 'Primary';
      for (const s of enrolledStudents) {
        s.className = destClass.name;
        s.level = destClass.level;
        s.combination = destIsCombination ? destClass.combination || destClass.level : undefined;
      }
      for (const att of db.attendance) {
        if (att.className === targetClass.name) {
          att.className = destClass.name;
        }
      }
      for (const adm of db.admissions) {
        if (adm.applyingClass === targetClass.name) {
          adm.applyingClass = destClass.name;
        }
      }
    }

    db.classes.splice(idx, 1);
    db.classDeliberationDeductions = (db.classDeliberationDeductions || []).filter(
      (d) => d.className !== targetClass.name
    );
    recordActivity(db, req.currentUser, 'Class Deleted', `Deleted class "${targetClass.name}"`);
    saveDb(db);
    res.json({ ok: true, classes: db.classes });
  });

  // Academic Combinations Management (Admin & Director of Studies)
  app.get('/api/admin/combinations', requireAdminOrDOS, (_req, res) => {
    const db = getDb();
    if (!Array.isArray(db.combinations) || db.combinations.length === 0) {
      db.combinations = createDefaultCombinations();
      saveDb(db);
    }
    res.json({ combinations: db.combinations });
  });

  app.post('/api/admin/combinations', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const rawCode = String(body.code || '').trim();
    const stream = String(body.stream || '').trim() || 'Stream 1';
    const description = String(body.description || '').trim();
    const defaultTermFee = Math.max(0, Math.round(Number(body.defaultTermFee) || 85000));
    const autoCreateClasses = body.autoCreateClasses !== false;

    const rawSubjects = Array.isArray(body.subjects)
      ? body.subjects.map((s) => String(s).trim()).filter(Boolean)
      : typeof body.subjects === 'string'
        ? body.subjects
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];

    if (!name) {
      res.status(400).json({ error: 'Combination name is required.' });
      return;
    }
    if (name.toLowerCase() === 'nursery' || name.toLowerCase() === 'primary') {
      res.status(400).json({ error: 'Please enter an Upper Secondary combination name.' });
      return;
    }

    const code =
      rawCode ||
      name
        .split(/[\s,&/]+/)
        .filter(Boolean)
        .map((w) => w[0]?.toUpperCase() || '')
        .join('')
        .slice(0, 6) ||
      name.slice(0, 4).toUpperCase();

    const subjects =
      rawSubjects.length > 0
        ? rawSubjects
        : [name, 'General Studies & Communication', 'Entrepreneurship'];

    const db = getDb();
    if (!Array.isArray(db.combinations)) {
      db.combinations = createDefaultCombinations();
    }
    if (
      db.combinations.some(
        (c) =>
          c.name.toLowerCase() === name.toLowerCase() ||
          c.code.toLowerCase() === code.toLowerCase()
      )
    ) {
      res.status(409).json({
        error: `A combination named "${name}" or with code "${code}" already exists.`,
      });
      return;
    }

    const nowIso = new Date().toISOString();
    const newCombination: SchoolCombination = {
      id: `comb-${crypto.randomUUID().slice(0, 8)}`,
      name,
      code,
      stream,
      description: description || undefined,
      defaultTermFee,
      subjects,
      createdAt: nowIso,
    };
    db.combinations.push(newCombination);

    const createdClasses: SchoolClass[] = [];
    if (autoCreateClasses) {
      for (const gradeLevel of ['S4', 'S5', 'S6']) {
        const clsName = `${gradeLevel} (${code})`;
        if (!db.classes.some((c) => c.name.toLowerCase() === clsName.toLowerCase())) {
          const newCls: SchoolClass = {
            id: `cls-${crypto.randomUUID().slice(0, 8)}`,
            name: clsName,
            level: name,
            stream,
            combination: name,
            defaultTermFee,
            subjects: [...subjects],
            createdAt: nowIso,
          };
          db.classes.push(newCls);
          createdClasses.push(newCls);
        }
      }
    }

    recordActivity(
      db,
      req.currentUser,
      'Combination Created',
      `Added combination "${newCombination.name}" (${newCombination.code})`
    );
    saveDb(db);
    res.status(201).json({
      combination: newCombination,
      combinations: db.combinations,
      createdClasses,
      classes: db.classes,
    });
  });

  app.patch('/api/admin/combinations/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const comb = (db.combinations || []).find((c) => c.id === id);
    if (!comb) {
      res.status(404).json({ error: 'Combination not found.' });
      return;
    }

    const oldName = comb.name;
    const nextName = typeof body.name === 'string' ? body.name.trim() : oldName;
    const nextCode = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : comb.code;
    if (!nextName) {
      res.status(400).json({ error: 'Combination name cannot be empty.' });
      return;
    }
    if (
      db.combinations.some(
        (c) =>
          c.id !== id &&
          (c.name.toLowerCase() === nextName.toLowerCase() ||
            c.code.toLowerCase() === nextCode.toLowerCase())
      )
    ) {
      res.status(409).json({
        error: `Another combination named "${nextName}" or code "${nextCode}" already exists.`,
      });
      return;
    }

    comb.name = nextName;
    comb.code = nextCode;
    if (typeof body.stream === 'string' && body.stream.trim()) {
      comb.stream = body.stream.trim();
    }
    if (typeof body.description === 'string') {
      comb.description = body.description.trim() || undefined;
    }
    if (body.defaultTermFee !== undefined) {
      const fee = Math.round(Number(body.defaultTermFee));
      if (!Number.isNaN(fee) && fee >= 0) comb.defaultTermFee = fee;
    }
    if (Array.isArray(body.subjects)) {
      const cleaned = body.subjects.map((s) => String(s).trim()).filter(Boolean);
      if (cleaned.length > 0) comb.subjects = cleaned;
    } else if (typeof body.subjects === 'string') {
      const cleaned = body.subjects
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (cleaned.length > 0) comb.subjects = cleaned;
    }

    // Cascade name update to linked classes & students
    if (oldName !== nextName) {
      for (const cls of db.classes) {
        if (cls.level === oldName || cls.combination === oldName) {
          cls.level = nextName;
          cls.combination = nextName;
        }
      }
      for (const st of db.students) {
        if (st.level === oldName || st.combination === oldName) {
          st.level = nextName;
          st.combination = nextName;
        }
      }
    }

    recordActivity(db, req.currentUser, 'Combination Updated', `Updated "${comb.name}" (${comb.code})`);
    saveDb(db);
    res.json({ combination: comb, combinations: db.combinations, classes: db.classes });
  });

  app.delete('/api/admin/combinations/:id', requireAdminOrDOS, (req: AuthenticatedRequest, res) => {
    const id = req.params.id;
    const db = getDb();
    if (!Array.isArray(db.combinations) || db.combinations.length <= 1) {
      res.status(400).json({ error: 'At least one academic combination must remain in the school.' });
      return;
    }
    const idx = db.combinations.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Combination not found.' });
      return;
    }
    const target = db.combinations[idx];
    const linkedClasses = db.classes.filter(
      (c) => c.level === target.name || c.combination === target.name
    );
    if (linkedClasses.length > 0) {
      res.status(400).json({
        error: `Cannot delete "${target.name}" while ${linkedClasses.length} class(es) still use it (${linkedClasses.map((c) => c.name).join(', ')}). Delete or reassign those classes first.`,
      });
      return;
    }
    db.combinations.splice(idx, 1);
    recordActivity(db, req.currentUser, 'Combination Deleted', `Deleted "${target.name}"`);
    saveDb(db);
    res.json({ ok: true, combinations: db.combinations });
  });

  // School Contacts Management (Admin)
  app.get('/api/admin/contacts', requireAdmin, (_req, res) => {
    const db = getDb();
    res.json({ contacts: db.contacts });
  });

  app.put('/api/admin/contacts', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    if (!db.contacts) {
      db.contacts = createDefaultContacts();
    }

    const primaryEmail =
      typeof body.primaryEmail === 'string' ? body.primaryEmail.trim() : db.contacts.primaryEmail;
    if (primaryEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(primaryEmail)) {
      res.status(400).json({ error: 'Please provide a valid primary contact email address.' });
      return;
    }

    if (typeof body.campusTitle === 'string') {
      db.contacts.campusTitle = body.campusTitle.trim() || 'Groupe Scolaire Karuganda';
    }
    if (typeof body.campusAddress === 'string') {
      db.contacts.campusAddress = body.campusAddress.trim();
    }
    if (typeof body.officeHoursWeekday === 'string') {
      db.contacts.officeHoursWeekday = body.officeHoursWeekday.trim();
    }
    if (typeof body.officeHoursWeekend === 'string') {
      db.contacts.officeHoursWeekend = body.officeHoursWeekend.trim();
    }
    if (typeof body.primaryPhone === 'string') {
      db.contacts.primaryPhone = body.primaryPhone.trim();
    }
    if (typeof body.primaryEmail === 'string') {
      db.contacts.primaryEmail = primaryEmail;
    }

    recordActivity(db, req.currentUser, 'School Contacts Updated', 'Updated main school contact information');
    saveDb(db);
    res.json({ contacts: db.contacts });
  });

  app.post('/api/admin/contacts/directory', requireAdmin, (req, res) => {
    const body = req.body as Record<string, unknown>;
    const officeName = String(body.officeName || '').trim();
    const contactPerson = String(body.contactPerson || '').trim();
    const phone = String(body.phone || '').trim();
    const email = String(body.email || '').trim();
    const hours = String(body.hours || '').trim();
    const location = String(body.location || '').trim();

    if (!officeName) {
      res.status(400).json({ error: 'Office or contact title is required.' });
      return;
    }
    if (!phone && !email) {
      res.status(400).json({ error: 'Please provide at least a phone number or an email address.' });
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'Please enter a valid contact email address.' });
      return;
    }

    const db = getDb();
    if (!db.contacts) {
      db.contacts = createDefaultContacts();
    }
    const entry: SchoolContactEntry = {
      id: `cnt-${crypto.randomUUID().slice(0, 8)}`,
      officeName,
      contactPerson: contactPerson || undefined,
      phone: phone || undefined,
      email: email || undefined,
      hours: hours || undefined,
      location: location || undefined,
    };
    db.contacts.additionalContacts.push(entry);
    saveDb(db);
    res.status(201).json({ contact: entry, contacts: db.contacts });
  });

  app.patch('/api/admin/contacts/directory/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const entry = db.contacts?.additionalContacts.find((c) => c.id === id);
    if (!entry) {
      res.status(404).json({ error: 'Contact entry not found.' });
      return;
    }

    if (typeof body.officeName === 'string' && body.officeName.trim()) {
      entry.officeName = body.officeName.trim();
    }
    if (typeof body.contactPerson === 'string') {
      entry.contactPerson = body.contactPerson.trim() || undefined;
    }
    if (typeof body.phone === 'string') {
      entry.phone = body.phone.trim() || undefined;
    }
    if (typeof body.email === 'string') {
      const nextEmail = body.email.trim();
      if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        res.status(400).json({ error: 'Please enter a valid contact email address.' });
        return;
      }
      entry.email = nextEmail || undefined;
    }
    if (typeof body.hours === 'string') {
      entry.hours = body.hours.trim() || undefined;
    }
    if (typeof body.location === 'string') {
      entry.location = body.location.trim() || undefined;
    }
    if (!entry.phone && !entry.email) {
      res.status(400).json({ error: 'Contact must keep at least a phone number or an email address.' });
      return;
    }

    saveDb(db);
    res.json({ contact: entry, contacts: db.contacts });
  });

  app.delete('/api/admin/contacts/directory/:id', requireAdmin, (req, res) => {
    const id = req.params.id;
    const db = getDb();
    if (!db.contacts) {
      res.status(404).json({ error: 'Contact entry not found.' });
      return;
    }
    const idx = db.contacts.additionalContacts.findIndex((c) => c.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Contact entry not found.' });
      return;
    }
    db.contacts.additionalContacts.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true, contacts: db.contacts });
  });

  // --- Live Visitor ↔ Admin Chat & Authenticated Friends / Group Chat Helpers ---
  const adminSockets = new Set<WebSocket>();
  const visitorSockets = new Map<string, Set<WebSocket>>();
  const userSockets = new Map<string, Set<WebSocket>>();
  const activeCalls = new Map<string, ActiveCallSession>();

  function sendWsJson(ws: WebSocket, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function getOnlineUserIds(): string[] {
    const now = Date.now();
    const online = new Set<string>();
    for (const [uid, sockets] of userSockets.entries()) {
      if (sockets.size > 0) online.add(uid);
    }
    for (const [uid, ts] of recentHttpUserActivity.entries()) {
      if (now - ts <= 90_000) {
        online.add(uid);
      } else {
        recentHttpUserActivity.delete(uid);
      }
    }
    return Array.from(online);
  }

  function broadcastToUser(userId: string, payload: unknown) {
    const set = userSockets.get(userId);
    if (!set) return;
    for (const sock of set) {
      sendWsJson(sock, payload);
    }
  }

  function broadcastPresenceToUsers() {
    const payload = {
      type: 'social:presence',
      onlineUserIds: getOnlineUserIds(),
    };
    for (const sockets of userSockets.values()) {
      for (const sock of sockets) {
        sendWsJson(sock, payload);
      }
    }
  }

  function areUsersFriends(db: ReturnType<typeof getDb>, userA: string, userB: string): boolean {
    return (db.friendRequests || []).some(
      (fr) =>
        fr.status === 'accepted' &&
        ((fr.fromUserId === userA && fr.toUserId === userB) ||
          (fr.fromUserId === userB && fr.toUserId === userA))
    );
  }

  function isUserAuthorizedInConversation(
    _db: ReturnType<typeof getDb>,
    conv: DirectConversation,
    userId: string
  ): boolean {
    return conv.participantIds.includes(userId);
  }

  function getActiveCallsForUser(db: ReturnType<typeof getDb>, userId: string): ActiveCallSession[] {
    const list: ActiveCallSession[] = [];
    for (const call of activeCalls.values()) {
      const conv = (db.directConversations || []).find((c) => c.id === call.conversationId);
      if (conv && isUserAuthorizedInConversation(db, conv, userId)) {
        list.push(call);
      }
    }
    return list;
  }

  function removeUserFromCall(
    conversationId: string,
    userId: string,
    userName: string,
    reason = 'left'
  ) {
    const call = activeCalls.get(conversationId);
    if (!call) return;
    const wasInCall = call.participantIds.includes(userId);
    if (!wasInCall) return;
    call.participantIds = call.participantIds.filter((id) => id !== userId);

    const db = getDb();
    const conv = (db.directConversations || []).find((c) => c.id === conversationId);
    const recipients = conv ? conv.participantIds : call.participantIds;

    const leftPayload = {
      type: 'call:participant_left',
      call,
      userId,
      userName,
    };
    for (const uid of recipients) {
      broadcastToUser(uid, leftPayload);
    }
    broadcastToUser(userId, leftPayload);

    const shouldEnd = !conv?.isGroup || call.participantIds.length === 0;
    if (shouldEnd) {
      activeCalls.delete(conversationId);
      const endedPayload = {
        type: 'call:ended',
        callId: call.id,
        conversationId,
        reason,
      };
      for (const uid of recipients) {
        broadcastToUser(uid, endedPayload);
      }
      broadcastToUser(userId, endedPayload);
    }
  }

  function ensureDirectConversation(
    db: ReturnType<typeof getDb>,
    userA: string,
    userB: string
  ): DirectConversation {
    if (!Array.isArray(db.directConversations)) {
      db.directConversations = [];
    }
    const pair: [string, string] = userA < userB ? [userA, userB] : [userB, userA];
    let existing = db.directConversations.find(
      (c) =>
        !c.isGroup &&
        c.participantIds.length === 2 &&
        ((c.participantIds[0] === pair[0] && c.participantIds[1] === pair[1]) ||
          (c.participantIds[0] === pair[1] && c.participantIds[1] === pair[0]))
    );
    if (!existing) {
      const now = new Date().toISOString();
      existing = {
        id: `dconv-${crypto.randomUUID().slice(0, 10)}`,
        participantIds: pair,
        messages: [],
        unreadCounts: { [pair[0]]: 0, [pair[1]]: 0 },
        createdAt: now,
        updatedAt: now,
      };
      db.directConversations.unshift(existing);
    }
    return existing;
  }

  function computeEmailKey(email: string): string {
    return crypto
      .createHash('sha256')
      .update(email.trim().toLowerCase())
      .digest('hex')
      .slice(0, 24);
  }

  function buildSocialOverview(userId: string) {
    const db = getDb();
    const onlineIds = new Set(getOnlineUserIds());
    const people: ChatDirectoryPerson[] = db.users
      .filter((u) => u.id !== userId)
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        role: u.role,
        staffRole: u.staffRole,
        photoUrl: u.photoUrl,
        subjectSpecialty: u.subjectSpecialty,
        preferredClass: u.preferredClass,
        emailKey: computeEmailKey(u.email),
        isOnline: onlineIds.has(u.id),
      }))
      .sort((a, b) => {
        if (a.isOnline !== b.isOnline) return a.isOnline ? -1 : 1;
        return a.fullName.localeCompare(b.fullName);
      });

    const friendRequests = (db.friendRequests || [])
      .filter((fr) => fr.fromUserId === userId || fr.toUserId === userId)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const conversations = (db.directConversations || [])
      .filter((c) => c.participantIds.includes(userId))
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const totalUnread = conversations.reduce(
      (sum, c) => sum + (c.unreadCounts?.[userId] || 0),
      0
    );
    const pendingIncomingCount = friendRequests.filter(
      (fr) => fr.toUserId === userId && fr.status === 'pending'
    ).length;

    return {
      people,
      friendRequests,
      conversations,
      activeCalls: getActiveCallsForUser(db, userId),
      totalUnread,
      pendingIncomingCount,
      onlineUserIds: Array.from(onlineIds),
    };
  }

  function appendDirectChatMessage(params: {
    conversationId: string;
    sender: UserProfile;
    text: string;
    clientMessageId?: string;
    forwardedFrom?: string;
  }):
    | { ok: true; conversation: DirectConversation; message: DirectChatMessage; created: boolean }
    | { ok: false; status: number; error: string } {
    const db = getDb();
    const conv = (db.directConversations || []).find((c) => c.id === params.conversationId);
    if (!conv) {
      return { ok: false, status: 404, error: 'Conversation not found.' };
    }
    if (!conv.participantIds.includes(params.sender.id)) {
      return { ok: false, status: 403, error: 'You are not a participant in this conversation.' };
    }
    if (!isUserAuthorizedInConversation(db, conv, params.sender.id)) {
      return {
        ok: false,
        status: 403,
        error: 'You can only send direct messages after confirming a friend request.',
      };
    }

    const cleanText = params.text.trim();
    if (!cleanText || cleanText.length > 2000) {
      return {
        ok: false,
        status: 400,
        error: 'Message text must be between 1 and 2000 characters.',
      };
    }

    const msgId =
      params.clientMessageId && /^[A-Za-z0-9_-]{6,64}$/.test(params.clientMessageId)
        ? params.clientMessageId
        : `dmsg-${crypto.randomUUID().slice(0, 12)}`;

    const existing = conv.messages.find((m) => m.id === msgId);
    if (existing) {
      return { ok: true, conversation: conv, message: existing, created: false };
    }

    const now = new Date().toISOString();
    const msg: DirectChatMessage = {
      id: msgId,
      conversationId: conv.id,
      senderUserId: params.sender.id,
      senderName: params.sender.fullName,
      senderRole: params.sender.role,
      text: cleanText,
      ...(params.forwardedFrom ? { forwardedFrom: params.forwardedFrom } : {}),
      createdAt: now,
    };
    conv.messages.push(msg);
    if (!conv.unreadCounts) conv.unreadCounts = {};
    conv.unreadCounts[params.sender.id] = 0;
    for (const pid of conv.participantIds) {
      if (pid !== params.sender.id) {
        conv.unreadCounts[pid] = (conv.unreadCounts[pid] || 0) + 1;
      }
    }
    conv.updatedAt = now;
    saveDb(db);
    return { ok: true, conversation: conv, message: msg, created: true };
  }

  function getSortedAdminThreads(): { threads: ChatThread[]; totalUnread: number } {
    const db = getDb();
    const list = (db.chatThreads || [])
      .slice()
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(toPublicChatThread);
    const totalUnread = list.reduce((acc, item) => acc + (item.unreadByAdmin || 0), 0);
    return { threads: list, totalUnread };
  }

  function broadcastToAdmins(payload: unknown) {
    for (const sock of adminSockets) {
      sendWsJson(sock, payload);
    }
  }

  function broadcastToVisitor(visitorToken: string, payload: unknown) {
    const set = visitorSockets.get(visitorToken);
    if (!set) return;
    for (const sock of set) {
      sendWsJson(sock, payload);
    }
  }

  function broadcastThreadUpdate(
    type: 'chat:message' | 'chat:thread_updated',
    thread: StoredChatThread,
    message?: ChatMessage
  ) {
    const publicThread = toPublicChatThread(thread);
    const payload = {
      type,
      thread: publicThread,
      ...(message ? { message } : {}),
    };
    broadcastToAdmins(payload);
    broadcastToVisitor(thread.visitorToken, payload);
  }

  function normalizeVisitorPhone(raw: unknown): string | null {
    const str = String(raw || '').trim();
    if (!str || str.includes('@')) return null;
    if (!/^[+\d\s().-]+$/.test(str)) return null;
    const digits = str.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return null;
    if (str.startsWith('+')) {
      return `+${digits}`;
    }
    if (/^07\d{8}$/.test(digits)) {
      return `+250${digits.slice(1)}`;
    }
    if (/^2507\d{8}$/.test(digits)) {
      return `+${digits}`;
    }
    if (/^7\d{8}$/.test(digits)) {
      return `+250${digits}`;
    }
    if (digits.startsWith('00') && digits.length >= 10) {
      return `+${digits.slice(2)}`;
    }
    return `+${digits}`;
  }

  async function dispatchVisitorSmsReply(params: {
    phone: string;
    text: string;
    visitorName: string;
    adminName: string;
    threadId: string;
    messageId: string;
  }): Promise<ChatSmsDelivery> {
    const sentAt = new Date().toISOString();
    const smsBody = `GS Karuganda (${params.adminName}): ${params.text}`.slice(0, 1000);

    const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
    const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
    const twilioFrom = (process.env.TWILIO_FROM_NUMBER || '').trim();
    if (twilioSid && twilioToken && twilioFrom) {
      try {
        const auth = Buffer.from(`${twilioSid}:${twilioToken}`, 'utf-8').toString('base64');
        const form = new URLSearchParams({
          To: params.phone,
          From: twilioFrom,
          Body: smsBody,
        });
        const resp = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(twilioSid)}/Messages.json`,
          {
            method: 'POST',
            headers: {
              Authorization: `Basic ${auth}`,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
            signal: AbortSignal.timeout(8000),
          }
        );
        if (resp.ok) {
          return {
            phone: params.phone,
            status: 'sent',
            provider: 'twilio',
            detail: `SMS delivered to ${params.phone}`,
            sentAt,
          };
        }
        const errPayload = await resp.text().catch(() => '');
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'twilio',
          detail: errPayload.slice(0, 220) || `Twilio returned HTTP ${resp.status}`,
          sentAt,
        };
      } catch (err) {
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'twilio',
          detail: err instanceof Error ? err.message : 'Twilio request failed.',
          sentAt,
        };
      }
    }

    const atApiKey = (process.env.AFRICASTALKING_API_KEY || '').trim();
    const atUsername = (process.env.AFRICASTALKING_USERNAME || '').trim();
    const atSenderId = (process.env.AFRICASTALKING_SENDER_ID || '').trim();
    const atSandbox = String(process.env.AFRICASTALKING_SANDBOX || '').toLowerCase() === 'true';
    if (atApiKey && atUsername) {
      try {
        const endpoint = atSandbox
          ? 'https://api.sandbox.africastalking.com/version1/messaging'
          : 'https://api.africastalking.com/version1/messaging';
        const form = new URLSearchParams({
          username: atUsername,
          to: params.phone,
          message: smsBody,
        });
        if (atSenderId) {
          form.set('from', atSenderId);
        }
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            apiKey: atApiKey,
          },
          body: form.toString(),
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          return {
            phone: params.phone,
            status: 'sent',
            provider: 'africastalking',
            detail: `SMS delivered to ${params.phone}`,
            sentAt,
          };
        }
        const errPayload = await resp.text().catch(() => '');
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'africastalking',
          detail: errPayload.slice(0, 220) || `Africa's Talking returned HTTP ${resp.status}`,
          sentAt,
        };
      } catch (err) {
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'africastalking',
          detail: err instanceof Error ? err.message : "Africa's Talking request failed.",
          sentAt,
        };
      }
    }

    const webhookUrl = (process.env.SMS_WEBHOOK_URL || '').trim();
    const webhookToken = (process.env.SMS_WEBHOOK_TOKEN || '').trim();
    if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
      try {
        const resp = await fetch(webhookUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(webhookToken ? { Authorization: `Bearer ${webhookToken}` } : {}),
          },
          body: JSON.stringify({
            to: params.phone,
            message: smsBody,
            schoolName: 'GS Karuganda',
            visitorName: params.visitorName,
            adminName: params.adminName,
            threadId: params.threadId,
            messageId: params.messageId,
            sentAt,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          return {
            phone: params.phone,
            status: 'sent',
            provider: 'webhook',
            detail: `Dispatched to ${params.phone}`,
            sentAt,
          };
        }
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'webhook',
          detail: `SMS webhook returned HTTP ${resp.status}`,
          sentAt,
        };
      } catch (err) {
        return {
          phone: params.phone,
          status: 'failed',
          provider: 'webhook',
          detail: err instanceof Error ? err.message : 'SMS webhook request failed.',
          sentAt,
        };
      }
    }

    return {
      phone: params.phone,
      status: 'queued',
      provider: 'gateway_unconfigured',
      detail: `Ready for phone ${params.phone} (connect AFRICASTALKING, TWILIO, or SMS_WEBHOOK_URL for automatic carrier SMS)`,
      sentAt,
    };
  }

  async function deliverAdminReplyToVisitorPhone(
    threadId: string,
    messageId: string
  ): Promise<{ thread: StoredChatThread; message: ChatMessage; smsDelivery: ChatSmsDelivery } | null> {
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.id === threadId);
    if (!thread) return null;
    const msg = thread.messages.find((m) => m.id === messageId);
    if (!msg || msg.senderRole !== 'admin') return null;
    const recipientPhone = normalizeVisitorPhone(thread.visitorPhone || thread.visitorContact || '');
    if (!recipientPhone) return null;

    const smsDelivery = await dispatchVisitorSmsReply({
      phone: recipientPhone,
      text: msg.text,
      visitorName: thread.visitorName,
      adminName: msg.senderName,
      threadId: thread.id,
      messageId: msg.id,
    });

    const latestDb = getDb();
    const latestThread = (latestDb.chatThreads || []).find((t) => t.id === threadId);
    const latestMsg = latestThread?.messages.find((m) => m.id === messageId);
    if (!latestThread || !latestMsg) return null;

    latestMsg.smsDelivery = smsDelivery;
    saveDb(latestDb);
    broadcastThreadUpdate('chat:thread_updated', latestThread);
    return { thread: latestThread, message: latestMsg, smsDelivery };
  }

  function appendVisitorChatMessage(params: {
    visitorToken: string;
    visitorName: string;
    visitorPhone?: string;
    visitorContact?: string;
    text: string;
    clientMessageId?: string;
    forwardedFrom?: string;
  }): { thread: StoredChatThread; message: ChatMessage; created: boolean } {
    const db = getDb();
    if (!Array.isArray(db.chatThreads)) {
      db.chatThreads = [];
    }
    const cleanText = params.text.trim();
    const cleanName = params.visitorName.trim() || 'Campus Visitor';
    const normalizedPhone = normalizeVisitorPhone(params.visitorPhone || params.visitorContact || '');
    const cleanContact = normalizedPhone || params.visitorContact?.trim() || undefined;
    const now = new Date().toISOString();

    let thread = db.chatThreads.find((t) => t.visitorToken === params.visitorToken);
    if (!thread) {
      thread = {
        id: `chat-${crypto.randomUUID().slice(0, 10)}`,
        visitorToken: params.visitorToken,
        visitorName: cleanName,
        ...(normalizedPhone ? { visitorPhone: normalizedPhone } : {}),
        visitorContact: cleanContact,
        status: 'open',
        unreadByAdmin: 0,
        unreadByVisitor: 0,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      db.chatThreads.unshift(thread);
    } else {
      if (params.visitorName.trim()) {
        thread.visitorName = cleanName;
      }
      if (normalizedPhone) {
        thread.visitorPhone = normalizedPhone;
        thread.visitorContact = normalizedPhone;
      } else if (cleanContact) {
        thread.visitorContact = cleanContact;
      }
      thread.status = 'open';
    }

    const msgId =
      params.clientMessageId && /^[A-Za-z0-9_-]{6,64}$/.test(params.clientMessageId)
        ? params.clientMessageId
        : `msg-${crypto.randomUUID().slice(0, 12)}`;

    const existing = thread.messages.find((m) => m.id === msgId);
    if (existing) {
      return { thread, message: existing, created: false };
    }

    const msg: ChatMessage = {
      id: msgId,
      threadId: thread.id,
      senderRole: 'visitor',
      senderName: thread.visitorName,
      text: cleanText,
      ...(params.forwardedFrom ? { forwardedFrom: params.forwardedFrom } : {}),
      createdAt: now,
    };
    thread.messages.push(msg);
    thread.unreadByAdmin = (thread.unreadByAdmin || 0) + 1;
    thread.unreadByVisitor = 0;
    thread.updatedAt = now;
    saveDb(db);
    return { thread, message: msg, created: true };
  }

  function appendAdminChatMessage(params: {
    threadId: string;
    adminName: string;
    text: string;
    clientMessageId?: string;
    forwardedFrom?: string;
  }): { thread: StoredChatThread; message: ChatMessage; created: boolean } | null {
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.id === params.threadId);
    if (!thread) return null;

    const msgId =
      params.clientMessageId && /^[A-Za-z0-9_-]{6,64}$/.test(params.clientMessageId)
        ? params.clientMessageId
        : `msg-${crypto.randomUUID().slice(0, 12)}`;

    const existing = thread.messages.find((m) => m.id === msgId);
    if (existing) {
      return { thread, message: existing, created: false };
    }

    const now = new Date().toISOString();
    const msg: ChatMessage = {
      id: msgId,
      threadId: thread.id,
      senderRole: 'admin',
      senderName: params.adminName || 'GS Karuganda Admin',
      text: params.text.trim(),
      ...(params.forwardedFrom ? { forwardedFrom: params.forwardedFrom } : {}),
      createdAt: now,
    };
    thread.messages.push(msg);
    thread.status = 'open';
    thread.unreadByAdmin = 0;
    thread.unreadByVisitor = (thread.unreadByVisitor || 0) + 1;
    thread.updatedAt = now;
    saveDb(db);
    return { thread, message: msg, created: true };
  }

  // --- Consolidated Admin Bootstrap Route (reduces 18 parallel polling requests to 1) ---
  app.get('/api/admin/bootstrap', requireAdmin, (req: AuthenticatedRequest, res) => {
    const db = getDb();
    let migrated = false;
    if (!db.classes || db.classes.length === 0) {
      db.classes = createDefaultClasses();
      migrated = true;
    }
    if (!db.combinations || db.combinations.length === 0) {
      db.combinations = createDefaultCombinations();
      migrated = true;
    }
    if (migrated) saveDb(db);

    const activeStudents = db.students.filter((s) => s.status === 'Active');
    const pendingAdmissions = db.admissions.filter((a) => a.status === 'Pending');
    const dates = [...new Set(db.attendance.map((a) => a.date))].sort();
    const latestDate = dates[dates.length - 1] || new Date().toISOString().slice(0, 10);
    const latestAttendance = db.attendance.filter((a) => a.date === latestDate);
    const presentCount = latestAttendance.filter(
      (a) => a.status === 'Present' || a.status === 'Late'
    ).length;
    const attendanceRate =
      latestAttendance.length > 0 ? Math.round((presentCount / latestAttendance.length) * 100) : 100;
    const totalFeesExpected = activeStudents.reduce((acc, s) => acc + s.termFeeTotal, 0);
    const totalFeesCollected = activeStudents.reduce((acc, s) => acc + s.termFeePaid, 0);
    const feeCollectionRate =
      totalFeesExpected > 0 ? Math.round((totalFeesCollected / totalFeesExpected) * 100) : 100;
    const classBreakdownMap = new Map<string, number>();
    for (const s of activeStudents) {
      classBreakdownMap.set(s.className, (classBreakdownMap.get(s.className) || 0) + 1);
    }
    const classBreakdown = [...classBreakdownMap.entries()]
      .map(([className, count]) => ({ className, count }))
      .sort((a, b) => a.className.localeCompare(b.className));

    const parents = db.users
      .filter((u) => u.role === 'parent')
      .map((u) => {
        const profile = toPublicUser(u);
        const linkedStudents = db.students.filter((s) => profile.linkedStudentIds.includes(s.id));
        return { ...profile, linkedStudents };
      });

    const statusOrder: Record<string, number> = { Pending: 0, Approved: 1, Declined: 2 };
    const teachers = db.users
      .filter((u) => u.role === 'teacher')
      .map((u) => toPublicUser(u))
      .sort((a, b) => {
        const sa = statusOrder[a.teacherStatus || 'Pending'] ?? 9;
        const sb = statusOrder[b.teacherStatus || 'Pending'] ?? 9;
        if (sa !== sb) return sa - sb;
        return b.createdAt.localeCompare(a.createdAt);
      });
    const deletedTeachers = (db.deletedTeachers || [])
      .map((u) => toPublicUser(u))
      .sort((a, b) => (b.deletedAt || b.createdAt).localeCompare(a.deletedAt || a.createdAt));

    const studentAccounts = db.users
      .filter((u) => u.role === 'student')
      .map((u) => {
        const profile = toPublicUser(u);
        const linkedStudents = db.students.filter((s) => profile.linkedStudentIds.includes(s.id));
        return { ...profile, linkedStudents };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      dashboard: {
        kpis: {
          totalActiveStudents: activeStudents.length,
          attendanceRate,
          latestAttendanceDate: latestDate,
          totalFeesExpected,
          totalFeesCollected,
          feeCollectionRate,
          pendingAdmissionsCount: pendingAdmissions.length,
          registeredParentsCount: db.users.filter((u) => u.role === 'parent').length,
        },
        classBreakdown,
        recentAdmissions: db.admissions.slice(0, 5),
      },
      classes: db.classes,
      combinations: db.combinations,
      students: db.students,
      grades: db.grades,
      payments: db.payments.slice().sort((a, b) => b.paidAt.localeCompare(a.paidAt)),
      admissions: db.admissions,
      announcements: db.announcements,
      parents,
      studentAccounts,
      teachers,
      deletedTeachers,
      deliberation: {
        studentDisciplineDeductions: db.studentDisciplineDeductions || [],
        classDeliberationDeductions: db.classDeliberationDeductions || [],
        deliberationVerdicts: db.deliberationVerdicts || [],
      },
      homeMedia: db.homeMedia,
      tuitionOverview: db.tuitionOverview,
      studentNews: db.studentNews,
      contacts: db.contacts,
      chatThreads: getSortedAdminThreads().threads,
      logs: Array.isArray(db.activityLogs) ? db.activityLogs : [],
      social: buildSocialOverview(req.currentUser!.id),
      liveStats: computeLivePublicStats(db),
    });
  });

  app.post('/api/admin/cloud-restore', requireAdmin, (req: AuthenticatedRequest, res) => {
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    let restoredCount = 0;

    // 1. Restore/merge public overview fields (tuitionOverview, announcements, contacts, classes, combinations)
    const incomingTuition = Array.isArray(body.tuitionOverview)
      ? (body.tuitionOverview as TuitionOverviewItem[])
      : null;
    const isDefaultTuitionOnly =
      db.tuitionOverview.length === 3 &&
      db.tuitionOverview[0]?.id === 'tui-nursery' &&
      db.tuitionOverview[1]?.id === 'tui-primary' &&
      db.tuitionOverview[2]?.id === 'tui-hp';

    if (incomingTuition && incomingTuition.length > 0) {
      if (isDefaultTuitionOnly || db.tuitionOverview.length === 0) {
        db.tuitionOverview = incomingTuition.map((t) => ({
          id: String(t.id || `tui-${crypto.randomUUID().slice(0, 8)}`),
          label: String(t.label || '').trim(),
          amountRwf: Math.max(0, Math.round(Number(t.amountRwf) || 0)),
          periodLabel: String(t.periodLabel || '/ term'),
          ...(t.note ? { note: String(t.note) } : {}),
        }));
        restoredCount += db.tuitionOverview.length;
      } else {
        const existingTuitionIds = new Set(db.tuitionOverview.map((t) => t.id));
        for (const t of incomingTuition) {
          if (t && t.id && !existingTuitionIds.has(t.id) && t.label) {
            db.tuitionOverview.push({
              id: String(t.id),
              label: String(t.label),
              amountRwf: Math.max(0, Math.round(Number(t.amountRwf) || 0)),
              periodLabel: String(t.periodLabel || '/ term'),
              ...(t.note ? { note: String(t.note) } : {}),
            });
            existingTuitionIds.add(t.id);
            restoredCount += 1;
          }
        }
      }
    }

    if (Array.isArray(body.combinations)) {
      const existingComboIds = new Set(db.combinations.map((c) => c.id));
      for (const c of body.combinations as SchoolCombination[]) {
        if (c && c.id && c.name && !existingComboIds.has(c.id)) {
          db.combinations.push(c);
          existingComboIds.add(c.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.classes)) {
      const existingClassKeys = new Set(
        db.classes.flatMap((c) => [c.id, c.name.trim().toLowerCase()])
      );
      for (const c of body.classes as SchoolClass[]) {
        if (c && c.name && !existingClassKeys.has(c.id) && !existingClassKeys.has(c.name.trim().toLowerCase())) {
          db.classes.push(c);
          existingClassKeys.add(c.id);
          existingClassKeys.add(c.name.trim().toLowerCase());
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.announcements)) {
      const existingAnnIds = new Set(db.announcements.map((a) => a.id));
      for (const a of body.announcements as Announcement[]) {
        if (a && a.id && a.title && !existingAnnIds.has(a.id)) {
          db.announcements.push(a);
          existingAnnIds.add(a.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.students)) {
      const studentById = new Map(db.students.map((s) => [s.id, s]));
      const studentByReg = new Map(db.students.map((s) => [s.regNo.toUpperCase(), s]));
      for (const s of body.students as Student[]) {
        if (!s || !s.id || !s.regNo) continue;
        if (!studentById.has(s.id) && !studentByReg.has(s.regNo.toUpperCase())) {
          const restoredStudent: Student = {
            ...s,
            termFeeTotal: Math.max(0, Math.round(Number(s.termFeeTotal) || 0)),
            termFeePaid: Math.max(0, Math.round(Number(s.termFeePaid) || 0)),
          };
          db.students.push(restoredStudent);
          studentById.set(restoredStudent.id, restoredStudent);
          studentByReg.set(restoredStudent.regNo.toUpperCase(), restoredStudent);
          restoredCount += 1;
        }
      }
    }

    // Reconcile student fee totals/paid & payments permanently without double counting
    if (Array.isArray(body.studentFees)) {
      const studentById = new Map(db.students.map((s) => [s.id, s]));
      const studentByReg = new Map(db.students.map((s) => [s.regNo.toUpperCase(), s]));
      for (const sf of body.studentFees as Array<{
        id?: string;
        regNo?: string;
        termFeeTotal?: number;
        termFeePaid?: number;
      }>) {
        const target =
          (sf.id ? studentById.get(sf.id) : undefined) ||
          (sf.regNo ? studentByReg.get(String(sf.regNo).toUpperCase()) : undefined);
        if (!target) continue;
        const cloudTotal = Math.max(0, Math.round(Number(sf.termFeeTotal) || 0));
        const cloudPaid = Math.max(0, Math.round(Number(sf.termFeePaid) || 0));
        if (cloudTotal > 0 && target.termFeeTotal !== cloudTotal && db.payments.length === 0) {
          target.termFeeTotal = cloudTotal;
          restoredCount += 1;
        }
        if (cloudPaid > target.termFeePaid) {
          target.termFeePaid = cloudPaid;
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.payments)) {
      const existingPayIds = new Set(db.payments.map((p) => p.id));
      for (const p of body.payments as FeePayment[]) {
        if (!p || !p.id || !p.studentId || existingPayIds.has(p.id)) continue;
        db.payments.push(p);
        existingPayIds.add(p.id);
        restoredCount += 1;
      }
      db.payments.sort((a, b) => String(b.paidAt || '').localeCompare(String(a.paidAt || '')));
      // Ensure each student's termFeePaid is at least the sum of their recorded payments
      const paidByStudent = new Map<string, number>();
      for (const p of db.payments) {
        paidByStudent.set(p.studentId, (paidByStudent.get(p.studentId) || 0) + (Number(p.amount) || 0));
      }
      for (const s of db.students) {
        const sumPaid = paidByStudent.get(s.id) || 0;
        if (sumPaid > s.termFeePaid) {
          s.termFeePaid = sumPaid;
        }
      }
    }

    if (Array.isArray(body.grades)) {
      const existingGradeIds = new Set(db.grades.map((g) => g.id));
      for (const g of body.grades as GradeRecord[]) {
        if (g && g.id && !existingGradeIds.has(g.id)) {
          db.grades.push(g);
          existingGradeIds.add(g.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.attendance)) {
      const existingAttIds = new Set(db.attendance.map((a) => a.id));
      for (const a of body.attendance as AttendanceRecord[]) {
        if (a && a.id && !existingAttIds.has(a.id)) {
          db.attendance.push(a);
          existingAttIds.add(a.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.admissions)) {
      const existingAdmIds = new Set(db.admissions.map((a) => a.id));
      for (const a of body.admissions as AdmissionApplication[]) {
        if (a && a.id && !existingAdmIds.has(a.id)) {
          db.admissions.push(a);
          existingAdmIds.add(a.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.studentNews)) {
      const existingNewsIds = new Set(db.studentNews.map((n) => n.id));
      for (const n of body.studentNews as StudentNewsItem[]) {
        if (n && n.id && !existingNewsIds.has(n.id)) {
          db.studentNews.push(n);
          existingNewsIds.add(n.id);
          restoredCount += 1;
        }
      }
    }

    if (body.deliberation && typeof body.deliberation === 'object') {
      const delib = body.deliberation as Record<string, unknown>;
      if (Array.isArray(delib.studentDisciplineDeductions)) {
        const existingIds = new Set(db.studentDisciplineDeductions.map((d) => d.id));
        for (const d of delib.studentDisciplineDeductions as typeof db.studentDisciplineDeductions) {
          if (d && d.id && !existingIds.has(d.id)) {
            db.studentDisciplineDeductions.push(d);
            existingIds.add(d.id);
            restoredCount += 1;
          }
        }
      }
      if (Array.isArray(delib.classDeliberationDeductions)) {
        const existingIds = new Set(db.classDeliberationDeductions.map((d) => d.id));
        for (const d of delib.classDeliberationDeductions as typeof db.classDeliberationDeductions) {
          if (d && d.id && !existingIds.has(d.id)) {
            db.classDeliberationDeductions.push(d);
            existingIds.add(d.id);
            restoredCount += 1;
          }
        }
      }
      if (Array.isArray(delib.deliberationVerdicts)) {
        if (!Array.isArray(db.deliberationVerdicts)) db.deliberationVerdicts = [];
        const existingIds = new Set(db.deliberationVerdicts.map((v) => v.id));
        for (const v of delib.deliberationVerdicts as NonNullable<typeof db.deliberationVerdicts>) {
          if (v && v.id && !existingIds.has(v.id)) {
            db.deliberationVerdicts.push(v);
            existingIds.add(v.id);
            restoredCount += 1;
          }
        }
      }
    }

    // Restore non-admin user profiles (without storing passwords in cloud; Gmail sign-in works seamlessly)
    if (Array.isArray(body.userProfiles)) {
      const byEmail = new Map(db.users.map((u) => [u.email.toLowerCase(), u]));
      const byId = new Map(db.users.map((u) => [u.id, u]));
      for (const up of body.userProfiles as Array<UserProfile & { linkedStudentRegNos?: string[] }>) {
        if (!up || !up.email || up.role === 'admin') continue;
        const cleanEmail = up.email.trim().toLowerCase();
        if (byEmail.has(cleanEmail) || (up.id && byId.has(up.id))) continue;
        const linkedIds = new Set<string>(up.linkedStudentIds || []);
        if (Array.isArray(up.linkedStudentRegNos)) {
          for (const reg of up.linkedStudentRegNos) {
            const stu = db.students.find((s) => s.regNo.toUpperCase() === String(reg).toUpperCase());
            if (stu) linkedIds.add(stu.id);
          }
        }
        const restoredUser: StoredUser = {
          id: up.id || `usr-${crypto.randomUUID().slice(0, 8)}`,
          email: cleanEmail,
          fullName: up.fullName || cleanEmail,
          phone: up.phone || '+250 788 000 000',
          role: up.role,
          ...(up.staffRole ? { staffRole: up.staffRole } : {}),
          ...(up.photoUrl ? { photoUrl: up.photoUrl } : {}),
          linkedStudentIds: Array.from(linkedIds),
          ...(up.teacherStatus ? { teacherStatus: up.teacherStatus } : {}),
          ...(up.subjectSpecialty ? { subjectSpecialty: up.subjectSpecialty } : {}),
          ...(up.preferredClass ? { preferredClass: up.preferredClass } : {}),
          emailVerified: true,
          ...(up.firebaseUid ? { firebaseUid: up.firebaseUid } : {}),
          createdAt: up.createdAt || new Date().toISOString(),
          passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        };
        db.users.push(restoredUser);
        byEmail.set(cleanEmail, restoredUser);
        byId.set(restoredUser.id, restoredUser);
        restoredCount += 1;
      }
    }

    if (body.contacts && typeof body.contacts === 'object') {
      const incomingContacts = body.contacts as Record<string, unknown>;
      const existingContactIds = new Set((db.contacts.additionalContacts || []).map((c) => c.id));
      if (
        typeof incomingContacts.primaryPhone === 'string' &&
        incomingContacts.primaryPhone.trim() &&
        db.contacts.primaryPhone === '+250 788 412 900'
      ) {
        db.contacts.primaryPhone = incomingContacts.primaryPhone.trim();
        restoredCount += 1;
      }
      if (Array.isArray(incomingContacts.additionalContacts)) {
        for (const entry of incomingContacts.additionalContacts as SchoolContactEntry[]) {
          if (entry && entry.id && entry.officeName && !existingContactIds.has(entry.id)) {
            db.contacts.additionalContacts.push(entry);
            existingContactIds.add(entry.id);
            restoredCount += 1;
          }
        }
      }
    }

    // Restore joined friends (matching by email, emailKey, or userId)
    const userByEmail = new Map(db.users.map((u) => [u.email.toLowerCase(), u]));
    const userByEmailKey = new Map(db.users.map((u) => [computeEmailKey(u.email), u]));
    const userById = new Map(db.users.map((u) => [u.id, u]));
    if (Array.isArray(body.friendRequests)) {
      if (!Array.isArray(db.friendRequests)) db.friendRequests = [];
      for (const fr of body.friendRequests as Array<
        FriendRequest & { fromEmail?: string; toEmail?: string; fromEmailKey?: string; toEmailKey?: string }
      >) {
        if (!fr) continue;
        const fromUser =
          (fr.fromEmail ? userByEmail.get(fr.fromEmail.toLowerCase()) : undefined) ||
          (fr.fromEmailKey ? userByEmailKey.get(fr.fromEmailKey) : undefined) ||
          userById.get(fr.fromUserId);
        const toUser =
          (fr.toEmail ? userByEmail.get(fr.toEmail.toLowerCase()) : undefined) ||
          (fr.toEmailKey ? userByEmailKey.get(fr.toEmailKey) : undefined) ||
          userById.get(fr.toUserId);
        if (!fromUser || !toUser || fromUser.id === toUser.id) continue;
        const exists = db.friendRequests.some(
          (r) =>
            r.id === fr.id ||
            (r.fromUserId === fromUser.id && r.toUserId === toUser.id) ||
            (r.fromUserId === toUser.id && r.toUserId === fromUser.id)
        );
        if (!exists) {
          db.friendRequests.push({
            id: fr.id || `freq-${crypto.randomUUID().slice(0, 10)}`,
            fromUserId: fromUser.id,
            toUserId: toUser.id,
            status: fr.status || 'accepted',
            createdAt: fr.createdAt || new Date().toISOString(),
            ...(fr.respondedAt ? { respondedAt: fr.respondedAt } : {}),
          });
          if (fr.status === 'accepted') {
            ensureDirectConversation(db, fromUser.id, toUser.id);
          }
          restoredCount += 1;
        }
      }
    }

    // Restore direct & group conversations and messages
    if (Array.isArray(body.directConversations)) {
      if (!Array.isArray(db.directConversations)) db.directConversations = [];
      for (const conv of body.directConversations as Array<
        DirectConversation & { participantEmails?: string[]; participantEmailKeys?: string[] }
      >) {
        if (!conv) continue;
        const resolvedParticipants = new Set<string>();
        if (Array.isArray(conv.participantEmails)) {
          for (const em of conv.participantEmails) {
            const matched = userByEmail.get(String(em).toLowerCase());
            if (matched) resolvedParticipants.add(matched.id);
          }
        }
        if (Array.isArray(conv.participantEmailKeys)) {
          for (const ek of conv.participantEmailKeys) {
            const matched = userByEmailKey.get(String(ek));
            if (matched) resolvedParticipants.add(matched.id);
          }
        }
        for (const pid of conv.participantIds || []) {
          if (userById.has(pid)) resolvedParticipants.add(pid);
        }
        const participantIds = Array.from(resolvedParticipants);
        if (participantIds.length < 2) continue;

        let targetConv = db.directConversations.find((c) => c.id === conv.id);
        if (!targetConv && !conv.isGroup && participantIds.length === 2) {
          targetConv = ensureDirectConversation(db, participantIds[0], participantIds[1]);
        }
        if (!targetConv) {
          targetConv = {
            id: conv.id || `gconv-${crypto.randomUUID().slice(0, 10)}`,
            ...(conv.isGroup ? { isGroup: true } : {}),
            ...(conv.name ? { name: conv.name } : {}),
            ...(conv.createdByUserId ? { createdByUserId: conv.createdByUserId } : {}),
            participantIds,
            messages: [],
            unreadCounts: conv.unreadCounts || {},
            createdAt: conv.createdAt || new Date().toISOString(),
            updatedAt: conv.updatedAt || new Date().toISOString(),
          };
          db.directConversations.push(targetConv);
          restoredCount += 1;
        }
        const existingMsgIds = new Set(targetConv.messages.map((m) => m.id));
        for (const msg of conv.messages || []) {
          if (msg && msg.id && !existingMsgIds.has(msg.id)) {
            targetConv.messages.push(msg);
            existingMsgIds.add(msg.id);
            restoredCount += 1;
          }
        }
        targetConv.messages.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
        if (conv.updatedAt && conv.updatedAt > targetConv.updatedAt) {
          targetConv.updatedAt = conv.updatedAt;
        }
      }
    }

    if (restoredCount > 0) {
      recordActivity(
        db,
        req.currentUser,
        'Cloud Backup Restored',
        `Synchronized ${restoredCount} permanent cloud item(s) across fees, academics, and social records.`
      );
      saveDb(db);
    }
    res.json({ ok: true, restoredCount, liveStats: computeLivePublicStats(db) });
  });

  // --- Authenticated Friends & Direct Chat REST Endpoints ---
  app.get('/api/social/overview', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    res.json(buildSocialOverview(me.id));
  });

  app.post('/api/social/sync-cloud', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    if (!Array.isArray(db.friendRequests)) db.friendRequests = [];
    if (!Array.isArray(db.directConversations)) db.directConversations = [];

    const userByEmail = new Map(db.users.map((u) => [u.email.toLowerCase(), u]));
    const userByEmailKey = new Map(db.users.map((u) => [computeEmailKey(u.email), u]));
    const userById = new Map(db.users.map((u) => [u.id, u]));
    let restoredCount = 0;

    if (Array.isArray(body.friends)) {
      for (const item of body.friends as Array<{
        friendId?: string;
        friendEmail?: string;
        friendEmailKey?: string;
        direction?: 'sent' | 'received';
        status?: FriendRequest['status'];
        createdAt?: string;
        respondedAt?: string;
      }>) {
        if (!item) continue;
        const other =
          (item.friendEmail ? userByEmail.get(item.friendEmail.toLowerCase()) : undefined) ||
          (item.friendEmailKey ? userByEmailKey.get(item.friendEmailKey) : undefined) ||
          (item.friendId ? userById.get(item.friendId) : undefined);
        if (!other || other.id === me.id) continue;

        const existing = db.friendRequests.find(
          (fr) =>
            (fr.fromUserId === me.id && fr.toUserId === other.id) ||
            (fr.fromUserId === other.id && fr.toUserId === me.id)
        );
        if (!existing) {
          const fromUserId = item.direction === 'received' ? other.id : me.id;
          const toUserId = item.direction === 'received' ? me.id : other.id;
          db.friendRequests.unshift({
            id: `freq-${crypto.randomUUID().slice(0, 10)}`,
            fromUserId,
            toUserId,
            status: item.status || 'accepted',
            createdAt: item.createdAt || new Date().toISOString(),
            ...(item.respondedAt ? { respondedAt: item.respondedAt } : {}),
          });
          if (item.status === 'accepted') {
            ensureDirectConversation(db, me.id, other.id);
          }
          restoredCount += 1;
        } else if (item.status === 'accepted' && existing.status !== 'accepted') {
          existing.status = 'accepted';
          existing.respondedAt = item.respondedAt || new Date().toISOString();
          ensureDirectConversation(db, me.id, other.id);
          restoredCount += 1;
        }
      }
    }

    if (Array.isArray(body.conversations)) {
      for (const conv of body.conversations as Array<
        DirectConversation & { participantEmails?: string[]; participantEmailKeys?: string[] }
      >) {
        if (!conv) continue;
        const participants = new Set<string>([me.id]);
        if (Array.isArray(conv.participantEmails)) {
          for (const em of conv.participantEmails) {
            const matched = userByEmail.get(String(em).toLowerCase());
            if (matched) participants.add(matched.id);
          }
        }
        if (Array.isArray(conv.participantEmailKeys)) {
          for (const ek of conv.participantEmailKeys) {
            const matched = userByEmailKey.get(String(ek));
            if (matched) participants.add(matched.id);
          }
        }
        for (const pid of conv.participantIds || []) {
          if (userById.has(pid)) participants.add(pid);
        }
        const participantIds = Array.from(participants);
        if (participantIds.length < 2) continue;

        let targetConv = db.directConversations.find((c) => c.id === conv.id);
        if (!targetConv && !conv.isGroup && participantIds.length === 2) {
          const otherId = participantIds.find((id) => id !== me.id);
          if (otherId) {
            targetConv = ensureDirectConversation(db, me.id, otherId);
          }
        } else if (!targetConv && conv.isGroup) {
          targetConv = {
            id: conv.id || `gconv-${crypto.randomUUID().slice(0, 10)}`,
            isGroup: true,
            name: conv.name || 'Campus Group',
            createdByUserId: conv.createdByUserId || me.id,
            participantIds,
            messages: [],
            unreadCounts: {},
            createdAt: conv.createdAt || new Date().toISOString(),
            updatedAt: conv.updatedAt || new Date().toISOString(),
          };
          db.directConversations.unshift(targetConv);
          restoredCount += 1;
        }
        if (!targetConv) continue;

        const existingMsgIds = new Set(targetConv.messages.map((m) => m.id));
        for (const msg of conv.messages || []) {
          if (msg && msg.id && !existingMsgIds.has(msg.id)) {
            targetConv.messages.push(msg);
            existingMsgIds.add(msg.id);
            restoredCount += 1;
          }
        }
        targetConv.messages.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      }
    }

    if (restoredCount > 0) {
      saveDb(db);
    }
    res.json({ ok: true, restoredCount, overview: buildSocialOverview(me.id) });
  });

  app.post('/api/social/conversations/direct', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const body = req.body as Record<string, unknown>;
    const targetUserId = String(body.targetUserId || '').trim();
    if (!targetUserId) {
      res.status(400).json({ error: 'Target user ID is required.' });
      return;
    }
    if (targetUserId === me.id) {
      res.status(400).json({ error: 'You cannot open a direct chat with yourself.' });
      return;
    }
    const db = getDb();
    const targetUser = db.users.find((u) => u.id === targetUserId);
    if (!targetUser) {
      res.status(404).json({ error: 'User account not found.' });
      return;
    }

    const beforeCount = (db.directConversations || []).length;
    const conv = ensureDirectConversation(db, me.id, targetUserId);
    if ((db.directConversations || []).length !== beforeCount) {
      saveDb(db);
      const payload = {
        type: 'social:conversation_updated',
        conversation: conv,
      };
      broadcastToUser(me.id, payload);
      broadcastToUser(targetUserId, payload);
    }
    res.json({ conversation: conv });
  });

  app.post('/api/social/friend-requests', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const body = req.body as Record<string, unknown>;
    const toUserId = String(body.toUserId || '').trim();
    if (!toUserId) {
      res.status(400).json({ error: 'Recipient user ID is required.' });
      return;
    }
    if (toUserId === me.id) {
      res.status(400).json({ error: 'You cannot send a friend request to yourself.' });
      return;
    }

    const db = getDb();
    const targetUser = db.users.find((u) => u.id === toUserId);
    if (!targetUser) {
      res.status(404).json({ error: 'Target user account not found.' });
      return;
    }
    if (!Array.isArray(db.friendRequests)) {
      db.friendRequests = [];
    }

    const existing = db.friendRequests.find(
      (fr) =>
        (fr.fromUserId === me.id && fr.toUserId === toUserId) ||
        (fr.fromUserId === toUserId && fr.toUserId === me.id)
    );

    const now = new Date().toISOString();
    if (existing) {
      if (existing.status === 'accepted') {
        const conv = ensureDirectConversation(db, me.id, toUserId);
        saveDb(db);
        res.status(200).json({
          friendRequest: existing,
          conversation: conv,
          autoAccepted: false,
          alreadyFriends: true,
        });
        return;
      }
      if (existing.status === 'pending' && existing.fromUserId === toUserId) {
        // Mutual request: auto-confirm friendship and unlock chat immediately
        existing.status = 'accepted';
        existing.respondedAt = now;
        const conv = ensureDirectConversation(db, me.id, toUserId);
        saveDb(db);
        const payload = {
          type: 'social:friend_updated',
          friendRequest: existing,
          conversation: conv,
        };
        broadcastToUser(me.id, payload);
        broadcastToUser(toUserId, payload);
        res.status(200).json({
          friendRequest: existing,
          conversation: conv,
          autoAccepted: true,
        });
        return;
      }
      if (existing.status === 'pending' && existing.fromUserId === me.id) {
        res.status(200).json({ friendRequest: existing, autoAccepted: false });
        return;
      }
      // Reactivate previously declined request cleanly
      existing.fromUserId = me.id;
      existing.toUserId = toUserId;
      existing.status = 'pending';
      existing.createdAt = now;
      delete existing.respondedAt;
      saveDb(db);
      const payload = { type: 'social:friend_request', friendRequest: existing };
      broadcastToUser(me.id, payload);
      broadcastToUser(toUserId, payload);
      res.status(201).json({ friendRequest: existing, autoAccepted: false });
      return;
    }

    const friendRequest: FriendRequest = {
      id: `freq-${crypto.randomUUID().slice(0, 10)}`,
      fromUserId: me.id,
      toUserId,
      status: 'pending',
      createdAt: now,
    };
    db.friendRequests.unshift(friendRequest);
    saveDb(db);

    const payload = { type: 'social:friend_request', friendRequest };
    broadcastToUser(me.id, payload);
    broadcastToUser(toUserId, payload);
    res.status(201).json({ friendRequest, autoAccepted: false });
  });

  app.post(
    '/api/social/friend-requests/:id/respond',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const reqId = String(req.params.id || '').trim();
      const body = req.body as Record<string, unknown>;
      const action = body.action === 'accept' ? 'accept' : body.action === 'decline' ? 'decline' : null;
      if (!action) {
        res.status(400).json({ error: 'Action must be "accept" or "decline".' });
        return;
      }

      const db = getDb();
      const friendRequest = (db.friendRequests || []).find((fr) => fr.id === reqId);
      if (!friendRequest) {
        res.status(404).json({ error: 'Friend request not found.' });
        return;
      }
      if (friendRequest.toUserId !== me.id) {
        res.status(403).json({ error: 'Only the recipient can respond to this friend request.' });
        return;
      }
      if (friendRequest.status !== 'pending') {
        res.status(400).json({ error: `Friend request is already ${friendRequest.status}.` });
        return;
      }

      friendRequest.status = action === 'accept' ? 'accepted' : 'declined';
      friendRequest.respondedAt = new Date().toISOString();
      let conversation: DirectConversation | undefined;
      if (action === 'accept') {
        conversation = ensureDirectConversation(
          db,
          friendRequest.fromUserId,
          friendRequest.toUserId
        );
      }
      saveDb(db);

      const payload = {
        type: 'social:friend_updated',
        friendRequest,
        ...(conversation ? { conversation } : {}),
      };
      broadcastToUser(friendRequest.fromUserId, payload);
      broadcastToUser(friendRequest.toUserId, payload);
      res.json({ friendRequest, conversation });
    }
  );

  app.delete('/api/social/friend-requests/:id', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const reqId = String(req.params.id || '').trim();
    const db = getDb();
    const list = db.friendRequests || [];
    const idx = list.findIndex((fr) => fr.id === reqId);
    if (idx === -1) {
      res.status(404).json({ error: 'Friend connection not found.' });
      return;
    }
    const item = list[idx];
    if (item.fromUserId !== me.id && item.toUserId !== me.id) {
      res.status(403).json({ error: 'You cannot modify another user’s friend connection.' });
      return;
    }
    list.splice(idx, 1);
    saveDb(db);

    const payload = {
      type: 'social:friend_removed',
      friendRequestId: item.id,
      fromUserId: item.fromUserId,
      toUserId: item.toUserId,
    };
    broadcastToUser(item.fromUserId, payload);
    broadcastToUser(item.toUserId, payload);
    res.json({ ok: true, id: item.id });
  });

  app.post(
    '/api/social/conversations/:id/messages',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const conversationId = String(req.params.id || '').trim();
      const body = req.body as Record<string, unknown>;
      const text = String(body.text || '');
      const clientMessageId =
        typeof body.clientMessageId === 'string' ? body.clientMessageId.trim() : undefined;
      const forwardedFrom =
        typeof body.forwardedFrom === 'string' && body.forwardedFrom.trim()
          ? body.forwardedFrom.trim().slice(0, 120)
          : undefined;

      const result = appendDirectChatMessage({
        conversationId,
        sender: me,
        text,
        clientMessageId,
        forwardedFrom,
      });
      if (!result.ok) {
        const fail = result as { ok: false; status: number; error: string };
        res.status(fail.status).json({ error: fail.error });
        return;
      }

      if (result.created) {
        const payload = {
          type: 'social:message',
          conversation: result.conversation,
          message: result.message,
        };
        for (const uid of result.conversation.participantIds) {
          broadcastToUser(uid, payload);
        }
      }

      res.status(result.created ? 201 : 200).json({
        conversation: result.conversation,
        message: result.message,
      });
    }
  );

  app.patch(
    '/api/social/conversations/:id/messages/:msgId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const conversationId = String(req.params.id || '').trim();
      const msgId = String(req.params.msgId || '').trim();
      const body = req.body as Record<string, unknown>;
      const text = String(body.text || '').trim();
      if (!text || text.length > 2000) {
        res.status(400).json({ error: 'Edited message must be between 1 and 2000 characters.' });
        return;
      }

      const db = getDb();
      const conv = (db.directConversations || []).find((c) => c.id === conversationId);
      if (!conv) {
        res.status(404).json({ error: 'Direct conversation not found.' });
        return;
      }
      if (!conv.participantIds.includes(me.id)) {
        res.status(403).json({ error: 'You are not a participant in this conversation.' });
        return;
      }
      const msg = conv.messages.find((m) => m.id === msgId);
      if (!msg) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      if (msg.senderUserId !== me.id) {
        res.status(403).json({ error: 'You can only edit your own messages.' });
        return;
      }
      msg.text = text;
      msg.editedAt = new Date().toISOString();
      conv.updatedAt = msg.editedAt;
      saveDb(db);

      const payload = { type: 'social:message_updated', conversation: conv, message: msg };
      for (const uid of conv.participantIds) {
        broadcastToUser(uid, payload);
      }
      res.json({ conversation: conv, message: msg });
    }
  );

  app.delete(
    '/api/social/conversations/:id/messages/:msgId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const conversationId = String(req.params.id || '').trim();
      const msgId = String(req.params.msgId || '').trim();

      const db = getDb();
      const conv = (db.directConversations || []).find((c) => c.id === conversationId);
      if (!conv) {
        res.status(404).json({ error: 'Direct conversation not found.' });
        return;
      }
      if (!conv.participantIds.includes(me.id)) {
        res.status(403).json({ error: 'You are not a participant in this conversation.' });
        return;
      }
      const idx = conv.messages.findIndex((m) => m.id === msgId);
      if (idx === -1) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      if (conv.messages[idx].senderUserId !== me.id && me.role !== 'admin') {
        res.status(403).json({ error: 'You can only delete your own messages.' });
        return;
      }
      conv.messages.splice(idx, 1);
      conv.updatedAt = new Date().toISOString();
      saveDb(db);

      const payload = { type: 'social:message_deleted', conversation: conv, messageId: msgId };
      for (const uid of conv.participantIds) {
        broadcastToUser(uid, payload);
      }
      res.json({ ok: true, conversation: conv, messageId: msgId });
    }
  );

  app.post(
    '/api/social/conversations/:id/read',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const conversationId = String(req.params.id || '').trim();
      const db = getDb();
      const conv = (db.directConversations || []).find((c) => c.id === conversationId);
      if (!conv) {
        res.status(404).json({ error: 'Conversation not found.' });
        return;
      }
      if (!conv.participantIds.includes(me.id)) {
        res.status(403).json({ error: 'You are not a participant in this conversation.' });
        return;
      }
      if ((conv.unreadCounts?.[me.id] || 0) > 0) {
        if (!conv.unreadCounts) conv.unreadCounts = {};
        conv.unreadCounts[me.id] = 0;
        saveDb(db);
        broadcastToUser(me.id, {
          type: 'social:conversation_updated',
          conversation: conv,
        });
      }
      res.json({ conversation: conv });
    }
  );

  // --- Group Chat Management REST Endpoints ---
  app.post('/api/social/groups', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const body = req.body as Record<string, unknown>;
    const name = String(body.name || '').trim();
    const rawMembers = Array.isArray(body.memberIds) ? body.memberIds : [];

    if (!name || name.length < 2 || name.length > 80) {
      res.status(400).json({ error: 'Group name must be between 2 and 80 characters.' });
      return;
    }

    const db = getDb();
    if (!Array.isArray(db.directConversations)) {
      db.directConversations = [];
    }
    const validUserIds = new Set(db.users.map((u) => u.id));
    const participantSet = new Set<string>([me.id]);
    for (const item of rawMembers) {
      const uid = String(item || '').trim();
      if (uid && validUserIds.has(uid)) {
        participantSet.add(uid);
      }
    }
    if (participantSet.size < 2) {
      res.status(400).json({ error: 'Select at least 1 other member to create a group.' });
      return;
    }

    const now = new Date().toISOString();
    const participantIds = Array.from(participantSet);
    const unreadCounts: Record<string, number> = {};
    for (const pid of participantIds) {
      unreadCounts[pid] = 0;
    }

    const groupConv: DirectConversation = {
      id: `gconv-${crypto.randomUUID().slice(0, 10)}`,
      isGroup: true,
      name,
      createdByUserId: me.id,
      participantIds,
      messages: [],
      unreadCounts,
      createdAt: now,
      updatedAt: now,
    };
    db.directConversations.unshift(groupConv);
    recordActivity(
      db,
      me,
      'GROUP_CREATED',
      `Created group "${name}" with ${participantIds.length} members`
    );
    saveDb(db);

    const payload = {
      type: 'social:group_created',
      conversation: groupConv,
    };
    for (const pid of participantIds) {
      broadcastToUser(pid, payload);
    }

    res.status(201).json({ conversation: groupConv });
  });

  app.post('/api/social/groups/:id/members', requireAuth, (req: AuthenticatedRequest, res) => {
    const me = req.currentUser!;
    const groupId = String(req.params.id || '').trim();
    const body = req.body as Record<string, unknown>;
    const rawMembers = Array.isArray(body.memberIds) ? body.memberIds : [];

    const db = getDb();
    const conv = (db.directConversations || []).find((c) => c.id === groupId && c.isGroup);
    if (!conv) {
      res.status(404).json({ error: 'Group conversation not found.' });
      return;
    }
    if (!conv.participantIds.includes(me.id)) {
      res.status(403).json({ error: 'Only group members can add people to this group.' });
      return;
    }

    const validUserIds = new Set(db.users.map((u) => u.id));
    const addedUserIds: string[] = [];
    for (const item of rawMembers) {
      const uid = String(item || '').trim();
      if (uid && validUserIds.has(uid) && !conv.participantIds.includes(uid)) {
        conv.participantIds.push(uid);
        if (!conv.unreadCounts) conv.unreadCounts = {};
        conv.unreadCounts[uid] = 0;
        addedUserIds.push(uid);
      }
    }

    if (addedUserIds.length === 0) {
      res.status(400).json({ error: 'Select at least 1 new valid user to add to the group.' });
      return;
    }

    conv.updatedAt = new Date().toISOString();
    recordActivity(
      db,
      me,
      'GROUP_MEMBERS_ADDED',
      `Added ${addedUserIds.length} member(s) to group "${conv.name || conv.id}"`
    );
    saveDb(db);

    const activeCall = activeCalls.get(conv.id) || null;
    const payload = {
      type: 'social:conversation_updated',
      conversation: conv,
      addedUserIds,
      ...(activeCall ? { activeCall } : {}),
    };
    for (const pid of conv.participantIds) {
      broadcastToUser(pid, payload);
    }

    res.json({ conversation: conv, addedUserIds });
  });

  app.delete(
    '/api/social/groups/:id/members/:userId',
    requireAuth,
    (req: AuthenticatedRequest, res) => {
      const me = req.currentUser!;
      const groupId = String(req.params.id || '').trim();
      const targetUserId = String(req.params.userId || '').trim();

      const db = getDb();
      const convIdx = (db.directConversations || []).findIndex(
        (c) => c.id === groupId && c.isGroup
      );
      if (convIdx === -1) {
        res.status(404).json({ error: 'Group conversation not found.' });
        return;
      }
      const conv = db.directConversations![convIdx];
      if (!conv.participantIds.includes(me.id)) {
        res.status(403).json({ error: 'You are not a member of this group.' });
        return;
      }
      if (!conv.participantIds.includes(targetUserId)) {
        res.status(404).json({ error: 'User is not a member of this group.' });
        return;
      }
      const canManage = me.id === targetUserId || conv.createdByUserId === me.id || me.role === 'admin';
      if (!canManage) {
        res.status(403).json({ error: 'Only the group creator or admin can remove other members.' });
        return;
      }

      const targetUser = db.users.find((u) => u.id === targetUserId);
      removeUserFromCall(conv.id, targetUserId, targetUser?.fullName || 'Member', 'removed');

      conv.participantIds = conv.participantIds.filter((id) => id !== targetUserId);
      if (conv.unreadCounts) {
        delete conv.unreadCounts[targetUserId];
      }

      if (conv.participantIds.length === 0) {
        db.directConversations!.splice(convIdx, 1);
      } else {
        conv.updatedAt = new Date().toISOString();
      }
      recordActivity(
        db,
        me,
        'GROUP_MEMBER_REMOVED',
        `Removed ${targetUser?.fullName || targetUserId} from group "${conv.name || conv.id}"`
      );
      saveDb(db);

      broadcastToUser(targetUserId, {
        type: 'social:group_removed',
        conversationId: conv.id,
      });
      for (const pid of conv.participantIds) {
        broadcastToUser(pid, {
          type: 'social:conversation_updated',
          conversation: conv,
        });
      }

      res.json({ ok: true, conversation: conv.participantIds.length > 0 ? conv : null });
    }
  );

  // --- Visitor Chat REST Endpoints ---
  function resolveVisitorToken(req: Request, explicitToken?: unknown): string {
    const direct = String(
      explicitToken || req.query.visitorToken || req.headers['x-visitor-token'] || ''
    ).trim();
    if (direct) return direct;
    const cookies = parseCookieMap(req.headers.cookie);
    return String(cookies[VISITOR_COOKIE_NAME] || '').trim();
  }

  app.get('/api/chat/thread', (req, res) => {
    const visitorToken = resolveVisitorToken(req);
    if (!visitorToken || visitorToken.length < 12) {
      res.status(400).json({ error: 'Valid visitor chat token is required.' });
      return;
    }
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.visitorToken === visitorToken);
    res.json({ thread: thread ? toPublicChatThread(thread) : null });
  });

  app.post('/api/chat/messages', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const visitorToken = resolveVisitorToken(req, body.visitorToken);
    const visitorName = String(body.visitorName || '').trim();
    const visitorPhoneRaw = String(body.visitorPhone || body.visitorContact || '').trim();
    const text = String(body.text || '').trim();
    const clientMessageId =
      typeof body.clientMessageId === 'string' ? body.clientMessageId.trim() : undefined;
    const forwardedFrom =
      typeof body.forwardedFrom === 'string' && body.forwardedFrom.trim()
        ? body.forwardedFrom.trim().slice(0, 120)
        : undefined;

    if (!visitorToken || visitorToken.length < 12 || visitorToken.length > 120) {
      res.status(400).json({ error: 'Valid visitor session token is required.' });
      return;
    }
    if (!text || text.length > 2000) {
      res.status(400).json({ error: 'Message text must be between 1 and 2000 characters.' });
      return;
    }

    const db = getDb();
    const existingThread = (db.chatThreads || []).find((t) => t.visitorToken === visitorToken);
    if (!existingThread && !visitorName) {
      res.status(400).json({ error: 'Please enter your name before starting a chat.' });
      return;
    }

    const existingPhone = normalizeVisitorPhone(
      existingThread?.visitorPhone || existingThread?.visitorContact || ''
    );
    const enteredPhone = visitorPhoneRaw ? normalizeVisitorPhone(visitorPhoneRaw) : null;
    if (visitorPhoneRaw && !enteredPhone) {
      res.status(400).json({
        error: 'Please enter a valid phone number (e.g. +250 788 123 456 or 0788 123 456).',
      });
      return;
    }
    if (!existingPhone && !enteredPhone) {
      res.status(400).json({
        error: 'Please enter your phone number so the administrator’s reply can be sent to your phone.',
      });
      return;
    }

    const result = appendVisitorChatMessage({
      visitorToken,
      visitorName: visitorName || existingThread?.visitorName || 'Campus Visitor',
      visitorPhone: enteredPhone || existingPhone || undefined,
      visitorContact: enteredPhone || existingPhone || undefined,
      text,
      clientMessageId,
      forwardedFrom,
    });
    if (result.created) {
      broadcastThreadUpdate('chat:message', result.thread, result.message);
    }
    appendCookie(res, req, VISITOR_COOKIE_NAME, visitorToken, {
      httpOnly: true,
      maxAgeSeconds: VISITOR_COOKIE_TTL_SECONDS,
    });
    res.status(result.created ? 201 : 200).json({
      thread: toPublicChatThread(result.thread),
      message: result.message,
    });
  });

  app.patch('/api/chat/phone', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const visitorToken = resolveVisitorToken(req, body.visitorToken);
    const rawPhone = String(body.visitorPhone || body.visitorContact || '').trim();

    if (!visitorToken || visitorToken.length < 12) {
      res.status(400).json({ error: 'Valid visitor session token is required.' });
      return;
    }
    const normalizedPhone = normalizeVisitorPhone(rawPhone);
    if (!normalizedPhone) {
      res.status(400).json({
        error: 'Please enter a valid phone number (e.g. +250 788 123 456 or 0788 123 456).',
      });
      return;
    }
    appendCookie(res, req, VISITOR_COOKIE_NAME, visitorToken, {
      httpOnly: true,
      maxAgeSeconds: VISITOR_COOKIE_TTL_SECONDS,
    });
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.visitorToken === visitorToken);
    if (!thread) {
      res.json({ visitorPhone: normalizedPhone, thread: null });
      return;
    }
    thread.visitorPhone = normalizedPhone;
    thread.visitorContact = normalizedPhone;
    thread.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastThreadUpdate('chat:thread_updated', thread);
    res.json({ visitorPhone: normalizedPhone, thread: toPublicChatThread(thread) });
  });

  app.post('/api/chat/read', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const visitorToken = resolveVisitorToken(req, body.visitorToken);
    if (!visitorToken || visitorToken.length < 12) {
      res.status(400).json({ error: 'Valid visitor session token is required.' });
      return;
    }
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.visitorToken === visitorToken);
    if (!thread) {
      res.json({ thread: null });
      return;
    }
    if (thread.unreadByVisitor > 0) {
      thread.unreadByVisitor = 0;
      saveDb(db);
      broadcastThreadUpdate('chat:thread_updated', thread);
    }
    res.json({ thread: toPublicChatThread(thread) });
  });

  app.patch('/api/chat/threads/:threadId/messages/:msgId', (req, res) => {
    const threadId = String(req.params.threadId || '').trim();
    const msgId = String(req.params.msgId || '').trim();
    const body = req.body as Record<string, unknown>;
    const visitorToken = String(body.visitorToken || req.headers['x-visitor-token'] || '').trim();
    const text = String(body.text || '').trim();

    if (!visitorToken || visitorToken.length < 12) {
      res.status(400).json({ error: 'Valid visitor chat token is required.' });
      return;
    }
    if (!text || text.length > 2000) {
      res.status(400).json({ error: 'Edited message must be between 1 and 2000 characters.' });
      return;
    }

    const db = getDb();
    const thread = (db.chatThreads || []).find(
      (t) => t.id === threadId && t.visitorToken === visitorToken
    );
    if (!thread) {
      res.status(404).json({ error: 'Chat conversation not found.' });
      return;
    }
    const msg = thread.messages.find((m) => m.id === msgId);
    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (msg.senderRole !== 'visitor') {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    msg.text = text;
    msg.editedAt = new Date().toISOString();
    thread.updatedAt = msg.editedAt;
    saveDb(db);
    broadcastThreadUpdate('chat:thread_updated', thread);
    res.json({ thread: toPublicChatThread(thread), message: msg });
  });

  app.delete('/api/chat/threads/:threadId/messages/:msgId', (req, res) => {
    const threadId = String(req.params.threadId || '').trim();
    const msgId = String(req.params.msgId || '').trim();
    const visitorToken = String(
      req.query.visitorToken || req.headers['x-visitor-token'] || ''
    ).trim();

    if (!visitorToken || visitorToken.length < 12) {
      res.status(400).json({ error: 'Valid visitor chat token is required.' });
      return;
    }
    const db = getDb();
    const thread = (db.chatThreads || []).find(
      (t) => t.id === threadId && t.visitorToken === visitorToken
    );
    if (!thread) {
      res.status(404).json({ error: 'Chat conversation not found.' });
      return;
    }
    const idx = thread.messages.findIndex((m) => m.id === msgId);
    if (idx === -1) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (thread.messages[idx].senderRole !== 'visitor') {
      res.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }
    thread.messages.splice(idx, 1);
    thread.updatedAt = new Date().toISOString();
    saveDb(db);
    broadcastThreadUpdate('chat:thread_updated', thread);
    res.json({ ok: true, thread: toPublicChatThread(thread), messageId: msgId });
  });

  // --- Admin Chat Inbox REST Endpoints ---
  app.get('/api/admin/chat/threads', requireAdmin, (_req, res) => {
    res.json(getSortedAdminThreads());
  });

  app.post('/api/admin/chat/threads/:id/messages', requireAdmin, async (req: AuthenticatedRequest, res) => {
    const threadId = String(req.params.id || '').trim();
    const body = req.body as Record<string, unknown>;
    const text = String(body.text || '').trim();
    const clientMessageId =
      typeof body.clientMessageId === 'string' ? body.clientMessageId.trim() : undefined;
    const forwardedFrom =
      typeof body.forwardedFrom === 'string' && body.forwardedFrom.trim()
        ? body.forwardedFrom.trim().slice(0, 120)
        : undefined;

    if (!text || text.length > 2000) {
      res.status(400).json({ error: 'Reply text must be between 1 and 2000 characters.' });
      return;
    }

    const result = appendAdminChatMessage({
      threadId,
      adminName: req.currentUser?.fullName || 'GS Karuganda Admin',
      text,
      clientMessageId,
      forwardedFrom,
    });
    if (!result) {
      res.status(404).json({ error: 'Chat conversation not found.' });
      return;
    }
    if (result.created) {
      broadcastThreadUpdate('chat:message', result.thread, result.message);
      const delivered = await deliverAdminReplyToVisitorPhone(result.thread.id, result.message.id);
      if (delivered) {
        res.status(201).json({
          thread: toPublicChatThread(delivered.thread),
          message: delivered.message,
          smsDelivery: delivered.smsDelivery,
        });
        return;
      }
    }
    res.status(result.created ? 201 : 200).json({
      thread: toPublicChatThread(result.thread),
      message: result.message,
    });
  });

  app.post(
    '/api/admin/chat/threads/:threadId/messages/:msgId/resend-sms',
    requireAdmin,
    async (req, res) => {
      const threadId = String(req.params.threadId || '').trim();
      const msgId = String(req.params.msgId || '').trim();
      const delivered = await deliverAdminReplyToVisitorPhone(threadId, msgId);
      if (!delivered) {
        res.status(400).json({
          error: 'No valid visitor phone number found for this message.',
        });
        return;
      }
      res.json({
        thread: toPublicChatThread(delivered.thread),
        message: delivered.message,
        smsDelivery: delivered.smsDelivery,
      });
    }
  );

  app.patch(
    '/api/admin/chat/threads/:threadId/messages/:msgId',
    requireAdmin,
    (req, res) => {
      const threadId = String(req.params.threadId || '').trim();
      const msgId = String(req.params.msgId || '').trim();
      const body = req.body as Record<string, unknown>;
      const text = String(body.text || '').trim();
      if (!text || text.length > 2000) {
        res.status(400).json({ error: 'Edited message must be between 1 and 2000 characters.' });
        return;
      }

      const db = getDb();
      const thread = (db.chatThreads || []).find((t) => t.id === threadId);
      if (!thread) {
        res.status(404).json({ error: 'Chat conversation not found.' });
        return;
      }
      const msg = thread.messages.find((m) => m.id === msgId);
      if (!msg) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      msg.text = text;
      msg.editedAt = new Date().toISOString();
      thread.updatedAt = msg.editedAt;
      saveDb(db);
      broadcastThreadUpdate('chat:thread_updated', thread);
      res.json({ thread: toPublicChatThread(thread), message: msg });
    }
  );

  app.delete(
    '/api/admin/chat/threads/:threadId/messages/:msgId',
    requireAdmin,
    (req, res) => {
      const threadId = String(req.params.threadId || '').trim();
      const msgId = String(req.params.msgId || '').trim();
      const db = getDb();
      const thread = (db.chatThreads || []).find((t) => t.id === threadId);
      if (!thread) {
        res.status(404).json({ error: 'Chat conversation not found.' });
        return;
      }
      const idx = thread.messages.findIndex((m) => m.id === msgId);
      if (idx === -1) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      thread.messages.splice(idx, 1);
      thread.updatedAt = new Date().toISOString();
      saveDb(db);
      broadcastThreadUpdate('chat:thread_updated', thread);
      res.json({ ok: true, thread: toPublicChatThread(thread), messageId: msgId });
    }
  );

  app.patch('/api/admin/chat/threads/:id', requireAdmin, (req, res) => {
    const threadId = String(req.params.id || '').trim();
    const body = req.body as Record<string, unknown>;
    const db = getDb();
    const thread = (db.chatThreads || []).find((t) => t.id === threadId);
    if (!thread) {
      res.status(404).json({ error: 'Chat conversation not found.' });
      return;
    }

    let changed = false;
    if (body.status === 'open' || body.status === 'resolved') {
      if (thread.status !== body.status) {
        thread.status = body.status;
        changed = true;
      }
    }
    if (body.markRead === true && thread.unreadByAdmin > 0) {
      thread.unreadByAdmin = 0;
      changed = true;
    }
    if (changed) {
      saveDb(db);
      broadcastThreadUpdate('chat:thread_updated', thread);
    }
    res.json({ thread: toPublicChatThread(thread) });
  });

  app.delete('/api/admin/chat/threads/:id', requireAdmin, (req, res) => {
    const threadId = String(req.params.id || '').trim();
    const db = getDb();
    const list = db.chatThreads || [];
    const idx = list.findIndex((t) => t.id === threadId);
    if (idx === -1) {
      res.status(404).json({ error: 'Chat conversation not found.' });
      return;
    }
    const [removed] = list.splice(idx, 1);
    saveDb(db);
    const payload = { type: 'chat:thread_deleted', threadId: removed.id };
    broadcastToAdmins(payload);
    broadcastToVisitor(removed.visitorToken, payload);
    res.json({ ok: true, threadId: removed.id });
  });

  // --- Vite Dev / Production Static Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        etag: true,
        lastModified: true,
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        etag: true,
        lastModified: true,
        maxAge: '1h',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname !== '/ws/chat') {
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  function extractWsToken(url: URL, req: http.IncomingMessage): string {
    let token = url.searchParams.get('token') || '';
    if (!token && req.headers.cookie) {
      const cookies = parseCookieMap(req.headers.cookie);
      token = cookies[SESSION_COOKIE_NAME] || '';
    }
    return token;
  }

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const roleParam = url.searchParams.get('role') || 'visitor';
    const aliveState = { isAlive: true };
    ws.on('pong', () => {
      aliveState.isAlive = true;
    });

    const pingInterval = setInterval(() => {
      if (!aliveState.isAlive) {
        clearInterval(pingInterval);
        ws.terminate();
        return;
      }
      aliveState.isAlive = false;
      if (ws.readyState === WebSocket.OPEN) {
        ws.ping();
      }
    }, 25000);

    if (roleParam === 'user') {
      const db = getDb();
      const token = extractWsToken(url, req);
      const payload = token ? verifyToken(token, db.sessionSecret) : null;
      const active = payload ? findActiveSession(db, payload) : null;
      if (!active) {
        clearInterval(pingInterval);
        ws.close(4401, 'Authentication required.');
        return;
      }
      const wsSessionId = active.session.id;
      const authUser = toPublicUser(active.user);
      registerSessionSocket(wsSessionId, ws);
      let bucket = userSockets.get(authUser.id);
      if (!bucket) {
        bucket = new Set();
        userSockets.set(authUser.id, bucket);
      }
      bucket.add(ws);
      recentHttpUserActivity.set(authUser.id, Date.now());

      sendWsJson(ws, {
        type: 'social:init',
        ...buildSocialOverview(authUser.id),
      });
      broadcastPresenceToUsers();

      ws.on('message', (raw) => {
        try {
          const data = JSON.parse(String(raw)) as Record<string, unknown>;
          if (data.type === 'ping') {
            recentHttpUserActivity.set(authUser.id, Date.now());
            sendWsJson(ws, { type: 'pong' });
            return;
          }
          if (data.type === 'social:send') {
            const conversationId = String(data.conversationId || '').trim();
            const text = String(data.text || '');
            const clientMessageId =
              typeof data.clientMessageId === 'string' ? data.clientMessageId.trim() : undefined;
            const forwardedFrom =
              typeof data.forwardedFrom === 'string' && data.forwardedFrom.trim()
                ? data.forwardedFrom.trim().slice(0, 120)
                : undefined;
            if (!conversationId) return;
            const res = appendDirectChatMessage({
              conversationId,
              sender: authUser,
              text,
              clientMessageId,
              forwardedFrom,
            });
            if (res.ok && res.created) {
              const evt = {
                type: 'social:message',
                conversation: res.conversation,
                message: res.message,
              };
              for (const uid of res.conversation.participantIds) {
                broadcastToUser(uid, evt);
              }
            }
          } else if (data.type === 'social:read') {
            const conversationId = String(data.conversationId || '').trim();
            const currentDb = getDb();
            const conv = (currentDb.directConversations || []).find((c) => c.id === conversationId);
            if (conv && conv.participantIds.includes(authUser.id) && (conv.unreadCounts?.[authUser.id] || 0) > 0) {
              if (!conv.unreadCounts) conv.unreadCounts = {};
              conv.unreadCounts[authUser.id] = 0;
              saveDb(currentDb);
              broadcastToUser(authUser.id, {
                type: 'social:conversation_updated',
                conversation: conv,
              });
            }
          } else if (data.type === 'call:start') {
            const conversationId = String(data.conversationId || '').trim();
            const mediaType = data.mediaType === 'video' ? 'video' : 'audio';
            if (!conversationId) return;
            const currentDb = getDb();
            const conv = (currentDb.directConversations || []).find((c) => c.id === conversationId);
            if (!conv || !isUserAuthorizedInConversation(currentDb, conv, authUser.id)) {
              sendWsJson(ws, {
                type: 'call:error',
                conversationId,
                error: 'You are not authorized to call in this conversation.',
              });
              return;
            }

            const existingCall = activeCalls.get(conversationId);
            if (existingCall) {
              if (!existingCall.participantIds.includes(authUser.id)) {
                existingCall.participantIds.push(authUser.id);
              }
              const joinedPayload = {
                type: 'call:participant_joined',
                call: existingCall,
                userId: authUser.id,
                userName: authUser.fullName,
              };
              for (const uid of conv.participantIds) {
                broadcastToUser(uid, joinedPayload);
              }
              return;
            }

            const call: ActiveCallSession = {
              id: `call-${crypto.randomUUID().slice(0, 10)}`,
              conversationId,
              mediaType,
              initiatorUserId: authUser.id,
              initiatorName: authUser.fullName,
              participantIds: [authUser.id],
              startedAt: new Date().toISOString(),
            };
            activeCalls.set(conversationId, call);
            const ringPayload = {
              type: 'call:ring',
              call,
              callerUserId: authUser.id,
              callerName: authUser.fullName,
            };
            for (const uid of conv.participantIds) {
              broadcastToUser(uid, ringPayload);
            }
          } else if (data.type === 'call:join') {
            const conversationId = String(data.conversationId || '').trim();
            const callId = typeof data.callId === 'string' ? data.callId.trim() : '';
            if (!conversationId) return;
            const currentDb = getDb();
            const conv = (currentDb.directConversations || []).find((c) => c.id === conversationId);
            if (!conv || !isUserAuthorizedInConversation(currentDb, conv, authUser.id)) return;

            const call = activeCalls.get(conversationId);
            if (!call || (callId && call.id !== callId)) {
              sendWsJson(ws, { type: 'call:ended', callId, conversationId, reason: 'not_found' });
              return;
            }
            if (!call.participantIds.includes(authUser.id)) {
              call.participantIds.push(authUser.id);
            }
            const joinedPayload = {
              type: 'call:participant_joined',
              call,
              userId: authUser.id,
              userName: authUser.fullName,
            };
            for (const uid of conv.participantIds) {
              broadcastToUser(uid, joinedPayload);
            }
          } else if (data.type === 'call:signal') {
            const conversationId = String(data.conversationId || '').trim();
            const callId = String(data.callId || '').trim();
            const toUserId = String(data.toUserId || '').trim();
            const signal = data.signal;
            if (!conversationId || !callId || !toUserId || !signal || toUserId === authUser.id) return;

            const currentDb = getDb();
            const conv = (currentDb.directConversations || []).find((c) => c.id === conversationId);
            if (!conv || !isUserAuthorizedInConversation(currentDb, conv, authUser.id)) return;
            if (!isUserAuthorizedInConversation(currentDb, conv, toUserId)) return;

            const call = activeCalls.get(conversationId);
            if (!call || call.id !== callId) return;
            if (!call.participantIds.includes(authUser.id) || !call.participantIds.includes(toUserId)) {
              return;
            }

            broadcastToUser(toUserId, {
              type: 'call:signal',
              callId,
              conversationId,
              fromUserId: authUser.id,
              fromName: authUser.fullName,
              signal,
            });
          } else if (data.type === 'call:decline') {
            const conversationId = String(data.conversationId || '').trim();
            const callId = String(data.callId || '').trim();
            if (!conversationId) return;
            const currentDb = getDb();
            const conv = (currentDb.directConversations || []).find((c) => c.id === conversationId);
            if (!conv || !conv.participantIds.includes(authUser.id)) return;
            const call = activeCalls.get(conversationId);
            if (!call || (callId && call.id !== callId)) return;

            const declinedPayload = {
              type: 'call:declined',
              callId: call.id,
              conversationId,
              userId: authUser.id,
              userName: authUser.fullName,
            };
            for (const uid of conv.participantIds) {
              broadcastToUser(uid, declinedPayload);
            }
            if (!conv.isGroup) {
              activeCalls.delete(conversationId);
              const endedPayload = {
                type: 'call:ended',
                callId: call.id,
                conversationId,
                reason: 'declined',
              };
              for (const uid of conv.participantIds) {
                broadcastToUser(uid, endedPayload);
              }
            }
          } else if (data.type === 'call:leave') {
            const conversationId = String(data.conversationId || '').trim();
            if (!conversationId) return;
            removeUserFromCall(conversationId, authUser.id, authUser.fullName, 'left');
          }
        } catch {
          // Ignore malformed client frames
        }
      });

      ws.on('close', () => {
        clearInterval(pingInterval);
        unregisterSessionSocket(wsSessionId, ws);
        const set = userSockets.get(authUser.id);
        if (set) {
          set.delete(ws);
          if (set.size === 0) {
            userSockets.delete(authUser.id);
            for (const [convId, call] of activeCalls.entries()) {
              if (call.participantIds.includes(authUser.id)) {
                removeUserFromCall(convId, authUser.id, authUser.fullName, 'disconnected');
              }
            }
          }
        }
        broadcastPresenceToUsers();
      });
      return;
    }

    if (roleParam === 'admin') {
      const db = getDb();
      const token = extractWsToken(url, req);
      const payload = token ? verifyToken(token, db.sessionSecret) : null;
      const active = payload ? findActiveSession(db, payload) : null;
      if (!active || active.user.role !== 'admin') {
        clearInterval(pingInterval);
        ws.close(4401, 'Admin authentication required.');
        return;
      }
      const adminUser = active.user;
      const wsSessionId = active.session.id;
      registerSessionSocket(wsSessionId, ws);

      adminSockets.add(ws);
      sendWsJson(ws, { type: 'chat:init', ...getSortedAdminThreads() });

      ws.on('message', (raw) => {
        try {
          const data = JSON.parse(String(raw)) as Record<string, unknown>;
          if (data.type === 'ping') {
            sendWsJson(ws, { type: 'pong' });
            return;
          }
          if (data.type === 'chat:send') {
            const threadId = String(data.threadId || '').trim();
            const text = String(data.text || '').trim();
            const clientMessageId =
              typeof data.clientMessageId === 'string' ? data.clientMessageId.trim() : undefined;
            if (!threadId || !text || text.length > 2000) return;
            const res = appendAdminChatMessage({
              threadId,
              adminName: adminUser.fullName || 'GS Karuganda Admin',
              text,
              clientMessageId,
            });
            if (res && res.created) {
              broadcastThreadUpdate('chat:message', res.thread, res.message);
              void deliverAdminReplyToVisitorPhone(res.thread.id, res.message.id);
            }
          } else if (data.type === 'chat:read') {
            const threadId = String(data.threadId || '').trim();
            const currentDb = getDb();
            const target = (currentDb.chatThreads || []).find((t) => t.id === threadId);
            if (target && target.unreadByAdmin > 0) {
              target.unreadByAdmin = 0;
              saveDb(currentDb);
              broadcastThreadUpdate('chat:thread_updated', target);
            }
          }
        } catch {
          // Ignore malformed client frames
        }
      });

      ws.on('close', () => {
        clearInterval(pingInterval);
        unregisterSessionSocket(wsSessionId, ws);
        adminSockets.delete(ws);
      });
      return;
    }

    // Visitor room connection
    const wsCookies = parseCookieMap(req.headers.cookie);
    const visitorToken = String(
      url.searchParams.get('visitorToken') || wsCookies[VISITOR_COOKIE_NAME] || ''
    ).trim();
    if (!visitorToken || visitorToken.length < 12 || visitorToken.length > 120) {
      clearInterval(pingInterval);
      ws.close(4400, 'Valid visitor token required.');
      return;
    }

    let bucket = visitorSockets.get(visitorToken);
    if (!bucket) {
      bucket = new Set();
      visitorSockets.set(visitorToken, bucket);
    }
    bucket.add(ws);

    const db = getDb();
    const initialThread = (db.chatThreads || []).find((t) => t.visitorToken === visitorToken);
    sendWsJson(ws, {
      type: 'chat:init',
      thread: initialThread ? toPublicChatThread(initialThread) : null,
    });

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(String(raw)) as Record<string, unknown>;
        if (data.type === 'ping') {
          sendWsJson(ws, { type: 'pong' });
          return;
        }
        if (data.type === 'chat:read') {
          const currentDb = getDb();
          const target = (currentDb.chatThreads || []).find((t) => t.visitorToken === visitorToken);
          if (target && target.unreadByVisitor > 0) {
            target.unreadByVisitor = 0;
            saveDb(currentDb);
            broadcastThreadUpdate('chat:thread_updated', target);
          }
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', () => {
      clearInterval(pingInterval);
      const set = visitorSockets.get(visitorToken);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          visitorSockets.delete(visitorToken);
        }
      }
    });
  });

  httpServer.on('close', () => {
    wss.close();
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    // Ensure DB initializes cleanly on startup
    getDb();
    console.log(`GS Karuganda server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
