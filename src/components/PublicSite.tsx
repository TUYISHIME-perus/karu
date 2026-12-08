import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  ExternalLink,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react';
import { apiFetch, CLASS_OPTIONS, formatDateShort } from '../lib/api';
import { LanguageSwitcher, useLanguage } from '../lib/i18n';
import type { Announcement, PublicOverviewResponse, UserProfile } from '../types/school';
import { FallbackImage } from './FallbackImage';
import { CookieConsentBanner } from './CookieConsentBanner';
import { SchoolLogo } from './SchoolLogo';
import { VisitorChatWidget } from './VisitorChatWidget';

const CampusGalleryModal = lazy(() =>
  import('./CampusGalleryModal').then((m) => ({ default: m.CampusGalleryModal }))
);

interface PublicSiteProps {
  overview: PublicOverviewResponse | null;
  currentUser: UserProfile | null;
  refreshTick?: number;
  onRefresh?: () => Promise<void> | void;
  onOpenAuth: (mode: 'signin' | 'signup' | 'student-signup' | 'teacher-signup') => void;
  onOpenPortal: () => void;
  onOpenFriendsChat?: () => void;
  onOpenAdminAnnouncements?: () => void;
  onOpenAdminContacts?: () => void;
  onOpenAdminMedia?: () => void;
  onOpenAdminChat?: () => void;
}

interface TrackedApplication {
  trackingCode: string;
  studentName: string;
  applyingClass: string;
  status: string;
  submittedAt: string;
  reviewedAt?: string;
  enrolledStudentRegNo?: string;
}

export function PublicSite({
  overview,
  currentUser,
  refreshTick = 0,
  onRefresh,
  onOpenAuth,
  onOpenPortal,
  onOpenFriendsChat,
  onOpenAdminAnnouncements,
  onOpenAdminContacts,
  onOpenAdminMedia,
  onOpenAdminChat,
}: PublicSiteProps) {
  const { t } = useLanguage();
  const [refreshing, setRefreshing] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<Announcement | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [admissionTab, setAdmissionTab] = useState<'apply' | 'track'>('apply');
  const [siteSearch, setSiteSearch] = useState('');
  const [cookieSettingsOpen, setCookieSettingsOpen] = useState(false);

  async function handleRefreshClick() {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }

  // Admission form state
  const [studentFirstName, setStudentFirstName] = useState('');
  const [studentLastName, setStudentLastName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState<'Female' | 'Male'>('Female');
  const [applyingClass, setApplyingClass] = useState('S4 (H&P)');

  useEffect(() => {
    const classNames = overview?.classes?.map((c) => c.name) || [];
    if (classNames.length > 0 && !classNames.includes(applyingClass)) {
      setApplyingClass(classNames[0]);
    }
  }, [overview?.classes, applyingClass]);
  const [previousSchool, setPreviousSchool] = useState('');
  const [parentName, setParentName] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [parentEmail, setParentEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);

  // Tracking state
  const [trackCode, setTrackCode] = useState('');
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackResult, setTrackResult] = useState<TrackedApplication | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);

  async function handleAdmissionSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmittedCode(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ application: { trackingCode: string } }>('/api/admissions', {
        method: 'POST',
        body: JSON.stringify({
          studentFirstName,
          studentLastName,
          dateOfBirth,
          gender,
          applyingClass,
          previousSchool,
          parentName,
          parentPhone,
          parentEmail,
          notes,
        }),
      });
      setSubmittedCode(res.application.trackingCode);
      setStudentFirstName('');
      setStudentLastName('');
      setDateOfBirth('');
      setPreviousSchool('');
      setParentName('');
      setParentPhone('');
      setParentEmail('');
      setNotes('');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not submit application.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTrackLookup(e: React.FormEvent) {
    e.preventDefault();
    if (!trackCode.trim()) return;
    setTrackError(null);
    setTrackResult(null);
    setTrackingLoading(true);
    try {
      const data = await apiFetch<TrackedApplication>(
        `/api/admissions/track/${encodeURIComponent(trackCode.trim())}`
      );
      setTrackResult(data);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Unable to locate application.');
    } finally {
      setTrackingLoading(false);
    }
  }

  useEffect(() => {
    if (refreshTick <= 0 || !trackResult?.trackingCode) return;
    apiFetch<TrackedApplication>(
      `/api/admissions/track/${encodeURIComponent(trackResult.trackingCode)}`
    )
      .then((data) => setTrackResult(data))
      .catch(() => {});
  }, [refreshTick]);

  const announcements = overview?.announcements ?? [];
  const stats = overview?.stats ?? {
    enrolledStudents: 0,
    nationalPassRate: '0%',
    educatorsCount: 0,
    classesCount: 0,
  };
  const homeMedia = {
    logoImageUrl: overview?.homeMedia?.logoImageUrl || '',
    heroImageUrl: overview?.homeMedia?.heroImageUrl || '',
    primaryImageUrl: overview?.homeMedia?.primaryImageUrl || '',
    humanitiesImageUrl: overview?.homeMedia?.humanitiesImageUrl || '',
    libraryImageUrl: overview?.homeMedia?.libraryImageUrl || '',
    morePhotosUrl: overview?.homeMedia?.morePhotosUrl || '',
    morePhotosLabel: overview?.homeMedia?.morePhotosLabel || 'View More Campus Photos',
    galleryEnabledForVisitors: true,
    galleryPhotos: overview?.homeMedia?.galleryPhotos ?? [],
  };

  const featuredCampusPhotos = [
    {
      id: 'featured-hero',
      title: 'Main Campus Courtyard',
      caption: 'Groupe Scolaire Karuganda hillside classrooms and central courtyard.',
      imageUrl: homeMedia.heroImageUrl,
    },
    {
      id: 'featured-primary',
      title: 'Nursery & Primary Division',
      caption: 'Early childhood (N1–N3) and Primary (P1–P6) learning spaces.',
      imageUrl: homeMedia.primaryImageUrl,
    },
    {
      id: 'featured-humanities',
      title: 'Humanity & Politics (Stream 2)',
      caption: 'Senior S4–S6 seminars in History, Political Thought, Economics & Geography.',
      imageUrl: homeMedia.humanitiesImageUrl,
    },
    {
      id: 'featured-library',
      title: 'School Library & Study Hall',
      caption: 'Supervised afternoon reading and national exam preparation hall.',
      imageUrl: homeMedia.libraryImageUrl,
    },
  ].filter((photo) => Boolean(photo.imageUrl));
  const tuitionOverview = overview?.tuitionOverview ?? [
    { id: 'tui-nursery', label: 'Nursery (N1 – N3)', amountRwf: 35000, periodLabel: '/ term' },
    { id: 'tui-primary', label: 'Primary (P1 – P6)', amountRwf: 45000, periodLabel: '/ term' },
    {
      id: 'tui-hp',
      label: 'Humanity & Politics · Stream 2 (S4–S6)',
      amountRwf: 85000,
      periodLabel: '/ term',
    },
  ];
  const primarySummaryAmounts = tuitionOverview
    .filter((t) => /nursery|primary/i.test(t.label))
    .map((t) => t.amountRwf);
  const primaryCardFeeText =
    primarySummaryAmounts.length > 0
      ? `Term Fee: ${Math.min(...primarySummaryAmounts).toLocaleString()} – ${Math.max(
          ...primarySummaryAmounts
        ).toLocaleString()} RWF`
      : tuitionOverview[0]
        ? `Term Fee: ${tuitionOverview[0].amountRwf.toLocaleString()} RWF ${tuitionOverview[0].periodLabel}`
        : 'Term Fee Schedule Available Below';
  const combinations = overview?.combinations ?? [];
  const extraCombinations = combinations.filter(
    (c) => c.id !== 'comb-hp' && c.name.toLowerCase() !== 'humanity & politics'
  );

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1C1917]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#FAF9F6]/95 backdrop-blur-sm border-b border-stone-200">
        <div className="max-w-[1200px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 font-serif text-xl font-semibold tracking-tight text-[#14532D] whitespace-nowrap shrink-0"
          >
            <SchoolLogo logoUrl={homeMedia.logoImageUrl} size="sm" />
            <span>GS Karuganda</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-stone-600">
            <a
              href="#academics"
              className="hover:text-[#1C1917] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.academics')}
            </a>
            <a
              href="#announcements"
              className="hover:text-[#1C1917] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.announcements')}
            </a>
            <a
              href="#admissions"
              className="hover:text-[#1C1917] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.admissions')}
            </a>
            <a
              href="#contact"
              className="hover:text-[#1C1917] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              {t('nav.contact')}
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {onRefresh && (
              <button
                type="button"
                onClick={() => void handleRefreshClick()}
                disabled={refreshing}
                aria-label={t('portal.refresh')}
                title={t('portal.refresh')}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-300 hover:bg-stone-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>{t('portal.refresh')}</span>
              </button>
            )}
            <LanguageSwitcher compact />
            {currentUser ? (
              <div className="flex items-center gap-2 shrink-0">
                {onOpenFriendsChat && (
                  <button
                    type="button"
                    onClick={onOpenFriendsChat}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] bg-white border border-[#14532D]/30 hover:bg-[#14532D]/5 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">People &amp; Chat</span>
                    <span className="sm:hidden">Chat</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenPortal}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {currentUser.role === 'admin'
                    ? t('portal.adminDashboard')
                    : currentUser.role === 'teacher'
                      ? t('portal.teacherPortal')
                      : currentUser.role === 'student'
                        ? t('portal.studentPortal')
                        : t('portal.parentPortal')}
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  className="hidden sm:inline-flex px-2 py-2 text-xs font-medium text-[#14532D] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('auth.parentSignUp')}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('student-signup')}
                  className="hidden sm:inline-flex px-2 py-2 text-xs font-medium text-[#14532D] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('auth.studentSignUp')}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('teacher-signup')}
                  className="hidden sm:inline-flex px-2 py-2 text-xs font-medium text-stone-700 hover:text-[#14532D] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('auth.teacherSignUp')}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenAuth('signin')}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t('auth.signIn')}
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 text-stone-700 hover:bg-stone-200/60 rounded-md cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="md:hidden border-t border-stone-200 bg-[#FAF9F6] px-6 py-4 space-y-2">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-stone-200">
              <span className="text-xs font-medium text-stone-500">Language / Ururimi</span>
              <div className="flex items-center gap-2">
                {onRefresh && (
                  <button
                    type="button"
                    onClick={() => void handleRefreshClick()}
                    disabled={refreshing}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 bg-white border border-stone-200 rounded-md cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                    <span>{t('portal.refresh')}</span>
                  </button>
                )}
                <LanguageSwitcher compact />
              </div>
            </div>
            <a
              href="#academics"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 text-sm font-medium text-stone-700"
            >
              {t('nav.academics')}
            </a>
            <a
              href="#announcements"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 text-sm font-medium text-stone-700"
            >
              {t('nav.announcements')}
            </a>
            <a
              href="#admissions"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 text-sm font-medium text-stone-700"
            >
              {t('nav.admissions')}
            </a>
            <a
              href="#contact"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2.5 text-sm font-medium text-stone-700"
            >
              {t('nav.contact')}
            </a>
            {currentUser && onOpenFriendsChat && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenFriendsChat();
                }}
                className="block w-full text-left py-2.5 text-sm font-medium text-[#14532D] cursor-pointer"
              >
                People &amp; Chat
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                if (currentUser) onOpenPortal();
                else onOpenAuth('signin');
              }}
              className="block w-full text-left py-2.5 text-sm font-semibold text-[#14532D] cursor-pointer"
            >
              {currentUser
                ? currentUser.role === 'admin'
                  ? t('portal.adminDashboard')
                  : currentUser.role === 'teacher'
                    ? t('portal.teacherPortal')
                    : currentUser.role === 'student'
                      ? t('portal.studentPortal')
                      : t('portal.parentPortal')
                : `${t('auth.signIn')} (Director, Staff, Student & Parent)`}
            </button>
            {!currentUser && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('signup');
                  }}
                  className="block w-full text-left py-2.5 text-sm font-medium text-stone-700 hover:text-[#14532D] cursor-pointer"
                >
                  {t('auth.parentSignUp')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('student-signup');
                  }}
                  className="block w-full text-left py-2.5 text-sm font-medium text-stone-700 hover:text-[#14532D] cursor-pointer"
                >
                  {t('auth.studentSignUp')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenAuth('teacher-signup');
                  }}
                  className="block w-full text-left py-2.5 text-sm font-medium text-stone-700 hover:text-[#14532D] cursor-pointer"
                >
                  {t('auth.teacherSignUp')}
                </button>
              </>
            )}
          </div>
        )}
      </header>

      <main id="top">
        {/* Institutional Hero Split */}
        <section className="max-w-[1200px] mx-auto px-6 pt-12 pb-10 lg:pt-16 lg:pb-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between space-y-8">
              <div className="space-y-5">
                <div className="flex items-center gap-3.5">
                  <SchoolLogo logoUrl={homeMedia.logoImageUrl} size="lg" />
                  <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                    {t('hero.badge')}
                  </p>
                </div>
                <h1
                  className="font-serif font-semibold text-[#1C1917] leading-[1.12] tracking-tight"
                  style={{ fontSize: 'clamp(2.25rem, 4vw, 3.5rem)', textWrap: 'balance' }}
                >
                  {t('hero.title')}
                </h1>
                <p className="text-base text-stone-600 leading-relaxed max-w-xl">
                  {t('hero.subtitle')}
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-4">
                  <a
                    href="#admissions"
                    className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    {t('hero.applyBtn')}
                    <ArrowRight className="w-4 h-4" />
                  </a>
                  <button
                    type="button"
                    onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('signup'))}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-[#1C1917] bg-white border border-stone-300 hover:bg-[#F2F0EB] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {currentUser ? t('hero.parentPortalBtn') : t('auth.parentSignUp')}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-stone-500">
                  <span>
                    Already enrolled?{' '}
                    <button
                      type="button"
                      onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('signin'))}
                      className="text-[#14532D] font-medium underline underline-offset-4 hover:text-[#114224] cursor-pointer"
                    >
                      Sign in
                    </button>
                  </span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('student-signup'))}
                    className="text-[#14532D] font-medium underline underline-offset-4 hover:text-[#114224] cursor-pointer"
                  >
                    {currentUser?.role === 'student'
                      ? t('portal.studentPortal')
                      : t('auth.studentSignUp')}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('teacher-signup'))}
                    className="text-[#14532D] font-medium underline underline-offset-4 hover:text-[#114224] cursor-pointer"
                  >
                    {currentUser?.role === 'teacher'
                      ? t('portal.teacherPortal')
                      : t('auth.teacherSignUp')}
                  </button>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('signin'))}
                    className="text-[#14532D] font-medium underline underline-offset-4 hover:text-[#114224] cursor-pointer"
                  >
                    {currentUser?.role === 'admin'
                      ? t('portal.adminDashboard')
                      : t('portal.directorOfSchool')}
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[320px] lg:min-h-[420px] rounded-lg overflow-hidden border border-stone-200 bg-[#F2F0EB]">
                {homeMedia.heroImageUrl ? (
                  <FallbackImage
                    src={homeMedia.heroImageUrl}
                    alt="Groupe Scolaire Karuganda main campus courtyard and hillside classrooms"
                    fallbackLabel="Groupe Scolaire Karuganda Campus"
                    loading="eager"
                    fetchPriority="high"
                    className="w-full h-full lg:h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full min-h-[320px] flex flex-col items-center justify-center gap-3 p-6 text-center text-stone-600">
                    <Camera className="w-8 h-8 text-stone-400" />
                    <p className="text-sm font-medium text-[#1C1917]">
                      {overview
                        ? 'No hero photograph uploaded by Administration yet.'
                        : 'Loading GS Karuganda campus media...'}
                    </p>
                    {currentUser?.role === 'admin' && onOpenAdminMedia && (
                      <button
                        type="button"
                        onClick={onOpenAdminMedia}
                        className="px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                      >
                        Upload Campus Hero Photo
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-Column Quantitative KPI Strip directly below hero */}
          <div className="mt-12 grid grid-cols-2 lg:grid-cols-4 border-y border-stone-200 divide-y lg:divide-y-0 lg:divide-x divide-stone-200 bg-white rounded-md">
            <div className="p-6">
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#14532D] tabular-nums">
                {stats.enrolledStudents.toLocaleString()}
              </p>
              <p className="text-xs text-stone-600 mt-1">Active Enrolled Scholars (N1–P6 &amp; H&amp;P)</p>
            </div>
            <div className="p-6">
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#1C1917] tabular-nums">
                {stats.nationalPassRate}
              </p>
              <p className="text-xs text-stone-600 mt-1">National Examination Pass Rate</p>
            </div>
            <div className="p-6">
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#1C1917] tabular-nums">
                {stats.educatorsCount}
              </p>
              <p className="text-xs text-stone-600 mt-1">Qualified Teaching Staff</p>
            </div>
            <div className="p-6">
              <p className="font-mono text-2xl sm:text-3xl font-semibold text-[#1C1917] tabular-nums">
                {stats.classesCount}
              </p>
              <p className="text-xs text-stone-600 mt-1">Integrated Academic Streams</p>
            </div>
          </div>

          {/* Site-Wide Search Box */}
          {(() => {
            const q = siteSearch.trim().toLowerCase();
            const matchedAnnouncements = q
              ? announcements.filter(
                  (a) =>
                    a.title.toLowerCase().includes(q) ||
                    a.summary.toLowerCase().includes(q) ||
                    a.category.toLowerCase().includes(q)
                )
              : [];
            const matchedCombinations = q
              ? combinations.filter(
                  (c) =>
                    c.name.toLowerCase().includes(q) ||
                    c.code.toLowerCase().includes(q) ||
                    c.subjects.some((s) => s.toLowerCase().includes(q))
                )
              : [];
            const matchedTuition = q
              ? tuitionOverview.filter(
                  (item) =>
                    item.label.toLowerCase().includes(q) ||
                    (item.note && item.note.toLowerCase().includes(q))
                )
              : [];
            const matchedContacts = q
              ? (overview?.contacts?.additionalContacts ?? []).filter(
                  (c) =>
                    c.officeName.toLowerCase().includes(q) ||
                    (c.contactPerson && c.contactPerson.toLowerCase().includes(q)) ||
                    (c.email && c.email.toLowerCase().includes(q)) ||
                    (c.phone && c.phone.toLowerCase().includes(q))
                )
              : [];
            const totalHits =
              matchedAnnouncements.length +
              matchedCombinations.length +
              matchedTuition.length +
              matchedContacts.length;

            return (
              <div className="mt-6 bg-white border border-stone-200 rounded-lg p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={siteSearch}
                      onChange={(e) => setSiteSearch(e.target.value)}
                      placeholder="Search announcements, academic tracks, tuition fees, or school contacts..."
                      aria-label="Search GS Karuganda website"
                      className="w-full pl-10 pr-9 py-2.5 text-sm border border-stone-300 rounded-md bg-[#FAF9F6] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                    />
                    {siteSearch && (
                      <button
                        type="button"
                        onClick={() => setSiteSearch('')}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-400 hover:text-stone-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                  {q && (
                    <span className="text-xs font-medium text-stone-600 whitespace-nowrap">
                      {totalHits} {totalHits === 1 ? 'result' : 'results'} found
                    </span>
                  )}
                </div>

                {q && (
                  <div className="pt-2 border-t border-stone-200 flex flex-wrap gap-2 text-xs">
                    {totalHits === 0 ? (
                      <span className="text-stone-500">
                        No matching notices, academic tracks, tuition items, or contacts found for &ldquo;{siteSearch.trim()}&rdquo;.
                      </span>
                    ) : (
                      <>
                        {matchedCombinations.length > 0 && (
                          <a
                            href="#academics"
                            className="px-2.5 py-1 bg-[#14532D]/10 text-[#14532D] rounded border border-[#14532D]/20 hover:bg-[#14532D]/15"
                          >
                            {matchedCombinations.length} Academic Track(s) →
                          </a>
                        )}
                        {matchedAnnouncements.length > 0 && (
                          <a
                            href="#announcements"
                            className="px-2.5 py-1 bg-[#14532D]/10 text-[#14532D] rounded border border-[#14532D]/20 hover:bg-[#14532D]/15"
                          >
                            {matchedAnnouncements.length} Announcement(s) →
                          </a>
                        )}
                        {matchedTuition.length > 0 && (
                          <a
                            href="#admissions"
                            className="px-2.5 py-1 bg-[#14532D]/10 text-[#14532D] rounded border border-[#14532D]/20 hover:bg-[#14532D]/15"
                          >
                            {matchedTuition.length} Tuition Item(s) →
                          </a>
                        )}
                        {matchedContacts.length > 0 && (
                          <a
                            href="#contact"
                            className="px-2.5 py-1 bg-[#14532D]/10 text-[#14532D] rounded border border-[#14532D]/20 hover:bg-[#14532D]/15"
                          >
                            {matchedContacts.length} Contact(s) →
                          </a>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })()}
        </section>

        {/* Academics & Campus Facilities (Asymmetric Bento + Editorial Numbering) */}
        <section id="academics" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-stone-200">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
            <div className="max-w-2xl">
              <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                Academic Divisions
              </p>
              <h2
                className="font-serif text-3xl sm:text-4xl font-semibold text-[#1C1917] mt-2"
                style={{ textWrap: 'balance' }}
              >
                Three coordinated stages under the Rwanda Education Board curriculum
              </h2>
            </div>
            <p className="text-sm text-stone-600 max-w-sm">
              Continuous formative assessment, bilingual English–Kinyarwanda instruction, and
              practical laboratory sciences.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Marquee Card 1: Primary & Early Childhood */}
            <article className="lg:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden flex flex-col">
              {homeMedia.primaryImageUrl && (
                <div className="aspect-[16/10] bg-[#F2F0EB] overflow-hidden">
                  <FallbackImage
                    src={homeMedia.primaryImageUrl}
                    alt="Primary school pupils reading books in sunlit GS Karuganda classroom"
                    fallbackLabel="Primary & Early Childhood Division"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="p-6 sm:p-8 flex-1 flex flex-col justify-between space-y-4">
                <div>
                  <p className="text-xs text-stone-500">
                    01. Early Childhood &amp; Primary · Ages 3–12 · N1–N3 &amp; P1–P6
                  </p>
                  <h3 className="font-serif text-2xl font-semibold text-[#1C1917] mt-2">
                    Foundational Literacy, Numeracy &amp; Civic Habits
                  </h3>
                  <p className="text-sm text-stone-600 leading-relaxed mt-2">
                    Structured morning reading blocks, bilingual Kinyarwanda and English fluency,
                    elementary mathematics, and guided discovery preparing learners for P6 National
                    Examinations.
                  </p>
                </div>
                <div className="pt-4 border-t border-stone-200 flex items-center justify-between text-xs text-stone-600">
                  <span>{primaryCardFeeText}</span>
                  <a
                    href="#admissions"
                    className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline"
                  >
                    Enroll in Primary <ChevronRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            </article>

            {/* Stacked Right Column: Secondary Sciences + Library */}
            <div className="lg:col-span-5 flex flex-col gap-6">
              <article className="bg-white border border-stone-200 rounded-lg overflow-hidden flex-1 flex flex-col">
                {homeMedia.humanitiesImageUrl && (
                  <div className="aspect-[16/10] bg-[#F2F0EB] overflow-hidden">
                    <FallbackImage
                      src={homeMedia.humanitiesImageUrl}
                      alt="GS Karuganda students in Humanity and Politics Stream 2 academic session"
                      fallbackLabel="Humanity & Politics Combination (Stream 2)"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="p-6 space-y-2">
                  <p className="text-xs text-stone-500">
                    02. Humanity &amp; Politics Combination · Stream 2 · S4–S6
                  </p>
                  <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                    History, Political Thought, Economics &amp; Civic Leadership
                  </h3>
                  <p className="text-sm text-stone-600 leading-relaxed">
                    Dedicated Humanity &amp; Politics (Stream 2) track covering History, Political
                    Thought, Geography, Economics, Literature in English, and General Studies.
                  </p>
                </div>
              </article>

              <article className="bg-white border border-stone-200 rounded-lg overflow-hidden flex-1 flex flex-col sm:flex-row">
                {homeMedia.libraryImageUrl && (
                  <div className="sm:w-2/5 aspect-[4/3] sm:aspect-auto bg-[#F2F0EB] overflow-hidden shrink-0">
                    <FallbackImage
                      src={homeMedia.libraryImageUrl}
                      alt="GS Karuganda timber library hall with students studying"
                      fallbackLabel="School Library & Study Hall"
                      className="w-full h-full object-cover"
                    />
                  </div>
                )}
                <div className="p-6 flex flex-col justify-center space-y-2">
                  <p className="text-xs text-stone-500">03. Library &amp; Study Hall</p>
                  <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                    Supervised Reading &amp; Exam Prep
                  </h3>
                  <p className="text-xs text-stone-600 leading-relaxed">
                    Over 4,800 curriculum textbooks and quiet afternoon study periods for Primary
                    and Humanity &amp; Politics Stream 2 candidates.
                  </p>
                </div>
              </article>
            </div>
          </div>

          {extraCombinations.length > 0 && (
            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {extraCombinations.map((comb, idx) => (
                <article
                  key={comb.id}
                  className="bg-white border border-stone-200 rounded-lg p-6 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <p className="text-xs text-stone-500">
                      0{idx + 4}. {comb.code} Combination · {comb.stream} · S4–S6
                    </p>
                    <h3 className="font-serif text-xl font-semibold text-[#1C1917]">{comb.name}</h3>
                    <p className="text-sm text-stone-600 leading-relaxed">
                      {comb.description ||
                        `Core subjects: ${comb.subjects.slice(0, 5).join(', ')}.`}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-stone-200 flex items-center justify-between text-xs text-stone-600">
                    <span className="font-mono">
                      Term Fee: {comb.defaultTermFee.toLocaleString()} RWF
                    </span>
                    <a
                      href="#admissions"
                      className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline"
                    >
                      Apply ({comb.code}) <ChevronRight className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* Campus Photo Archive, Direct Placed Photos & More Photos Link Bar */}
          <div className="mt-8 space-y-6">
            <div className="bg-white border border-stone-200 rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                  {t('gallery.title')}
                </p>
                <p className="text-sm text-stone-700">
                  Explore {featuredCampusPhotos.length + homeMedia.galleryPhotos.length} campus
                  photographs uploaded by GS Karuganda Administration.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setGalleryOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-[#1C1917] bg-[#FAF9F6] border border-stone-300 hover:bg-[#F2F0EB] rounded-md transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Camera className="w-4 h-4 text-[#14532D]" />
                  {t('gallery.browseBtn')}
                </button>
                {homeMedia.morePhotosUrl && (
                  <a
                    href={homeMedia.morePhotosUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap"
                  >
                    <span>{homeMedia.morePhotosLabel}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
                {currentUser?.role === 'admin' && onOpenAdminMedia && (
                  <button
                    type="button"
                    onClick={onOpenAdminMedia}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/10 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Manage Photos &amp; Gallery
                  </button>
                )}
              </div>
            </div>

            {homeMedia.galleryPhotos.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {homeMedia.galleryPhotos.map((photo) => (
                  <article
                    key={photo.id}
                    onClick={() => setGalleryOpen(true)}
                    className="bg-white border border-stone-200 rounded-lg overflow-hidden flex flex-col cursor-pointer hover:border-stone-300 transition-colors"
                  >
                    <div className="aspect-[16/10] bg-[#F2F0EB] overflow-hidden">
                      <FallbackImage
                        src={photo.imageUrl}
                        alt={photo.title}
                        fallbackLabel={photo.title}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between gap-2">
                      <div>
                        <h4 className="font-serif text-base font-semibold text-[#1C1917]">
                          {photo.title}
                        </h4>
                        {photo.caption && (
                          <p className="text-xs text-stone-600 mt-1 leading-relaxed">
                            {photo.caption}
                          </p>
                        )}
                      </div>
                      <p className="text-[11px] text-stone-400">
                        {photo.editedAt
                          ? `Updated ${formatDateShort(photo.editedAt)}`
                          : `Posted ${formatDateShort(photo.uploadedAt)}`}
                      </p>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Live Announcements from School Admin SMS */}
        <section id="announcements" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-stone-200">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
            <div>
              <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                Campus Bulletin
              </p>
              <h2 className="font-serif text-3xl font-semibold text-[#1C1917] mt-2">
                Official Notices &amp; Academic Calendar
              </h2>
            </div>
            <div className="flex items-center gap-3">
              <p className="text-xs text-stone-500">
                Posted directly by GS Karuganda Administration
              </p>
              {currentUser?.role === 'admin' && onOpenAdminAnnouncements && (
                <button
                  type="button"
                  onClick={onOpenAdminAnnouncements}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Add Announcement
                </button>
              )}
            </div>
          </div>

          {(() => {
            const q = siteSearch.trim().toLowerCase();
            const visibleAnnouncements = q
              ? announcements.filter(
                  (a) =>
                    a.title.toLowerCase().includes(q) ||
                    a.summary.toLowerCase().includes(q) ||
                    a.body.toLowerCase().includes(q) ||
                    a.category.toLowerCase().includes(q)
                )
              : announcements;

            if (announcements.length === 0) {
              return (
                <div className="p-8 bg-white border border-stone-200 rounded-lg text-center space-y-3">
                  <p className="text-sm font-medium text-[#1C1917]">
                    No school announcements have been published yet.
                  </p>
                  <p className="text-xs text-stone-500 max-w-md mx-auto">
                    Official notices added by the GS Karuganda Admin appear here and inside the
                    Parent Portal immediately upon publishing.
                  </p>
                  {currentUser?.role === 'admin' && onOpenAdminAnnouncements ? (
                    <button
                      type="button"
                      onClick={onOpenAdminAnnouncements}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors cursor-pointer"
                    >
                      Add First Announcement
                    </button>
                  ) : !currentUser ? (
                    <button
                      type="button"
                      onClick={() => onOpenAuth('signin')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#14532D] border border-stone-300 bg-[#FAF9F6] hover:bg-[#F2F0EB] rounded-md transition-colors cursor-pointer"
                    >
                      Admin Sign In to Post Notice
                    </button>
                  ) : null}
                </div>
              );
            }

            if (visibleAnnouncements.length === 0) {
              return (
                <div className="p-8 bg-white border border-stone-200 rounded-lg text-center space-y-2">
                  <p className="text-sm text-stone-600">
                    No announcements match &ldquo;{siteSearch.trim()}&rdquo;.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSiteSearch('')}
                    className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                  >
                    Show all announcements
                  </button>
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {visibleAnnouncements.map((item) => (
                  <article
                    key={item.id}
                    className="bg-white border border-stone-200 rounded-lg p-6 flex flex-col justify-between space-y-4 hover:border-stone-300 transition-colors"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center gap-2 text-xs text-stone-500">
                        <span className="font-medium text-[#14532D]">{item.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateShort(item.publishedAt)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{item.authorName}</span>
                      </div>
                      <h3 className="font-serif text-xl font-semibold text-[#1C1917] leading-snug">
                        {item.title}
                      </h3>
                      <p className="text-sm text-stone-600 leading-relaxed">{item.summary}</p>
                    </div>
                    <div>
                      <button
                        type="button"
                        onClick={() => setSelectedAnnouncement(item)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                      >
                        Read Full Notice
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            );
          })()}
        </section>

        {/* Online Admissions & Application Status Tracker */}
        <section id="admissions" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-stone-200">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-5 space-y-6">
              <div>
                <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                  Admissions Office
                </p>
                <h2
                  className="font-serif text-3xl font-semibold text-[#1C1917] mt-2"
                  style={{ textWrap: 'balance' }}
                >
                  Apply online for the 2026–2027 academic intake
                </h2>
                <p className="text-sm text-stone-600 leading-relaxed mt-3">
                  Every submitted application receives an immediate tracking code and enters the
                  GS Karuganda Admissions Queue for review by the School Registrar.
                </p>
              </div>

              <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                  Term Tuition Overview
                </h3>
                {tuitionOverview.length === 0 ? (
                  <p className="text-xs text-stone-500">
                    Tuition fee schedules are managed directly by GS Karuganda Administration.
                  </p>
                ) : (
                  <dl className="divide-y divide-stone-200 text-sm">
                    {tuitionOverview.map((item) => (
                      <div key={item.id} className="py-2.5 flex items-baseline justify-between gap-4">
                        <div>
                          <dt className="text-stone-700 font-medium">{item.label}</dt>
                          {item.note && (
                            <p className="text-xs text-stone-500 mt-0.5">{item.note}</p>
                          )}
                        </div>
                        <dd className="font-mono font-medium tabular-nums whitespace-nowrap shrink-0 text-[#1C1917]">
                          {item.amountRwf.toLocaleString()} RWF {item.periodLabel}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </div>

            <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg p-6 sm:p-8">
              <div className="flex items-center justify-between flex-wrap gap-3 pb-6 border-b border-stone-200">
                <div className="inline-flex p-1 bg-[#F2F0EB] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setAdmissionTab('apply')}
                    className={`px-4 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      admissionTab === 'apply'
                        ? 'bg-white text-[#1C1917] shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    New Application
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdmissionTab('track')}
                    className={`px-4 py-2 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      admissionTab === 'track'
                        ? 'bg-white text-[#1C1917] shadow-sm'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    Track Application Status
                  </button>
                </div>
              </div>

              {admissionTab === 'apply' ? (
                <form onSubmit={handleAdmissionSubmit} className="pt-6 space-y-4">
                  {submittedCode && (
                    <div
                      role="status"
                      className="p-4 bg-[#14532D]/5 border border-[#14532D]/25 rounded-md space-y-1"
                    >
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#14532D]">
                        <CheckCircle2 className="w-4 h-4" />
                        Application Received
                      </div>
                      <p className="text-xs text-stone-700">
                        Your tracking reference is{' '}
                        <span className="font-mono font-semibold text-[#1C1917]">
                          {submittedCode}
                        </span>
                        . Keep this code to check review status or complete enrollment.
                      </p>
                    </div>
                  )}

                  {submitError && (
                    <div
                      role="alert"
                      className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                    >
                      {submitError}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Learner First Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={studentFirstName}
                        onChange={(e) => setStudentFirstName(e.target.value)}
                        placeholder="First name"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Learner Last Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={studentLastName}
                        onChange={(e) => setStudentLastName(e.target.value)}
                        placeholder="Last name"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Date of Birth
                      </label>
                      <input
                        type="date"
                        value={dateOfBirth}
                        onChange={(e) => setDateOfBirth(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Gender
                      </label>
                      <select
                        value={gender}
                        onChange={(e) => setGender(e.target.value as 'Female' | 'Male')}
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      >
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Applying Class *
                      </label>
                      <select
                        value={applyingClass}
                        onChange={(e) => setApplyingClass(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      >
                        {(overview?.classes?.length
                          ? overview.classes.map((c) => c.name)
                          : [...CLASS_OPTIONS]
                        ).map((cls) => (
                          <option key={cls} value={cls}>
                            {cls}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Parent / Guardian Name *
                      </label>
                      <input
                        type="text"
                        required
                        value={parentName}
                        onChange={(e) => setParentName(e.target.value)}
                        placeholder="Full name"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Parent Phone Number *
                      </label>
                      <input
                        type="tel"
                        required
                        value={parentPhone}
                        onChange={(e) => setParentPhone(e.target.value)}
                        placeholder="+250 788 000 000"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Parent Email
                      </label>
                      <input
                        type="email"
                        value={parentEmail}
                        onChange={(e) => setParentEmail(e.target.value)}
                        placeholder="parent@example.com"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Previous School
                      </label>
                      <input
                        type="text"
                        value={previousSchool}
                        onChange={(e) => setPreviousSchool(e.target.value)}
                        placeholder="e.g. EP Karuganda"
                        className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Academic Notes / Prior Results
                    </label>
                    <textarea
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="National exam aggregate, transfer reason, or learning notes..."
                      className="w-full px-3.5 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-6 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
                  >
                    {submitting ? 'Submitting Application...' : 'Submit Admission Application'}
                  </button>
                </form>
              ) : (
                <div className="pt-6 space-y-5">
                  <p className="text-sm text-stone-600">
                    Enter your application tracking code (issued upon submission, starting with{' '}
                    <span className="font-mono text-stone-800">GSK-ADM-</span>) to check current
                    review status.
                  </p>
                  <form onSubmit={handleTrackLookup} className="flex flex-col sm:flex-row gap-3">
                    <div className="relative flex-1">
                      <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={trackCode}
                        onChange={(e) => setTrackCode(e.target.value)}
                        placeholder="Tracking code (e.g. GSK-ADM-...)"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm font-mono border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={trackingLoading}
                      className="px-5 py-2.5 text-sm font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap cursor-pointer"
                    >
                      {trackingLoading ? 'Checking...' : 'Check Status'}
                    </button>
                  </form>

                  {trackError && (
                    <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                      {trackError}
                    </div>
                  )}

                  {trackResult && (
                    <div className="p-5 bg-[#FAF9F6] border border-stone-200 rounded-md space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <span className="font-mono text-xs font-semibold text-stone-700">
                          {trackResult.trackingCode}
                        </span>
                        <span className="text-xs font-semibold text-[#14532D]">
                          Status: {trackResult.status}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-[#1C1917]">
                        {trackResult.studentName} · Applying for {trackResult.applyingClass}
                      </p>
                      <p className="text-xs text-stone-500">
                        Submitted {formatDateShort(trackResult.submittedAt)}
                        {trackResult.enrolledStudentRegNo
                          ? ` · Assigned Reg. No: ${trackResult.enrolledStudentRegNo}`
                          : ''}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Contact & Portal Access Section */}
        <section id="contact" className="max-w-[1200px] mx-auto px-6 py-16 border-t border-stone-200">
          {(() => {
            const contacts = overview?.contacts ?? {
              campusTitle: 'Groupe Scolaire Karuganda',
              campusAddress: 'Karuganda Sector, Rwanda',
              officeHoursWeekday: 'Monday – Friday: 07:30 – 17:00',
              officeHoursWeekend: 'Saturday Registrar Desk: 08:30 – 12:30',
              primaryPhone: '+250 788 412 900',
              primaryEmail: 'elietuyishime01@gmail.com',
              additionalContacts: [],
            };

            return (
              <div className="space-y-10">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wider text-[#14532D]">
                      Contact Administration
                    </p>
                    <h2 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] mt-1">
                      School Office &amp; Direct Contacts
                    </h2>
                  </div>
                  {currentUser?.role === 'admin' && onOpenAdminContacts && (
                    <button
                      type="button"
                      onClick={onOpenAdminContacts}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 border border-[#14532D] text-[#14532D] hover:bg-[#14532D] hover:text-white text-xs font-medium rounded-md cursor-pointer transition-colors self-start sm:self-auto"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Post / Edit Contacts
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[#14532D] font-medium text-sm">
                      <MapPin className="w-4 h-4" />
                      Campus Location
                    </div>
                    <p className="text-sm text-stone-700">
                      {contacts.campusTitle}
                      {contacts.campusAddress && (
                        <>
                          <br />
                          {contacts.campusAddress}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[#14532D] font-medium text-sm">
                      <Calendar className="w-4 h-4" />
                      Administration Hours
                    </div>
                    <p className="text-sm text-stone-700">
                      {contacts.officeHoursWeekday}
                      {contacts.officeHoursWeekend && (
                        <>
                          <br />
                          {contacts.officeHoursWeekend}
                        </>
                      )}
                    </p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-[#14532D] font-medium text-sm">
                      <BookOpen className="w-4 h-4" />
                      Direct School Desk
                    </div>
                    {contacts.primaryPhone && (
                      <p className="text-sm text-stone-700 flex items-center gap-2">
                        <Phone className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                        <a
                          href={`tel:${contacts.primaryPhone.replace(/\s+/g, '')}`}
                          className="font-mono hover:text-[#14532D] hover:underline"
                        >
                          {contacts.primaryPhone}
                        </a>
                      </p>
                    )}
                    {contacts.primaryEmail && (
                      <p className="text-sm text-stone-700 flex items-center gap-2">
                        <Mail className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                        <a
                          href={`mailto:${contacts.primaryEmail}`}
                          className="hover:text-[#14532D] hover:underline break-all"
                        >
                          {contacts.primaryEmail}
                        </a>
                      </p>
                    )}
                  </div>
                </div>

                {contacts.additionalContacts.length > 0 && (
                  <div className="pt-8 border-t border-stone-200">
                    <h3 className="font-serif text-lg font-semibold text-[#1C1917] mb-4">
                      Department &amp; Staff Contacts
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                      {contacts.additionalContacts.map((entry) => (
                        <article
                          key={entry.id}
                          className="bg-white border border-stone-200 rounded-lg p-5 space-y-2"
                        >
                          <h4 className="font-serif text-base font-semibold text-[#1C1917]">
                            {entry.officeName}
                          </h4>
                          {entry.contactPerson && (
                            <p className="text-xs font-medium text-[#14532D] flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 shrink-0" />
                              <span>{entry.contactPerson}</span>
                            </p>
                          )}
                          <div className="space-y-1.5 pt-1 text-sm text-stone-700">
                            {entry.phone && (
                              <p className="flex items-center gap-2">
                                <Phone className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                                <a
                                  href={`tel:${entry.phone.replace(/\s+/g, '')}`}
                                  className="font-mono text-xs sm:text-sm hover:text-[#14532D] hover:underline"
                                >
                                  {entry.phone}
                                </a>
                              </p>
                            )}
                            {entry.email && (
                              <p className="flex items-center gap-2">
                                <Mail className="w-3.5 h-3.5 text-stone-500 shrink-0" />
                                <a
                                  href={`mailto:${entry.email}`}
                                  className="text-xs sm:text-sm hover:text-[#14532D] hover:underline break-all"
                                >
                                  {entry.email}
                                </a>
                              </p>
                            )}
                            {entry.hours && (
                              <p className="flex items-center gap-2 text-xs text-stone-500">
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                                <span>{entry.hours}</span>
                              </p>
                            )}
                            {entry.location && (
                              <p className="flex items-center gap-2 text-xs text-stone-500">
                                <MapPin className="w-3.5 h-3.5 shrink-0" />
                                <span>{entry.location}</span>
                              </p>
                            )}
                          </div>
                        </article>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </section>
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="border-t border-stone-200 bg-white">
        <div className="max-w-[1200px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-stone-500">
          <div className="flex items-center gap-3">
            <SchoolLogo logoUrl={homeMedia.logoImageUrl} size="sm" />
            <span className="font-serif text-sm font-semibold text-[#14532D]">GS Karuganda</span>
            <span aria-hidden="true">·</span>
            <span>Groupe Scolaire Karuganda Student Management System</span>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <button
              type="button"
              onClick={() => (currentUser ? onOpenPortal() : onOpenAuth('signin'))}
              className="hover:text-stone-900 cursor-pointer"
            >
              Director, Staff, Student &amp; Parent Sign In
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="hover:text-stone-900 cursor-pointer"
            >
              {t('auth.parentSignUp')}
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('student-signup')}
              className="hover:text-stone-900 cursor-pointer"
            >
              {t('auth.studentSignUp')}
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('teacher-signup')}
              className="hover:text-stone-900 cursor-pointer"
            >
              {t('auth.teacherSignUp')}
            </button>
            <button
              type="button"
              onClick={() => setCookieSettingsOpen(true)}
              className="hover:text-stone-900 cursor-pointer"
            >
              Cookies &amp; Sessions
            </button>
          </div>
        </div>
      </footer>

      {/* Announcement Detail Modal */}
      {selectedAnnouncement && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={selectedAnnouncement.title}
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-xl w-full p-6 sm:p-8 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div className="text-xs text-stone-500 flex items-center gap-2">
                <span className="font-medium text-[#14532D]">{selectedAnnouncement.category}</span>
                <span aria-hidden="true">·</span>
                <span>{formatDateShort(selectedAnnouncement.publishedAt)}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedAnnouncement(null)}
                aria-label="Close announcement"
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <h3 className="font-serif text-2xl font-semibold text-[#1C1917]">
              {selectedAnnouncement.title}
            </h3>
            <p className="text-sm text-stone-700 leading-relaxed whitespace-pre-line">
              {selectedAnnouncement.body}
            </p>
            <div className="pt-4 border-t border-stone-200 flex items-center justify-between text-xs text-stone-500">
              <span>Issued by {selectedAnnouncement.authorName}</span>
              <button
                type="button"
                onClick={() => setSelectedAnnouncement(null)}
                className="px-4 py-2 font-medium text-white bg-[#14532D] rounded-md hover:bg-[#114224] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
      {galleryOpen && (
        <Suspense fallback={null}>
          <CampusGalleryModal
            open={galleryOpen}
            homeMedia={homeMedia}
            onClose={() => setGalleryOpen(false)}
          />
        </Suspense>
      )}

      <VisitorChatWidget
        currentUser={currentUser}
        refreshTick={refreshTick}
        onOpenAdminChat={onOpenAdminChat}
      />

      <CookieConsentBanner
        forceOpen={cookieSettingsOpen}
        onDismissForce={() => setCookieSettingsOpen(false)}
      />
    </div>
  );
}
