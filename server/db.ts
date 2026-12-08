import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type ActivityLogEntry,
  type AdmissionApplication,
  type Announcement,
  type AttendanceRecord,
  type ChatThread,
  type ClassDeliberationDeduction,
  type DeliberationVerdict,
  type DirectConversation,
  type DisciplineSummary,
  type FeePayment,
  type FriendRequest,
  type GradeRecord,
  type HomeMediaSettings,
  type SchoolClass,
  type SchoolCombination,
  type SchoolContactsSettings,
  type SchoolLevel,
  type Student,
  type StudentDisciplineDeduction,
  type StudentNewsItem,
  type TuitionOverviewItem,
  type UserProfile,
  type UserRole,
  type UserSessionInfo,
} from '../src/types/school.ts';

export interface StoredUser extends UserProfile {
  passwordHash: string;
}

export interface StoredSession {
  id: string;
  userId: string;
  role: UserRole;
  deviceLabel: string;
  browser: string;
  os: string;
  ipAddress: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
}

export interface StoredChatThread extends ChatThread {
  visitorToken: string;
}

export interface SchoolDatabase {
  sessionSecret: string;
  users: StoredUser[];
  sessions?: StoredSession[];
  deletedTeachers: StoredUser[];
  classes: SchoolClass[];
  combinations: SchoolCombination[];
  students: Student[];
  attendance: AttendanceRecord[];
  grades: GradeRecord[];
  payments: FeePayment[];
  admissions: AdmissionApplication[];
  announcements: Announcement[];
  studentNews: StudentNewsItem[];
  studentDisciplineDeductions: StudentDisciplineDeduction[];
  classDeliberationDeductions: ClassDeliberationDeduction[];
  deliberationVerdicts?: DeliberationVerdict[];
  chatThreads?: StoredChatThread[];
  friendRequests?: FriendRequest[];
  directConversations?: DirectConversation[];
  activityLogs?: ActivityLogEntry[];
  homeMedia: HomeMediaSettings;
  tuitionOverview: TuitionOverviewItem[];
  contacts: SchoolContactsSettings;
  legacyAnnouncementsCleared?: boolean;
  defaultStudentsCleared?: boolean;
  directorV1Migrated?: boolean;
  adminCredentialsCustomized?: boolean;
}

export function createDefaultContacts(): SchoolContactsSettings {
  return {
    campusTitle: 'Groupe Scolaire Karuganda',
    campusAddress: 'Karuganda Sector, Rwanda',
    officeHoursWeekday: 'Monday – Friday: 07:30 – 17:00',
    officeHoursWeekend: 'Saturday Registrar Desk: 08:30 – 12:30',
    primaryPhone: '+250 788 412 900',
    primaryEmail: 'elietuyishime01@gmail.com',
    additionalContacts: [],
  };
}

export function createDefaultTuitionOverview(): TuitionOverviewItem[] {
  return [
    {
      id: 'tui-nursery',
      label: 'Nursery (N1 – N3)',
      amountRwf: 35000,
      periodLabel: '/ term',
      note: 'Early childhood foundation',
    },
    {
      id: 'tui-primary',
      label: 'Primary (P1 – P6)',
      amountRwf: 45000,
      periodLabel: '/ term',
      note: 'Primary bilingual curriculum',
    },
    {
      id: 'tui-hp',
      label: 'Humanity & Politics · Stream 2 (S4–S6)',
      amountRwf: 85000,
      periodLabel: '/ term',
      note: 'Upper secondary combination',
    },
  ];
}

export function createDefaultHomeMedia(): HomeMediaSettings {
  return {
    logoImageUrl: '',
    heroImageUrl: '',
    primaryImageUrl: '',
    humanitiesImageUrl: '',
    libraryImageUrl: '',
    morePhotosUrl: '',
    morePhotosLabel: 'View More Campus Photos',
    galleryEnabledForVisitors: true,
    galleryPhotos: [],
  };
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'school-db.json');

export function getUploadsDir(): string {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  return UPLOADS_DIR;
}

export function saveUploadedPhoto(input: string, prefix: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/')) {
    return trimmed;
  }
  const match = trimmed.match(
    /^data:image\/(png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml)(?:;[^;,]+)*;base64,([\s\S]+)$/i
  );
  if (!match) {
    return null;
  }
  const rawExt = match[1].toLowerCase();
  const ext =
    rawExt === 'png'
      ? 'png'
      : rawExt === 'webp'
        ? 'webp'
        : rawExt === 'gif'
          ? 'gif'
          : rawExt === 'bmp'
            ? 'bmp'
            : rawExt === 'avif'
              ? 'avif'
              : rawExt === 'svg+xml'
                ? 'svg'
                : 'jpg';
  const cleanedB64 = match[2].replace(/\s+/g, '');
  if (!cleanedB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedB64)) {
    return null;
  }
  const buf = Buffer.from(cleanedB64, 'base64');
  if (buf.length === 0 || buf.length > 16 * 1024 * 1024) {
    return null;
  }
  const dir = getUploadsDir();
  const filename = `${prefix}-${crypto.randomUUID().slice(0, 10)}.${ext}`;
  fs.writeFileSync(path.join(dir, filename), buf);
  return `/uploads/${filename}`;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function computeGradeLetter(score: number): { gradeLetter: string; remark: string } {
  if (score >= 85) return { gradeLetter: 'A', remark: 'Competent · Distinction' };
  if (score >= 70) return { gradeLetter: 'B', remark: 'Competent · Very Good' };
  if (score >= 55) return { gradeLetter: 'C', remark: 'Competent · Satisfactory' };
  if (score >= 50) return { gradeLetter: 'D', remark: 'Competent · Pass' };
  return { gradeLetter: 'F', remark: 'Not Yet Competent' };
}

export function computeStudentDisciplineSummary(
  db: SchoolDatabase,
  student: Student,
  term: AcademicTerm
): DisciplineSummary {
  const maxScore = DISCIPLINE_MAX_SCORE;
  const stuDed = (db.studentDisciplineDeductions || []).find(
    (d) => d.studentId === student.id && d.term === term
  );
  const clsDed = (db.classDeliberationDeductions || []).find(
    (d) => d.className === student.className && d.term === term
  );
  const teacherDeduction = stuDed
    ? Math.max(0, Math.min(maxScore, Math.round(stuDed.pointsRemoved)))
    : 0;
  const adminClassDeduction = clsDed
    ? Math.max(0, Math.min(maxScore, Math.round(clsDed.pointsRemoved)))
    : 0;
  const finalScore = Math.max(0, maxScore - teacherDeduction - adminClassDeduction);
  return {
    term,
    maxScore,
    teacherDeduction,
    teacherReason: stuDed?.reason,
    adminClassDeduction,
    adminClassReason: clsDed?.reason,
    finalScore,
  };
}

export function inferLevelFromClass(className: string): SchoolLevel {
  if (className.startsWith('N')) return 'Nursery';
  if (className.startsWith('P')) return 'Primary';
  return 'Humanity & Politics';
}

export function getSubjectsForLevel(
  level: string,
  combinations?: SchoolCombination[]
): string[] {
  if (level === 'Nursery') {
    return ['Early Literacy', 'Numeracy Foundations', 'Kinyarwanda Songs & Speech', 'Creative Arts'];
  }
  if (level === 'Primary') {
    return ['Mathematics', 'English', 'Kinyarwanda', 'Science & Elementary Tech', 'Social & Religious Studies'];
  }
  if (Array.isArray(combinations)) {
    const lower = level.trim().toLowerCase();
    const matched = combinations.find(
      (c) => c.name.toLowerCase() === lower || c.code.toLowerCase() === lower
    );
    if (matched && matched.subjects.length > 0) {
      return [...matched.subjects];
    }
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

export function createDefaultCombinations(): SchoolCombination[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: 'comb-hp',
      name: 'Humanity & Politics',
      code: 'H&P',
      stream: 'Stream 2',
      description:
        'Dedicated Humanity & Politics (Stream 2) track covering History, Political Thought, Geography, Economics, Literature in English, and General Studies.',
      defaultTermFee: 85000,
      subjects: getSubjectsForLevel('Humanity & Politics'),
      createdAt: nowIso,
    },
  ];
}

export function createDefaultClasses(): SchoolClass[] {
  const nowIso = new Date().toISOString();
  const nurserySubjects = getSubjectsForLevel('Nursery');
  const primarySubjects = getSubjectsForLevel('Primary');
  const hpSubjects = getSubjectsForLevel('Humanity & Politics');

  const entries: Array<{
    name: string;
    level: SchoolLevel;
    stream: string;
    fee: number;
    subjects: string[];
    combination?: string;
  }> = [
    { name: 'N1', level: 'Nursery', stream: 'A', fee: 35000, subjects: nurserySubjects },
    { name: 'N2', level: 'Nursery', stream: 'A', fee: 35000, subjects: nurserySubjects },
    { name: 'N3', level: 'Nursery', stream: 'A', fee: 35000, subjects: nurserySubjects },
    { name: 'P1', level: 'Primary', stream: 'A', fee: 45000, subjects: primarySubjects },
    { name: 'P2', level: 'Primary', stream: 'A', fee: 45000, subjects: primarySubjects },
    { name: 'P3', level: 'Primary', stream: 'A', fee: 45000, subjects: primarySubjects },
    { name: 'P4', level: 'Primary', stream: 'A', fee: 45000, subjects: primarySubjects },
    { name: 'P5', level: 'Primary', stream: 'B', fee: 45000, subjects: primarySubjects },
    { name: 'P6', level: 'Primary', stream: 'A', fee: 45000, subjects: primarySubjects },
    {
      name: 'S4 (H&P)',
      level: 'Humanity & Politics',
      stream: 'Stream 2',
      fee: 85000,
      subjects: hpSubjects,
      combination: 'Humanity & Politics',
    },
    {
      name: 'S5 (H&P)',
      level: 'Humanity & Politics',
      stream: 'Stream 2',
      fee: 85000,
      subjects: hpSubjects,
      combination: 'Humanity & Politics',
    },
    {
      name: 'S6 (H&P)',
      level: 'Humanity & Politics',
      stream: 'Stream 2',
      fee: 85000,
      subjects: hpSubjects,
      combination: 'Humanity & Politics',
    },
  ];

  return entries.map((e, idx) => ({
    id: `cls-default-${idx + 1}`,
    name: e.name,
    level: e.level,
    stream: e.stream,
    combination: e.combination,
    defaultTermFee: e.fee,
    subjects: [...e.subjects],
    createdAt: nowIso,
  }));
}

function getRecentSchoolDates(count: number): string[] {
  const dates: string[] = [];
  const d = new Date();
  while (dates.length < count) {
    const day = d.getDay();
    if (day !== 0 && day !== 6) {
      dates.push(d.toISOString().slice(0, 10));
    }
    d.setDate(d.getDate() - 1);
  }
  return dates.reverse();
}

function createInitialDatabase(): SchoolDatabase {
  const adminEmail = (process.env.ADMIN_EMAIL || 'elietuyishime01@gmail.com').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD || 'Elie@12345';
  const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

  const nowIso = new Date().toISOString();

  const adminUser: StoredUser = {
    id: 'usr-admin-1',
    email: adminEmail,
    fullName: 'Elie Tuyishime',
    phone: '+250 788 412 900',
    role: 'admin',
    linkedStudentIds: [],
    createdAt: nowIso,
    passwordHash: hashPassword(adminPassword),
  };

  const students: Student[] = [];
  const attendance: AttendanceRecord[] = [];
  const grades: GradeRecord[] = [];
  const payments: FeePayment[] = [];
  const admissions: AdmissionApplication[] = [];
  const announcements: Announcement[] = [];

  return {
    sessionSecret,
    users: [adminUser],
    sessions: [],
    deletedTeachers: [],
    classes: createDefaultClasses(),
    combinations: createDefaultCombinations(),
    students,
    attendance,
    grades,
    payments,
    admissions,
    announcements,
    studentNews: [],
    studentDisciplineDeductions: [],
    classDeliberationDeductions: [],
    deliberationVerdicts: [],
    chatThreads: [],
    friendRequests: [],
    directConversations: [],
    activityLogs: [],
    homeMedia: createDefaultHomeMedia(),
    tuitionOverview: createDefaultTuitionOverview(),
    contacts: createDefaultContacts(),
    legacyAnnouncementsCleared: true,
    defaultStudentsCleared: true,
  };
}

let cachedDb: SchoolDatabase | null = null;
let dbVersion = 1;

export function getDbVersion(): number {
  return dbVersion;
}

export function getDb(): SchoolDatabase {
  if (cachedDb) return cachedDb;
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_PATH)) {
    cachedDb = createInitialDatabase();
    saveDb(cachedDb);
    return cachedDb;
  }
  const raw = fs.readFileSync(DB_PATH, 'utf-8');
  cachedDb = JSON.parse(raw) as SchoolDatabase;
  // Migrate any legacy seeded Secondary records to Humanity & Politics (Stream 2)
  let migrated = false;
  const hpSubjects = getSubjectsForLevel('Humanity & Politics');
  for (const s of cachedDb.students) {
    if ((s.level as string) === 'Secondary') {
      s.level = 'Humanity & Politics';
      s.combination = 'Humanity & Politics';
      s.stream = 'Stream 2';
      if (s.className === 'S1') s.className = 'S4 (H&P)';
      else if (s.className === 'S2') s.className = 'S5 (H&P)';
      else if (s.className === 'S3') s.className = 'S6 (H&P)';
      cachedDb.grades = cachedDb.grades.filter((g) => g.studentId !== s.id);
      hpSubjects.forEach((subject, subIdx) => {
        const score = Math.min(96, 74 + ((subIdx * 5) % 19));
        const { gradeLetter, remark } = computeGradeLetter(score);
        cachedDb!.grades.push({
          id: `grd-${s.id}-T2-${subIdx}`,
          studentId: s.id,
          term: 'Term II',
          academicYear: '2026',
          subject,
          score,
          maxScore: 100,
          gradeLetter,
          remark,
          updatedAt: new Date().toISOString(),
        });
      });
      migrated = true;
    }
  }
  for (const a of cachedDb.admissions) {
    if (a.applyingClass === 'S1') {
      a.applyingClass = 'S4 (H&P)';
      migrated = true;
    } else if (a.applyingClass === 'S2') {
      a.applyingClass = 'S5 (H&P)';
      migrated = true;
    }
  }
  if (!Array.isArray(cachedDb.classes)) {
    cachedDb.classes = createDefaultClasses();
    migrated = true;
  }
  if (!Array.isArray(cachedDb.deletedTeachers)) {
    cachedDb.deletedTeachers = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.combinations) || cachedDb.combinations.length === 0) {
    cachedDb.combinations = createDefaultCombinations();
    migrated = true;
  }
  for (const s of cachedDb.students) {
    if (!cachedDb.classes.some((c) => c.name === s.className)) {
      const level = s.level || inferLevelFromClass(s.className);
      cachedDb.classes.push({
        id: `cls-sync-${crypto.randomUUID().slice(0, 6)}`,
        name: s.className,
        level,
        stream: s.stream || (level === 'Humanity & Politics' ? 'Stream 2' : 'A'),
        combination: level === 'Humanity & Politics' ? 'Humanity & Politics' : undefined,
        defaultTermFee: s.termFeeTotal || (level === 'Nursery' ? 35000 : level === 'Primary' ? 45000 : 85000),
        subjects: getSubjectsForLevel(level),
        createdAt: new Date().toISOString(),
      });
      migrated = true;
    }
  }
  if (!cachedDb.homeMedia) {
    cachedDb.homeMedia = createDefaultHomeMedia();
    migrated = true;
  } else {
    if (cachedDb.homeMedia.galleryEnabledForVisitors !== true) {
      cachedDb.homeMedia.galleryEnabledForVisitors = true;
      migrated = true;
    }
    const hm = cachedDb.homeMedia;
    for (const slot of ['heroImageUrl', 'primaryImageUrl', 'humanitiesImageUrl', 'libraryImageUrl'] as const) {
      if (typeof hm[slot] === 'string' && hm[slot].startsWith('/src/assets/')) {
        hm[slot] = '';
        migrated = true;
      }
    }
    if (Array.isArray(hm.galleryPhotos)) {
      const cleaned = hm.galleryPhotos
        .filter((p) => !String(p.imageUrl || '').startsWith('/src/assets/'))
        .map((p) => (p.visibleToVisitors === false ? { ...p, visibleToVisitors: true } : p));
      if (
        cleaned.length !== hm.galleryPhotos.length ||
        hm.galleryPhotos.some((p) => p.visibleToVisitors === false)
      ) {
        hm.galleryPhotos = cleaned;
        migrated = true;
      }
    }
  }
  if (!Array.isArray(cachedDb.tuitionOverview)) {
    cachedDb.tuitionOverview = createDefaultTuitionOverview();
    migrated = true;
  }
  if (!Array.isArray(cachedDb.studentNews)) {
    cachedDb.studentNews = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.studentDisciplineDeductions)) {
    cachedDb.studentDisciplineDeductions = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.classDeliberationDeductions)) {
    cachedDb.classDeliberationDeductions = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.deliberationVerdicts)) {
    cachedDb.deliberationVerdicts = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.chatThreads)) {
    cachedDb.chatThreads = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.friendRequests)) {
    cachedDb.friendRequests = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.directConversations)) {
    cachedDb.directConversations = [];
    migrated = true;
  }
  if (!cachedDb.contacts) {
    cachedDb.contacts = createDefaultContacts();
    migrated = true;
  } else if (
    cachedDb.contacts.primaryEmail === 'elietuyishime92@mail.com' ||
    cachedDb.contacts.primaryEmail === 'elietuyishime92@gmail.com'
  ) {
    cachedDb.contacts.primaryEmail = 'elietuyishime01@gmail.com';
    migrated = true;
  }
  const targetAdminEmail = (process.env.ADMIN_EMAIL || 'elietuyishime01@gmail.com')
    .trim()
    .toLowerCase();
  const targetAdminPassword = process.env.ADMIN_INITIAL_PASSWORD || 'Elie@12345';
  const primaryAdmin =
    cachedDb.users.find((u) => u.id === 'usr-admin-1') ||
    cachedDb.users.find((u) => u.role === 'admin');
  if (primaryAdmin && !cachedDb.adminCredentialsCustomized) {
    if (
      !cachedDb.directorV1Migrated &&
      (primaryAdmin.email.toLowerCase() !== targetAdminEmail ||
        !verifyPassword(targetAdminPassword, primaryAdmin.passwordHash))
    ) {
      cachedDb.users = cachedDb.users.filter(
        (u) => u.id === primaryAdmin.id || u.email.toLowerCase() !== targetAdminEmail
      );
      primaryAdmin.id = 'usr-admin-1';
      primaryAdmin.email = targetAdminEmail;
      primaryAdmin.fullName = 'Elie Tuyishime (Director of the School)';
      primaryAdmin.role = 'admin';
      primaryAdmin.passwordHash = hashPassword(targetAdminPassword);
      cachedDb.directorV1Migrated = true;
      migrated = true;
    } else if (!cachedDb.directorV1Migrated) {
      if (primaryAdmin.role !== 'admin') {
        primaryAdmin.role = 'admin';
      }
      cachedDb.directorV1Migrated = true;
      migrated = true;
    }
  } else if (!primaryAdmin) {
    cachedDb.users.unshift({
      id: 'usr-admin-1',
      email: targetAdminEmail,
      fullName: 'Elie Tuyishime (Director of the School)',
      phone: '+250 788 412 900',
      role: 'admin',
      linkedStudentIds: [],
      emailVerified: true,
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(targetAdminPassword),
    });
    cachedDb.directorV1Migrated = true;
    migrated = true;
  }
  if (!Array.isArray(cachedDb.activityLogs)) {
    cachedDb.activityLogs = [];
    migrated = true;
  }
  if (!Array.isArray(cachedDb.sessions)) {
    cachedDb.sessions = [];
    migrated = true;
  } else if (pruneExpiredSessions(cachedDb)) {
    migrated = true;
  }
  if (!cachedDb.homeMedia || typeof cachedDb.homeMedia.logoImageUrl !== 'string') {
    cachedDb.homeMedia = {
      ...createDefaultHomeMedia(),
      ...(cachedDb.homeMedia || {}),
      logoImageUrl: typeof cachedDb.homeMedia?.logoImageUrl === 'string' ? cachedDb.homeMedia.logoImageUrl : '',
    };
    migrated = true;
  }
  if (!cachedDb.defaultStudentsCleared) {
    const defaultStudentIds = new Set([
      'stu-001',
      'stu-002',
      'stu-003',
      'stu-004',
      'stu-005',
      'stu-006',
      'stu-007',
      'stu-008',
      'stu-009',
      'stu-010',
    ]);
    const defaultAdmissionIds = new Set(['adm-001', 'adm-002', 'adm-003']);
    cachedDb.students = (cachedDb.students || []).filter((s) => !defaultStudentIds.has(s.id));
    cachedDb.attendance = (cachedDb.attendance || []).filter(
      (a) => !defaultStudentIds.has(a.studentId)
    );
    cachedDb.grades = (cachedDb.grades || []).filter((g) => !defaultStudentIds.has(g.studentId));
    cachedDb.payments = (cachedDb.payments || []).filter(
      (p) => !defaultStudentIds.has(p.studentId)
    );
    cachedDb.studentNews = (cachedDb.studentNews || []).filter(
      (n) => !defaultStudentIds.has(n.studentId)
    );
    cachedDb.studentDisciplineDeductions = (cachedDb.studentDisciplineDeductions || []).filter(
      (d) => !defaultStudentIds.has(d.studentId)
    );
    cachedDb.deliberationVerdicts = (cachedDb.deliberationVerdicts || []).filter(
      (v) => !defaultStudentIds.has(v.studentId)
    );
    cachedDb.admissions = (cachedDb.admissions || []).filter(
      (a) => !defaultAdmissionIds.has(a.id)
    );
    cachedDb.users = (cachedDb.users || []).map((u) => ({
      ...u,
      linkedStudentIds: (u.linkedStudentIds || []).filter((sid) => !defaultStudentIds.has(sid)),
    }));
    cachedDb.defaultStudentsCleared = true;
    migrated = true;
  }
  if (!cachedDb.legacyAnnouncementsCleared) {
    const legacyIds = new Set(['ann-001', 'ann-002', 'ann-003', 'ann-004']);
    cachedDb.announcements = cachedDb.announcements.filter((a) => !legacyIds.has(a.id));
    cachedDb.legacyAnnouncementsCleared = true;
    migrated = true;
  }
  if (migrated) {
    saveDb(cachedDb);
  }
  return cachedDb;
}

export function saveDb(
  db: SchoolDatabase,
  options: { bumpVersion?: boolean } = {}
): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db), 'utf-8');
  fs.renameSync(tmpPath, DB_PATH);
  cachedDb = db;
  if (options.bumpVersion !== false) {
    dbVersion += 1;
  }
}

export function pruneExpiredSessions(db: SchoolDatabase): boolean {
  if (!Array.isArray(db.sessions)) {
    db.sessions = [];
    return false;
  }
  const now = Date.now();
  const validUserIds = new Set(db.users.map((u) => u.id));
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => {
    const exp = Date.parse(s.expiresAt);
    return Number.isFinite(exp) && exp > now && validUserIds.has(s.userId);
  });
  return db.sessions.length !== before;
}

export function revokeUserSessions(
  db: SchoolDatabase,
  userId: string,
  exceptSessionId?: string
): string[] {
  if (!Array.isArray(db.sessions)) {
    db.sessions = [];
    return [];
  }
  const revokedIds: string[] = [];
  db.sessions = db.sessions.filter((s) => {
    if (s.userId === userId && s.id !== exceptSessionId) {
      revokedIds.push(s.id);
      return false;
    }
    return true;
  });
  return revokedIds;
}

export function toPublicSession(
  session: StoredSession,
  currentSessionId?: string
): UserSessionInfo {
  return {
    id: session.id,
    userId: session.userId,
    role: session.role,
    deviceLabel: session.deviceLabel,
    browser: session.browser,
    os: session.os,
    ipAddress: session.ipAddress,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
    expiresAt: session.expiresAt,
    isCurrent: Boolean(currentSessionId && session.id === currentSessionId),
  };
}

export function toPublicUser(user: StoredUser): UserProfile {
  const { passwordHash: _removed, ...profile } = user;
  return profile;
}

export function toPublicChatThread(thread: StoredChatThread): ChatThread {
  const { visitorToken: _removed, ...publicThread } = thread;
  return publicThread;
}
