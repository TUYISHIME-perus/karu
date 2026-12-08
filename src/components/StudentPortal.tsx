import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BookOpen,
  CalendarCheck,
  Camera,
  CheckCircle2,
  CreditCard,
  FileText,
  GraduationCap,
  LogOut,
  MessageSquare,
  Newspaper,
  Pencil,
  RefreshCw,
  Scale,
  ShieldCheck,
  X,
} from 'lucide-react';
import { apiFetch, formatDateShort, formatRwf, getSubjectsForClass } from '../lib/api';
import {
  computeCamisEvaluation,
  formatCamisDecisionLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import {
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type Announcement,
  type AttendanceRecord,
  type ChildBundle,
  type DisciplineSummary,
  type HomeMediaSettings,
  type SchoolClass,
  type SchoolContactsSettings,
  type UserProfile,
} from '../types/school';
import { CampusGalleryModal } from './CampusGalleryModal';
import { FriendsChatPanel } from './FriendsChatPanel';
import { PhotoUploadField } from './PhotoUploadField';
import { ReportCardModal } from './ReportCardModal';
import { SchoolLogo } from './SchoolLogo';
import { SessionsModal } from './SessionsModal';

type StudentPortalTab =
  | 'academics'
  | 'attendance'
  | 'conduct'
  | 'fees'
  | 'news'
  | 'friends-chat';

interface StudentOverviewResponse {
  bundle: ChildBundle;
  announcements: Announcement[];
  classes: SchoolClass[];
  contacts?: SchoolContactsSettings;
}

interface StudentPortalProps {
  user: UserProfile;
  logoUrl?: string;
  homeMedia?: HomeMediaSettings;
  refreshTick?: number;
  onBackToSite: () => void;
  onLogout: () => void;
  onUserUpdated?: (user: UserProfile) => void;
}

export function StudentPortal({
  user,
  logoUrl,
  homeMedia,
  refreshTick = 0,
  onBackToSite,
  onLogout,
  onUserUpdated,
}: StudentPortalProps) {
  const { lang, t } = useLanguage();
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<StudentPortalTab>(() => {
    try {
      const saved = window.sessionStorage.getItem(`gsk_student_tab_${user.id}`) as StudentPortalTab | null;
      if (
        saved &&
        ['academics', 'attendance', 'conduct', 'fees', 'news', 'friends-chat'].includes(saved)
      ) {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'academics';
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`gsk_student_tab_${user.id}`, activeTab);
    } catch {
      // Ignore storage write errors
    }
  }, [activeTab, user.id]);
  const [selectedTerm, setSelectedTerm] = useState<AcademicTerm>('Term II');
  const [bundle, setBundle] = useState<ChildBundle | null>(null);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [contacts, setContacts] = useState<SchoolContactsSettings | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [socialBadgeCount, setSocialBadgeCount] = useState(0);

  // Edit profile modal state
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [profPhone, setProfPhone] = useState(user.phone || '');
  const [profEmail, setProfEmail] = useState(user.email || '');
  const [profPhoto, setProfPhoto] = useState(user.photoUrl || '');
  const [profPassword, setProfPassword] = useState('');
  const [profSaving, setProfSaving] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  async function loadOverview(options: { silent?: boolean } = {}) {
    if (!options.silent) setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<StudentOverviewResponse>('/api/student/overview');
      setBundle(data.bundle);
      setAnnouncements(data.announcements || []);
      setClasses(data.classes || []);
      setContacts(data.contacts);
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load your student portal data.');
      }
    } finally {
      if (!options.silent) setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    if (refreshTick > 0) {
      void loadOverview({ silent: true });
    }
  }, [refreshTick]);

  useEffect(() => {
    apiFetch<{ totalUnread?: number; pendingIncomingCount?: number }>('/api/social/overview')
      .then((res) => {
        setSocialBadgeCount((res.totalUnread || 0) + (res.pendingIncomingCount || 0));
      })
      .catch(() => undefined);
  }, [refreshTick]);

  function openEditProfile() {
    setProfPhone(user.phone || '');
    setProfEmail(user.email || '');
    setProfPhoto(user.photoUrl || bundle?.student.photoUrl || '');
    setProfPassword('');
    setEditProfileOpen(true);
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setProfSaving(true);
    try {
      const res = await apiFetch<{ user: UserProfile }>('/api/student/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          phone: profPhone.trim(),
          email: profEmail.trim(),
          photoDataUrl: profPhoto && profPhoto !== user.photoUrl ? profPhoto : undefined,
          newPassword: profPassword.trim() || undefined,
        }),
      });
      onUserUpdated?.(res.user);
      setEditProfileOpen(false);
      showToast('Student profile updated.');
      await loadOverview({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update student profile.');
    } finally {
      setProfSaving(false);
    }
  }

  const student = bundle?.student;
  const matchedClass = student ? classes.find((c) => c.name === student.className) : undefined;
  const expectedSubjects = student
    ? matchedClass?.subjects && matchedClass.subjects.length > 0
      ? matchedClass.subjects
      : getSubjectsForClass(student.className)
    : [];

  const termGrades = (bundle?.grades || []).filter((g) => g.term === selectedTerm);
  const termAverage =
    termGrades.length > 0
      ? Math.round((termGrades.reduce((sum, g) => sum + g.score, 0) / termGrades.length) * 10) / 10
      : null;

  const activeDiscipline: DisciplineSummary | undefined = bundle?.discipline?.find(
    (d) => d.term === selectedTerm
  );
  const activeVerdict = bundle?.deliberationVerdicts?.find((v) => v.term === selectedTerm);

  const camisEval = student
    ? computeCamisEvaluation(
        termGrades,
        selectedTerm,
        activeDiscipline?.finalScore ?? DISCIPLINE_MAX_SCORE,
        activeVerdict,
        expectedSubjects.length,
        lang
      )
    : null;

  const feeBalance = student ? Math.max(0, student.termFeeTotal - student.termFeePaid) : 0;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1C1917]">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <SchoolLogo logoUrl={logoUrl} size="sm" />
            {(user.photoUrl || student?.photoUrl) && (
              <img
                src={user.photoUrl || student?.photoUrl}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-stone-200 shrink-0"
              />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-serif text-base sm:text-lg font-semibold text-[#14532D] truncate">
                  GS Karuganda · {t('portal.studentPortal')}
                </span>
                {student && (
                  <span className="hidden md:inline px-2 py-0.5 text-[11px] font-mono font-semibold bg-[#14532D]/10 text-[#14532D] rounded">
                    {student.regNo}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-stone-500 truncate">
                {user.fullName}
                {student ? ` · ${student.className} (${student.stream})` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (manualRefreshing) return;
                setManualRefreshing(true);
                void loadOverview({ silent: true }).finally(() => setManualRefreshing(false));
              }}
              disabled={manualRefreshing}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:bg-stone-50 rounded-md cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('portal.refresh')}</span>
            </button>
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() =>
                setActiveTab((prev) => (prev === 'friends-chat' ? 'academics' : 'friends-chat'))
              }
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                activeTab === 'friends-chat'
                  ? 'bg-[#14532D] text-white'
                  : 'text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 hover:bg-[#14532D]/10'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span className="hidden md:inline">People &amp; Chat</span>
              {socialBadgeCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-400 text-[#1C1917] rounded">
                  {socialBadgeCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setGalleryModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-[#FAF9F6] border border-stone-200 hover:bg-stone-100 rounded-md cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-[#14532D]" />
              <span className="hidden lg:inline">Campus Photos</span>
            </button>
            <button
              type="button"
              onClick={openEditProfile}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/10 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Profile</span>
            </button>
            <button
              type="button"
              onClick={() => setSessionsModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-stone-700 bg-[#FAF9F6] border border-stone-200 rounded-md hover:bg-stone-100 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
              <span className="hidden lg:inline">Sessions</span>
            </button>
            <button
              type="button"
              onClick={onBackToSite}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t('portal.publicWebsite')}</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t('portal.signOut')}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-8 space-y-6">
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

        {loading && !bundle ? (
          <div className="bg-white border border-stone-200 rounded-lg p-12 text-center text-sm text-stone-500">
            Loading your GS Karuganda Student Portal...
          </div>
        ) : !bundle || !student ? (
          <div className="bg-white border border-stone-200 rounded-lg p-8 text-center space-y-3">
            <GraduationCap className="w-10 h-10 text-[#14532D] mx-auto" />
            <h2 className="font-serif text-xl font-semibold">Student Record Not Linked</h2>
            <p className="text-sm text-stone-600 max-w-md mx-auto">
              Your login account is not yet connected to an enrolled learner record. Please contact
              the Director of the School or School Registrar.
            </p>
          </div>
        ) : (
          <>
            {/* Student Identity Header Banner */}
            <section className="bg-white border border-stone-200 rounded-lg p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="flex items-center gap-4 min-w-0">
                <SchoolLogo logoUrl={logoUrl} size="lg" />
                {student.photoUrl && (
                  <img
                    src={student.photoUrl}
                    alt={`${student.firstName} ${student.lastName}`}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-full object-cover border-2 border-[#14532D]/20 shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="font-serif text-2xl font-semibold text-[#1C1917] truncate">
                      {student.firstName} {student.lastName}
                    </h1>
                    <span className="px-2 py-0.5 text-xs font-mono font-semibold bg-[#14532D]/10 text-[#14532D] rounded">
                      {student.regNo}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[11px] font-medium rounded ${
                        student.status === 'Active'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-stone-100 text-stone-700'
                      }`}
                    >
                      {student.status}
                    </span>
                  </div>
                  <p className="text-xs text-stone-600 mt-1">
                    Class: <strong className="text-[#1C1917]">{student.className}</strong> · Stream:{' '}
                    <strong className="text-[#1C1917]">{student.stream}</strong>
                    {student.combination ? ` · Combination: ${student.combination}` : ''} · Guardian:{' '}
                    {student.guardianName} ({student.guardianPhone})
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <select
                  value={selectedTerm}
                  onChange={(e) => setSelectedTerm(e.target.value as AcademicTerm)}
                  aria-label="Select Academic Term"
                  className="px-3 py-2 text-xs font-medium border border-stone-300 rounded-md bg-white text-[#1C1917]"
                >
                  <option value="Term I">Term I</option>
                  <option value="Term II">Term II</option>
                  <option value="Term III">Term III</option>
                </select>
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>View Official Report Card</span>
                </button>
              </div>
            </section>

            {/* KPI Cards */}
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-stone-200 rounded-lg p-5">
                <p className="text-xs font-medium text-stone-500">
                  {selectedTerm} Average ({termGrades.length}/{expectedSubjects.length} subjects)
                </p>
                <p className="font-mono text-3xl font-semibold text-[#14532D] mt-1 tabular-nums">
                  {termAverage !== null ? `${termAverage}%` : '—'}
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  {camisEval?.isCompetent
                    ? 'All scored subjects >= 50% (Competent)'
                    : camisEval?.failedSubjects
                      ? `${camisEval.failedSubjects} subject(s) below 50%`
                      : 'Awaiting term assessment scores'}
                </p>
              </div>

              <div className="bg-white border border-stone-200 rounded-lg p-5">
                <p className="text-xs font-medium text-stone-500">
                  Conduct &amp; Discipline ({selectedTerm})
                </p>
                <p
                  className={`font-mono text-3xl font-semibold mt-1 tabular-nums ${
                    (activeDiscipline?.finalScore ?? DISCIPLINE_MAX_SCORE) < 24
                      ? 'text-red-700'
                      : 'text-[#14532D]'
                  }`}
                >
                  {activeDiscipline?.finalScore ?? DISCIPLINE_MAX_SCORE}/{DISCIPLINE_MAX_SCORE}
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  {camisEval ? formatCamisDecisionLabel(camisEval.decision, lang) : 'Pending'}
                </p>
              </div>

              <div className="bg-white border border-stone-200 rounded-lg p-5">
                <p className="text-xs font-medium text-stone-500">School Attendance Rate</p>
                <p className="font-mono text-3xl font-semibold text-[#1C1917] mt-1 tabular-nums">
                  {bundle.attendanceSummary.rate}%
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  {bundle.attendanceSummary.present} Present · {bundle.attendanceSummary.late} Late ·{' '}
                  {bundle.attendanceSummary.absent} Absent
                </p>
              </div>

              <div className="bg-white border border-stone-200 rounded-lg p-5">
                <p className="text-xs font-medium text-stone-500">Tuition Balance</p>
                <p
                  className={`font-mono text-2xl sm:text-3xl font-semibold mt-1 tabular-nums ${
                    feeBalance === 0 ? 'text-[#14532D]' : 'text-amber-700'
                  }`}
                >
                  {formatRwf(feeBalance)}
                </p>
                <p className="text-xs text-stone-500 mt-1">
                  Paid {formatRwf(student.termFeePaid)} of {formatRwf(student.termFeeTotal)}
                </p>
              </div>
            </section>

            {/* Navigation Tabs */}
            <nav className="flex flex-wrap gap-1.5 border-b border-stone-200 pb-2">
              {(
                [
                  { id: 'academics', label: 'Marks & CAMIS Report', icon: BookOpen },
                  { id: 'attendance', label: 'Attendance Log', icon: CalendarCheck },
                  { id: 'conduct', label: 'Conduct & Discipline', icon: Scale },
                  { id: 'fees', label: 'Tuition & Receipts', icon: CreditCard },
                  { id: 'news', label: 'Student News & Notices', icon: Newspaper },
                  { id: 'friends-chat', label: 'People & Chat', icon: MessageSquare },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#14532D] text-white'
                        : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Tab Views */}
            {activeTab === 'friends-chat' ? (
              <FriendsChatPanel
                currentUser={user}
                refreshTick={refreshTick}
                onBadgeChange={setSocialBadgeCount}
              />
            ) : activeTab === 'academics' ? (
              <div className="space-y-6">
                {/* CAMIS Deliberation Card */}
                {camisEval && (
                  <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <Award className="w-4 h-4 text-[#14532D]" />
                        <h2 className="font-serif text-lg font-semibold">
                          CAMIS Deliberation Standing · {selectedTerm}
                        </h2>
                      </div>
                      <span
                        className={`px-3 py-1 text-xs font-semibold rounded-md border ${
                          camisEval.decision === 'Promoted on First Setting'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : camisEval.decision === 'Dismissed'
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {formatCamisDecisionLabel(camisEval.decision, lang)}
                      </span>
                    </div>
                    <p className="text-xs text-stone-600 leading-relaxed">{camisEval.comment}</p>
                  </div>
                )}

                {/* Subject Marks Table */}
                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-lg font-semibold">
                        Subject Results · {selectedTerm}
                      </h2>
                      <p className="text-xs text-stone-500">
                        Curriculum subjects for {student.className}
                      </p>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                          <th className="py-3 px-4 font-semibold">Subject</th>
                          <th className="py-3 px-4 font-semibold text-right">Score (/100)</th>
                          <th className="py-3 px-4 font-semibold text-center">Grade</th>
                          <th className="py-3 px-4 font-semibold">Remark</th>
                          <th className="py-3 px-4 font-semibold text-right">Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {expectedSubjects.map((subj) => {
                          const g = termGrades.find((item) => item.subject === subj);
                          return (
                            <tr key={subj} className="hover:bg-stone-50/70">
                              <td className="py-3 px-4 font-medium text-[#1C1917]">{subj}</td>
                              <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums">
                                {g ? (
                                  <span className={g.score < 50 ? 'text-red-700' : 'text-[#14532D]'}>
                                    {g.score}%
                                  </span>
                                ) : (
                                  <span className="text-stone-400">—</span>
                                )}
                              </td>
                              <td className="py-3 px-4 text-center font-mono font-semibold">
                                {g ? g.gradeLetter : '—'}
                              </td>
                              <td className="py-3 px-4 text-stone-600">
                                {g ? g.remark : 'Awaiting marks entry'}
                              </td>
                              <td className="py-3 px-4 text-right text-stone-500">
                                {g ? formatDateShort(g.updatedAt) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            ) : activeTab === 'attendance' ? (
              <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between">
                  <div>
                    <h2 className="font-serif text-lg font-semibold">Daily Attendance Register</h2>
                    <p className="text-xs text-stone-500">
                      Recorded daily by your Class Teacher and Administration
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-[#14532D]">
                    {bundle.attendanceSummary.rate}% overall
                  </span>
                </div>
                {bundle.attendance.length === 0 ? (
                  <div className="p-8 text-center text-xs text-stone-500">
                    No attendance records recorded yet for this term.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                          <th className="py-3 px-4 font-semibold">Date</th>
                          <th className="py-3 px-4 font-semibold">Class</th>
                          <th className="py-3 px-4 font-semibold">Status</th>
                          <th className="py-3 px-4 font-semibold">Note / Observation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-100">
                        {bundle.attendance.map((rec: AttendanceRecord) => (
                          <tr key={rec.id} className="hover:bg-stone-50/70">
                            <td className="py-3 px-4 font-mono">{rec.date}</td>
                            <td className="py-3 px-4">{rec.className}</td>
                            <td className="py-3 px-4">
                              <span
                                className={`inline-block px-2 py-0.5 rounded font-medium ${
                                  rec.status === 'Present'
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : rec.status === 'Late'
                                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                      : 'bg-red-50 text-red-800 border border-red-200'
                                }`}
                              >
                                {rec.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-stone-600">{rec.note || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : activeTab === 'conduct' ? (
              <div className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {(bundle.discipline || []).map((d) => (
                    <div
                      key={d.term}
                      className={`bg-white border rounded-lg p-5 space-y-2 ${
                        d.term === selectedTerm
                          ? 'border-[#14532D] ring-1 ring-[#14532D]/20'
                          : 'border-stone-200'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-stone-700">{d.term}</span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded ${
                            d.finalScore >= 24
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-red-50 text-red-800'
                          }`}
                        >
                          {d.finalScore}/{d.maxScore}
                        </span>
                      </div>
                      <p className="text-xs text-stone-600">
                        Individual deductions: <strong>-{d.teacherDeduction}</strong> pts
                        {d.teacherReason ? ` (${d.teacherReason})` : ''}
                      </p>
                      <p className="text-xs text-stone-600">
                        Class deliberation deductions: <strong>-{d.adminClassDeduction}</strong> pts
                        {d.adminClassReason ? ` (${d.adminClassReason})` : ''}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-3">
                  <h2 className="font-serif text-lg font-semibold">
                    Director of Discipline &amp; Character Bulletins
                  </h2>
                  {(bundle.studentNews || []).filter((n) => n.category === 'Conduct & Character')
                    .length === 0 ? (
                    <p className="text-xs text-stone-500">
                      No conduct incident notices recorded on your file. Keep up good discipline!
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {bundle.studentNews
                        .filter((n) => n.category === 'Conduct & Character')
                        .map((item) => (
                          <div
                            key={item.id}
                            className="p-4 rounded-md border border-stone-200 bg-[#FAF9F6] space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <h3 className="text-sm font-semibold text-[#1C1917]">{item.title}</h3>
                              <span className="text-[11px] text-stone-500">
                                {formatDateShort(item.createdAt)}
                              </span>
                            </div>
                            <p className="text-xs text-stone-700 leading-relaxed">{item.content}</p>
                            <p className="text-[11px] text-stone-500">Issued by {item.authorName}</p>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>
            ) : activeTab === 'fees' ? (
              <div className="space-y-6">
                <div className="bg-white border border-stone-200 rounded-lg p-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <p className="text-xs text-stone-500">Term Tuition Expected</p>
                    <p className="font-mono text-xl font-semibold mt-1">
                      {formatRwf(student.termFeeTotal)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500">Total Amount Paid</p>
                    <p className="font-mono text-xl font-semibold text-[#14532D] mt-1">
                      {formatRwf(student.termFeePaid)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-stone-500">Remaining Balance</p>
                    <p className="font-mono text-xl font-semibold text-amber-700 mt-1">
                      {formatRwf(feeBalance)}
                    </p>
                  </div>
                </div>

                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  <div className="px-5 py-4 border-b border-stone-200">
                    <h2 className="font-serif text-lg font-semibold">Official Tuition Receipts</h2>
                  </div>
                  {bundle.payments.length === 0 ? (
                    <div className="p-8 text-center text-xs text-stone-500">
                      No tuition payments recorded yet for this learner.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                            <th className="py-3 px-4 font-semibold">Date</th>
                            <th className="py-3 px-4 font-semibold">Term</th>
                            <th className="py-3 px-4 font-semibold">Method</th>
                            <th className="py-3 px-4 font-semibold">Reference</th>
                            <th className="py-3 px-4 font-semibold text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-100">
                          {bundle.payments.map((p) => (
                            <tr key={p.id} className="hover:bg-stone-50/70">
                              <td className="py-3 px-4">{formatDateShort(p.paidAt)}</td>
                              <td className="py-3 px-4">{p.term}</td>
                              <td className="py-3 px-4">{p.method}</td>
                              <td className="py-3 px-4 font-mono">{p.reference}</td>
                              <td className="py-3 px-4 text-right font-mono font-semibold text-[#14532D]">
                                {formatRwf(p.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-4">
                  <h2 className="font-serif text-lg font-semibold">
                    Personal Student News ({bundle.studentNews.length})
                  </h2>
                  {bundle.studentNews.length === 0 ? (
                    <p className="text-xs text-stone-500">
                      No personal updates posted to your student profile yet.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      {bundle.studentNews.map((item) => (
                        <article
                          key={item.id}
                          className="p-4 rounded-md border border-stone-200 bg-[#FAF9F6] space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="px-2 py-0.5 text-[10px] font-semibold bg-[#14532D]/10 text-[#14532D] rounded">
                              {item.category}
                            </span>
                            <span className="text-[11px] text-stone-500">
                              {formatDateShort(item.createdAt)}
                            </span>
                          </div>
                          <h3 className="text-sm font-semibold text-[#1C1917]">{item.title}</h3>
                          <p className="text-xs text-stone-700 leading-relaxed">{item.content}</p>
                          <p className="text-[11px] text-stone-500">By {item.authorName}</p>
                        </article>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-4">
                  <h2 className="font-serif text-lg font-semibold">
                    School Announcements &amp; Contacts ({announcements.length})
                  </h2>
                  {announcements.length === 0 ? (
                    <p className="text-xs text-stone-500">No school notices published right now.</p>
                  ) : (
                    <div className="space-y-3">
                      {announcements.map((ann) => (
                        <article
                          key={ann.id}
                          className="p-4 rounded-md border border-stone-200 bg-[#FAF9F6] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500">
                            <span className="font-semibold text-[#14532D]">{ann.category}</span>
                            <span>{formatDateShort(ann.publishedAt)}</span>
                          </div>
                          <h3 className="text-sm font-semibold text-[#1C1917]">{ann.title}</h3>
                          <p className="text-xs text-stone-700 leading-relaxed">{ann.body}</p>
                        </article>
                      ))}
                    </div>
                  )}
                  {contacts && (
                    <div className="p-3.5 rounded-md border border-stone-200 bg-stone-50 text-xs text-stone-600 space-y-1">
                      <p className="font-semibold text-[#1C1917]">{contacts.campusTitle}</p>
                      <p>
                        Desk: {contacts.primaryPhone} · {contacts.primaryEmail}
                      </p>
                      <p>{contacts.officeHoursWeekday}</p>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>

      {/* Edit Profile Modal */}
      {editProfileOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Student Profile"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                Edit Student Profile
              </h3>
              <button
                type="button"
                onClick={() => setEditProfileOpen(false)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfile} className="space-y-4">
              <PhotoUploadField
                label="Student Portrait Photo"
                value={profPhoto}
                onChange={setProfPhoto}
                helperText="Visible on your Student Portal and School Chat"
              />
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  value={profEmail}
                  onChange={(e) => setProfEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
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
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  New Password (Optional, min 6 chars)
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
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditProfileOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profSaving}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-60"
                >
                  {profSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CampusGalleryModal
        open={galleryModalOpen}
        homeMedia={homeMedia}
        onClose={() => setGalleryModalOpen(false)}
      />

      {reportOpen && student && (
        <ReportCardModal
          student={student}
          logoUrl={logoUrl || homeMedia?.logoImageUrl}
          expectedSubjectCount={expectedSubjects.length}
          grades={bundle?.grades || []}
          term={selectedTerm}
          attendanceRate={bundle?.attendanceSummary.rate}
          discipline={activeDiscipline}
          deliberationVerdict={activeVerdict}
          onClose={() => setReportOpen(false)}
        />
      )}

      <SessionsModal
        open={sessionsModalOpen}
        onClose={() => setSessionsModalOpen(false)}
        onSignedOutCurrent={onLogout}
      />
    </div>
  );
}
