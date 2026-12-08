import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  Camera,
  CreditCard,
  FileText,
  LogOut,
  MessageSquare,
  Newspaper,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { apiFetch, formatDateShort, formatRwf, getSubjectsForClass } from '../lib/api';
import {
  computeCamisEvaluation,
  formatCamisDecisionLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import type {
  AcademicTerm,
  Announcement,
  ChildBundle,
  HomeMediaSettings,
  SchoolClass,
  UserProfile,
} from '../types/school';
import { CampusGalleryModal } from './CampusGalleryModal';
import { FriendsChatPanel } from './FriendsChatPanel';
import { ReportCardModal } from './ReportCardModal';
import { SchoolLogo } from './SchoolLogo';
import { SessionsModal } from './SessionsModal';

interface ParentPortalProps {
  user: UserProfile;
  logoUrl?: string;
  homeMedia?: HomeMediaSettings;
  classes?: SchoolClass[];
  refreshTick?: number;
  onBackToSite: () => void;
  onLogout: () => void;
  onUserUpdate: (user: UserProfile) => void;
}

export function ParentPortal({
  user,
  logoUrl,
  homeMedia,
  classes,
  refreshTick = 0,
  onBackToSite,
  onLogout,
  onUserUpdate,
}: ParentPortalProps) {
  const { lang, t } = useLanguage();
  const [children, setChildren] = useState<ChildBundle[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [selectedChildId, setSelectedChildId] = useState<string | null>(null);
  const [galleryModalOpen, setGalleryModalOpen] = useState(false);
  const [sessionsModalOpen, setSessionsModalOpen] = useState(false);
  const [socialBadgeCount, setSocialBadgeCount] = useState(0);
  const [activeTab, setActiveTab] = useState<
    'grades' | 'attendance' | 'fees' | 'news' | 'notices' | 'friends'
  >(() => {
    try {
      const saved = window.sessionStorage.getItem(`gsk_parent_tab_${user.id}`);
      if (
        saved === 'grades' ||
        saved === 'attendance' ||
        saved === 'fees' ||
        saved === 'news' ||
        saved === 'notices' ||
        saved === 'friends'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage read issues
    }
    return 'grades';
  });
  const [loading, setLoading] = useState(true);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Link child state
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [regNoInput, setRegNoInput] = useState('');
  const [childNameInput, setChildNameInput] = useState('');
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const [selectedTerm, setSelectedTerm] = useState<AcademicTerm>('Term II');
  const [reportCardOpen, setReportCardOpen] = useState(false);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  async function loadPortalData(options: { silent?: boolean } = {}) {
    if (!options.silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await apiFetch<{ children: ChildBundle[]; announcements: Announcement[] }>(
        '/api/parent/children'
      );
      setChildren(data.children);
      setAnnouncements(data.announcements);
      if (data.children.length > 0) {
        setSelectedChildId((prev) =>
          prev && data.children.some((c) => c.student.id === prev) ? prev : data.children[0].student.id
        );
      }
      if (activeTabRef.current !== 'friends') {
        apiFetch<{ totalUnread?: number; pendingIncomingCount?: number }>('/api/social/overview')
          .then((soc) => {
            setSocialBadgeCount((soc.totalUnread || 0) + (soc.pendingIncomingCount || 0));
          })
          .catch(() => {});
      }
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Unable to load parent portal data.');
      }
    } finally {
      if (!options.silent) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`gsk_parent_tab_${user.id}`, activeTab);
    } catch {
      // Ignore storage write issues
    }
  }, [activeTab, user.id]);

  useEffect(() => {
    void loadPortalData();
  }, []);

  useEffect(() => {
    if (refreshTick > 0) {
      void loadPortalData({ silent: true });
    }
  }, [refreshTick]);

  async function handleLinkStudent(e: React.FormEvent) {
    e.preventDefault();
    setLinkError(null);
    setLinkMessage(null);
    setLinkLoading(true);
    try {
      const res = await apiFetch<{ user: UserProfile; linkedStudent: { firstName: string; lastName: string; regNo: string; id: string } }>(
        '/api/parent/link-student',
        {
          method: 'POST',
          body: JSON.stringify({
            regNo: regNoInput.trim(),
            studentName: childNameInput.trim(),
          }),
        }
      );
      onUserUpdate(res.user);
      setLinkMessage(`Linked ${res.linkedStudent.firstName} ${res.linkedStudent.lastName} (${res.linkedStudent.regNo}).`);
      setRegNoInput('');
      setChildNameInput('');
      setShowLinkForm(false);
      await loadPortalData();
      setSelectedChildId(res.linkedStudent.id);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : 'Could not link student.');
    } finally {
      setLinkLoading(false);
    }
  }

  const activeChild = children.find((c) => c.student.id === selectedChildId) || children[0] || null;
  const feeBalance = activeChild
    ? Math.max(0, activeChild.student.termFeeTotal - activeChild.student.termFeePaid)
    : 0;
  const activeTermGrades = activeChild
    ? activeChild.grades.filter((g) => g.term === selectedTerm)
    : [];
  const activeTermAverage =
    activeTermGrades.length > 0
      ? Number(
          (
            activeTermGrades.reduce((sum, g) => sum + (g.score / g.maxScore) * 100, 0) /
            activeTermGrades.length
          ).toFixed(1)
        )
      : 0;
  const activeTermDiscipline = activeChild?.discipline?.find((d) => d.term === selectedTerm);
  const activeTermVerdict = activeChild?.deliberationVerdicts?.find((v) => v.term === selectedTerm);
  const activeExpectedSubjectCount = activeChild
    ? classes?.find((c) => c.name === activeChild.student.className)?.subjects?.length ||
      getSubjectsForClass(activeChild.student.className).length
    : undefined;

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1C1917]">
      <header className="bg-white border-b border-stone-200 sticky top-0 z-30">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={onBackToSite}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-600 hover:text-[#1C1917] cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              {t('portal.schoolSite')}
            </button>
            <span className="text-stone-300">/</span>
            <SchoolLogo logoUrl={logoUrl} size="sm" />
            <span className="font-serif text-lg font-semibold text-[#14532D] whitespace-nowrap">
              {t('portal.parentPortal')}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (manualRefreshing) return;
                setManualRefreshing(true);
                void loadPortalData({ silent: true }).finally(() => setManualRefreshing(false));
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
            {user.photoUrl && (
              <img
                src={user.photoUrl}
                alt={user.fullName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-stone-200 shrink-0"
              />
            )}
            <span className="hidden sm:inline text-xs text-stone-600 truncate max-w-[200px]">
              {user.fullName}
            </span>
            <button
              type="button"
              onClick={() => setSessionsModalOpen(true)}
              title="Active Sessions & Cookies"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-300 hover:bg-stone-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#14532D]" />
              <span className="hidden sm:inline">Sessions</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-100 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t('portal.signOut')}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1200px] mx-auto px-6 py-8 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-widest text-stone-500">
              GS Karuganda Family Workspace
            </p>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] mt-1">
              Welcome, {user.fullName}
            </h1>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setGalleryModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-stone-700 bg-white border border-stone-300 hover:bg-stone-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-4 h-4 text-[#14532D]" />
              Campus Photos
            </button>
            <button
              type="button"
              onClick={() => setActiveTab((prev) => (prev === 'friends' ? 'grades' : 'friends'))}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                activeTab === 'friends'
                  ? 'bg-[#14532D] text-white'
                  : 'text-[#14532D] bg-white border border-[#14532D]/30 hover:bg-[#14532D]/5'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              People &amp; Chat
              {socialBadgeCount > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-amber-400 text-[#1C1917] rounded">
                  {socialBadgeCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowLinkForm((v) => !v);
                setLinkError(null);
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4" />
              Link Child by Reg. No
            </button>
          </div>
        </div>

        {linkMessage && (
          <div className="p-3.5 text-xs text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md">
            {linkMessage}
          </div>
        )}

        {showLinkForm && (
          <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
            <div>
              <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                Connect a Learner to Your Parent Account
              </h2>
              <p className="text-xs text-stone-600 mt-1">
                Enter your child&apos;s GS Karuganda Registration Number issued by the school and
                learner name for verification.
              </p>
            </div>
            {linkError && (
              <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                {linkError}
              </div>
            )}
            <form onSubmit={handleLinkStudent} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <input
                type="text"
                required
                value={regNoInput}
                onChange={(e) => setRegNoInput(e.target.value)}
                placeholder="Student Reg. No."
                className="px-3.5 py-2 text-sm font-mono border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
              />
              <input
                type="text"
                required
                value={childNameInput}
                onChange={(e) => setChildNameInput(e.target.value)}
                placeholder="Child's First or Full Name"
                className="px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={linkLoading}
                  className="flex-1 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                >
                  {linkLoading ? 'Verifying...' : 'Verify & Link'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLinkForm(false)}
                  className="px-3 py-2 text-xs font-medium text-stone-600 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        )}

        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md">
            {error}
          </div>
        )}

        {activeTab === 'friends' ? (
          <div className="space-y-4">
            <FriendsChatPanel
              currentUser={user}
              refreshTick={refreshTick}
              onBadgeChange={setSocialBadgeCount}
            />
          </div>
        ) : loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-24 bg-white border border-stone-200 rounded-lg animate-pulse" />
            ))}
          </div>
        ) : children.length === 0 ? (
          <div className="bg-white border border-stone-200 rounded-lg p-10 text-center space-y-4">
            <BookOpen className="w-8 h-8 text-[#14532D] mx-auto" strokeWidth={1.5} />
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                No linked learners yet
              </h2>
              <p className="text-sm text-stone-600">
                Link your child using their GS Karuganda registration number from the school
                registrar to view academic grades, attendance, and fee records.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setShowLinkForm(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#114224] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Link Your Child
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('friends')}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/10 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4" />
                People &amp; Direct Chat
                {socialBadgeCount > 0 ? ` (${socialBadgeCount})` : ''}
              </button>
            </div>
          </div>
        ) : (
          <>
            {children.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                {children.map((bundle) => (
                  <button
                    key={bundle.student.id}
                    type="button"
                    onClick={() => setSelectedChildId(bundle.student.id)}
                    className={`px-4 py-2 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                      activeChild?.student.id === bundle.student.id
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white text-stone-700 border-stone-200 hover:bg-stone-50'
                    }`}
                  >
                    {bundle.student.firstName} {bundle.student.lastName} ({bundle.student.className})
                  </button>
                ))}
              </div>
            )}

            {activeChild && (
              <div className="space-y-6">
                {/* Summary KPI Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white border border-stone-200 rounded-lg p-5 flex items-center gap-3.5">
                    {activeChild.student.photoUrl && (
                      <img
                        src={activeChild.student.photoUrl}
                        alt={`${activeChild.student.firstName} ${activeChild.student.lastName}`}
                        referrerPolicy="no-referrer"
                        className="w-12 h-12 rounded-md object-cover border border-stone-200 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs text-stone-500">Learner &amp; Stream</p>
                      <p className="font-serif text-lg font-semibold text-[#1C1917] mt-0.5 truncate">
                        {activeChild.student.firstName} {activeChild.student.lastName}
                      </p>
                      <p className="font-mono text-xs text-stone-600 mt-0.5">
                        {activeChild.student.regNo} · {activeChild.student.className}{' '}
                        {activeChild.student.stream}
                      </p>
                    </div>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-lg p-5">
                    <p className="text-xs text-stone-500">{selectedTerm} Mean Average</p>
                    <p className="font-mono text-2xl font-semibold text-[#14532D] tabular-nums mt-1">
                      {activeTermGrades.length > 0 ? `${activeTermAverage}%` : 'Pending'}
                    </p>
                    <p className="text-xs text-stone-600 mt-0.5">
                      {activeTermGrades.length} subjects graded
                      {activeTermDiscipline
                        ? ` · Discipline ${activeTermDiscipline.finalScore}/${activeTermDiscipline.maxScore}`
                        : ''}
                    </p>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-lg p-5">
                    <p className="text-xs text-stone-500">Attendance Rate</p>
                    <p className="font-mono text-2xl font-semibold text-[#1C1917] tabular-nums mt-1">
                      {activeChild.attendanceSummary.rate}%
                    </p>
                    <p className="text-xs text-stone-600 mt-0.5 tabular-nums">
                      {activeChild.attendanceSummary.present} present ·{' '}
                      {activeChild.attendanceSummary.absent} absent
                    </p>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-lg p-5">
                    <p className="text-xs text-stone-500">Tuition Balance</p>
                    <p
                      className={`font-mono text-2xl font-semibold tabular-nums mt-1 ${
                        feeBalance === 0 ? 'text-[#14532D]' : 'text-amber-700'
                      }`}
                    >
                      {formatRwf(feeBalance)}
                    </p>
                    <p className="text-xs text-stone-600 mt-0.5 tabular-nums">
                      Paid {formatRwf(activeChild.student.termFeePaid)} of{' '}
                      {formatRwf(activeChild.student.termFeeTotal)}
                    </p>
                  </div>
                </div>

                {/* Tab Bar + Report Action */}
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="inline-flex flex-wrap p-1 bg-[#F2F0EB] rounded-lg gap-1">
                    <button
                      type="button"
                      onClick={() => setActiveTab('grades')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        activeTab === 'grades'
                          ? 'bg-white text-[#1C1917] shadow-sm'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Academic Report
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('attendance')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        activeTab === 'attendance'
                          ? 'bg-white text-[#1C1917] shadow-sm'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <CalendarCheck className="w-3.5 h-3.5" />
                      Attendance Log
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('fees')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        activeTab === 'fees'
                          ? 'bg-white text-[#1C1917] shadow-sm'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      Tuition &amp; Receipts
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('news')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        activeTab === 'news'
                          ? 'bg-white text-[#1C1917] shadow-sm'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <Newspaper className="w-3.5 h-3.5" />
                      Details &amp; News
                      {activeChild.studentNews && activeChild.studentNews.length > 0
                        ? ` (${activeChild.studentNews.length})`
                        : ''}
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('notices')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                        activeTab === 'notices'
                          ? 'bg-white text-[#1C1917] shadow-sm'
                          : 'text-stone-600 hover:text-stone-900'
                      }`}
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      School Notices
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('friends')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap text-stone-600 hover:text-stone-900"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      People &amp; Chat
                      {socialBadgeCount > 0 ? ` (${socialBadgeCount})` : ''}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex p-1 bg-[#F2F0EB] rounded-lg gap-1">
                      {(['Term I', 'Term II', 'Term III'] as const).map((termOption) => (
                        <button
                          key={termOption}
                          type="button"
                          onClick={() => setSelectedTerm(termOption)}
                          className={`px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                            selectedTerm === termOption
                              ? 'bg-[#14532D] text-white'
                              : 'text-stone-600 hover:text-stone-900'
                          }`}
                        >
                          {termOption}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setReportCardOpen(true)}
                      className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Print Official Report Card ({selectedTerm})
                    </button>
                  </div>
                </div>

                {/* Tab Contents */}
                {activeTab === 'grades' && (
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="font-serif text-lg font-semibold">
                        Subject Assessments ({selectedTerm})
                      </h2>
                      {(() => {
                        const discScore = activeTermDiscipline?.finalScore ?? 40;
                        const camis = computeCamisEvaluation(
                          activeChild.grades,
                          selectedTerm,
                          discScore,
                          activeTermVerdict,
                          activeExpectedSubjectCount,
                          lang
                        );
                        return (
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`px-2.5 py-0.5 font-medium rounded border ${
                                camis.isCompetent
                                  ? 'bg-emerald-50 text-[#14532D] border-emerald-200'
                                  : 'bg-red-50 text-red-700 border-red-200'
                              }`}
                            >
                              {camis.isCompetent
                                ? 'Competent (All Subjects >= 50%)'
                                : 'Not Yet Competent'}
                            </span>
                            {discScore < 24 && (
                              <span className="px-2.5 py-0.5 font-medium rounded bg-red-50 text-red-700 border border-red-200">
                                Low Conduct ({discScore}/40)
                              </span>
                            )}
                            <span className="text-stone-600 font-medium">
                              {formatCamisDecisionLabel(camis.decision, lang)}
                            </span>
                          </div>
                        );
                      })()}
                    </div>
                    {activeTermGrades.length === 0 ? (
                      <div className="p-8 text-center text-sm text-stone-600">
                        No assessment scores published for {selectedTerm} yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                            <tr>
                              <th className="py-3 px-6 text-left font-medium">Term</th>
                              <th className="py-3 px-6 text-left font-medium">Subject</th>
                              <th className="py-3 px-6 text-right font-medium">Score</th>
                              <th className="py-3 px-6 text-center font-medium">Grade</th>
                              <th className="py-3 px-6 text-left font-medium">CAMIS Status</th>
                              <th className="py-3 px-6 text-left font-medium">Teacher Remark</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200">
                            {activeTermGrades.map((g) => {
                              const isCompetent = g.score >= 50;
                              return (
                                <tr key={g.id} className="hover:bg-stone-50">
                                  <td className="py-3 px-6 text-stone-600">{g.term}</td>
                                  <td className="py-3 px-6 font-medium text-[#1C1917]">{g.subject}</td>
                                  <td
                                    className={`py-3 px-6 text-right font-mono tabular-nums font-semibold ${
                                      isCompetent ? 'text-[#1C1917]' : 'text-red-700'
                                    }`}
                                  >
                                    {g.score} / {g.maxScore}
                                  </td>
                                  <td
                                    className={`py-3 px-6 text-center font-mono font-semibold ${
                                      isCompetent ? 'text-[#14532D]' : 'text-red-700'
                                    }`}
                                  >
                                    {g.gradeLetter}
                                  </td>
                                  <td className="py-3 px-6">
                                    <span
                                      className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded ${
                                        isCompetent
                                          ? 'bg-emerald-50 text-[#14532D] border border-emerald-200'
                                          : 'bg-red-50 text-red-700 border border-red-200'
                                      }`}
                                    >
                                      {isCompetent ? 'Competent' : 'Not Yet Competent'}
                                    </span>
                                  </td>
                                  <td className="py-3 px-6 text-stone-600">{g.remark}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'attendance' && (
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200">
                      <h2 className="font-serif text-lg font-semibold">Daily Attendance Register</h2>
                    </div>
                    {activeChild.attendance.length === 0 ? (
                      <div className="p-8 text-center text-sm text-stone-600">
                        No attendance logs recorded yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                            <tr>
                              <th className="py-3 px-6 text-left font-medium">Date</th>
                              <th className="py-3 px-6 text-left font-medium">Class</th>
                              <th className="py-3 px-6 text-left font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200">
                            {activeChild.attendance.map((a) => (
                              <tr key={a.id} className="hover:bg-stone-50">
                                <td className="py-3 px-6 font-mono tabular-nums">{a.date}</td>
                                <td className="py-3 px-6 text-stone-600">{a.className}</td>
                                <td className="py-3 px-6 font-medium">
                                  <span
                                    className={
                                      a.status === 'Present'
                                        ? 'text-[#14532D]'
                                        : a.status === 'Late'
                                          ? 'text-amber-700'
                                          : 'text-red-700'
                                    }
                                  >
                                    {a.status}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'fees' && (
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
                      <h2 className="font-serif text-lg font-semibold">Tuition Payment History</h2>
                      <span className="font-mono text-xs text-stone-600 tabular-nums">
                        Balance: {formatRwf(feeBalance)}
                      </span>
                    </div>
                    {activeChild.payments.length === 0 ? (
                      <div className="p-8 text-center text-sm text-stone-600">
                        No payment receipts recorded for this term yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                            <tr>
                              <th className="py-3 px-6 text-left font-medium">Date</th>
                              <th className="py-3 px-6 text-left font-medium">Reference</th>
                              <th className="py-3 px-6 text-left font-medium">Method</th>
                              <th className="py-3 px-6 text-left font-medium">Term</th>
                              <th className="py-3 px-6 text-right font-medium">Amount</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200">
                            {activeChild.payments.map((p) => (
                              <tr key={p.id} className="hover:bg-stone-50">
                                <td className="py-3 px-6 text-stone-600">
                                  {formatDateShort(p.paidAt)}
                                </td>
                                <td className="py-3 px-6 font-mono text-xs">{p.reference}</td>
                                <td className="py-3 px-6 text-stone-700">{p.method}</td>
                                <td className="py-3 px-6 text-stone-600">{p.term}</td>
                                <td className="py-3 px-6 text-right font-mono font-semibold text-[#14532D] tabular-nums">
                                  {formatRwf(p.amount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}

                {activeTab === 'news' && (
                  <div className="space-y-6">
                    <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                      <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                        Student Profile &amp; Details
                      </h2>
                      <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                        <div>
                          <dt className="text-xs text-stone-500">Full Name</dt>
                          <dd className="font-medium text-[#1C1917]">
                            {activeChild.student.firstName} {activeChild.student.lastName}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-stone-500">Division &amp; Class</dt>
                          <dd className="font-medium text-[#1C1917]">
                            {activeChild.student.level} · {activeChild.student.className}{' '}
                            {activeChild.student.stream}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-stone-500">Date of Birth</dt>
                          <dd className="font-mono text-stone-700">
                            {activeChild.student.dateOfBirth}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-stone-500">Registered Address</dt>
                          <dd className="text-stone-700">{activeChild.student.address}</dd>
                        </div>
                        <div>
                          <dt className="text-xs text-stone-500">Primary Guardian</dt>
                          <dd className="text-stone-700">
                            {activeChild.student.guardianName} ({activeChild.student.guardianPhone})
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-stone-500">Enrollment Date</dt>
                          <dd className="font-mono text-stone-700">
                            {activeChild.student.enrolledDate}
                          </dd>
                        </div>
                      </dl>
                      {activeChild.student.detailsNote && (
                        <div className="pt-4 border-t border-stone-200">
                          <p className="text-xs text-stone-500 mb-1">School Profile Notes</p>
                          <p className="text-sm text-stone-700 leading-relaxed whitespace-pre-line">
                            {activeChild.student.detailsNote}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200">
                        <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                          Latest News About {activeChild.student.firstName}
                        </h3>
                      </div>
                      {!activeChild.studentNews || activeChild.studentNews.length === 0 ? (
                        <div className="p-8 text-center text-sm text-stone-600">
                          No individual updates or news have been posted for{' '}
                          {activeChild.student.firstName} yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-stone-200">
                          {activeChild.studentNews.map((item) => (
                            <article key={item.id} className="p-6 space-y-2">
                              <p className="text-xs text-stone-500">
                                <span className="font-medium text-[#14532D]">{item.category}</span>{' '}
                                · {formatDateShort(item.createdAt)} · {item.authorName}
                              </p>
                              <h4 className="font-serif text-lg font-semibold text-[#1C1917]">
                                {item.title}
                              </h4>
                              <p className="text-sm text-stone-700 leading-relaxed whitespace-pre-line">
                                {item.content}
                              </p>
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeTab === 'notices' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {announcements.length === 0 ? (
                      <div className="md:col-span-2 bg-white border border-stone-200 rounded-lg p-8 text-center text-sm text-stone-600">
                        No school-wide announcements have been published yet.
                      </div>
                    ) : (
                      announcements.map((item) => (
                        <article
                          key={item.id}
                          className="bg-white border border-stone-200 rounded-lg p-6 space-y-2"
                        >
                          <p className="text-xs text-stone-500">
                            {item.category} · {formatDateShort(item.publishedAt)}
                          </p>
                          <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                            {item.title}
                          </h3>
                          <p className="text-sm text-stone-600 leading-relaxed">{item.body}</p>
                        </article>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {reportCardOpen && activeChild && (
        <ReportCardModal
          student={activeChild.student}
          grades={activeChild.grades}
          attendanceRate={activeChild.attendanceSummary.rate}
          discipline={activeTermDiscipline}
          deliberationVerdict={activeTermVerdict}
          term={selectedTerm}
          expectedSubjectCount={activeExpectedSubjectCount}
          logoUrl={logoUrl}
          onClose={() => setReportCardOpen(false)}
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
