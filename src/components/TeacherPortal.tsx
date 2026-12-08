import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  Camera,
  CheckCircle2,
  Clock,
  FileSpreadsheet,
  LogOut,
  MessageSquare,
  Pencil,
  RefreshCw,
  Save,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { apiFetch, CLASS_OPTIONS, getSubjectsForClass, STREAM_OPTIONS } from '../lib/api';
import {
  computeCompetitionRanks,
  computeStudentAcademicSummary,
  getEffectiveClassSubjects,
  type RankEntry,
  type StudentAcademicSummary,
} from '../lib/academicStats';
import {
  computeCamisEvaluation,
  formatStaffRoleLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import {
  DISCIPLINE_MAX_SCORE,
  TEACHER_STAFF_ROLES,
  type AcademicTerm,
  type AttendanceRecord,
  type AttendanceStatus,
  type CamisDecision,
  type ClassDeliberationDeduction,
  type DeliberationVerdict,
  type DisciplineSummary,
  type GradeRecord,
  type HomeMediaSettings,
  type PublicOverviewResponse,
  type SchoolClass,
  type SchoolCombination,
  type SchoolLevel,
  type Student,
  type StudentDisciplineDeduction,
  type TeacherStaffRole,
  type UserProfile,
} from '../types/school';
import { AcademicBridgePanel } from './AcademicBridgePanel';
import { CampusGalleryModal } from './CampusGalleryModal';
import { DodDisciplinePanel } from './DodDisciplinePanel';
import { FriendsChatPanel } from './FriendsChatPanel';
import { PhotoUploadField } from './PhotoUploadField';
import { ReportCardModal } from './ReportCardModal';
import { SchoolLogo } from './SchoolLogo';
import { SessionsModal } from './SessionsModal';

interface TeacherPortalProps {
  user: UserProfile;
  logoUrl?: string;
  homeMedia?: HomeMediaSettings;
  refreshTick?: number;
  onBackToSite: () => void;
  onLogout: () => void;
  onUserUpdate: (user: UserProfile) => void;
}

interface TeacherWorkspaceResponse {
  classes: SchoolClass[];
  students: Student[];
  grades: GradeRecord[];
  studentDisciplineDeductions?: StudentDisciplineDeduction[];
  classDeliberationDeductions?: ClassDeliberationDeduction[];
  deliberationVerdicts?: DeliberationVerdict[];
}

export function TeacherPortal({
  user,
  logoUrl,
  homeMedia,
  refreshTick = 0,
  onBackToSite,
  onLogout,
  onUserUpdate,
}: TeacherPortalProps) {
  const { lang, t } = useLanguage();
  const marksDirtyRef = useRef(false);
  const attDirtyRef = useRef(false);
  const studentsRef = useRef<Student[]>([]);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [socialBadgeCount, setSocialBadgeCount] = useState(0);
  const teacherStatus = user.teacherStatus || 'Pending';
  const isApproved = teacherStatus === 'Approved';
  const isDirectorOfStudies =
    isApproved && (user.staffRole || 'Just Teacher') === 'Director of Studies';
  const isDirectorOfDiscipline =
    isApproved && (user.staffRole || 'Just Teacher') === 'Director of Discipline';
  const defaultRoleTab: 'academic-bridge' | 'dod-discipline' | 'marks' = isDirectorOfStudies
    ? 'academic-bridge'
    : isDirectorOfDiscipline
      ? 'dod-discipline'
      : 'marks';

  const prevTeacherStatusRef = useRef<string>(user.teacherStatus || 'Pending');
  const [workspaceTab, setWorkspaceTab] = useState<
    'academic-bridge' | 'dod-discipline' | 'marks' | 'attendance' | 'friends-chat'
  >(() => {
    try {
      const saved = window.sessionStorage.getItem(`gsk_teacher_tab_${user.id}`);
      if (saved === 'dos-classes' || saved === 'academic-bridge') {
        if ((user.staffRole || 'Just Teacher') === 'Director of Studies') {
          return 'academic-bridge';
        }
      } else if (saved === 'dod-discipline') {
        if ((user.staffRole || 'Just Teacher') === 'Director of Discipline') {
          return 'dod-discipline';
        }
      } else if (saved === 'friends-chat' || saved === 'attendance') {
        return saved;
      } else if (saved === 'marks' && (user.staffRole || 'Just Teacher') !== 'Director of Discipline') {
        return 'marks';
      }
    } catch {
      // Ignore storage read issues
    }
    if ((user.teacherStatus || 'Pending') === 'Approved') {
      if ((user.staffRole || 'Just Teacher') === 'Director of Studies') return 'academic-bridge';
      if ((user.staffRole || 'Just Teacher') === 'Director of Discipline') return 'dod-discipline';
    }
    return (user.staffRole || 'Just Teacher') === 'Director of Discipline'
      ? 'dod-discipline'
      : 'marks';
  });
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [combinations, setCombinations] = useState<SchoolCombination[]>([]);
  const [publicClassNames, setPublicClassNames] = useState<string[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [grades, setGrades] = useState<GradeRecord[]>([]);
  const [studentDisciplineDeductions, setStudentDisciplineDeductions] = useState<
    StudentDisciplineDeduction[]
  >([]);
  const [classDeliberationDeductions, setClassDeliberationDeductions] = useState<
    ClassDeliberationDeduction[]
  >([]);
  const [deliberationVerdicts, setDeliberationVerdicts] = useState<DeliberationVerdict[]>([]);
  const [selectedClassName, setSelectedClassName] = useState<string>(user.preferredClass || '');
  const [teacherLevelFilter, setTeacherLevelFilter] = useState<string>('ALL');
  const [selectedTerm, setSelectedTerm] = useState<AcademicTerm>('Term II');
  const [studentSearch, setStudentSearch] = useState('');
  const [matrixInputs, setMatrixInputs] = useState<Record<string, Record<string, string>>>({});
  const [disciplineInputs, setDisciplineInputs] = useState<Record<string, string>>({});
  const [disciplineReasons, setDisciplineReasons] = useState<Record<string, string>>({});
  const [attDate, setAttDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [attSearch, setAttSearch] = useState('');
  const [attStatusMap, setAttStatusMap] = useState<Record<string, AttendanceStatus>>({});
  const [attNoteMap, setAttNoteMap] = useState<Record<string, string>>({});
  const [attSaving, setAttSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reportStudent, setReportStudent] = useState<Student | null>(null);
  const [teacherSortByRank, setTeacherSortByRank] = useState<'roster' | 'rank'>('roster');

  // Teacher Edit Profile Modal state
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profFullName, setProfFullName] = useState(user.fullName);
  const [profPhone, setProfPhone] = useState(user.phone);
  const [profEmail, setProfEmail] = useState(user.email);
  const [profStaffRole, setProfStaffRole] = useState<TeacherStaffRole>(
    user.staffRole || 'Just Teacher'
  );
  const [profSpecialty, setProfSpecialty] = useState(user.subjectSpecialty || '');
  const [profPreferredClass, setProfPreferredClass] = useState(user.preferredClass || '');
  const [profPhoto, setProfPhoto] = useState(user.photoUrl || '');
  const [profPassword, setProfPassword] = useState('');
  const [profError, setProfError] = useState<string | null>(null);
  const [profSaving, setProfSaving] = useState(false);

  // Director of Studies: Class & Student Management state
  const [dosNewClassName, setDosNewClassName] = useState('');
  const [dosNewSubClasses, setDosNewSubClasses] = useState('');
  const [dosNewLevel, setDosNewLevel] = useState<SchoolLevel>('Primary');
  const [dosNewFee, setDosNewFee] = useState('45000');
  const [dosNewSubjects, setDosNewSubjects] = useState('');
  const [dosClassSaving, setDosClassSaving] = useState(false);
  const [editingClass, setEditingClass] = useState<SchoolClass | null>(null);
  const [editClassName, setEditClassName] = useState('');
  const [editClassStream, setEditClassStream] = useState('');
  const [editClassSubjects, setEditClassSubjects] = useState('');
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [stuFirstName, setStuFirstName] = useState('');
  const [stuLastName, setStuLastName] = useState('');
  const [stuGender, setStuGender] = useState<'Female' | 'Male'>('Female');
  const [stuDob, setStuDob] = useState('2014-01-01');
  const [stuClass, setStuClass] = useState('P1');
  const [stuStream, setStuStream] = useState('A');
  const [stuGuardianName, setStuGuardianName] = useState('');
  const [stuGuardianPhone, setStuGuardianPhone] = useState('');
  const [stuAddress, setStuAddress] = useState('Karuganda Sector');
  const [stuStatus, setStuStatus] = useState<'Active' | 'Graduated' | 'Transferred'>('Active');
  const [stuPhoto, setStuPhoto] = useState('');
  const [stuGuardianPhoto, setStuGuardianPhoto] = useState('');
  const [stuModalError, setStuModalError] = useState<string | null>(null);
  const [stuSaving, setStuSaving] = useState(false);

  useEffect(() => {
    if (isDirectorOfDiscipline && workspaceTab === 'marks') {
      setWorkspaceTab('dod-discipline');
    }
  }, [isDirectorOfDiscipline, workspaceTab]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`gsk_teacher_tab_${user.id}`, workspaceTab);
    } catch {
      // Ignore storage write issues
    }
  }, [workspaceTab, user.id]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4000);
  }

  function openEditProfileModal() {
    setProfFullName(user.fullName);
    setProfPhone(user.phone);
    setProfEmail(user.email);
    setProfStaffRole(user.staffRole || 'Just Teacher');
    setProfSpecialty(user.subjectSpecialty || '');
    setProfPreferredClass(user.preferredClass || '');
    setProfPhoto(user.photoUrl || '');
    setProfPassword('');
    setProfError(null);
    setProfileModalOpen(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfError(null);
    setProfSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/teacher/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: profFullName.trim(),
          phone: profPhone.trim(),
          email: profEmail.trim(),
          staffRole: profStaffRole,
          subjectSpecialty: profSpecialty.trim(),
          preferredClass: profPreferredClass.trim(),
          photoDataUrl: profPhoto.trim() || undefined,
          newPassword: profPassword || undefined,
        }),
      });
      onUserUpdate(res.user);
      setProfileModalOpen(false);
      showToast('Your teacher profile has been updated.');
    } catch (err) {
      setProfError(err instanceof Error ? err.message : 'Unable to update teacher profile.');
    } finally {
      setProfSaving(false);
    }
  }

  async function refreshApprovalAndWorkspace(options: { silent?: boolean } = {}) {
    if (!options.silent) {
      setCheckingStatus(true);
      setError(null);
    }
    try {
      const meRes = await apiFetch<{ user: UserProfile }>('/api/auth/me');
      if (JSON.stringify(meRes.user) !== JSON.stringify(user)) {
        onUserUpdate(meRes.user);
      }
      const nextStatus = meRes.user.teacherStatus || 'Pending';
      const becameApproved =
        prevTeacherStatusRef.current !== 'Approved' && nextStatus === 'Approved';
      prevTeacherStatusRef.current = nextStatus;

      if (nextStatus === 'Approved') {
        if (becameApproved) {
          if (meRes.user.staffRole === 'Director of Studies') {
            setWorkspaceTab('academic-bridge');
          } else if (meRes.user.staffRole === 'Director of Discipline') {
            setWorkspaceTab('dod-discipline');
          } else {
            setWorkspaceTab('marks');
          }
        }
        await loadWorkspace(meRes.user, options);
        if (workspaceTab === 'attendance' && selectedClassName) {
          await loadTeacherAttendance(attDate, selectedClassName, { silent: true });
        }
      } else if (!options.silent) {
        setLoading(false);
      }
      if (options.silent) {
        apiFetch<PublicOverviewResponse>('/api/public/overview')
          .then((res) => setPublicClassNames((res.classes || []).map((c) => c.name)))
          .catch(() => {});
      }
      apiFetch<{ totalUnread?: number; pendingIncomingCount?: number }>('/api/social/overview')
        .then((soc) => {
          setSocialBadgeCount((soc.totalUnread || 0) + (soc.pendingIncomingCount || 0));
        })
        .catch(() => {});
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to refresh account status.');
        setLoading(false);
      }
    } finally {
      if (!options.silent) {
        setCheckingStatus(false);
      }
    }
  }

  async function loadWorkspace(activeUser: UserProfile = user, options: { silent?: boolean } = {}) {
    if (!options.silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await apiFetch<TeacherWorkspaceResponse>('/api/teacher/workspace');
      setClasses(data.classes || []);
      setStudents(data.students || []);
      setGrades(data.grades || []);
      setStudentDisciplineDeductions(data.studentDisciplineDeductions || []);
      setClassDeliberationDeductions(data.classDeliberationDeductions || []);
      setDeliberationVerdicts(data.deliberationVerdicts || []);
      if (data.classes && data.classes.length > 0) {
        const preferred = activeUser.preferredClass;
        setSelectedClassName((prev) => {
          if (prev === 'ALL') return 'ALL';
          if (prev && data.classes.some((c) => c.name === prev)) return prev;
          if (preferred && data.classes.some((c) => c.name === preferred)) return preferred;
          return data.classes[0].name;
        });
      }
      if ((activeUser.staffRole || 'Just Teacher') === 'Director of Studies') {
        try {
          const combRes = await apiFetch<{ combinations: SchoolCombination[] }>(
            '/api/admin/combinations'
          );
          setCombinations(combRes.combinations || []);
        } catch {
          // Ignore if combinations endpoint unavailable
        }
      }
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load teacher marks workspace.');
      }
    } finally {
      if (!options.silent) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    void refreshApprovalAndWorkspace();
    apiFetch<PublicOverviewResponse>('/api/public/overview')
      .then((res) => setPublicClassNames((res.classes || []).map((c) => c.name)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (refreshTick > 0) {
      void refreshApprovalAndWorkspace({ silent: true });
    }
  }, [refreshTick]);

  const teacherLevelOptions = Array.from(
    new Set([
      'Primary',
      'Nursery',
      ...classes.map((c) => c.level).filter(Boolean),
    ])
  );

  const teacherFilteredClasses =
    teacherLevelFilter === 'ALL'
      ? classes
      : classes.filter((c) => c.level === teacherLevelFilter);

  const activeSingleClassName =
    selectedClassName && selectedClassName !== 'ALL'
      ? selectedClassName
      : teacherFilteredClasses[0]?.name || classes[0]?.name || '';

  const currentClass =
    selectedClassName !== 'ALL'
      ? classes.find((c) => c.name === selectedClassName) || null
      : null;
  const classSubjects = useMemo(
    () =>
      getEffectiveClassSubjects(currentClass, selectedClassName, students, grades, selectedTerm),
    [currentClass, selectedClassName, students, grades, selectedTerm]
  );

  const activeAdminClassDeduction = classDeliberationDeductions.find(
    (d) => d.className === selectedClassName && d.term === selectedTerm
  );
  const adminClassDedPoints = activeAdminClassDeduction
    ? Math.max(0, Math.min(DISCIPLINE_MAX_SCORE, activeAdminClassDeduction.pointsRemoved))
    : 0;

  const teacherRegisteredStudents = students.filter((s) => {
    if (teacherLevelFilter !== 'ALL') {
      const cls = classes.find((c) => c.name === s.className);
      const stuLevel = s.level || cls?.level;
      if (stuLevel !== teacherLevelFilter && cls?.level !== teacherLevelFilter) return false;
    }
    if (selectedClassName && selectedClassName !== 'ALL' && s.className !== selectedClassName) {
      return false;
    }
    const q = studentSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
      s.regNo.toLowerCase().includes(q) ||
      s.className.toLowerCase().includes(q)
    );
  });

  const classStudents =
    selectedClassName === 'ALL'
      ? []
      : teacherRegisteredStudents.filter((s) => s.className === selectedClassName);

  const teacherSingleClassComputed = useMemo(() => {
    if (!selectedClassName || selectedClassName === 'ALL') {
      return {
        statsById: {} as Record<string, StudentAcademicSummary>,
        ranksById: {} as Record<string, RankEntry>,
        sortedStudents: [] as Student[],
        classMeanAverage: null as number | null,
      };
    }
    const allClassStudents = students.filter((s) => s.className === selectedClassName);
    const statsById: Record<string, StudentAcademicSummary> = {};
    const rankInputs: Array<{
      studentId: string;
      average: number | null;
      totalScored: number;
      scoredCount: number;
    }> = [];

    for (const s of allClassStudents) {
      const summary = computeStudentAcademicSummary(
        s,
        classSubjects,
        selectedTerm,
        grades,
        matrixInputs[s.id] || {}
      );
      statsById[s.id] = summary;
      rankInputs.push({
        studentId: s.id,
        average: summary.average,
        totalScored: summary.totalScored,
        scoredCount: summary.scoredCount,
      });
    }

    const ranksById = computeCompetitionRanks(rankInputs);
    const scored = rankInputs.filter((r) => r.scoredCount > 0 && r.average !== null);
    const classMeanAverage =
      scored.length > 0
        ? Math.round(
            (scored.reduce((sum, item) => sum + (item.average ?? 0), 0) / scored.length) * 10
          ) / 10
        : null;

    const sortedStudents =
      teacherSortByRank === 'rank'
        ? [...classStudents].sort((a, b) => {
            const rA = ranksById[a.id]?.rank ?? Number.MAX_SAFE_INTEGER;
            const rB = ranksById[b.id]?.rank ?? Number.MAX_SAFE_INTEGER;
            if (rA !== rB) return rA - rB;
            return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
          })
        : classStudents;

    return { statsById, ranksById, sortedStudents, classMeanAverage };
  }, [
    selectedClassName,
    students,
    classStudents,
    classSubjects,
    selectedTerm,
    grades,
    matrixInputs,
    teacherSortByRank,
  ]);

  const teacherAllClassesComputed = useMemo(() => {
    const statsById: Record<string, StudentAcademicSummary> = {};
    const ranksById: Record<string, RankEntry> = {};
    const byClass = new Map<string, Student[]>();
    for (const s of students) {
      const arr = byClass.get(s.className) || [];
      arr.push(s);
      byClass.set(s.className, arr);
    }
    for (const [clsName, clsStudents] of byClass.entries()) {
      const clsObj = classes.find((c) => c.name === clsName);
      const subjs = getEffectiveClassSubjects(clsObj, clsName, students, grades, selectedTerm);
      const inputs: Array<{
        studentId: string;
        average: number | null;
        totalScored: number;
        scoredCount: number;
      }> = [];
      for (const s of clsStudents) {
        const st = computeStudentAcademicSummary(s, subjs, selectedTerm, grades);
        statsById[s.id] = st;
        inputs.push({
          studentId: s.id,
          average: st.average,
          totalScored: st.totalScored,
          scoredCount: st.scoredCount,
        });
      }
      const clsRanks = computeCompetitionRanks(inputs);
      for (const s of clsStudents) {
        ranksById[s.id] = clsRanks[s.id];
      }
    }
    return { statsById, ranksById };
  }, [students, classes, grades, selectedTerm]);

  useEffect(() => {
    studentsRef.current = students;
  }, [students]);

  async function loadTeacherAttendance(
    date: string,
    className: string,
    options: { silent?: boolean } = {}
  ) {
    if (!className) return;
    try {
      const data = await apiFetch<{ date: string; records: AttendanceRecord[] }>(
        `/api/teacher/attendance?date=${encodeURIComponent(date)}&className=${encodeURIComponent(className)}`
      );
      if (options.silent && attDirtyRef.current) return;
      const classRoster = studentsRef.current.filter((st) => st.className === className);
      setAttStatusMap((prev) => {
        const nextStatus: Record<string, AttendanceStatus> = attDirtyRef.current ? { ...prev } : {};
        for (const s of classRoster) {
          if (attDirtyRef.current && nextStatus[s.id] !== undefined) continue;
          const rec = data.records.find((r) => r.studentId === s.id);
          nextStatus[s.id] = rec ? rec.status : 'Present';
        }
        return nextStatus;
      });
      setAttNoteMap((prev) => {
        const nextNote: Record<string, string> = attDirtyRef.current ? { ...prev } : {};
        for (const s of classRoster) {
          if (attDirtyRef.current && nextNote[s.id] !== undefined) continue;
          const rec = data.records.find((r) => r.studentId === s.id);
          nextNote[s.id] = rec?.note || '';
        }
        return nextNote;
      });
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load class attendance.');
      }
    }
  }

  useEffect(() => {
    attDirtyRef.current = false;
    if (isApproved && workspaceTab === 'attendance' && selectedClassName) {
      void loadTeacherAttendance(attDate, selectedClassName);
    }
  }, [isApproved, workspaceTab, attDate, selectedClassName]);

  useEffect(() => {
    if (!isApproved || workspaceTab !== 'attendance' || !selectedClassName) return;
    if (attDirtyRef.current) {
      const classRoster = students.filter((st) => st.className === selectedClassName);
      setAttStatusMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const s of classRoster) {
          if (next[s.id] === undefined) {
            next[s.id] = 'Present';
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setAttNoteMap((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const s of classRoster) {
          if (next[s.id] === undefined) {
            next[s.id] = '';
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    } else {
      void loadTeacherAttendance(attDate, selectedClassName, { silent: true });
    }
  }, [students]);

  useEffect(() => {
    marksDirtyRef.current = false;
  }, [selectedClassName, selectedTerm]);

  // Sync matrix & discipline inputs when selectedClassName, selectedTerm, students, grades, or deductions change
  useEffect(() => {
    if (!selectedClassName || selectedClassName === 'ALL' || !isApproved) return;
    if (marksDirtyRef.current) return;
    const nextMatrix: Record<string, Record<string, string>> = {};
    const nextDisc: Record<string, string> = {};
    const nextReasons: Record<string, string> = {};
    for (const s of students.filter((st) => st.className === selectedClassName)) {
      const row: Record<string, string> = {};
      for (const subject of classSubjects) {
        const existing = grades.find(
          (g) => g.studentId === s.id && g.term === selectedTerm && g.subject === subject
        );
        row[subject] = existing ? String(existing.score) : '';
      }
      nextMatrix[s.id] = row;

      const disc = studentDisciplineDeductions.find(
        (d) => d.studentId === s.id && d.term === selectedTerm
      );
      nextDisc[s.id] = disc && disc.pointsRemoved > 0 ? String(disc.pointsRemoved) : '';
      nextReasons[s.id] = disc?.reason || '';
    }
    setMatrixInputs(nextMatrix);
    setDisciplineInputs(nextDisc);
    setDisciplineReasons(nextReasons);
  }, [
    selectedClassName,
    selectedTerm,
    students,
    grades,
    studentDisciplineDeductions,
    isApproved,
    classes,
  ]);

  function handleCellChange(studentId: string, subject: string, value: string) {
    marksDirtyRef.current = true;
    setMatrixInputs((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        [subject]: value,
      },
    }));
  }

  function handleDisciplineChange(studentId: string, value: string) {
    marksDirtyRef.current = true;
    setDisciplineInputs((prev) => ({
      ...prev,
      [studentId]: value,
    }));
  }

  function handleDisciplineReasonChange(studentId: string, value: string) {
    marksDirtyRef.current = true;
    setDisciplineReasons((prev) => ({
      ...prev,
      [studentId]: value,
    }));
  }

  async function handleSaveAllMarks() {
    if (isDirectorOfDiscipline) {
      setError(
        'Director of Discipline has view-only access to classes and cannot add or edit academic marks.'
      );
      return;
    }
    setError(null);
    const classStudentList = students.filter((st) => st.className === selectedClassName);
    const gradeEntries: Array<{ studentId: string; subject: string; score: number }> = [];
    const disciplineEntries: Array<{ studentId: string; pointsRemoved: number; reason?: string }> =
      [];

    for (const s of classStudentList) {
      const row = matrixInputs[s.id] || {};
      for (const subject of classSubjects) {
        const raw = (row[subject] ?? '').trim();
        if (raw === '') continue;
        const score = Number(raw);
        if (Number.isNaN(score) || score < 0 || score > 100) {
          setError(
            `Please enter a valid mark between 0 and 100 for ${s.firstName} ${s.lastName} in ${subject}.`
          );
          return;
        }
        gradeEntries.push({ studentId: s.id, subject, score: Math.round(score) });
      }

      const rawDisc = (disciplineInputs[s.id] ?? '').trim();
      const discVal = rawDisc === '' ? 0 : Number(rawDisc);
      if (Number.isNaN(discVal) || discVal < 0 || discVal > DISCIPLINE_MAX_SCORE) {
        setError(
          `Discipline marks to remove must be between 0 and ${DISCIPLINE_MAX_SCORE} for ${s.firstName} ${s.lastName}.`
        );
        return;
      }
      const existingDisc = studentDisciplineDeductions.find(
        (d) => d.studentId === s.id && d.term === selectedTerm
      );
      const nextRoundedDisc = Math.round(discVal);
      const nextReason = (disciplineReasons[s.id] ?? '').trim();
      if (
        nextRoundedDisc > 0 ||
        (existingDisc &&
          (existingDisc.pointsRemoved !== nextRoundedDisc ||
            (existingDisc.reason || '') !== nextReason))
      ) {
        disciplineEntries.push({
          studentId: s.id,
          pointsRemoved: nextRoundedDisc,
          reason: nextReason || undefined,
        });
      }
    }

    if (gradeEntries.length === 0 && disciplineEntries.length === 0) {
      setError('Enter at least one subject mark or discipline deduction before saving.');
      return;
    }

    setSaving(true);
    try {
      let savedMarksCount = 0;
      if (gradeEntries.length > 0) {
        const res = await apiFetch<{ count: number; grades: GradeRecord[] }>(
          '/api/teacher/grades/matrix',
          {
            method: 'POST',
            body: JSON.stringify({
              term: selectedTerm,
              className: selectedClassName,
              entries: gradeEntries,
            }),
          }
        );
        setGrades(res.grades);
        savedMarksCount = res.count;
      }

      if (disciplineEntries.length > 0) {
        const discRes = await apiFetch<{
          studentDisciplineDeductions: StudentDisciplineDeduction[];
        }>('/api/teacher/discipline', {
          method: 'POST',
          body: JSON.stringify({
            term: selectedTerm,
            entries: disciplineEntries,
          }),
        });
        setStudentDisciplineDeductions(discRes.studentDisciplineDeductions);
      }

      marksDirtyRef.current = false;
      const parts: string[] = [];
      if (savedMarksCount > 0) parts.push(`${savedMarksCount} subject mark(s)`);
      if (disciplineEntries.length > 0)
        parts.push(`${disciplineEntries.length} discipline record(s)`);
      showToast(
        `Saved ${parts.join(' and ')} for ${selectedClassName} (${selectedTerm}). Reports updated.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save student marks.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAttendanceAndConduct() {
    setError(null);
    const targetStudents = students.filter((st) => st.className === selectedClassName);
    if (targetStudents.length === 0) {
      setError(`No enrolled learners found in ${selectedClassName}.`);
      return;
    }

    const entries: Array<{
      studentId: string;
      status: AttendanceStatus;
      note?: string;
      disciplineDeduction: number;
      disciplineReason?: string;
    }> = [];
    let lowDelibCount = 0;

    for (const s of targetStudents) {
      const rawDisc = (disciplineInputs[s.id] ?? '').trim();
      const parsedDisc = rawDisc === '' ? 0 : Math.round(Number(rawDisc));
      if (Number.isNaN(parsedDisc) || parsedDisc < 0 || parsedDisc > DISCIPLINE_MAX_SCORE) {
        setError(
          `Indiscipline deduction must be between 0 and ${DISCIPLINE_MAX_SCORE} for ${s.firstName} ${s.lastName}.`
        );
        return;
      }
      const finalConduct = Math.max(
        0,
        DISCIPLINE_MAX_SCORE - parsedDisc - adminClassDedPoints
      );
      if (finalConduct < 24) {
        lowDelibCount += 1;
      }
      entries.push({
        studentId: s.id,
        status: attStatusMap[s.id] || 'Present',
        note: (attNoteMap[s.id] || '').trim() || undefined,
        disciplineDeduction: parsedDisc,
        disciplineReason: (disciplineReasons[s.id] || '').trim() || undefined,
      });
    }

    setAttSaving(true);
    try {
      const res = await apiFetch<{
        count: number;
        studentDisciplineDeductions: StudentDisciplineDeduction[];
      }>('/api/teacher/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({
          date: attDate,
          term: selectedTerm,
          entries,
        }),
      });
      setStudentDisciplineDeductions(res.studentDisciplineDeductions || []);
      attDirtyRef.current = false;
      marksDirtyRef.current = false;
      showToast(
        `Saved attendance (${attDate}) & conduct for ${res.count} learner(s) in ${selectedClassName}.${
          lowDelibCount > 0 ? ` ${lowDelibCount} learner(s) marked Low for Deliberation.` : ''
        }`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save attendance and conduct.');
    } finally {
      setAttSaving(false);
    }
  }

  function computeRowSummary(studentId: string): {
    totalScored: number;
    maxScored: number;
    scoredCount: number;
    average: number | null;
    letter: string;
  } {
    const row = matrixInputs[studentId] || {};
    const scores: number[] = [];
    for (const subject of classSubjects) {
      const raw = (row[subject] ?? '').trim();
      if (raw !== '') {
        const n = Number(raw);
        if (!Number.isNaN(n) && n >= 0 && n <= 100) {
          scores.push(n);
        }
      }
    }
    if (scores.length === 0) {
      return { totalScored: 0, maxScored: 0, scoredCount: 0, average: null, letter: '—' };
    }
    const totalScored = scores.reduce((a, b) => a + b, 0);
    const maxScored = scores.length * 100;
    const avg = Math.round((totalScored / maxScored) * 1000) / 10;
    const letter =
      avg >= 85 ? 'A' : avg >= 70 ? 'B' : avg >= 55 ? 'C' : avg >= 50 ? 'D' : 'F';
    return {
      totalScored,
      maxScored,
      scoredCount: scores.length,
      average: avg,
      letter,
    };
  }

  function computeSavedStudentStats(s: Student): {
    totalScored: number;
    maxScored: number;
    scoredCount: number;
    totalSubjects: number;
    percentage: number | null;
    letter: string;
  } {
    const cls = classes.find((c) => c.name === s.className);
    const subjs =
      cls?.subjects && cls.subjects.length > 0 ? cls.subjects : getSubjectsForClass(s.className);
    let totalScored = 0;
    let scoredCount = 0;
    for (const subj of subjs) {
      const rec = grades.find(
        (g) => g.studentId === s.id && g.term === selectedTerm && g.subject === subj
      );
      if (rec) {
        totalScored += rec.score;
        scoredCount += 1;
      }
    }
    const maxScored = scoredCount * 100;
    const percentage =
      scoredCount > 0 ? Math.round((totalScored / maxScored) * 1000) / 10 : null;
    const letter =
      percentage === null
        ? '—'
        : percentage >= 85
          ? 'A'
          : percentage >= 70
            ? 'B'
            : percentage >= 55
              ? 'C'
              : percentage >= 50
                ? 'D'
                : 'F';
    return {
      totalScored,
      maxScored,
      scoredCount,
      totalSubjects: subjs.length,
      percentage,
      letter,
    };
  }

  function computeLiveDiscipline(studentId: string): DisciplineSummary {
    const raw = (disciplineInputs[studentId] ?? '').trim();
    const parsed = raw === '' ? 0 : Math.round(Number(raw));
    const teacherDeduction = Number.isNaN(parsed)
      ? 0
      : Math.max(0, Math.min(DISCIPLINE_MAX_SCORE, parsed));
    const finalScore = Math.max(
      0,
      DISCIPLINE_MAX_SCORE - teacherDeduction - adminClassDedPoints
    );
    return {
      term: selectedTerm,
      maxScore: DISCIPLINE_MAX_SCORE,
      teacherDeduction,
      teacherReason: (disciplineReasons[studentId] ?? '').trim() || undefined,
      adminClassDeduction: adminClassDedPoints,
      adminClassReason: activeAdminClassDeduction?.reason,
      finalScore,
    };
  }

  function buildStudentLiveGrades(studentId: string): GradeRecord[] {
    const row = matrixInputs[studentId] || {};
    const liveTermGrades: GradeRecord[] = [];
    for (const subject of classSubjects) {
      const raw = (row[subject] ?? '').trim();
      if (raw !== '') {
        const score = Math.max(0, Math.min(100, Math.round(Number(raw))));
        if (!Number.isNaN(score)) {
          const gradeLetter =
            score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 55 ? 'C' : score >= 50 ? 'D' : 'F';
          const remark =
            score >= 85
              ? 'Distinction'
              : score >= 70
                ? 'Very Good'
                : score >= 55
                  ? 'Satisfactory'
                  : score >= 50
                    ? 'Competent · Pass'
                    : 'Not Yet Competent';
          liveTermGrades.push({
            id: `live-${studentId}-${subject}`,
            studentId,
            term: selectedTerm,
            academicYear: '2026',
            subject,
            score,
            maxScore: 100,
            gradeLetter,
            remark,
            updatedAt: new Date().toISOString(),
          });
        }
      }
    }
    const otherTermGrades = grades.filter(
      (g) => g.studentId === studentId && g.term !== selectedTerm
    );
    return [...otherTermGrades, ...liveTermGrades];
  }

  async function handleDosCreateClass(e: React.FormEvent) {
    e.preventDefault();
    if (!dosNewClassName.trim()) {
      setError('Class name is required.');
      return;
    }
    setDosClassSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{
        schoolClass?: SchoolClass;
        createdClasses?: SchoolClass[];
        classes?: SchoolClass[];
      }>('/api/admin/classes', {
        method: 'POST',
        body: JSON.stringify({
          name: dosNewClassName.trim(),
          subClasses: dosNewSubClasses.trim() || undefined,
          level: dosNewLevel,
          defaultTermFee: Number(dosNewFee) || 45000,
          subjects: dosNewSubjects.trim()
            ? dosNewSubjects
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean)
            : undefined,
        }),
      });
      const createdFirst = res.createdClasses?.[0] || res.schoolClass;
      const countCreated = res.createdClasses?.length || (createdFirst ? 1 : 1);
      setDosNewClassName('');
      setDosNewSubClasses('');
      setDosNewSubjects('');
      await loadWorkspace();
      if (createdFirst?.name) {
        setSelectedClassName(createdFirst.name);
      }
      showToast(
        `Director of Studies created ${countCreated} class(es)${createdFirst ? ` · Opened ${createdFirst.name}` : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create class.');
    } finally {
      setDosClassSaving(false);
    }
  }

  async function handleDosUpdateClassSubjects(cls: SchoolClass, nextSubjects: string[]) {
    const cleaned = nextSubjects.map((s) => s.trim()).filter(Boolean);
    if (cleaned.length === 0) {
      throw new Error('At least one subject is required for a class.');
    }
    await apiFetch(`/api/admin/classes/${cls.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ subjects: cleaned }),
    });
    await loadWorkspace(user, { silent: true });
    showToast(`Updated subjects for ${cls.name} (${cleaned.length} subjects).`);
  }

  function openDosEditClass(cls: SchoolClass) {
    setEditingClass(cls);
    setEditClassName(cls.name);
    setEditClassStream(cls.stream || 'A');
    setEditClassSubjects((cls.subjects || []).join(', '));
  }

  async function handleDosSaveEditClass(e: React.FormEvent) {
    e.preventDefault();
    if (!editingClass) return;
    setDosClassSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/admin/classes/${editingClass.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editClassName.trim(),
          stream: editClassStream.trim() || 'A',
          subjects: editClassSubjects
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }),
      });
      setEditingClass(null);
      await loadWorkspace();
      showToast(`Updated class ${editClassName.trim()}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update class.');
    } finally {
      setDosClassSaving(false);
    }
  }

  async function handleDosDeleteClass(cls: SchoolClass) {
    const fallback = classes.find((c) => c.id !== cls.id);
    if (!fallback) {
      setError('Cannot delete the only remaining school class.');
      return;
    }
    setError(null);
    try {
      await apiFetch(
        `/api/admin/classes/${cls.id}?moveTo=${encodeURIComponent(fallback.name)}`,
        { method: 'DELETE' }
      );
      await loadWorkspace();
      showToast(`Removed class ${cls.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete class.');
    }
  }

  function openDosNewStudentModal(presetClass?: string) {
    const targetName =
      presetClass && presetClass !== 'ALL'
        ? presetClass
        : classes[0]?.name || selectedClassName || 'P1';
    const matchedCls = classes.find((c) => c.name === targetName);
    setEditingStudent(null);
    setStuFirstName('');
    setStuLastName('');
    setStuGender('Female');
    setStuDob('2014-01-01');
    setStuClass(targetName);
    setStuStream(matchedCls?.stream || 'A');
    setStuGuardianName('');
    setStuGuardianPhone('');
    setStuAddress('Karuganda Sector');
    setStuStatus('Active');
    setStuPhoto('');
    setStuGuardianPhoto('');
    setStuModalError(null);
    setStudentModalOpen(true);
  }

  function openDosEditStudentModal(s: Student) {
    setEditingStudent(s);
    setStuFirstName(s.firstName);
    setStuLastName(s.lastName);
    setStuGender(s.gender);
    setStuDob(s.dateOfBirth);
    setStuClass(s.className);
    setStuStream(s.stream);
    setStuGuardianName(s.guardianName);
    setStuGuardianPhone(s.guardianPhone);
    setStuAddress(s.address);
    setStuStatus(s.status);
    setStuPhoto(s.photoUrl || '');
    setStuGuardianPhoto(s.guardianPhotoUrl || '');
    setStuModalError(null);
    setStudentModalOpen(true);
  }

  async function handleDosSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setStuModalError(null);
    if (!stuFirstName.trim() || !stuLastName.trim()) {
      setStuModalError('Please enter student first name and last name.');
      return;
    }
    setStuSaving(true);
    try {
      if (editingStudent) {
        await apiFetch(`/api/admin/students/${editingStudent.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            firstName: stuFirstName.trim(),
            lastName: stuLastName.trim(),
            gender: stuGender,
            dateOfBirth: stuDob,
            className: stuClass,
            stream: stuStream,
            guardianName: stuGuardianName.trim() || undefined,
            guardianPhone: stuGuardianPhone.trim() || undefined,
            address: stuAddress.trim() || undefined,
            status: stuStatus,
            studentPhoto: stuPhoto || undefined,
            guardianPhoto: stuGuardianPhoto || undefined,
          }),
        });
        showToast(`Updated student ${stuFirstName.trim()} ${stuLastName.trim()}.`);
      } else {
        await apiFetch('/api/admin/students', {
          method: 'POST',
          body: JSON.stringify({
            firstName: stuFirstName.trim(),
            lastName: stuLastName.trim(),
            gender: stuGender,
            dateOfBirth: stuDob,
            className: stuClass,
            stream: stuStream,
            guardianName: stuGuardianName.trim() || undefined,
            guardianPhone: stuGuardianPhone.trim() || undefined,
            address: stuAddress.trim() || undefined,
            studentPhoto: stuPhoto || undefined,
            guardianPhoto: stuGuardianPhoto || undefined,
          }),
        });
        showToast(`Added student ${stuFirstName.trim()} ${stuLastName.trim()} to ${stuClass}.`);
      }
      setStudentModalOpen(false);
      await loadWorkspace();
    } catch (err) {
      setStuModalError(err instanceof Error ? err.message : 'Unable to save student record.');
    } finally {
      setStuSaving(false);
    }
  }

  async function handleDosQuickAddStudent(input: {
    firstName: string;
    lastName: string;
    gender: 'Female' | 'Male';
    className: string;
    stream?: string;
    guardianName?: string;
    guardianPhone?: string;
  }) {
    await apiFetch('/api/admin/students', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    await loadWorkspace();
    showToast(`Added ${input.firstName} ${input.lastName} to ${input.className}.`);
  }

  async function handleBridgeSaveClassMarks(
    className: string,
    entries: Array<{ studentId: string; subject: string; score: number }>
  ) {
    const res = await apiFetch<{ count: number; grades: GradeRecord[] }>(
      '/api/teacher/grades/matrix',
      {
        method: 'POST',
        body: JSON.stringify({
          term: selectedTerm,
          className,
          entries,
        }),
      }
    );
    setGrades(res.grades);
    showToast(`Saved ${res.count} subject mark(s) for ${className} (${selectedTerm}).`);
  }

  async function handleDosDeleteStudent(s: Student) {
    setError(null);
    try {
      await apiFetch(`/api/admin/students/${s.id}`, { method: 'DELETE' });
      await loadWorkspace();
      showToast(`Removed student ${s.firstName} ${s.lastName}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove student.');
    }
  }

  async function handleDosSaveVerdict(studentId: string, decision: CamisDecision | 'AUTO') {
    setError(null);
    try {
      const res = await apiFetch<{ deliberationVerdicts: DeliberationVerdict[] }>(
        '/api/admin/deliberation/verdict',
        {
          method: 'POST',
          body: JSON.stringify({
            studentId,
            term: selectedTerm,
            decision,
          }),
        }
      );
      setDeliberationVerdicts(res.deliberationVerdicts || []);
      showToast(`Updated CAMIS verdict for ${selectedTerm}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update CAMIS verdict.');
    }
  }

  const profileClassOptions = Array.from(
    new Set([
      ...(classes.length > 0
        ? classes.map((c) => c.name)
        : publicClassNames.length > 0
          ? publicClassNames
          : [...CLASS_OPTIONS]),
      ...(profPreferredClass ? [profPreferredClass] : []),
    ])
  );

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1C1917]">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200">
        <div className="max-w-[1360px] mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogo logoUrl={logoUrl} size="sm" />
            {user.photoUrl && (
              <img
                src={user.photoUrl}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-stone-200 shrink-0"
              />
            )}
            <div className="flex items-center gap-3 min-w-0">
              <span className="font-serif text-lg font-semibold text-[#14532D] whitespace-nowrap">
                GS Karuganda · Teacher Portal
              </span>
              <span className="hidden md:inline text-xs text-stone-500 truncate">
                {user.fullName} · {formatStaffRoleLabel(user.staffRole, lang)}
                {user.subjectSpecialty ? ` · ${user.subjectSpecialty}` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (manualRefreshing) return;
                setManualRefreshing(true);
                void refreshApprovalAndWorkspace({ silent: true }).finally(() =>
                  setManualRefreshing(false)
                );
              }}
              disabled={manualRefreshing}
              aria-label={t('portal.refresh')}
              title={t('portal.refresh')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-300 hover:bg-stone-50 rounded-md cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('portal.refresh')}</span>
            </button>
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() =>
                setWorkspaceTab((prev) => (prev === 'friends-chat' ? defaultRoleTab : 'friends-chat'))
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                workspaceTab === 'friends-chat'
                  ? 'bg-[#14532D] text-white'
                  : 'text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 hover:bg-[#14532D]/10'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>People &amp; Chat</span>
              {socialBadgeCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-400 text-[#1C1917] rounded">
                  {socialBadgeCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setGalleryModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-[#FAF9F6] border border-stone-200 hover:bg-stone-100 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-[#14532D]" />
              <span className="hidden lg:inline">Campus Photos</span>
            </button>
            <button
              type="button"
              onClick={openEditProfileModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/10 cursor-pointer whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit Profile
            </button>
            <button
              type="button"
              onClick={() => setSessionsModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-[#FAF9F6] border border-stone-200 hover:bg-stone-100 rounded-md cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
              <span className="hidden lg:inline">Sessions</span>
            </button>
            <button
              type="button"
              onClick={onBackToSite}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Public Website
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1360px] mx-auto px-6 py-8 space-y-6">
        {toast && (
          <div
            role="status"
            className="px-4 py-3 text-xs font-medium text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="px-4 py-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md flex items-center justify-between gap-4"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="text-red-700 hover:underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Friends & Direct Chat view (accessible for every logged-in teacher) */}
        {workspaceTab === 'friends-chat' ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setWorkspaceTab(defaultRoleTab)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:bg-stone-50 rounded-md cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to {isDirectorOfStudies ? t('portal.academicBridge') : isDirectorOfDiscipline ? t('portal.disciplineCommand') : 'Teacher Workspace'}
              </button>
            </div>
            <FriendsChatPanel
              currentUser={user}
              refreshTick={refreshTick}
              onBadgeChange={setSocialBadgeCount}
            />
          </div>
        ) : !isApproved ? (
          <div className="max-w-xl mx-auto bg-white border border-stone-200 rounded-lg p-8 space-y-5 mt-8">
            <div className="flex items-start gap-4">
              <div
                className={`w-11 h-11 rounded-md flex items-center justify-center shrink-0 ${
                  teacherStatus === 'Declined'
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                }`}
              >
                {teacherStatus === 'Declined' ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <Clock className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium uppercase tracking-wider text-stone-500">
                  Teacher Account Status · {teacherStatus}
                </p>
                <h1 className="font-serif text-2xl font-semibold text-[#1C1917]">
                  {teacherStatus === 'Declined'
                    ? 'Teacher Access Not Approved'
                    : 'Waiting for Administrator Approval'}
                </h1>
              </div>
            </div>

            <p className="text-sm text-stone-600 leading-relaxed">
              {teacherStatus === 'Declined'
                ? `Your teacher registration for ${user.email} was declined by the GS Karuganda School Administrator. Please contact the administration office if you believe this is an error.`
                : `Thank you for registering as a teacher (${user.email}). Before you can select a class and enter student subject marks for term reports, the GS Karuganda School Administrator must approve your teacher account.`}
            </p>

            <div className="bg-[#FAF9F6] border border-stone-200 rounded-md p-4 text-xs text-stone-600 space-y-1">
              <p>
                <span className="font-medium text-stone-800">Teacher:</span> {user.fullName}
              </p>
              <p>
                <span className="font-medium text-stone-800">Role:</span>{' '}
                {formatStaffRoleLabel(user.staffRole, lang)}
              </p>
              <p>
                <span className="font-medium text-stone-800">Email:</span> {user.email}
              </p>
              <p>
                <span className="font-medium text-stone-800">Phone:</span> {user.phone}
              </p>
              {user.subjectSpecialty && (
                <p>
                  <span className="font-medium text-stone-800">Specialty:</span>{' '}
                  {user.subjectSpecialty}
                </p>
              )}
              {user.preferredClass && (
                <p>
                  <span className="font-medium text-stone-800">Preferred Class:</span>{' '}
                  {user.preferredClass}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                disabled={checkingStatus}
                onClick={() => void refreshApprovalAndWorkspace()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                {checkingStatus ? 'Checking Status...' : 'Check Approval Status'}
              </button>
              <button
                type="button"
                onClick={() => setWorkspaceTab('friends-chat')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/20 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                People &amp; Direct Chat
                {socialBadgeCount > 0 ? ` (${socialBadgeCount})` : ''}
              </button>
              <button
                type="button"
                onClick={openEditProfileModal}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/10 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                Edit Profile
              </button>
              <button
                type="button"
                onClick={onBackToSite}
                className="px-4 py-2.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                Return to Website
              </button>
            </div>
          </div>
        ) : loading ? (
          <div className="space-y-4">
            <div className="h-24 bg-white border border-stone-200 rounded-lg animate-pulse" />
            <div className="h-64 bg-white border border-stone-200 rounded-lg animate-pulse" />
          </div>
        ) : (
          <>
            <div className="bg-white border border-stone-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {isDirectorOfStudies && (
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('academic-bridge')}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      workspaceTab === 'academic-bridge'
                        ? 'bg-[#14532D] text-white'
                        : 'text-stone-700 hover:bg-stone-100 border border-stone-200'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    {t('portal.academicBridge')}
                  </button>
                )}
                {isDirectorOfDiscipline && (
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('dod-discipline')}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      workspaceTab === 'dod-discipline'
                        ? 'bg-[#14532D] text-white'
                        : 'text-stone-700 hover:bg-stone-100 border border-stone-200'
                    }`}
                  >
                    <Scale className="w-3.5 h-3.5" />
                    {t('portal.disciplineCommand')}
                  </button>
                )}
                {!isDirectorOfDiscipline && (
                  <button
                    type="button"
                    onClick={() => setWorkspaceTab('marks')}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      workspaceTab === 'marks'
                        ? 'bg-[#14532D] text-white'
                        : 'text-stone-700 hover:bg-stone-100 border border-stone-200'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    Marks &amp; Discipline
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWorkspaceTab('attendance')}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                    workspaceTab === 'attendance'
                      ? 'bg-[#14532D] text-white'
                      : 'text-stone-700 hover:bg-stone-100 border border-stone-200'
                  }`}
                >
                  <CalendarCheck className="w-3.5 h-3.5" />
                  Attendance &amp; Conduct
                </button>
                <button
                  type="button"
                  onClick={() => setWorkspaceTab('friends-chat')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors text-stone-700 hover:bg-stone-100 border border-stone-200"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  People &amp; Chat
                  {socialBadgeCount > 0 ? ` (${socialBadgeCount})` : ''}
                </button>
              </div>
              {isDirectorOfStudies && (
                <span className="text-xs text-[#14532D] font-medium">
                  Academic Bridge Active · Classes, Marks Progress &amp; CAMIS Verdicts
                </span>
              )}
              {isDirectorOfDiscipline && (
                <span className="text-xs text-[#14532D] font-medium">
                  Director of Discipline Active · Conduct Ledger, Roll Call &amp; Notices
                </span>
              )}
            </div>

            {workspaceTab === 'academic-bridge' && isDirectorOfStudies ? (
              <AcademicBridgePanel
                classes={classes}
                combinations={combinations}
                students={students}
                grades={grades}
                studentDisciplineDeductions={studentDisciplineDeductions}
                classDeliberationDeductions={classDeliberationDeductions}
                deliberationVerdicts={deliberationVerdicts}
                selectedClassName={selectedClassName}
                selectedTerm={selectedTerm}
                onSelectClassName={(clsName) => setSelectedClassName(clsName)}
                onSelectTerm={(term) => setSelectedTerm(term)}
                onEnterMarksForClass={(clsName) => {
                  setSelectedClassName(clsName);
                  setWorkspaceTab('marks');
                }}
                onOpenReport={(s) => setReportStudent(s)}
                onSaveVerdict={handleDosSaveVerdict}
                onSaveClassMarks={handleBridgeSaveClassMarks}
                onUpdateClassSubjects={handleDosUpdateClassSubjects}
                onQuickAddStudent={handleDosQuickAddStudent}
                dosNewClassName={dosNewClassName}
                dosNewSubClasses={dosNewSubClasses}
                dosNewLevel={dosNewLevel}
                dosNewFee={dosNewFee}
                dosNewSubjects={dosNewSubjects}
                dosClassSaving={dosClassSaving}
                onChangeDosNewClassName={setDosNewClassName}
                onChangeDosNewSubClasses={setDosNewSubClasses}
                onChangeDosNewLevel={setDosNewLevel}
                onChangeDosNewFee={setDosNewFee}
                onChangeDosNewSubjects={setDosNewSubjects}
                onCreateClass={handleDosCreateClass}
                editingClass={editingClass}
                editClassName={editClassName}
                editClassStream={editClassStream}
                editClassSubjects={editClassSubjects}
                onChangeEditClassName={setEditClassName}
                onChangeEditClassStream={setEditClassStream}
                onChangeEditClassSubjects={setEditClassSubjects}
                onOpenEditClass={openDosEditClass}
                onCancelEditClass={() => setEditingClass(null)}
                onSaveEditClass={handleDosSaveEditClass}
                onDeleteClass={handleDosDeleteClass}
                onOpenNewStudentModal={openDosNewStudentModal}
                onOpenEditStudentModal={openDosEditStudentModal}
                onDeleteStudent={handleDosDeleteStudent}
              />
            ) : workspaceTab === 'dod-discipline' && isDirectorOfDiscipline ? (
              <DodDisciplinePanel
                selectedTerm={selectedTerm}
                refreshTick={refreshTick}
                onSelectTerm={(term) => setSelectedTerm(term)}
                onOpenReport={(s) => setReportStudent(s)}
                onWorkspaceUpdated={() => loadWorkspace(user, { silent: true })}
                onToast={showToast}
              />
            ) : workspaceTab === 'attendance' ? (
              <div className="space-y-6">
                <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wider text-[#14532D]">
                        Daily Class Roll Call &amp; Indiscipline Conduct
                      </p>
                      <h1 className="font-serif text-2xl font-semibold text-[#1C1917] mt-1">
                        Student Attendance &amp; Conduct Register
                      </h1>
                      <p className="text-xs text-stone-500 mt-1">
                        Record attendance (Present, Late, Absent) and deduct indiscipline marks (0–{DISCIPLINE_MAX_SCORE}) if a learner shows misconduct. Any learner below 24/{DISCIPLINE_MAX_SCORE} (60%) is flagged as Low for Deliberation under CAMIS rules.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={attSaving || !selectedClassName}
                      onClick={() => void handleSaveAttendanceAndConduct()}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer shrink-0 self-start lg:self-auto"
                    >
                      <Save className="w-4 h-4" />
                      {attSaving ? 'Saving...' : `Save Attendance & Conduct (${selectedClassName || 'Class'})`}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 pt-3 border-t border-stone-200">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">Class</label>
                      <select
                        value={activeSingleClassName}
                        onChange={(e) => setSelectedClassName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                      >
                        {classes.map((cls) => (
                          <option key={cls.id} value={cls.name}>
                            {cls.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">Term (Discipline)</label>
                      <select
                        value={selectedTerm}
                        onChange={(e) => setSelectedTerm(e.target.value as AcademicTerm)}
                        className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                      >
                        <option value="Term I">Term I</option>
                        <option value="Term II">Term II</option>
                        <option value="Term III">Term III</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">Date</label>
                      <input
                        type="date"
                        value={attDate}
                        onChange={(e) => setAttDate(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">Search Student</label>
                      <div className="relative">
                        <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={attSearch}
                          onChange={(e) => setAttSearch(e.target.value)}
                          placeholder="Name or Reg. No..."
                          className="w-full pl-9 pr-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  {(() => {
                    const attList = students.filter((s) => {
                      if (s.className !== selectedClassName) return false;
                      const q = attSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                        s.regNo.toLowerCase().includes(q)
                      );
                    });
                    if (attList.length === 0) {
                      return (
                        <div className="p-10 text-center text-sm text-stone-500">
                          {students.some((s) => s.className === selectedClassName)
                            ? 'No students match your search filter.'
                            : `No students enrolled in ${selectedClassName || 'this class'} yet.`}
                        </div>
                      );
                    }
                    return (
                      <div className="divide-y divide-stone-200">
                        {attList.map((s) => {
                          const currentStatus = attStatusMap[s.id] || 'Present';
                          const liveDisc = computeLiveDiscipline(s.id);
                          const isLowConduct = liveDisc.finalScore < 24;
                          return (
                            <div
                              key={s.id}
                              className="p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4 hover:bg-[#FAF9F6]/60"
                            >
                              <div className="flex items-center gap-3 min-w-[210px]">
                                {s.photoUrl ? (
                                  <img
                                    src={s.photoUrl}
                                    alt={`${s.firstName} ${s.lastName}`}
                                    referrerPolicy="no-referrer"
                                    className="w-9 h-9 rounded-full object-cover border border-stone-200 shrink-0"
                                  />
                                ) : (
                                  <div className="w-9 h-9 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                    <User className="w-4 h-4" />
                                  </div>
                                )}
                                <div>
                                  <p className="text-sm font-semibold text-[#1C1917]">
                                    {s.firstName} {s.lastName}
                                  </p>
                                  <p className="font-mono text-xs text-stone-500">
                                    {s.regNo} · {s.className} {s.stream}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-3">
                                <div className="inline-flex p-1 bg-[#F2F0EB] rounded-lg gap-1">
                                  {(['Present', 'Late', 'Absent'] as AttendanceStatus[]).map((st) => (
                                    <button
                                      key={st}
                                      type="button"
                                      onClick={() => {
                                        attDirtyRef.current = true;
                                        setAttStatusMap((prev) => ({ ...prev, [s.id]: st }));
                                      }}
                                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                        currentStatus === st
                                          ? st === 'Present'
                                            ? 'bg-[#14532D] text-white'
                                            : st === 'Late'
                                              ? 'bg-amber-600 text-white'
                                              : 'bg-red-700 text-white'
                                          : 'text-stone-600 hover:text-stone-900'
                                      }`}
                                    >
                                      {st}
                                    </button>
                                  ))}
                                </div>

                                <input
                                  type="text"
                                  value={attNoteMap[s.id] ?? ''}
                                  onChange={(e) => {
                                    attDirtyRef.current = true;
                                    setAttNoteMap((prev) => ({ ...prev, [s.id]: e.target.value }));
                                  }}
                                  placeholder="Daily attendance note..."
                                  className="px-3 py-1.5 text-xs border border-stone-300 rounded-md w-44 bg-white"
                                />

                                <div className="flex items-center gap-2 bg-amber-50/70 border border-amber-200 rounded-md px-3 py-1.5">
                                  <label className="text-[11px] font-medium text-amber-900 whitespace-nowrap">
                                    Indiscipline (−):
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={DISCIPLINE_MAX_SCORE}
                                    value={disciplineInputs[s.id] ?? ''}
                                    onChange={(e) => {
                                      attDirtyRef.current = true;
                                      handleDisciplineChange(s.id, e.target.value);
                                    }}
                                    placeholder="0"
                                    className="w-14 px-2 py-1 text-center font-mono text-xs border border-stone-300 rounded bg-white"
                                  />
                                  <input
                                    type="text"
                                    value={disciplineReasons[s.id] ?? ''}
                                    onChange={(e) => {
                                      attDirtyRef.current = true;
                                      handleDisciplineReasonChange(s.id, e.target.value);
                                    }}
                                    placeholder="Indiscipline reason..."
                                    className="w-36 px-2 py-1 text-xs border border-stone-300 rounded bg-white"
                                  />
                                </div>

                                <div className="text-right min-w-[125px]">
                                  <span
                                    className={`font-mono text-xs font-bold ${
                                      isLowConduct ? 'text-red-700' : 'text-[#14532D]'
                                    }`}
                                  >
                                    Conduct: {liveDisc.finalScore}/{DISCIPLINE_MAX_SCORE}
                                  </span>
                                  {isLowConduct && (
                                    <span className="block text-[10px] font-semibold text-red-700">
                                      Low for Deliberation
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              </div>
            ) : (
              <>
                {/* Class & Term Selection Header */}
            <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wider text-[#14532D]">
                    Approved Teacher Marks &amp; Discipline Workspace
                  </p>
                  <h1 className="font-serif text-2xl font-semibold text-[#1C1917] mt-1">
                    Class Directory, Registered Students &amp; Subject Marks
                  </h1>
                  <p className="text-xs text-stone-500 mt-1">
                    Choose a division (All, Primary, Nursery, or Secondary) and select any class
                    from the Class Names table to enter subject marks (0–100) and automatically
                    calculate Total Marks &amp; Percentage (%). Only the Director of Studies or
                    Administrator can add students.
                  </p>
                </div>

                {selectedClassName !== 'ALL' && (
                  <button
                    type="button"
                    disabled={saving || classStudents.length === 0}
                    onClick={handleSaveAllMarks}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer self-start lg:self-auto shrink-0"
                  >
                    <Save className="w-4 h-4" />
                    {saving
                      ? 'Saving...'
                      : `Save Marks & Discipline (${selectedClassName || 'Class'})`}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-stone-200">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Level Choice (Primary / All)
                  </label>
                  <select
                    value={teacherLevelFilter}
                    onChange={(e) => {
                      const nextLevel = e.target.value;
                      setTeacherLevelFilter(nextLevel);
                      const matching =
                        nextLevel === 'ALL'
                          ? classes
                          : classes.filter((c) => c.level === nextLevel);
                      if (
                        selectedClassName !== 'ALL' &&
                        !matching.some((c) => c.name === selectedClassName)
                      ) {
                        setSelectedClassName('ALL');
                      }
                    }}
                    aria-label="Filter by School Level"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:border-[#14532D]"
                  >
                    <option value="ALL">All Levels ({students.length} Registered)</option>
                    {teacherLevelOptions.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {lvl}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Select Class or Registered List *
                  </label>
                  <select
                    value={selectedClassName}
                    onChange={(e) => setSelectedClassName(e.target.value)}
                    aria-label="Select Class or Registered List"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:border-[#14532D]"
                  >
                    <option value="ALL">
                      All Registered Students ({teacherLevelFilter === 'ALL' ? 'All Levels' : teacherLevelFilter})
                    </option>
                    {teacherFilteredClasses.map((cls) => (
                      <option key={cls.id} value={cls.name}>
                        {cls.name} ({cls.level})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Academic Term
                  </label>
                  <select
                    value={selectedTerm}
                    onChange={(e) => setSelectedTerm(e.target.value as AcademicTerm)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:border-[#14532D]"
                  >
                    <option value="Term I">Term I</option>
                    <option value="Term II">Term II</option>
                    <option value="Term III">Term III</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Filter Students
                  </label>
                  <div className="relative">
                    <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={studentSearch}
                      onChange={(e) => setStudentSearch(e.target.value)}
                      placeholder="Search by student name or Reg. No..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                    />
                  </div>
                </div>
              </div>

              {adminClassDedPoints > 0 && selectedClassName !== 'ALL' && (
                <div className="px-4 py-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <strong>
                      Deliberation Class Discipline Deduction Active (−{adminClassDedPoints} marks for{' '}
                      {selectedClassName} · {selectedTerm}):
                    </strong>{' '}
                    Unremoved students will lose {adminClassDedPoints} marks from {DISCIPLINE_MAX_SCORE}. Any student with teacher discipline marks removed below will have both subtracted (getting less).
                    {activeAdminClassDeduction?.reason && (
                      <span className="block text-amber-800 mt-0.5">
                        Note: {activeAdminClassDeduction.reason}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Read-Only School Class Names Table (Teachers view classes & pick one to enter marks) */}
            <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#14532D]" />
                  <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                    School Class Names Table ({teacherFilteredClasses.length}{' '}
                    {teacherLevelFilter === 'ALL' ? 'Classes' : `${teacherLevelFilter} Classes`})
                  </h2>
                </div>
                <span className="text-xs text-stone-500">
                  Read-only class list (managed by Director of Studies &amp; Director of School) · Select a class to enter student marks
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                      <th className="py-2.5 px-4 font-semibold">Class Name</th>
                      <th className="py-2.5 px-4 font-semibold">Level / Division</th>
                      <th className="py-2.5 px-3 font-semibold text-center">Stream</th>
                      <th className="py-2.5 px-3 font-semibold text-center">Registered Students</th>
                      <th className="py-2.5 px-4 font-semibold">Curriculum Subjects</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {teacherFilteredClasses.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-stone-500">
                          No classes created under {teacherLevelFilter} yet. Ask the Director of
                          Studies to create classes.
                        </td>
                      </tr>
                    ) : (
                      teacherFilteredClasses.map((cls) => {
                        const count = students.filter((st) => st.className === cls.name).length;
                        const isSelected = selectedClassName === cls.name;
                        return (
                          <tr
                            key={cls.id}
                            className={isSelected ? 'bg-[#14532D]/5' : 'hover:bg-stone-50/70'}
                          >
                            <td className="py-2.5 px-4 font-semibold text-[#1C1917]">{cls.name}</td>
                            <td className="py-2.5 px-4 text-stone-600">{cls.level}</td>
                            <td className="py-2.5 px-3 text-center font-mono text-stone-600">
                              {cls.stream}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-semibold text-[#14532D]">
                              {count}
                            </td>
                            <td className="py-2.5 px-4 text-stone-500 max-w-[300px] truncate">
                              {(cls.subjects || getSubjectsForClass(cls.name)).join(', ')}
                            </td>
                            <td className="py-2.5 px-4 text-right">
                              <button
                                type="button"
                                onClick={() => setSelectedClassName(cls.name)}
                                className={`px-3 py-1 rounded text-xs font-medium cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#14532D] text-white'
                                    : 'text-[#14532D] border border-[#14532D]/30 hover:bg-[#14532D]/10'
                                }`}
                              >
                                {isSelected ? 'Active Sheet' : 'Enter Marks'}
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Registered List (when ALL selected) OR Student × Subject Marks & Discipline Matrix Table */}
            {selectedClassName === 'ALL' ? (
              <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[#14532D]" />
                    <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                      Registered Students List ·{' '}
                      {teacherLevelFilter === 'ALL' ? 'All Levels' : teacherLevelFilter} (
                      {teacherRegisteredStudents.length})
                    </h2>
                  </div>
                  <span className="text-xs text-stone-500">
                    Click &ldquo;Enter Marks&rdquo; on any student or class row to score subjects
                  </span>
                </div>
                {teacherRegisteredStudents.length === 0 ? (
                  <div className="p-10 text-center text-sm text-stone-500">
                    No registered students match {teacherLevelFilter === 'ALL' ? 'your search' : teacherLevelFilter}.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs sm:text-sm">
                      <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-600">
                        <tr>
                          <th className="py-3 px-3 font-semibold text-center">Class Rank</th>
                          <th className="py-3 px-4 font-semibold">Reg. No.</th>
                          <th className="py-3 px-4 font-semibold">Student Name</th>
                          <th className="py-3 px-4 font-semibold">Class &amp; Level</th>
                          <th className="py-3 px-3 font-semibold text-center">Subjects Scored</th>
                          <th className="py-3 px-3 font-semibold text-right">Total Marks</th>
                          <th className="py-3 px-3 font-semibold text-right">Average (/100)</th>
                          <th className="py-3 px-3 font-semibold text-right">Percentage (%)</th>
                          <th className="py-3 px-3 font-semibold text-center">Grade</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200">
                        {teacherRegisteredStudents.map((s) => {
                          const stats =
                            teacherAllClassesComputed.statsById[s.id] ||
                            computeSavedStudentStats(s);
                          const rankInfo = teacherAllClassesComputed.ranksById[s.id];
                          return (
                            <tr key={s.id} className="hover:bg-stone-50/70">
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                {rankInfo?.rank ? (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-[#FAF9F6] text-[#14532D] border border-stone-200">
                                    #{rankInfo.rank}/{rankInfo.totalRanked}
                                  </span>
                                ) : (
                                  <span className="text-stone-400 font-mono">—</span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-xs text-[#14532D]">
                                {s.regNo}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-[#1C1917]">
                                {s.firstName} {s.lastName}
                              </td>
                              <td className="py-2.5 px-4 text-xs text-stone-600">
                                <span className="font-semibold text-[#1C1917]">{s.className}</span>{' '}
                                · {s.level}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono text-xs text-stone-600">
                                {stats.scoredCount}/{stats.totalSubjects}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-medium tabular-nums">
                                {stats.scoredCount > 0
                                  ? `${stats.totalScored}/${stats.maxScored}`
                                  : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1C1917] tabular-nums">
                                {stats.average !== null ? `${stats.average}` : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-[#14532D] tabular-nums">
                                {stats.percentage !== null ? `${stats.percentage}%` : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D]">
                                {stats.letter}
                              </td>
                              <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedClassName(s.className)}
                                    className="px-3 py-1 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded cursor-pointer"
                                  >
                                    Enter Marks
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setReportStudent(s)}
                                    className="px-3 py-1 text-xs font-medium text-[#14532D] border border-[#14532D]/30 rounded hover:bg-[#14532D]/10 cursor-pointer"
                                  >
                                    Report
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-[#14532D]" />
                    <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                      {selectedClassName} · {selectedTerm} Marks, Average &amp; Ranking ({classStudents.length}{' '}
                      {classStudents.length === 1 ? 'Student' : 'Students'})
                    </h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {teacherSingleClassComputed.classMeanAverage !== null && (
                      <span className="text-xs font-mono font-semibold text-[#14532D] bg-[#14532D]/10 px-2.5 py-1 rounded">
                        Class Mean: {teacherSingleClassComputed.classMeanAverage}%
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setTeacherSortByRank((prev) => (prev === 'rank' ? 'roster' : 'rank'))
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded border cursor-pointer ${
                        teacherSortByRank === 'rank'
                          ? 'bg-amber-50 text-amber-900 border-amber-300'
                          : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      <Trophy className="w-3.5 h-3.5 text-amber-600" />
                      <span>{teacherSortByRank === 'rank' ? 'Sorted by Rank' : 'Sort by Rank'}</span>
                    </button>
                    <span className="text-xs text-stone-500">
                      {classSubjects.length} subjects (/100) · Discipline (/{DISCIPLINE_MAX_SCORE})
                    </span>
                  </div>
                </div>

                {classStudents.length === 0 ? (
                  <div className="p-12 text-center text-sm text-stone-500">
                    {students.some((s) => s.className === selectedClassName)
                      ? 'No students in this class match your search filter.'
                      : `No active students are currently enrolled in ${selectedClassName}.`}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs sm:text-sm border-collapse">
                      <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-600">
                        <tr>
                          <th className="py-3 px-4 text-left font-medium sticky left-0 bg-[#FAF9F6] z-10 min-w-[210px] border-r border-stone-200">
                            Student
                          </th>
                          {classSubjects.map((subject) => (
                            <th
                              key={subject}
                              className="py-3 px-3 text-center font-medium min-w-[130px]"
                            >
                              {subject}
                            </th>
                          ))}
                          <th className="py-3 px-3 text-center font-medium bg-amber-50/70 min-w-[155px] border-l border-stone-200">
                            Remove Discipline (−)
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-amber-50/70 min-w-[100px]">
                            Discipline /{DISCIPLINE_MAX_SCORE}
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-[#F2F0EB]/60 min-w-[95px]">
                            Total Marks
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-[#F2F0EB]/60 min-w-[95px]">
                            Average (/100)
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-[#F2F0EB]/60 min-w-[95px]">
                            Percentage (%)
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-[#F2F0EB]/60 min-w-[65px]">
                            Grade
                          </th>
                          <th className="py-3 px-3 text-center font-medium bg-amber-50/70 min-w-[80px]">
                            Rank
                          </th>
                          <th className="py-3 px-3 text-left font-medium bg-[#F2F0EB]/60 min-w-[140px]">
                            CAMIS Status
                          </th>
                          <th className="py-3 px-4 text-right font-medium min-w-[115px]">
                            Report Card
                          </th>
                        </tr>
                      </thead>
                    <tbody className="divide-y divide-stone-200">
                      {teacherSingleClassComputed.sortedStudents.map((s) => {
                        const summary =
                          teacherSingleClassComputed.statsById[s.id] || computeRowSummary(s.id);
                        const rankInfo = teacherSingleClassComputed.ranksById[s.id];
                        const liveDisc = computeLiveDiscipline(s.id);
                        const savedVerdict =
                          deliberationVerdicts.find(
                            (v) => v.studentId === s.id && v.term === selectedTerm
                          ) || null;
                        const camisEval = computeCamisEvaluation(
                          buildStudentLiveGrades(s.id),
                          selectedTerm,
                          liveDisc.finalScore,
                          savedVerdict,
                          classSubjects.length,
                          lang
                        );
                        return (
                          <tr key={s.id} className="hover:bg-stone-50/70">
                            <td className="py-2.5 px-4 sticky left-0 bg-white z-10 border-r border-stone-200">
                              <div className="flex items-center gap-2.5">
                                {s.photoUrl ? (
                                  <img
                                    src={s.photoUrl}
                                    alt={`${s.firstName} ${s.lastName}`}
                                    referrerPolicy="no-referrer"
                                    className="w-8 h-8 rounded-full object-cover border border-stone-200 shrink-0"
                                  />
                                ) : (
                                  <div className="w-8 h-8 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                    <User className="w-4 h-4" />
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <p className="font-medium text-[#1C1917] truncate">
                                    {s.firstName} {s.lastName}
                                  </p>
                                  <p className="font-mono text-[11px] text-stone-500">{s.regNo}</p>
                                </div>
                              </div>
                            </td>

                            {classSubjects.map((subject) => {
                              const raw = matrixInputs[s.id]?.[subject] ?? '';
                              const num = Number(raw);
                              const inputTone =
                                raw === '' || Number.isNaN(num)
                                  ? 'border-stone-300'
                                  : num >= 70
                                    ? 'border-[#14532D]/40 text-[#14532D] font-semibold'
                                    : num < 50
                                      ? 'border-red-300 text-red-700 font-semibold'
                                      : 'border-stone-300';
                              return (
                                <td key={subject} className="py-2 px-2.5 text-center">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    aria-label={`${s.firstName} ${s.lastName} ${subject} mark`}
                                    value={raw}
                                    onChange={(e) =>
                                      handleCellChange(s.id, subject, e.target.value)
                                    }
                                    placeholder="0–100"
                                    className={`w-20 px-2 py-1.5 text-center font-mono text-sm border rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 ${inputTone}`}
                                  />
                                </td>
                              );
                            })}

                            {/* Teacher Discipline Deduction Input */}
                            <td className="py-2 px-2.5 text-center border-l border-stone-200 bg-amber-50/20">
                              <div className="flex flex-col items-center gap-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={DISCIPLINE_MAX_SCORE}
                                  aria-label={`Remove discipline marks for ${s.firstName} ${s.lastName}`}
                                  value={disciplineInputs[s.id] ?? ''}
                                  onChange={(e) => handleDisciplineChange(s.id, e.target.value)}
                                  placeholder="0"
                                  className={`w-20 px-2 py-1 text-center font-mono text-sm border rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/30 ${
                                    liveDisc.teacherDeduction > 0
                                      ? 'border-red-300 text-red-700 font-semibold'
                                      : 'border-stone-300'
                                  }`}
                                />
                                {liveDisc.teacherDeduction > 0 && (
                                  <input
                                    type="text"
                                    value={disciplineReasons[s.id] ?? ''}
                                    onChange={(e) =>
                                      handleDisciplineReasonChange(s.id, e.target.value)
                                    }
                                    placeholder="Reason (optional)"
                                    className="w-32 px-2 py-0.5 text-[11px] border border-stone-200 rounded bg-white text-stone-700"
                                  />
                                )}
                              </div>
                            </td>

                            {/* Final Discipline Score */}
                            <td className="py-2.5 px-3 text-center font-mono bg-amber-50/20">
                              <span
                                className={`font-semibold tabular-nums ${
                                  liveDisc.finalScore < DISCIPLINE_MAX_SCORE * 0.75
                                    ? 'text-red-700'
                                    : 'text-[#14532D]'
                                }`}
                              >
                                {liveDisc.finalScore}/{liveDisc.maxScore}
                              </span>
                              {(liveDisc.teacherDeduction > 0 ||
                                liveDisc.adminClassDeduction > 0) && (
                                <span className="block text-[10px] text-stone-500">
                                  {liveDisc.teacherDeduction > 0
                                    ? `-${liveDisc.teacherDeduction}t `
                                    : ''}
                                  {liveDisc.adminClassDeduction > 0
                                    ? `-${liveDisc.adminClassDeduction}c`
                                    : ''}
                                </span>
                              )}
                              {liveDisc.finalScore < 24 && (
                                <span className="block text-[10px] font-semibold text-red-700">
                                  Low for Deliberation
                                </span>
                              )}
                            </td>

                            <td className="py-2.5 px-3 text-center font-mono font-medium tabular-nums bg-[#FAF9F6]">
                              {summary.scoredCount > 0
                                ? `${summary.totalScored}/${summary.maxScored}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-semibold text-[#1C1917] tabular-nums bg-[#FAF9F6]">
                              {summary.average !== null ? `${summary.average}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D] tabular-nums bg-[#FAF9F6]">
                              {summary.average !== null ? `${summary.average}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D] bg-[#FAF9F6]">
                              {summary.letter}
                            </td>
                            <td className="py-2.5 px-3 text-center bg-amber-50/30 whitespace-nowrap">
                              {rankInfo?.rank ? (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded font-mono font-bold text-[11px] ${
                                    rankInfo.rank === 1
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : rankInfo.rank === 2
                                        ? 'bg-stone-200 text-stone-800 border border-stone-300'
                                        : rankInfo.rank === 3
                                          ? 'bg-orange-100 text-orange-900 border border-orange-300'
                                          : 'bg-white text-[#14532D] border border-stone-200'
                                  }`}
                                >
                                  #{rankInfo.rank}
                                  <span className="font-normal text-[10px] opacity-75">
                                    /{rankInfo.totalRanked}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-stone-400 font-mono">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-left bg-[#FAF9F6]">
                              <span
                                className={`text-xs font-semibold ${
                                  camisEval.isCompetent ? 'text-[#14532D]' : 'text-red-700'
                                }`}
                              >
                                {camisEval.isCompetent ? 'Competent' : 'Not Yet Competent'}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setReportStudent(s)}
                                className="px-3 py-1.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 rounded-md hover:bg-[#14532D] hover:text-white transition-colors cursor-pointer"
                              >
                                View Report
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              </div>
            )}
              </>
            )}
          </>
        )}
      </main>

      {/* Edit Teacher Profile Modal */}
      {profileModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Teacher Profile"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-lg shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                Edit Teacher Profile
              </h2>
              <button
                type="button"
                onClick={() => setProfileModalOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="p-6 space-y-4">
              {profError && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {profError}
                </div>
              )}

              <PhotoUploadField
                label="Profile Photo (Optional)"
                value={profPhoto}
                onChange={setProfPhoto}
                helperText="Upload a clear portrait photo for your teacher profile."
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={profFullName}
                    onChange={(e) => setProfFullName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Phone Number *
                  </label>
                  <input
                    type="tel"
                    required
                    value={profPhone}
                    onChange={(e) => setProfPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={profEmail}
                  onChange={(e) => setProfEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  School Responsibility / Staff Role
                </label>
                <select
                  value={profStaffRole}
                  onChange={(e) => setProfStaffRole(e.target.value as TeacherStaffRole)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                >
                  {TEACHER_STAFF_ROLES.map((role) => (
                    <option key={role} value={role}>
                      {formatStaffRoleLabel(role, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Subject Specialty
                  </label>
                  <input
                    type="text"
                    value={profSpecialty}
                    onChange={(e) => setProfSpecialty(e.target.value)}
                    placeholder="e.g., Mathematics & Physics"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Primary Class
                  </label>
                  <select
                    value={profPreferredClass}
                    onChange={(e) => setProfPreferredClass(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    <option value="">All Classes</option>
                    {profileClassOptions.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  New Password (Optional)
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={profPassword}
                  onChange={(e) => setProfPassword(e.target.value)}
                  placeholder="Leave blank to keep current password"
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profSaving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {profSaving ? 'Saving Profile...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Director of Studies: Add / Edit Student Modal */}
      {studentModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={editingStudent ? 'Edit Student' : 'Add Student'}
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-2xl shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                {editingStudent ? 'Edit Student Record' : 'Add New Student (Director of Studies)'}
              </h2>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleDosSaveStudent} className="p-6 space-y-4">
              {stuModalError && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {stuModalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <PhotoUploadField
                  label="Student Photo (Optional)"
                  value={stuPhoto}
                  onChange={setStuPhoto}
                />
                <PhotoUploadField
                  label="Parent / Guardian Photo (Optional)"
                  value={stuGuardianPhoto}
                  onChange={setStuGuardianPhoto}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    First Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={stuFirstName}
                    onChange={(e) => setStuFirstName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Last Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={stuLastName}
                    onChange={(e) => setStuLastName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Class *</label>
                  <select
                    value={stuClass}
                    onChange={(e) => setStuClass(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    {classes.map((c) => (
                      <option key={c.id} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Stream</label>
                  <select
                    value={stuStream}
                    onChange={(e) => setStuStream(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    {STREAM_OPTIONS.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Gender</label>
                  <select
                    value={stuGender}
                    onChange={(e) => setStuGender(e.target.value as 'Female' | 'Male')}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Date of Birth
                  </label>
                  <input
                    type="date"
                    value={stuDob}
                    onChange={(e) => setStuDob(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Guardian Name (Opt.)
                  </label>
                  <input
                    type="text"
                    value={stuGuardianName}
                    onChange={(e) => setStuGuardianName(e.target.value)}
                    placeholder="Parent / Guardian"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Guardian Phone (Opt.)
                  </label>
                  <input
                    type="tel"
                    value={stuGuardianPhone}
                    onChange={(e) => setStuGuardianPhone(e.target.value)}
                    placeholder="e.g. +250 788..."
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Home Sector / Address
                  </label>
                  <input
                    type="text"
                    value={stuAddress}
                    onChange={(e) => setStuAddress(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                {editingStudent && (
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Enrollment Status
                    </label>
                    <select
                      value={stuStatus}
                      onChange={(e) =>
                        setStuStatus(e.target.value as 'Active' | 'Graduated' | 'Transferred')
                      }
                      className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                    >
                      <option value="Active">Active</option>
                      <option value="Graduated">Graduated</option>
                      <option value="Transferred">Transferred</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStudentModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={stuSaving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {stuSaving
                    ? 'Saving...'
                    : editingStudent
                      ? 'Save Student Changes'
                      : 'Enroll Student'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {reportStudent && (
        <ReportCardModal
          student={reportStudent}
          logoUrl={logoUrl}
          expectedSubjectCount={
            classes.find((c) => c.name === reportStudent.className)?.subjects?.length ||
            getSubjectsForClass(reportStudent.className).length
          }
          grades={buildStudentLiveGrades(reportStudent.id)}
          discipline={computeLiveDiscipline(reportStudent.id)}
          deliberationVerdict={
            deliberationVerdicts.find(
              (v) => v.studentId === reportStudent.id && v.term === selectedTerm
            ) || undefined
          }
          term={selectedTerm}
          onClose={() => setReportStudent(null)}
        />
      )}

      <CampusGalleryModal
        open={galleryModalOpen}
        homeMedia={homeMedia}
        onClose={() => setGalleryModalOpen(false)}
      />

      <SessionsModal
        open={sessionsModalOpen}
        onClose={() => setSessionsModalOpen(false)}
        onSignedOutCurrent={onLogout}
      />
    </div>
  );
}
