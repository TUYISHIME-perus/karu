import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  ArrowLeft,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Cloud,
  CornerUpRight,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  GraduationCap,
  History,
  Images,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Megaphone,
  MessageSquare,
  MoreVertical,
  Newspaper,
  Pencil,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Send,
  Trash2,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  computeCompetitionRanks,
  computeStudentAcademicSummary,
  getEffectiveClassSubjects,
} from '../lib/academicStats';
import {
  apiFetch,
  CLASS_OPTIONS,
  formatDateShort,
  formatRwf,
  getSubjectsForClass,
  setStoredToken,
  STREAM_OPTIONS,
} from '../lib/api';
import { ActiveSessionsPanel } from './SessionsModal';
import { auth, signInAdminWithGoogle, signOutFirebase } from '../lib/firebase';
import {
  fetchSchoolVaultFromCloud,
  isAuthorizedCloudAdmin,
  publishPublicSiteToCloud,
  syncSchoolVaultToCloud,
  type PublishPublicSiteInput,
  type SchoolVaultInput,
} from '../lib/firebasePublicSync';
import {
  computeCamisEvaluation,
  formatCamisDecisionLabel,
  formatStaffRoleLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import {
  CAMIS_DECISIONS,
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type ActivityLogEntry,
  type AdmissionApplication,
  type Announcement,
  type AttendanceRecord,
  type AttendanceStatus,
  type CamisDecision,
  type ChatDirectoryPerson,
  type ChatMessage,
  type ChatThread,
  type ClassDeliberationDeduction,
  type DeliberationVerdict,
  type DirectConversation,
  type DisciplineSummary,
  type FeePayment,
  type FriendRequest,
  type GalleryPhoto,
  type GradeRecord,
  type HomeMediaSettings,
  type PublicOverviewResponse,
  type SchoolClass,
  type SchoolCombination,
  type SchoolContactEntry,
  type SchoolContactsSettings,
  type SchoolLevel,
  type Student,
  type StudentDisciplineDeduction,
  type StudentNewsCategory,
  type StudentNewsItem,
  type TuitionOverviewItem,
  type UserProfile,
} from '../types/school';
import { FriendsChatPanel } from './FriendsChatPanel';
import { PhotoLightboxModal, type PreviewPhotoState } from './PhotoLightboxModal';
import { PhotoUploadField } from './PhotoUploadField';
import { ReportCardModal } from './ReportCardModal';
import { SchoolLogo } from './SchoolLogo';

export type AdminTab =
  | 'overview'
  | 'classes'
  | 'students'
  | 'attendance'
  | 'grades'
  | 'deliberation'
  | 'fees'
  | 'admissions'
  | 'announcements'
  | 'media'
  | 'contacts'
  | 'chat'
  | 'friends-chat'
  | 'teachers'
  | 'parents'
  | 'logs'
  | 'account';

function readAdminSession(key: string, fallback: string): string {
  try {
    return window.sessionStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeAdminSession(key: string, value: string | null) {
  try {
    if (value === null || value === '') {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // Ignore session storage errors
  }
}

interface DashboardData {
  kpis: {
    totalActiveStudents: number;
    attendanceRate: number;
    latestAttendanceDate: string;
    totalFeesExpected: number;
    totalFeesCollected: number;
    feeCollectionRate: number;
    pendingAdmissionsCount: number;
    registeredParentsCount: number;
  };
  classBreakdown: Array<{ className: string; count: number }>;
  recentAdmissions: AdmissionApplication[];
}

interface ParentAccountSummary extends UserProfile {
  linkedStudents: Student[];
}

interface AdminDashboardProps {
  user: UserProfile;
  logoUrl?: string;
  cloudOverview?: PublicOverviewResponse | null;
  initialTab?: AdminTab;
  refreshTick?: number;
  onTabChange?: (tab: AdminTab) => void;
  onBackToSite: () => void;
  onLogout: () => void;
  onPublicDataChanged: () => void | Promise<void>;
  onUserUpdate?: (user: UserProfile) => void;
}

export function AdminDashboard({
  user,
  logoUrl,
  cloudOverview = null,
  initialTab = 'overview',
  refreshTick = 0,
  onTabChange,
  onBackToSite,
  onLogout,
  onPublicDataChanged,
  onUserUpdate,
}: AdminDashboardProps) {
  const { lang, t, tr } = useLanguage();
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const mediaDirtyRef = useRef(false);
  const mediaEditVersionRef = useRef(0);
  const contactsDirtyRef = useRef(false);
  const gradeInputsDirtyRef = useRef(false);
  const delibClassDirtyRef = useRef(false);
  const attDirtyRef = useRef(false);
  const activeTabRef = useRef<AdminTab>(initialTab);
  const selectedChatIdRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [chatThreads, setChatThreads] = useState<ChatThread[]>([]);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(() => {
    const saved = readAdminSession('gsk_admin_chat_id', '');
    return saved || null;
  });
  const [chatFilter, setChatFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [chatSearch, setChatSearch] = useState('');
  const [chatReplyDraft, setChatReplyDraft] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [openChatMenuMsgId, setOpenChatMenuMsgId] = useState<string | null>(null);
  const [editingChatMsgId, setEditingChatMsgId] = useState<string | null>(null);
  const [editingChatText, setEditingChatText] = useState('');
  const [forwardingChatMsg, setForwardingChatMsg] = useState<ChatMessage | null>(null);
  const [forwardChatTargetType, setForwardChatTargetType] = useState<'visitor' | 'direct'>('visitor');
  const [forwardChatTargetId, setForwardChatTargetId] = useState('');
  const [forwardChatSubmitting, setForwardChatSubmitting] = useState(false);
  const [socialPeople, setSocialPeople] = useState<ChatDirectoryPerson[]>([]);
  const [directConversations, setDirectConversations] = useState<DirectConversation[]>([]);
  const [socialFriendRequests, setSocialFriendRequests] = useState<FriendRequest[]>([]);
  const [socialBadgeCount, setSocialBadgeCount] = useState(0);
  const [activityLogs, setActivityLogs] = useState<ActivityLogEntry[]>([]);
  const [logSearch, setLogSearch] = useState('');
  const [attSearch, setAttSearch] = useState('');
  const [gradeSearch, setGradeSearch] = useState('');
  const [delibSearch, setDelibSearch] = useState('');
  const [feeSearch, setFeeSearch] = useState('');
  const [admSearch, setAdmSearch] = useState('');
  const [teacherSearch, setTeacherSearch] = useState('');
  const [parentSearch, setParentSearch] = useState('');
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [students, setStudents] = useState<Student[]>([]);
  const [grades, setGrades] = useState<GradeRecord[]>([]);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [admissions, setAdmissions] = useState<AdmissionApplication[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [parents, setParents] = useState<ParentAccountSummary[]>([]);
  const [studentAccounts, setStudentAccounts] = useState<ParentAccountSummary[]>([]);
  const [teachers, setTeachers] = useState<UserProfile[]>([]);
  const [deletedTeachers, setDeletedTeachers] = useState<UserProfile[]>([]);
  const [showDeletedTeachers, setShowDeletedTeachers] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Permanent Firebase Cloud Publishing & School Vault state
  const cloudOverviewRef = useRef<PublicOverviewResponse | null>(cloudOverview);
  const hasRestoredVaultRef = useRef(false);
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [cloudAuthorized, setCloudAuthorized] = useState(false);
  const [cloudConnecting, setCloudConnecting] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudPendingSync, setCloudPendingSync] = useState(false);
  const [cloudLastSyncedAt, setCloudLastSyncedAt] = useState<string | null>(null);
  const [cloudStatusError, setCloudStatusError] = useState<string | null>(null);
  const [liveStats, setLiveStats] = useState<{
    enrolledStudents: number;
    nationalPassRate: string;
    educatorsCount: number;
    classesCount: number;
  }>({
    enrolledStudents: 0,
    nationalPassRate: '0%',
    educatorsCount: 0,
    classesCount: 0,
  });

  // Director Account Security (change email & password after verifying current credentials)
  const [credCurrentEmail, setCredCurrentEmail] = useState('');
  const [credCurrentPassword, setCredCurrentPassword] = useState('');
  const [credNewEmail, setCredNewEmail] = useState('');
  const [credNewPassword, setCredNewPassword] = useState('');
  const [credConfirmPassword, setCredConfirmPassword] = useState('');
  const [credSyncPublicEmail, setCredSyncPublicEmail] = useState(false);
  const [credShowCurrentPw, setCredShowCurrentPw] = useState(false);
  const [credShowNewPw, setCredShowNewPw] = useState(false);
  const [credSaving, setCredSaving] = useState(false);
  const [credError, setCredError] = useState<string | null>(null);
  const [credSuccess, setCredSuccess] = useState<string | null>(null);

  // Email API Status & Official Dispatch state
  const [emailApiStatus, setEmailApiStatus] = useState<{
    configured: boolean;
    provider: 'resend' | 'smtp' | 'brevo' | 'none';
    providers?: { resend: boolean; smtp: boolean; brevo: boolean };
    fromAddress: string;
    canSendToAllRecipients?: boolean;
  } | null>(null);
  const [emailTo, setEmailTo] = useState('');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailMessage, setEmailMessage] = useState('');
  const [emailSending, setEmailSending] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleManualRefresh() {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    try {
      await Promise.all([
        loadAllAdminData({ silent: true }),
        onPublicDataChanged(),
        activeTab === 'attendance' ? loadAttendanceFor(attDate, attClass, { silent: true }) : Promise.resolve(),
      ]);
      showToast('System data refreshed.');
    } finally {
      setManualRefreshing(false);
    }
  }

  // Student filters & modals
  const [studentQuery, setStudentQuery] = useState('');
  const [studentLevelFilter, setStudentLevelFilter] = useState('ALL');
  const [classFilter, setClassFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [studentSortBy, setStudentSortBy] = useState<
    'name' | 'class' | 'regNo' | 'balance' | 'average'
  >('name');
  const [studentMetricsTerm, setStudentMetricsTerm] = useState<AcademicTerm>('Term II');
  const [studentModalOpen, setStudentModalOpen] = useState(false);
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [reportCardStudent, setReportCardStudent] = useState<Student | null>(null);
  const [reportCardTerm, setReportCardTerm] = useState<AcademicTerm>('Term II');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [previewPhoto, setPreviewPhoto] = useState<PreviewPhotoState | null>(null);

  // Student form fields
  const [formFirstName, setFormFirstName] = useState('');
  const [formLastName, setFormLastName] = useState('');
  const [formGender, setFormGender] = useState<'Female' | 'Male'>('Female');
  const [formDob, setFormDob] = useState('2014-01-01');
  const [formClass, setFormClass] = useState('P1');
  const [formStream, setFormStream] = useState('A');
  const [formGuardianName, setFormGuardianName] = useState('');
  const [formGuardianPhone, setFormGuardianPhone] = useState('');
  const [formAddress, setFormAddress] = useState('Karuganda Sector');
  const [formDetailsNote, setFormDetailsNote] = useState('');
  const [formStatus, setFormStatus] = useState<'Active' | 'Graduated' | 'Transferred'>('Active');
  const [formStudentPhoto, setFormStudentPhoto] = useState('');
  const [formGuardianPhoto, setFormGuardianPhoto] = useState('');
  const [formModalError, setFormModalError] = useState<string | null>(null);

  // Student Details & News state
  const [studentNewsList, setStudentNewsList] = useState<StudentNewsItem[]>([]);
  const [newsModalStudent, setNewsModalStudent] = useState<Student | null>(null);
  const [newsProfileDetails, setNewsProfileDetails] = useState('');
  const [editingStudentNewsId, setEditingStudentNewsId] = useState<string | null>(null);
  const [newsTitle, setNewsTitle] = useState('');
  const [newsCategory, setNewsCategory] = useState<StudentNewsCategory>('Academic Progress');
  const [newsContent, setNewsContent] = useState('');
  const [newsVisibleToParent, setNewsVisibleToParent] = useState(true);
  const [newsSaving, setNewsSaving] = useState(false);

  // Attendance state
  const [attDate, setAttDate] = useState(() =>
    readAdminSession('gsk_admin_att_date', new Date().toISOString().slice(0, 10))
  );
  const [attClass, setAttClass] = useState(() => readAdminSession('gsk_admin_att_class', 'S5 (H&P)'));
  const [attStudents, setAttStudents] = useState<Student[]>([]);
  const [attMap, setAttMap] = useState<Record<string, AttendanceStatus>>({});
  const [attSaving, setAttSaving] = useState(false);

  // Grades state
  const [gradeClass, setGradeClass] = useState(() => readAdminSession('gsk_admin_grade_class', 'S5 (H&P)'));
  const [gradeTerm, setGradeTerm] = useState<AcademicTerm>(
    () => readAdminSession('gsk_admin_grade_term', 'Term II') as AcademicTerm
  );
  const [gradeSubject, setGradeSubject] = useState(() =>
    readAdminSession('gsk_admin_grade_subject', 'History & Political Thought')
  );
  const [gradeInputs, setGradeInputs] = useState<Record<string, string>>({});
  const [gradeSaving, setGradeSaving] = useState(false);

  // Deliberation & Discipline state
  const [studentDisciplineDeductions, setStudentDisciplineDeductions] = useState<
    StudentDisciplineDeduction[]
  >([]);
  const [classDeliberationDeductions, setClassDeliberationDeductions] = useState<
    ClassDeliberationDeduction[]
  >([]);
  const [deliberationVerdicts, setDeliberationVerdicts] = useState<DeliberationVerdict[]>([]);
  const [verdictCommentDrafts, setVerdictCommentDrafts] = useState<Record<string, string>>({});
  const [delibClass, setDelibClass] = useState(() => readAdminSession('gsk_admin_delib_class', 'S5 (H&P)'));
  const [delibTerm, setDelibTerm] = useState<AcademicTerm>(
    () => readAdminSession('gsk_admin_delib_term', 'Term II') as AcademicTerm
  );
  const [delibClassPointsInput, setDelibClassPointsInput] = useState('0');
  const [delibClassReason, setDelibClassReason] = useState('');
  const [delibSaving, setDelibSaving] = useState(false);
  const [editingStudentDiscId, setEditingStudentDiscId] = useState<string | null>(null);
  const [editingStudentDiscPoints, setEditingStudentDiscPoints] = useState('0');
  const [editingStudentDiscReason, setEditingStudentDiscReason] = useState('');

  // Fee payment modal
  const [feeStudent, setFeeStudent] = useState<Student | null>(null);
  const [feeAmount, setFeeAmount] = useState('');
  const [feeMethod, setFeeMethod] = useState<'Mobile Money' | 'Bank Slip' | 'Cash Office'>('Bank Slip');
  const [feeRef, setFeeRef] = useState('');

  // Announcement form
  const [editingAnnId, setEditingAnnId] = useState<string | null>(null);
  const [annTitle, setAnnTitle] = useState('');
  const [annCategory, setAnnCategory] = useState<'Academics' | 'Admissions' | 'Calendar' | 'Community'>('Academics');
  const [annSummary, setAnnSummary] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPublished, setAnnPublished] = useState(true);
  const [annSaving, setAnnSaving] = useState(false);

  // Homepage Photos & Gallery state
  const [mediaLogo, setMediaLogo] = useState('');
  const [mediaHero, setMediaHero] = useState('');
  const [mediaPrimary, setMediaPrimary] = useState('');
  const [mediaHumanities, setMediaHumanities] = useState('');
  const [mediaLibrary, setMediaLibrary] = useState('');
  const [morePhotosUrl, setMorePhotosUrl] = useState('');
  const [morePhotosLabel, setMorePhotosLabel] = useState('View More Campus Photos');
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryPhoto[]>([]);
  const [galleryEnabledForVisitors, setGalleryEnabledForVisitors] = useState(true);
  const [goHomeAfterImage, setGoHomeAfterImage] = useState(false);
  const [savedHomeMedia, setSavedHomeMedia] = useState<HomeMediaSettings | null>(null);
  const [mediaDirty, setMediaDirty] = useState(false);
  const [mediaSaving, setMediaSaving] = useState(false);
  const [savingMediaSlot, setSavingMediaSlot] = useState<string | null>(null);
  const [newGalleryTitle, setNewGalleryTitle] = useState('');
  const [newGalleryCaption, setNewGalleryCaption] = useState('');
  const [newGalleryImage, setNewGalleryImage] = useState('');
  const [galleryUploading, setGalleryUploading] = useState(false);
  const [editingGalleryPhoto, setEditingGalleryPhoto] = useState<GalleryPhoto | null>(null);
  const [editGalleryTitle, setEditGalleryTitle] = useState('');
  const [editGalleryCaption, setEditGalleryCaption] = useState('');
  const [editGalleryImage, setEditGalleryImage] = useState('');
  const [editGallerySaving, setEditGallerySaving] = useState(false);

  // Homepage Term Tuition Overview management state
  const [tuitionItems, setTuitionItems] = useState<TuitionOverviewItem[]>([]);
  const [editingTuitionId, setEditingTuitionId] = useState<string | null>(null);
  const [tuitionLabel, setTuitionLabel] = useState('');
  const [tuitionAmount, setTuitionAmount] = useState('');
  const [tuitionPeriod, setTuitionPeriod] = useState('/ term');
  const [tuitionNote, setTuitionNote] = useState('');
  const [tuitionSaving, setTuitionSaving] = useState(false);

  // School Contacts management state
  const [contactCampusTitle, setContactCampusTitle] = useState('Groupe Scolaire Karuganda');
  const [contactCampusAddress, setContactCampusAddress] = useState('Karuganda Sector, Rwanda');
  const [contactWeekdayHours, setContactWeekdayHours] = useState('Monday – Friday: 07:30 – 17:00');
  const [contactWeekendHours, setContactWeekendHours] = useState('Saturday Registrar Desk: 08:30 – 12:30');
  const [contactPrimaryPhone, setContactPrimaryPhone] = useState('+250 788 412 900');
  const [contactPrimaryEmail, setContactPrimaryEmail] = useState('elietuyishime01@gmail.com');
  const [contactsSaving, setContactsSaving] = useState(false);
  const [additionalContacts, setAdditionalContacts] = useState<SchoolContactEntry[]>([]);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [dirOfficeName, setDirOfficeName] = useState('');
  const [dirPerson, setDirPerson] = useState('');
  const [dirPhone, setDirPhone] = useState('');
  const [dirEmail, setDirEmail] = useState('');
  const [dirHours, setDirHours] = useState('');
  const [dirLocation, setDirLocation] = useState('');
  const [dirSaving, setDirSaving] = useState(false);

  // School Classes management & Enter Class workspace state
  const [schoolClasses, setSchoolClasses] = useState<SchoolClass[]>([]);
  const [activeClassId, setActiveClassId] = useState<string | null>(() => {
    const saved = readAdminSession('gsk_admin_active_class_id', '');
    return saved || null;
  });
  const [classRosterQuery, setClassRosterQuery] = useState('');
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<SchoolClass | null>(null);
  const [clsName, setClsName] = useState('');
  const [clsSubClass, setClsSubClass] = useState('');
  const [clsLevel, setClsLevel] = useState<SchoolLevel>('Primary');
  const [clsStream, setClsStream] = useState('A');
  const [clsTermFee, setClsTermFee] = useState('45000');
  const [clsTeacher, setClsTeacher] = useState('');
  const [clsRoom, setClsRoom] = useState('');
  const [clsSubjectsText, setClsSubjectsText] = useState('');
  const [clsModalError, setClsModalError] = useState<string | null>(null);
  const [clsSaving, setClsSaving] = useState(false);
  const [deletingClass, setDeletingClass] = useState<SchoolClass | null>(null);
  const [deleteMoveToClassName, setDeleteMoveToClassName] = useState('');
  const [clsDeleting, setClsDeleting] = useState(false);

  // Academic Combinations management state
  const [schoolCombinations, setSchoolCombinations] = useState<SchoolCombination[]>([]);
  const [combinationModalOpen, setCombinationModalOpen] = useState(false);
  const [editingCombination, setEditingCombination] = useState<SchoolCombination | null>(null);
  const [combName, setCombName] = useState('');
  const [combCode, setCombCode] = useState('');
  const [combStream, setCombStream] = useState('Stream 1');
  const [combFee, setCombFee] = useState('85000');
  const [combSubjectsText, setCombSubjectsText] = useState('');
  const [combDescription, setCombDescription] = useState('');
  const [combAutoCreateClasses, setCombAutoCreateClasses] = useState(true);
  const [combModalError, setCombModalError] = useState<string | null>(null);
  const [combSaving, setCombSaving] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 4000);
  }

  function applyHomeMediaState(hm: HomeMediaSettings) {
    mediaDirtyRef.current = false;
    setSavedHomeMedia(hm);
    setMediaLogo(hm.logoImageUrl || '');
    setMediaHero(hm.heroImageUrl || '');
    setMediaPrimary(hm.primaryImageUrl || '');
    setMediaHumanities(hm.humanitiesImageUrl || '');
    setMediaLibrary(hm.libraryImageUrl || '');
    setMorePhotosUrl(hm.morePhotosUrl || '');
    setMorePhotosLabel(hm.morePhotosLabel || 'View More Campus Photos');
    setGalleryEnabledForVisitors(hm.galleryEnabledForVisitors !== false);
    setGalleryPhotos(hm.galleryPhotos || []);
    setMediaDirty(false);
  }

  useEffect(() => {
    mediaDirtyRef.current = mediaDirty;
  }, [mediaDirty]);

  function applyContactsState(c: SchoolContactsSettings) {
    contactsDirtyRef.current = false;
    setContactCampusTitle(c.campusTitle || 'Groupe Scolaire Karuganda');
    setContactCampusAddress(c.campusAddress || '');
    setContactWeekdayHours(c.officeHoursWeekday || '');
    setContactWeekendHours(c.officeHoursWeekend || '');
    setContactPrimaryPhone(c.primaryPhone || '');
    setContactPrimaryEmail(c.primaryEmail || '');
    setAdditionalContacts(c.additionalContacts || []);
  }

  useEffect(() => {
    cloudOverviewRef.current = cloudOverview;
    if (!cloudOverview) return;
    if (!mediaDirtyRef.current && mediaEditVersionRef.current === 0) {
      const chm = cloudOverview.homeMedia;
      if (
        chm &&
        !mediaLogo &&
        !mediaHero &&
        !mediaPrimary &&
        !mediaHumanities &&
        !mediaLibrary &&
        galleryPhotos.length === 0
      ) {
        applyHomeMediaState(chm);
      }
    }
    if (announcements.length === 0 && (cloudOverview.announcements || []).length > 0) {
      setAnnouncements(cloudOverview.announcements);
    }
  }, [cloudOverview]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!active) return;
      setCloudUser(fbUser);
      setCloudStatusError(null);
      if (!fbUser) {
        setCloudAuthorized(false);
        return;
      }
      void isAuthorizedCloudAdmin(fbUser)
        .then((ok) => {
          if (!active) return;
          setCloudAuthorized(ok);
          if (!ok) {
            setCloudStatusError(
              `Google account ${fbUser.email || ''} is not on the authorized administrator list (elietuyishime01@gmail.com / elietuyishime92@gmail.com).`
            );
          }
        })
        .catch((err) => {
          if (!active) return;
          setCloudAuthorized(false);
          setCloudStatusError(err instanceof Error ? err.message : 'Unable to verify cloud permissions.');
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  function computeLiveDashboardStats(
    studentList = students,
    teacherList = teachers,
    classList = schoolClasses,
    gradeList = grades,
    verdictList = deliberationVerdicts
  ) {
    const activeStudents = studentList.filter((s) => s.status === 'Active');
    const approvedStaff = teacherList.filter((u) => u.teacherStatus === 'Approved');
    let passCount = 0;
    let evalCount = 0;
    const verdictByStudent = new Map<string, DeliberationVerdict>();
    for (const v of verdictList) {
      if (v.decision) {
        verdictByStudent.set(v.studentId, v);
      }
    }
    const avgByStudent = new Map<string, { sum: number; cnt: number }>();
    for (const g of gradeList) {
      const prev = avgByStudent.get(g.studentId) || { sum: 0, cnt: 0 };
      prev.sum += Number(g.score) || 0;
      prev.cnt += 1;
      avgByStudent.set(g.studentId, prev);
    }
    for (const st of activeStudents) {
      const v = verdictByStudent.get(st.id);
      if (v) {
        evalCount += 1;
        if (v.decision === 'Promoted on First Setting') passCount += 1;
      } else {
        const sc = avgByStudent.get(st.id);
        if (sc && sc.cnt > 0) {
          evalCount += 1;
          if (sc.sum / sc.cnt >= 50) passCount += 1;
        }
      }
    }
    const nationalPassRate =
      evalCount > 0 ? `${((passCount / evalCount) * 100).toFixed(1).replace(/\.0$/, '')}%` : '0%';
    const enrolledClassNames = new Set(activeStudents.map((s) => s.className));
    const activeClassesCount = classList.filter(
      (c) =>
        enrolledClassNames.has(c.name) ||
        Boolean(c.classTeacher?.trim()) ||
        Boolean(c.room?.trim()) ||
        Boolean(c.combination?.trim())
    ).length;
    return {
      enrolledStudents: activeStudents.length,
      nationalPassRate,
      educatorsCount: approvedStaff.length,
      classesCount: activeClassesCount,
    };
  }

  function buildCurrentCloudPayload(
    overrides: Partial<PublishPublicSiteInput> = {}
  ): PublishPublicSiteInput {
    const baseClasses = overrides.classes ?? schoolClasses;
    const computedStats = computeLiveDashboardStats(students, teachers, baseClasses, grades, deliberationVerdicts);
    return {
      homeMedia: overrides.homeMedia ?? {
        logoImageUrl: mediaLogo,
        heroImageUrl: mediaHero,
        primaryImageUrl: mediaPrimary,
        humanitiesImageUrl: mediaHumanities,
        libraryImageUrl: mediaLibrary,
        morePhotosUrl,
        morePhotosLabel: morePhotosLabel || 'View More Campus Photos',
        galleryEnabledForVisitors: true,
        galleryPhotos,
      },
      announcements: overrides.announcements ?? announcements,
      tuitionOverview: overrides.tuitionOverview ?? tuitionItems,
      contacts: overrides.contacts ?? {
        campusTitle: contactCampusTitle,
        campusAddress: contactCampusAddress,
        officeHoursWeekday: contactWeekdayHours,
        officeHoursWeekend: contactWeekendHours,
        primaryPhone: contactPrimaryPhone,
        primaryEmail: contactPrimaryEmail,
        additionalContacts,
      },
      classes: baseClasses,
      combinations: overrides.combinations ?? schoolCombinations,
      stats: overrides.stats ?? liveStats ?? computedStats,
    };
  }

  function buildCurrentVaultPayload(
    overrides: Partial<SchoolVaultInput> = {}
  ): SchoolVaultInput {
    return {
      tuitionOverview: overrides.tuitionOverview ?? tuitionItems,
      payments: overrides.payments ?? payments,
      students: overrides.students ?? students,
      classes: overrides.classes ?? schoolClasses,
      combinations: overrides.combinations ?? schoolCombinations,
      grades: overrides.grades ?? grades,
      attendance: overrides.attendance ?? [],
      admissions: overrides.admissions ?? admissions,
      announcements: overrides.announcements ?? announcements,
      studentNews: overrides.studentNews ?? studentNewsList,
      contacts: overrides.contacts ?? {
        campusTitle: contactCampusTitle,
        campusAddress: contactCampusAddress,
        officeHoursWeekday: contactWeekdayHours,
        officeHoursWeekend: contactWeekendHours,
        primaryPhone: contactPrimaryPhone,
        primaryEmail: contactPrimaryEmail,
        additionalContacts,
      },
      deliberation: overrides.deliberation ?? {
        studentDisciplineDeductions,
        classDeliberationDeductions,
        deliberationVerdicts,
      },
      users: overrides.users ?? [user, ...teachers, ...parents, ...studentAccounts],
      friendRequests: overrides.friendRequests ?? socialFriendRequests,
      directConversations: overrides.directConversations ?? directConversations,
    };
  }

  async function restoreVaultFromCloud(): Promise<number> {
    if (!auth.currentUser) return 0;
    try {
      const vault = await fetchSchoolVaultFromCloud();
      if (!vault) return 0;
      const res = await apiFetch<{ ok: boolean; restoredCount: number }>(
        '/api/admin/cloud-restore',
        {
          method: 'POST',
          body: JSON.stringify(vault),
        }
      );
      if (res.restoredCount > 0) {
        await loadAllAdminData({ silent: true });
        await onPublicDataChanged();
      }
      return res.restoredCount || 0;
    } catch {
      return 0;
    }
  }

  useEffect(() => {
    if (!cloudAuthorized || hasRestoredVaultRef.current) return;
    hasRestoredVaultRef.current = true;
    void restoreVaultFromCloud().then((count) => {
      if (count > 0) {
        showToast(
          `Restored ${count} permanent school record(s) from Cloud (fees, tuition, academics & joined friends).`
        );
      }
    });
  }, [cloudAuthorized]);

  async function syncAdminPublicStateToCloud(
    overrides: Partial<PublishPublicSiteInput> = {},
    vaultOverrides: Partial<SchoolVaultInput> = {}
  ): Promise<boolean> {
    if (!auth.currentUser) {
      setCloudPendingSync(true);
      return false;
    }
    setCloudSyncing(true);
    setCloudStatusError(null);
    try {
      const result = await publishPublicSiteToCloud(buildCurrentCloudPayload(overrides));
      if (!result.ok) {
        if (result.reason === 'auth_required') {
          setCloudPendingSync(true);
        } else {
          setCloudStatusError(result.message);
        }
        return false;
      }
      await syncSchoolVaultToCloud(buildCurrentVaultPayload({
        ...vaultOverrides,
        ...(overrides.tuitionOverview ? { tuitionOverview: overrides.tuitionOverview } : {}),
        ...(overrides.announcements ? { announcements: overrides.announcements } : {}),
        ...(overrides.contacts ? { contacts: overrides.contacts } : {}),
        ...(overrides.classes ? { classes: overrides.classes } : {}),
        ...(overrides.combinations ? { combinations: overrides.combinations } : {}),
      })).catch(() => false);
      setCloudPendingSync(false);
      setCloudLastSyncedAt(result.updatedAt);
      return true;
    } catch (err) {
      setCloudStatusError(
        err instanceof Error ? err.message : 'Failed to sync public features to cloud storage.'
      );
      return false;
    } finally {
      setCloudSyncing(false);
    }
  }

  async function handleConnectGoogleCloudSync() {
    setCloudConnecting(true);
    setCloudStatusError(null);
    try {
      const fbUser = await signInAdminWithGoogle();
      const authorized = await isAuthorizedCloudAdmin(fbUser);
      setCloudUser(fbUser);
      setCloudAuthorized(authorized);
      if (!authorized) {
        setCloudStatusError(
          `Signed in as ${fbUser.email || 'unknown'}. Please sign in with elietuyishime01@gmail.com or elietuyishime92@gmail.com to publish permanently.`
        );
        return;
      }
      hasRestoredVaultRef.current = true;
      await restoreVaultFromCloud();
      const latestBoot = await loadAllAdminData({ silent: true });
      const synced = await syncAdminPublicStateToCloud(
        latestBoot
          ? {
              stats: latestBoot.liveStats,
              tuitionOverview: latestBoot.tuitionOverview,
              announcements: latestBoot.announcements,
              classes: latestBoot.classes,
              combinations: latestBoot.combinations,
              contacts: latestBoot.contacts,
            }
          : {},
        latestBoot
          ? {
              tuitionOverview: latestBoot.tuitionOverview,
              payments: latestBoot.payments,
              students: latestBoot.students,
              classes: latestBoot.classes,
              combinations: latestBoot.combinations,
              grades: latestBoot.grades,
              admissions: latestBoot.admissions,
              announcements: latestBoot.announcements,
              studentNews: latestBoot.studentNews,
              contacts: latestBoot.contacts,
              deliberation: latestBoot.deliberation,
              users: [
                user,
                ...(latestBoot.teachers || []),
                ...(latestBoot.parents || []),
                ...(latestBoot.studentAccounts || []),
              ],
              friendRequests: latestBoot.social?.friendRequests || socialFriendRequests,
              directConversations: latestBoot.social?.conversations || directConversations,
            }
          : {}
      );
      if (synced) {
        await onPublicDataChanged();
        showToast(
          'Google Cloud Sync connected — fees, tuition, joined friends, photos, and school records are permanently synced.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.';
      setCloudStatusError(msg);
    } finally {
      setCloudConnecting(false);
    }
  }

  async function handleDisconnectGoogleCloudSync() {
    try {
      await signOutFirebase();
      hasRestoredVaultRef.current = false;
      setCloudUser(null);
      setCloudAuthorized(false);
      setCloudStatusError(null);
    } catch {
      // Ignore sign out errors
    }
  }

  async function loadAllAdminData(options: { silent?: boolean } = {}) {
    if (!options.silent) {
      setLoading(true);
      setError(null);
    }
    const startMediaVersion = mediaEditVersionRef.current;
    try {
      const boot = await apiFetch<{
        dashboard: DashboardData;
        classes: SchoolClass[];
        combinations: SchoolCombination[];
        students: Student[];
        grades: GradeRecord[];
        payments: FeePayment[];
        admissions: AdmissionApplication[];
        announcements: Announcement[];
        parents: ParentAccountSummary[];
        studentAccounts?: ParentAccountSummary[];
        teachers: UserProfile[];
        deletedTeachers?: UserProfile[];
        deliberation: {
          studentDisciplineDeductions: StudentDisciplineDeduction[];
          classDeliberationDeductions: ClassDeliberationDeduction[];
          deliberationVerdicts?: DeliberationVerdict[];
        };
        homeMedia: HomeMediaSettings;
        tuitionOverview: TuitionOverviewItem[];
        studentNews: StudentNewsItem[];
        contacts: SchoolContactsSettings;
        chatThreads: ChatThread[];
        logs: ActivityLogEntry[];
        social?: {
          people?: ChatDirectoryPerson[];
          conversations?: DirectConversation[];
          friendRequests?: FriendRequest[];
          totalUnread?: number;
          pendingIncomingCount?: number;
        };
        liveStats?: {
          enrolledStudents: number;
          nationalPassRate: string;
          educatorsCount: number;
          classesCount: number;
        };
      }>('/api/admin/bootstrap');

      const cloudSnap = cloudOverviewRef.current;
      const mergedHomeMedia: HomeMediaSettings = {
        logoImageUrl: boot.homeMedia.logoImageUrl || cloudSnap?.homeMedia?.logoImageUrl || '',
        heroImageUrl: boot.homeMedia.heroImageUrl || cloudSnap?.homeMedia?.heroImageUrl || '',
        primaryImageUrl:
          boot.homeMedia.primaryImageUrl || cloudSnap?.homeMedia?.primaryImageUrl || '',
        humanitiesImageUrl:
          boot.homeMedia.humanitiesImageUrl || cloudSnap?.homeMedia?.humanitiesImageUrl || '',
        libraryImageUrl:
          boot.homeMedia.libraryImageUrl || cloudSnap?.homeMedia?.libraryImageUrl || '',
        morePhotosUrl: boot.homeMedia.morePhotosUrl || cloudSnap?.homeMedia?.morePhotosUrl || '',
        morePhotosLabel:
          boot.homeMedia.morePhotosLabel ||
          cloudSnap?.homeMedia?.morePhotosLabel ||
          'View More Campus Photos',
        galleryEnabledForVisitors: true,
        galleryPhotos:
          (boot.homeMedia.galleryPhotos || []).length > 0
            ? boot.homeMedia.galleryPhotos
            : cloudSnap?.homeMedia?.galleryPhotos || [],
      };
      const mergedAnnouncements =
        (boot.announcements || []).length > 0
          ? boot.announcements
          : cloudSnap?.announcements || [];

      setDashboard(boot.dashboard);
      setSchoolClasses(
        (boot.classes || []).length > 0 ? boot.classes : cloudSnap?.classes || []
      );
      setSchoolCombinations(
        (boot.combinations || []).length > 0 ? boot.combinations : cloudSnap?.combinations || []
      );
      setStudents(boot.students || []);
      setGrades(boot.grades || []);
      setPayments(boot.payments || []);
      setAdmissions(boot.admissions || []);
      setAnnouncements(mergedAnnouncements);
      setParents(boot.parents || []);
      setStudentAccounts(boot.studentAccounts || []);
      setTeachers(boot.teachers || []);
      setDeletedTeachers(boot.deletedTeachers || []);
      setStudentDisciplineDeductions(boot.deliberation?.studentDisciplineDeductions || []);
      setClassDeliberationDeductions(boot.deliberation?.classDeliberationDeductions || []);
      setDeliberationVerdicts(boot.deliberation?.deliberationVerdicts || []);
      setChatThreads(boot.chatThreads || []);
      setActivityLogs(boot.logs || []);
      setSelectedChatId((prev) =>
        prev && (boot.chatThreads || []).some((t) => t.id === prev)
          ? prev
          : boot.chatThreads?.[0]?.id || null
      );
      if (!mediaDirtyRef.current && mediaEditVersionRef.current === startMediaVersion) {
        applyHomeMediaState(mergedHomeMedia);
      } else {
        setSavedHomeMedia(mergedHomeMedia);
        setGalleryEnabledForVisitors(mergedHomeMedia.galleryEnabledForVisitors !== false);
        setGalleryPhotos(mergedHomeMedia.galleryPhotos || []);
      }
      setTuitionItems(
        (boot.tuitionOverview || []).length > 0
          ? boot.tuitionOverview
          : cloudSnap?.tuitionOverview || []
      );
      setStudentNewsList(boot.studentNews || []);
      if (!contactsDirtyRef.current) {
        applyContactsState(boot.contacts || cloudSnap?.contacts);
      } else {
        setAdditionalContacts(
          boot.contacts.additionalContacts || cloudSnap?.contacts?.additionalContacts || []
        );
      }
      if (boot.social) {
        setSocialPeople(boot.social.people || []);
        setDirectConversations(boot.social.conversations || []);
        setSocialFriendRequests(boot.social.friendRequests || []);
        setSocialBadgeCount(
          (boot.social.totalUnread || 0) + (boot.social.pendingIncomingCount || 0)
        );
      }
      if (boot.liveStats) {
        setLiveStats(boot.liveStats);
      }
      return {
        ...boot,
        homeMedia: mergedHomeMedia,
        announcements: mergedAnnouncements,
      };
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Failed to load Student Management System.');
      }
      return null;
    } finally {
      if (!options.silent) {
        setLoading(false);
      }
    }
  }

  function selectAdminTab(tab: AdminTab) {
    setActiveTab(tab);
    onTabChange?.(tab);
  }

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    selectedChatIdRef.current = selectedChatId;
    writeAdminSession('gsk_admin_chat_id', selectedChatId);
  }, [selectedChatId]);

  useEffect(() => {
    writeAdminSession('gsk_admin_active_class_id', activeClassId);
  }, [activeClassId]);

  useEffect(() => {
    writeAdminSession('gsk_admin_att_date', attDate);
  }, [attDate]);

  useEffect(() => {
    writeAdminSession('gsk_admin_att_class', attClass);
  }, [attClass]);

  useEffect(() => {
    writeAdminSession('gsk_admin_grade_class', gradeClass);
  }, [gradeClass]);

  useEffect(() => {
    writeAdminSession('gsk_admin_grade_term', gradeTerm);
  }, [gradeTerm]);

  useEffect(() => {
    writeAdminSession('gsk_admin_grade_subject', gradeSubject);
  }, [gradeSubject]);

  useEffect(() => {
    writeAdminSession('gsk_admin_delib_class', delibClass);
  }, [delibClass]);

  useEffect(() => {
    writeAdminSession('gsk_admin_delib_term', delibTerm);
  }, [delibTerm]);

  useEffect(() => {
    void loadAllAdminData();
    apiFetch<{
      configured: boolean;
      provider: 'resend' | 'smtp' | 'brevo' | 'none';
      providers?: { resend: boolean; smtp: boolean; brevo: boolean };
      fromAddress: string;
      canSendToAllRecipients?: boolean;
    }>('/api/admin/email/status')
      .then((status) => setEmailApiStatus(status))
      .catch(() => undefined);
  }, []);

  async function markAdminChatRead(threadId: string) {
    try {
      const res = await apiFetch<{ thread: ChatThread }>(`/api/admin/chat/threads/${threadId}`, {
        method: 'PATCH',
        body: JSON.stringify({ markRead: true }),
      });
      setChatThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
    } catch {
      // Ignore transient read sync failures
    }
  }

  useEffect(() => {
    let cancelled = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let pongTimeout: number | null = null;
    let attempt = 0;

    function clearTimers() {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (pongTimeout !== null) {
        window.clearTimeout(pongTimeout);
        pongTimeout = null;
      }
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function upsertThreadSorted(prev: ChatThread[], nextThread: ChatThread, incomingMsg?: ChatMessage): ChatThread[] {
      const idx = prev.findIndex((t) => t.id === nextThread.id);
      let mergedThread = nextThread;
      if (incomingMsg && !nextThread.messages.some((m) => m.id === incomingMsg.id)) {
        mergedThread = { ...nextThread, messages: [...nextThread.messages, incomingMsg] };
      }
      const filtered = idx === -1 ? [mergedThread, ...prev] : prev.map((t) => (t.id === mergedThread.id ? mergedThread : t));
      return filtered.slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }

    function connectAdminWs() {
      if (cancelled) return;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${wsProto}//${window.location.host}/ws/chat?role=admin`);

      ws.onopen = () => {
        const isReconnect = attempt > 0;
        attempt = 0;
        if (isReconnect) {
          void loadAllAdminData({ silent: true });
        }
        pingTimer = window.setInterval(() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
            if (pongTimeout !== null) window.clearTimeout(pongTimeout);
            pongTimeout = window.setTimeout(() => {
              try {
                ws?.close();
              } catch {
                // Ignore close error
              }
            }, 8000);
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type: string;
            threads?: ChatThread[];
            thread?: ChatThread;
            message?: ChatMessage;
            threadId?: string;
          };
          if (payload.type === 'pong') {
            if (pongTimeout !== null) {
              window.clearTimeout(pongTimeout);
              pongTimeout = null;
            }
            return;
          }
          if (payload.type === 'chat:init' && Array.isArray(payload.threads)) {
            setChatThreads(payload.threads);
            setSelectedChatId((prev) =>
              prev && payload.threads!.some((t) => t.id === prev)
                ? prev
                : payload.threads![0]?.id || null
            );
          } else if (payload.type === 'chat:message' && payload.thread) {
            const incomingThread = payload.thread;
            const incomingMsg = payload.message;
            setChatThreads((prev) => upsertThreadSorted(prev, incomingThread, incomingMsg));
            setSelectedChatId((prev) => prev || incomingThread.id);
            if (
              activeTabRef.current === 'chat' &&
              selectedChatIdRef.current === incomingThread.id &&
              incomingMsg?.senderRole === 'visitor'
            ) {
              void markAdminChatRead(incomingThread.id);
            }
          } else if (payload.type === 'chat:thread_updated' && payload.thread) {
            const updated = payload.thread;
            setChatThreads((prev) => upsertThreadSorted(prev, updated));
          } else if (payload.type === 'chat:thread_deleted' && payload.threadId) {
            const deletedId = payload.threadId;
            setChatThreads((prev) => {
              const next = prev.filter((t) => t.id !== deletedId);
              if (selectedChatIdRef.current === deletedId) {
                setSelectedChatId(next[0]?.id || null);
              }
              return next;
            });
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      ws.onclose = () => {
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (pongTimeout !== null) {
          window.clearTimeout(pongTimeout);
          pongTimeout = null;
        }
        if (cancelled) return;
        const delay = Math.min(10000, 1000 * Math.pow(1.6, attempt));
        attempt += 1;
        reconnectTimer = window.setTimeout(connectAdminWs, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    const handleNetworkRecover = () => {
      if (cancelled) return;
      if (document.visibilityState === 'hidden') return;
      attempt = 0;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectAdminWs();
      }
      void loadAllAdminData({ silent: true });
    };

    connectAdminWs();
    window.addEventListener('online', handleNetworkRecover);
    document.addEventListener('visibilitychange', handleNetworkRecover);
    return () => {
      cancelled = true;
      clearTimers();
      window.removeEventListener('online', handleNetworkRecover);
      document.removeEventListener('visibilitychange', handleNetworkRecover);
      ws?.close();
    };
  }, []);

  useEffect(() => {
    if (activeTab !== 'chat' || !selectedChatId) return;
    const activeThread = chatThreads.find((t) => t.id === selectedChatId);
    if (activeThread && activeThread.unreadByAdmin > 0) {
      void markAdminChatRead(selectedChatId);
    }
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeTab, selectedChatId, chatThreads]);

  // Load attendance register when date or class changes
  async function loadAttendanceFor(
    date: string,
    className: string,
    options: { silent?: boolean } = {}
  ) {
    try {
      const data = await apiFetch<{
        students: Student[];
        records: AttendanceRecord[];
      }>(`/api/admin/attendance?date=${encodeURIComponent(date)}&className=${encodeURIComponent(className)}`);
      setAttStudents(data.students);
      setAttMap((prev) => {
        if (options.silent && attDirtyRef.current) {
          const merged: Record<string, AttendanceStatus> = { ...prev };
          for (const s of data.students) {
            if (!merged[s.id]) {
              const rec = data.records.find((r) => r.studentId === s.id);
              merged[s.id] = rec ? rec.status : 'Present';
            }
          }
          return merged;
        }
        const nextMap: Record<string, AttendanceStatus> = {};
        for (const s of data.students) {
          const rec = data.records.find((r) => r.studentId === s.id);
          nextMap[s.id] = rec ? rec.status : 'Present';
        }
        return nextMap;
      });
    } catch (err) {
      if (!options.silent) {
        setError(err instanceof Error ? err.message : 'Failed to load attendance sheet.');
      }
    }
  }

  useEffect(() => {
    attDirtyRef.current = false;
    if (activeTab === 'attendance') {
      void loadAttendanceFor(attDate, attClass);
    }
  }, [activeTab, attDate, attClass]);

  useEffect(() => {
    if (refreshTick > 0) {
      void loadAllAdminData({ silent: true });
      if (activeTab === 'attendance') {
        void loadAttendanceFor(attDate, attClass, { silent: true });
      }
    }
  }, [refreshTick]);

  const classNames =
    schoolClasses.length > 0 ? schoolClasses.map((c) => c.name) : [...CLASS_OPTIONS];

  const activeClass = activeClassId
    ? schoolClasses.find((c) => c.id === activeClassId) || null
    : null;

  function getResolvedSubjectsForClass(className: string): string[] {
    const matched = schoolClasses.find((c) => c.name === className);
    if (matched?.subjects && matched.subjects.length > 0) {
      return matched.subjects;
    }
    return getSubjectsForClass(className);
  }

  useEffect(() => {
    if (schoolClasses.length === 0) return;
    if (!schoolClasses.some((c) => c.name === gradeClass)) {
      setGradeClass(schoolClasses[0].name);
    }
    if (!schoolClasses.some((c) => c.name === delibClass)) {
      setDelibClass(schoolClasses[0].name);
    }
    if (attClass !== 'ALL' && !schoolClasses.some((c) => c.name === attClass)) {
      setAttClass(schoolClasses[0].name);
    }
  }, [schoolClasses, gradeClass, delibClass, attClass]);

  useEffect(() => {
    delibClassDirtyRef.current = false;
    setEditingStudentDiscId(null);
  }, [delibClass, delibTerm]);

  useEffect(() => {
    if (delibClassDirtyRef.current) return;
    const match = classDeliberationDeductions.find(
      (d) => d.className === delibClass && d.term === delibTerm
    );
    setDelibClassPointsInput(match ? String(match.pointsRemoved) : '0');
    setDelibClassReason(match?.reason || '');
  }, [delibClass, delibTerm, classDeliberationDeductions]);

  useEffect(() => {
    gradeInputsDirtyRef.current = false;
  }, [gradeClass, gradeTerm, gradeSubject]);

  // Sync grade inputs when class/term/subject changes
  useEffect(() => {
    const subjects = getResolvedSubjectsForClass(gradeClass);
    if (!subjects.includes(gradeSubject)) {
      setGradeSubject(subjects[0]);
      return;
    }
    if (gradeInputsDirtyRef.current) return;
    const classStudents = students.filter((s) => s.status === 'Active' && s.className === gradeClass);
    const nextInputs: Record<string, string> = {};
    for (const s of classStudents) {
      const existing = grades.find(
        (g) => g.studentId === s.id && g.term === gradeTerm && g.subject === gradeSubject
      );
      nextInputs[s.id] = existing ? String(existing.score) : '';
    }
    setGradeInputs(nextInputs);
  }, [gradeClass, gradeTerm, gradeSubject, students, grades, schoolClasses]);

  function openNewStudentModal(presetClass?: SchoolClass) {
    const targetCls = presetClass || schoolClasses[0];
    setEditingStudent(null);
    setFormFirstName('');
    setFormLastName('');
    setFormGender('Female');
    setFormDob('2014-01-01');
    setFormClass(targetCls ? targetCls.name : 'P1');
    setFormStream(targetCls ? targetCls.stream : 'A');
    setFormGuardianName('');
    setFormGuardianPhone('');
    setFormAddress('Karuganda Sector');
    setFormDetailsNote('');
    setFormStatus('Active');
    setFormStudentPhoto('');
    setFormGuardianPhoto('');
    setFormModalError(null);
    setStudentModalOpen(true);
  }

  function openEditStudentModal(s: Student) {
    setEditingStudent(s);
    setFormFirstName(s.firstName);
    setFormLastName(s.lastName);
    setFormGender(s.gender);
    setFormDob(s.dateOfBirth);
    setFormClass(s.className);
    setFormStream(s.stream);
    setFormGuardianName(s.guardianName);
    setFormGuardianPhone(s.guardianPhone);
    setFormAddress(s.address);
    setFormDetailsNote(s.detailsNote || '');
    setFormStatus(s.status);
    setFormStudentPhoto(s.photoUrl || '');
    setFormGuardianPhoto(s.guardianPhotoUrl || '');
    setFormModalError(null);
    setStudentModalOpen(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    setFormModalError(null);
    if (!editingStudent && (!formStudentPhoto || !formGuardianPhoto)) {
      setFormModalError('Please upload both the student photo and the parent/guardian photo.');
      return;
    }
    try {
      if (editingStudent) {
        await apiFetch(`/api/admin/students/${editingStudent.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            firstName: formFirstName,
            lastName: formLastName,
            gender: formGender,
            dateOfBirth: formDob,
            className: formClass,
            stream: formStream,
            guardianName: formGuardianName,
            guardianPhone: formGuardianPhone,
            address: formAddress,
            detailsNote: formDetailsNote,
            status: formStatus,
            studentPhoto: formStudentPhoto || undefined,
            guardianPhoto: formGuardianPhoto || undefined,
          }),
        });
        showToast(`Updated record for ${formFirstName} ${formLastName}.`);
      } else {
        const res = await apiFetch<{ student: Student }>('/api/admin/students', {
          method: 'POST',
          body: JSON.stringify({
            firstName: formFirstName,
            lastName: formLastName,
            gender: formGender,
            dateOfBirth: formDob,
            className: formClass,
            stream: formStream,
            guardianName: formGuardianName,
            guardianPhone: formGuardianPhone,
            address: formAddress,
            detailsNote: formDetailsNote,
            studentPhoto: formStudentPhoto,
            guardianPhoto: formGuardianPhoto,
          }),
        });
        showToast(`Enrolled ${res.student.firstName} ${res.student.lastName} (${res.student.regNo}).`);
      }
      setStudentModalOpen(false);
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          { stats: latestBoot.liveStats },
          {
            students: latestBoot.students,
            payments: latestBoot.payments,
          }
        );
      }
      onPublicDataChanged();
    } catch (err) {
      setFormModalError(err instanceof Error ? err.message : 'Unable to save student.');
    }
  }

  async function handleDeleteStudent(id: string) {
    try {
      await apiFetch(`/api/admin/students/${id}`, { method: 'DELETE' });
      setDeleteConfirmId(null);
      showToast('Student record removed.');
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          { stats: latestBoot.liveStats },
          {
            students: latestBoot.students,
            payments: latestBoot.payments,
          }
        );
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove student.');
    }
  }

  function openStudentNewsModal(s: Student) {
    setNewsModalStudent(s);
    setNewsProfileDetails(s.detailsNote || '');
    setEditingStudentNewsId(null);
    setNewsTitle('');
    setNewsCategory('Academic Progress');
    setNewsContent('');
    setNewsVisibleToParent(true);
  }

  function startEditStudentNews(item: StudentNewsItem) {
    setEditingStudentNewsId(item.id);
    setNewsTitle(item.title);
    setNewsCategory(item.category);
    setNewsContent(item.content);
    setNewsVisibleToParent(item.visibleToParent);
  }

  function resetStudentNewsForm() {
    setEditingStudentNewsId(null);
    setNewsTitle('');
    setNewsCategory('Academic Progress');
    setNewsContent('');
    setNewsVisibleToParent(true);
  }

  async function handleSaveStudentProfileDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!newsModalStudent) return;
    setNewsSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ student: Student }>(`/api/admin/students/${newsModalStudent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ detailsNote: newsProfileDetails }),
      });
      setNewsModalStudent(res.student);
      showToast(`Saved profile details for ${res.student.firstName} ${res.student.lastName}.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save student details.');
    } finally {
      setNewsSaving(false);
    }
  }

  async function handleSaveStudentNews(e: React.FormEvent) {
    e.preventDefault();
    if (!newsModalStudent) return;
    setNewsSaving(true);
    setError(null);
    try {
      if (editingStudentNewsId) {
        await apiFetch(`/api/admin/student-news/${editingStudentNewsId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: newsTitle,
            category: newsCategory,
            content: newsContent,
            visibleToParent: newsVisibleToParent,
          }),
        });
        showToast('Updated student news entry.');
      } else {
        await apiFetch(`/api/admin/students/${newsModalStudent.id}/news`, {
          method: 'POST',
          body: JSON.stringify({
            title: newsTitle,
            category: newsCategory,
            content: newsContent,
            visibleToParent: newsVisibleToParent,
          }),
        });
        showToast(`Added news update for ${newsModalStudent.firstName} ${newsModalStudent.lastName}.`);
      }
      resetStudentNewsForm();
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save student news.');
    } finally {
      setNewsSaving(false);
    }
  }

  async function handleDeleteStudentNews(newsId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/student-news/${newsId}`, { method: 'DELETE' });
      if (editingStudentNewsId === newsId) {
        resetStudentNewsForm();
      }
      showToast('Removed student news update.');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete student news.');
    }
  }

  async function handleSaveAttendance() {
    setAttSaving(true);
    try {
      const entries = attStudents.map((s) => ({
        studentId: s.id,
        status: attMap[s.id] || 'Present',
      }));
      await apiFetch('/api/admin/attendance/batch', {
        method: 'POST',
        body: JSON.stringify({ date: attDate, entries }),
      });
      attDirtyRef.current = false;
      showToast(`Saved attendance for ${attClass} on ${attDate}.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save attendance.');
    } finally {
      setAttSaving(false);
    }
  }

  async function handleSaveGrades() {
    setGradeSaving(true);
    try {
      const classStudents = students.filter(
        (s) => s.status === 'Active' && s.className === gradeClass
      );
      const entries = classStudents
        .filter((s) => gradeInputs[s.id] !== '' && gradeInputs[s.id] !== undefined)
        .map((s) => ({
          studentId: s.id,
          score: Number(gradeInputs[s.id]),
        }));
      if (entries.length === 0) {
        setError('Enter at least one score before saving.');
        setGradeSaving(false);
        return;
      }
      await apiFetch('/api/admin/grades/batch', {
        method: 'POST',
        body: JSON.stringify({
          term: gradeTerm,
          subject: gradeSubject,
          entries,
        }),
      });
      gradeInputsDirtyRef.current = false;
      showToast(`Saved ${gradeSubject} (${gradeTerm}) marks for ${gradeClass}.`);
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          { stats: latestBoot.liveStats },
          { grades: latestBoot.grades, students: latestBoot.students }
        );
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save grades.');
    } finally {
      setGradeSaving(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!feeStudent) return;
    try {
      await apiFetch('/api/admin/fees/payment', {
        method: 'POST',
        body: JSON.stringify({
          studentId: feeStudent.id,
          amount: Number(feeAmount),
          term: 'Term II',
          method: feeMethod,
          reference: feeRef,
        }),
      });
      showToast(`Recorded ${formatRwf(Number(feeAmount))} for ${feeStudent.firstName} ${feeStudent.lastName}.`);
      setFeeStudent(null);
      setFeeAmount('');
      setFeeRef('');
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          {
            tuitionOverview: latestBoot.tuitionOverview,
            stats: latestBoot.liveStats,
          },
          {
            tuitionOverview: latestBoot.tuitionOverview,
            payments: latestBoot.payments,
            students: latestBoot.students,
          }
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    }
  }

  async function handleUpdateAdmission(
    id: string,
    status: AdmissionApplication['status'],
    enrollNow = false
  ) {
    try {
      const res = await apiFetch<{ application: AdmissionApplication; createdStudent: Student | null }>(
        `/api/admin/admissions/${id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status, enrollNow }),
        }
      );
      if (res.createdStudent) {
        showToast(
          `Approved & enrolled ${res.createdStudent.firstName} ${res.createdStudent.lastName} as ${res.createdStudent.regNo}.`
        );
      } else {
        showToast(`Application ${res.application.trackingCode} updated to ${status}.`);
      }
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          { stats: latestBoot.liveStats },
          {
            admissions: latestBoot.admissions,
            students: latestBoot.students,
          }
        );
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update admission.');
    }
  }

  function startEditAnnouncement(item: Announcement) {
    setEditingAnnId(item.id);
    setAnnTitle(item.title);
    setAnnCategory(item.category);
    setAnnSummary(item.summary);
    setAnnBody(item.body);
    setAnnPublished(item.published);
  }

  function resetAnnouncementForm() {
    setEditingAnnId(null);
    setAnnTitle('');
    setAnnCategory('Academics');
    setAnnSummary('');
    setAnnBody('');
    setAnnPublished(true);
  }

  async function handleSaveAnnouncement(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setAnnSaving(true);
    try {
      if (editingAnnId) {
        await apiFetch(`/api/admin/announcements/${editingAnnId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: annTitle,
            category: annCategory,
            summary: annSummary,
            body: annBody,
            published: annPublished,
          }),
        });
        showToast('Updated announcement.');
      } else {
        await apiFetch('/api/admin/announcements', {
          method: 'POST',
          body: JSON.stringify({
            title: annTitle,
            category: annCategory,
            summary: annSummary,
            body: annBody,
            published: annPublished,
          }),
        });
        showToast(
          annPublished
            ? 'Announcement published to GS Karuganda website.'
            : 'Announcement saved as draft (hidden from public homepage).'
        );
      }
      resetAnnouncementForm();
      const latestBoot = await loadAllAdminData();
      if (latestBoot) {
        await syncAdminPublicStateToCloud({ announcements: latestBoot.announcements });
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save announcement.');
    } finally {
      setAnnSaving(false);
    }
  }

  async function handleToggleAnnouncement(item: Announcement) {
    try {
      await apiFetch(`/api/admin/announcements/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ published: !item.published }),
      });
      const latestBoot = await loadAllAdminData();
      if (latestBoot) {
        await syncAdminPublicStateToCloud({ announcements: latestBoot.announcements });
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update announcement.');
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    try {
      await apiFetch(`/api/admin/announcements/${id}`, { method: 'DELETE' });
      if (editingAnnId === id) {
        resetAnnouncementForm();
      }
      showToast('Announcement deleted.');
      const latestBoot = await loadAllAdminData();
      if (latestBoot) {
        await syncAdminPublicStateToCloud({ announcements: latestBoot.announcements });
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete announcement.');
    }
  }

  async function saveHomeMediaRequest(goHome = false) {
    setError(null);
    setMediaSaving(true);
    try {
      const res = await apiFetch<{ homeMedia: HomeMediaSettings }>('/api/admin/home-media', {
        method: 'PUT',
        body: JSON.stringify({
          logoImageUrl: mediaLogo,
          heroImageUrl: mediaHero,
          primaryImageUrl: mediaPrimary,
          humanitiesImageUrl: mediaHumanities,
          libraryImageUrl: mediaLibrary,
          morePhotosUrl,
          morePhotosLabel,
          galleryEnabledForVisitors: true,
        }),
      });
      const mergedMedia: HomeMediaSettings = {
        ...res.homeMedia,
        galleryPhotos:
          res.homeMedia.galleryPhotos.length > 0 ? res.homeMedia.galleryPhotos : galleryPhotos,
      };
      applyHomeMediaState(mergedMedia);
      const synced = await syncAdminPublicStateToCloud({ homeMedia: mergedMedia });
      await onPublicDataChanged();
      if (goHome) {
        onBackToSite();
        return;
      }
      showToast(
        synced
          ? 'Homepage photos and school logo saved permanently to Cloud for all users.'
          : 'Homepage photos saved locally. Connect Google Cloud Sync above to keep them permanent across restarts.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save homepage photos.');
    } finally {
      setMediaSaving(false);
    }
  }

  async function handleSaveHomeMedia(e: React.FormEvent) {
    e.preventDefault();
    await saveHomeMediaRequest(goHomeAfterImage);
  }

  async function handleStageSlotImage(
    slot: 'logoImageUrl' | 'heroImageUrl' | 'primaryImageUrl' | 'humanitiesImageUrl' | 'libraryImageUrl',
    nextVal: string
  ) {
    setError(null);
    mediaEditVersionRef.current += 1;
    const uploadVersion = mediaEditVersionRef.current;
    const nextMediaSnapshot: HomeMediaSettings = {
      logoImageUrl: slot === 'logoImageUrl' ? nextVal : mediaLogo,
      heroImageUrl: slot === 'heroImageUrl' ? nextVal : mediaHero,
      primaryImageUrl: slot === 'primaryImageUrl' ? nextVal : mediaPrimary,
      humanitiesImageUrl: slot === 'humanitiesImageUrl' ? nextVal : mediaHumanities,
      libraryImageUrl: slot === 'libraryImageUrl' ? nextVal : mediaLibrary,
      morePhotosUrl,
      morePhotosLabel: morePhotosLabel || 'View More Campus Photos',
      galleryEnabledForVisitors: true,
      galleryPhotos,
    };

    if (slot === 'logoImageUrl') setMediaLogo(nextVal);
    if (slot === 'heroImageUrl') setMediaHero(nextVal);
    if (slot === 'primaryImageUrl') setMediaPrimary(nextVal);
    if (slot === 'humanitiesImageUrl') setMediaHumanities(nextVal);
    if (slot === 'libraryImageUrl') setMediaLibrary(nextVal);

    setSavingMediaSlot(slot);
    setMediaSaving(true);
    try {
      const res = await apiFetch<{ homeMedia: HomeMediaSettings }>('/api/admin/home-media', {
        method: 'PUT',
        body: JSON.stringify({
          [slot]: nextVal,
          galleryEnabledForVisitors: true,
        }),
      });
      const cloudCompatibleMedia: HomeMediaSettings = {
        ...nextMediaSnapshot,
        [slot]: nextVal || res.homeMedia[slot] || '',
        galleryPhotos:
          res.homeMedia.galleryPhotos.length > 0 ? res.homeMedia.galleryPhotos : galleryPhotos,
      };
      if (mediaEditVersionRef.current === uploadVersion) {
        applyHomeMediaState({
          ...res.homeMedia,
          logoImageUrl:
            slot === 'logoImageUrl'
              ? nextVal
              : res.homeMedia.logoImageUrl || nextMediaSnapshot.logoImageUrl,
          heroImageUrl:
            slot === 'heroImageUrl'
              ? nextVal
              : res.homeMedia.heroImageUrl || nextMediaSnapshot.heroImageUrl,
          primaryImageUrl:
            slot === 'primaryImageUrl'
              ? nextVal
              : res.homeMedia.primaryImageUrl || nextMediaSnapshot.primaryImageUrl,
          humanitiesImageUrl:
            slot === 'humanitiesImageUrl'
              ? nextVal
              : res.homeMedia.humanitiesImageUrl || nextMediaSnapshot.humanitiesImageUrl,
          libraryImageUrl:
            slot === 'libraryImageUrl'
              ? nextVal
              : res.homeMedia.libraryImageUrl || nextMediaSnapshot.libraryImageUrl,
          galleryPhotos:
            res.homeMedia.galleryPhotos.length > 0 ? res.homeMedia.galleryPhotos : galleryPhotos,
        });
      } else {
        setSavedHomeMedia(res.homeMedia);
      }
      const synced = await syncAdminPublicStateToCloud({ homeMedia: cloudCompatibleMedia });
      await onPublicDataChanged();
      if (nextVal) {
        showToast(
          synced
            ? 'Photo uploaded and published permanently for all users across all devices.'
            : 'Photo saved locally. Click Connect Google Cloud Sync above so it stays permanently visible to all users.'
        );
      } else {
        showToast('Photo removed and homepage updated for all users.');
      }
    } catch (err) {
      mediaDirtyRef.current = true;
      setMediaDirty(true);
      setError(err instanceof Error ? err.message : 'Failed to publish homepage photo.');
    } finally {
      setSavingMediaSlot((curr) => (curr === slot ? null : curr));
      setMediaSaving(false);
    }
  }

  function handleDiscardHomeMediaDraft() {
    mediaEditVersionRef.current += 1;
    if (savedHomeMedia) {
      applyHomeMediaState(savedHomeMedia);
      showToast('Discarded unsaved link/label changes.');
    }
  }

  function handleResetMediaSlot(
    slot: 'logoImageUrl' | 'heroImageUrl' | 'primaryImageUrl' | 'humanitiesImageUrl' | 'libraryImageUrl'
  ) {
    void handleStageSlotImage(slot, '');
  }

  async function handleAddGalleryPhoto(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!newGalleryTitle.trim() || !newGalleryImage) {
      setError('Please enter a photo title and upload a campus image.');
      return;
    }
    setGalleryUploading(true);
    try {
      const res = await apiFetch<{ photo: GalleryPhoto; homeMedia: HomeMediaSettings }>(
        '/api/admin/home-media/gallery',
        {
          method: 'POST',
          body: JSON.stringify({
            title: newGalleryTitle.trim(),
            caption: newGalleryCaption.trim(),
            imageDataUrl: newGalleryImage,
            visibleToVisitors: true,
          }),
        }
      );
      const mergedGallery = [
        { ...res.photo, imageUrl: newGalleryImage },
        ...galleryPhotos.filter((p) => p.id !== res.photo.id),
      ];
      const mergedMedia: HomeMediaSettings = {
        logoImageUrl: res.homeMedia.logoImageUrl || mediaLogo,
        heroImageUrl: res.homeMedia.heroImageUrl || mediaHero,
        primaryImageUrl: res.homeMedia.primaryImageUrl || mediaPrimary,
        humanitiesImageUrl: res.homeMedia.humanitiesImageUrl || mediaHumanities,
        libraryImageUrl: res.homeMedia.libraryImageUrl || mediaLibrary,
        morePhotosUrl: res.homeMedia.morePhotosUrl || morePhotosUrl,
        morePhotosLabel: res.homeMedia.morePhotosLabel || morePhotosLabel || 'View More Campus Photos',
        galleryEnabledForVisitors: true,
        galleryPhotos: mergedGallery,
      };
      applyHomeMediaState({ ...res.homeMedia, galleryPhotos: mergedMedia.galleryPhotos });
      setNewGalleryTitle('');
      setNewGalleryCaption('');
      setNewGalleryImage('');
      const synced = await syncAdminPublicStateToCloud({ homeMedia: mergedMedia });
      await onPublicDataChanged();
      if (goHomeAfterImage) {
        onBackToSite();
        return;
      }
      showToast(
        synced
          ? 'Published photograph permanently to Campus Photo Gallery for all users.'
          : 'Published locally. Connect Google Cloud Sync above to keep this gallery photo visible permanently.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload gallery photo.');
    } finally {
      setGalleryUploading(false);
    }
  }

  function openEditGalleryPhoto(photo: GalleryPhoto) {
    setEditingGalleryPhoto(photo);
    setEditGalleryTitle(photo.title);
    setEditGalleryCaption(photo.caption || '');
    setEditGalleryImage(photo.imageUrl);
  }

  async function handleSaveEditGalleryPhoto(e: React.FormEvent) {
    e.preventDefault();
    if (!editingGalleryPhoto) return;
    if (!editGalleryTitle.trim() || !editGalleryImage) {
      setError('Photo title and image are required.');
      return;
    }
    setError(null);
    setEditGallerySaving(true);
    try {
      const res = await apiFetch<{ photo: GalleryPhoto; homeMedia: HomeMediaSettings }>(
        `/api/admin/home-media/gallery/${editingGalleryPhoto.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            title: editGalleryTitle.trim(),
            caption: editGalleryCaption.trim(),
            imageDataUrl:
              editGalleryImage !== editingGalleryPhoto.imageUrl ? editGalleryImage : undefined,
            visibleToVisitors: true,
          }),
        }
      );
      const updatedGallery = galleryPhotos.map((p) =>
        p.id === editingGalleryPhoto.id
          ? {
              ...res.photo,
              imageUrl: editGalleryImage,
            }
          : p
      );
      const mergedMedia: HomeMediaSettings = {
        logoImageUrl: res.homeMedia.logoImageUrl || mediaLogo,
        heroImageUrl: res.homeMedia.heroImageUrl || mediaHero,
        primaryImageUrl: res.homeMedia.primaryImageUrl || mediaPrimary,
        humanitiesImageUrl: res.homeMedia.humanitiesImageUrl || mediaHumanities,
        libraryImageUrl: res.homeMedia.libraryImageUrl || mediaLibrary,
        morePhotosUrl: res.homeMedia.morePhotosUrl || morePhotosUrl,
        morePhotosLabel: res.homeMedia.morePhotosLabel || morePhotosLabel || 'View More Campus Photos',
        galleryEnabledForVisitors: true,
        galleryPhotos: updatedGallery,
      };
      applyHomeMediaState(mergedMedia);
      setEditingGalleryPhoto(null);
      await syncAdminPublicStateToCloud({ homeMedia: mergedMedia });
      await onPublicDataChanged();
      showToast(`Updated "${editGalleryTitle.trim()}" for all users.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update gallery photo.');
    } finally {
      setEditGallerySaving(false);
    }
  }

  async function handleDeleteGalleryPhoto(id: string) {
    setError(null);
    try {
      let resHomeMedia: HomeMediaSettings | null = null;
      try {
        const res = await apiFetch<{ homeMedia: HomeMediaSettings }>(
          `/api/admin/home-media/gallery/${id}`,
          { method: 'DELETE' }
        );
        resHomeMedia = res.homeMedia;
      } catch {
        // Photo may exist only in cloud after restart; still remove from cloud below
      }
      const nextGallery = galleryPhotos.filter((p) => p.id !== id);
      const mergedMedia: HomeMediaSettings = {
        logoImageUrl: resHomeMedia?.logoImageUrl || mediaLogo,
        heroImageUrl: resHomeMedia?.heroImageUrl || mediaHero,
        primaryImageUrl: resHomeMedia?.primaryImageUrl || mediaPrimary,
        humanitiesImageUrl: resHomeMedia?.humanitiesImageUrl || mediaHumanities,
        libraryImageUrl: resHomeMedia?.libraryImageUrl || mediaLibrary,
        morePhotosUrl: resHomeMedia?.morePhotosUrl || morePhotosUrl,
        morePhotosLabel: resHomeMedia?.morePhotosLabel || morePhotosLabel || 'View More Campus Photos',
        galleryEnabledForVisitors: true,
        galleryPhotos: nextGallery,
      };
      applyHomeMediaState(mergedMedia);
      if (editingGalleryPhoto?.id === id) {
        setEditingGalleryPhoto(null);
      }
      await syncAdminPublicStateToCloud({ homeMedia: mergedMedia });
      showToast('Removed photo from Campus Photo Gallery.');
      await onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete gallery photo.');
    }
  }

  function startEditTuitionItem(item: TuitionOverviewItem) {
    setEditingTuitionId(item.id);
    setTuitionLabel(item.label);
    setTuitionAmount(String(item.amountRwf));
    setTuitionPeriod(item.periodLabel);
    setTuitionNote(item.note || '');
  }

  function resetTuitionForm() {
    setEditingTuitionId(null);
    setTuitionLabel('');
    setTuitionAmount('');
    setTuitionPeriod('/ term');
    setTuitionNote('');
  }

  async function handleSaveTuitionItem(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!tuitionLabel.trim() || tuitionAmount === '') {
      setError('Please enter a program label and tuition amount.');
      return;
    }
    setTuitionSaving(true);
    try {
      if (editingTuitionId) {
        const res = await apiFetch<{ tuitionOverview: TuitionOverviewItem[] }>(
          `/api/admin/tuition-overview/${editingTuitionId}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              label: tuitionLabel.trim(),
              amountRwf: Number(tuitionAmount),
              periodLabel: tuitionPeriod.trim() || '/ term',
              note: tuitionNote.trim(),
            }),
          }
        );
        setTuitionItems(res.tuitionOverview);
        await syncAdminPublicStateToCloud({ tuitionOverview: res.tuitionOverview });
        showToast('Updated Term Tuition Overview item.');
      } else {
        const res = await apiFetch<{ tuitionOverview: TuitionOverviewItem[] }>(
          '/api/admin/tuition-overview',
          {
            method: 'POST',
            body: JSON.stringify({
              label: tuitionLabel.trim(),
              amountRwf: Number(tuitionAmount),
              periodLabel: tuitionPeriod.trim() || '/ term',
              note: tuitionNote.trim(),
            }),
          }
        );
        setTuitionItems(res.tuitionOverview);
        await syncAdminPublicStateToCloud({ tuitionOverview: res.tuitionOverview });
        showToast('Added new Term Tuition Overview item to homepage.');
      }
      resetTuitionForm();
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save tuition overview item.');
    } finally {
      setTuitionSaving(false);
    }
  }

  async function handleDeleteTuitionItem(id: string) {
    setError(null);
    try {
      const res = await apiFetch<{ tuitionOverview: TuitionOverviewItem[] }>(
        `/api/admin/tuition-overview/${id}`,
        { method: 'DELETE' }
      );
      setTuitionItems(res.tuitionOverview);
      if (editingTuitionId === id) {
        resetTuitionForm();
      }
      await syncAdminPublicStateToCloud({ tuitionOverview: res.tuitionOverview });
      showToast('Removed tuition overview item from homepage.');
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove tuition overview item.');
    }
  }

  async function handleSaveMainContacts(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setContactsSaving(true);
    try {
      const res = await apiFetch<{ contacts: SchoolContactsSettings }>('/api/admin/contacts', {
        method: 'PUT',
        body: JSON.stringify({
          campusTitle: contactCampusTitle.trim(),
          campusAddress: contactCampusAddress.trim(),
          officeHoursWeekday: contactWeekdayHours.trim(),
          officeHoursWeekend: contactWeekendHours.trim(),
          primaryPhone: contactPrimaryPhone.trim(),
          primaryEmail: contactPrimaryEmail.trim(),
        }),
      });
      applyContactsState(res.contacts);
      await syncAdminPublicStateToCloud({ contacts: res.contacts });
      showToast('Updated main school contacts on the website.');
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save main school contacts.');
    } finally {
      setContactsSaving(false);
    }
  }

  function startEditDirectoryContact(entry: SchoolContactEntry) {
    setEditingContactId(entry.id);
    setDirOfficeName(entry.officeName);
    setDirPerson(entry.contactPerson || '');
    setDirPhone(entry.phone || '');
    setDirEmail(entry.email || '');
    setDirHours(entry.hours || '');
    setDirLocation(entry.location || '');
  }

  function resetDirectoryContactForm() {
    setEditingContactId(null);
    setDirOfficeName('');
    setDirPerson('');
    setDirPhone('');
    setDirEmail('');
    setDirHours('');
    setDirLocation('');
  }

  async function handleSaveDirectoryContact(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!dirOfficeName.trim()) {
      setError('Please enter the office, department, or role title.');
      return;
    }
    if (!dirPhone.trim() && !dirEmail.trim()) {
      setError('Please enter at least a phone number or an email address.');
      return;
    }
    setDirSaving(true);
    try {
      if (editingContactId) {
        const res = await apiFetch<{ contacts: SchoolContactsSettings }>(
          `/api/admin/contacts/directory/${editingContactId}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              officeName: dirOfficeName.trim(),
              contactPerson: dirPerson.trim(),
              phone: dirPhone.trim(),
              email: dirEmail.trim(),
              hours: dirHours.trim(),
              location: dirLocation.trim(),
            }),
          }
        );
        applyContactsState(res.contacts);
        await syncAdminPublicStateToCloud({ contacts: res.contacts });
        showToast('Updated posted school contact.');
      } else {
        const res = await apiFetch<{ contacts: SchoolContactsSettings }>(
          '/api/admin/contacts/directory',
          {
            method: 'POST',
            body: JSON.stringify({
              officeName: dirOfficeName.trim(),
              contactPerson: dirPerson.trim(),
              phone: dirPhone.trim(),
              email: dirEmail.trim(),
              hours: dirHours.trim(),
              location: dirLocation.trim(),
            }),
          }
        );
        applyContactsState(res.contacts);
        await syncAdminPublicStateToCloud({ contacts: res.contacts });
        showToast('Posted new school contact to the public website.');
      }
      resetDirectoryContactForm();
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save school contact.');
    } finally {
      setDirSaving(false);
    }
  }

  async function handleDeleteDirectoryContact(id: string) {
    setError(null);
    try {
      const res = await apiFetch<{ contacts: SchoolContactsSettings }>(
        `/api/admin/contacts/directory/${id}`,
        { method: 'DELETE' }
      );
      applyContactsState(res.contacts);
      if (editingContactId === id) {
        resetDirectoryContactForm();
      }
      await syncAdminPublicStateToCloud({ contacts: res.contacts });
      showToast('Removed school contact from website.');
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove school contact.');
    }
  }

  function defaultSubjectsTextForLevel(level: SchoolLevel): string {
    if (level === 'Nursery') {
      return 'Early Literacy, Numeracy Foundations, Kinyarwanda Songs & Speech, Creative Arts';
    }
    if (level === 'Primary') {
      return 'Mathematics, English, Kinyarwanda, Science & Elementary Tech, Social & Religious Studies';
    }
    const matchedComb = schoolCombinations.find(
      (c) =>
        c.name.toLowerCase() === level.toLowerCase() || c.code.toLowerCase() === level.toLowerCase()
    );
    if (matchedComb && matchedComb.subjects.length > 0) {
      return matchedComb.subjects.join(', ');
    }
    return 'History & Political Thought, Geography & Environment, Economics & Public Policy, Literature in English, Kinyarwanda & Culture, General Studies & Communication, Entrepreneurship';
  }

  function openCreateCombinationModal() {
    setEditingCombination(null);
    setCombName('');
    setCombCode('');
    setCombStream('Stream 1');
    setCombFee('85000');
    setCombSubjectsText('');
    setCombDescription('');
    setCombAutoCreateClasses(true);
    setCombModalError(null);
    setCombinationModalOpen(true);
  }

  function openEditCombinationModal(comb: SchoolCombination) {
    setEditingCombination(comb);
    setCombName(comb.name);
    setCombCode(comb.code);
    setCombStream(comb.stream);
    setCombFee(String(comb.defaultTermFee));
    setCombSubjectsText((comb.subjects || []).join(', '));
    setCombDescription(comb.description || '');
    setCombAutoCreateClasses(false);
    setCombModalError(null);
    setCombinationModalOpen(true);
  }

  function applyCombinationTemplate(template: {
    name: string;
    code: string;
    stream: string;
    subjects: string;
    description: string;
  }) {
    setCombName(template.name);
    setCombCode(template.code);
    setCombStream(template.stream);
    setCombSubjectsText(template.subjects);
    setCombDescription(template.description);
  }

  async function handleSaveCombination(e: React.FormEvent) {
    e.preventDefault();
    setCombModalError(null);
    if (!combName.trim()) {
      setCombModalError('Please enter a combination name.');
      return;
    }
    setCombSaving(true);
    try {
      const payload = {
        name: combName.trim(),
        code: combCode.trim(),
        stream: combStream.trim() || 'Stream 1',
        defaultTermFee: Number(combFee) || 85000,
        description: combDescription.trim(),
        subjects: combSubjectsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        autoCreateClasses: combAutoCreateClasses,
      };
      if (editingCombination) {
        const res = await apiFetch<{
          combination: SchoolCombination;
          combinations: SchoolCombination[];
          classes: SchoolClass[];
        }>(`/api/admin/combinations/${editingCombination.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setSchoolCombinations(res.combinations);
        setSchoolClasses(res.classes);
        showToast(`Updated combination "${res.combination.name}".`);
      } else {
        const res = await apiFetch<{
          combination: SchoolCombination;
          combinations: SchoolCombination[];
          createdClasses: SchoolClass[];
          classes: SchoolClass[];
        }>('/api/admin/combinations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSchoolCombinations(res.combinations);
        setSchoolClasses(res.classes);
        showToast(
          res.createdClasses.length > 0
            ? `Added "${res.combination.name}" (${res.combination.code}) and created ${res.createdClasses.map((c) => c.name).join(', ')}.`
            : `Added combination "${res.combination.name}" (${res.combination.code}).`
        );
      }
      setCombinationModalOpen(false);
      const latestBoot = await loadAllAdminData();
      if (latestBoot) {
        await syncAdminPublicStateToCloud({
          classes: latestBoot.classes,
          combinations: latestBoot.combinations,
        });
      }
      onPublicDataChanged();
    } catch (err) {
      setCombModalError(err instanceof Error ? err.message : 'Failed to save combination.');
    } finally {
      setCombSaving(false);
    }
  }

  async function handleDeleteCombination(comb: SchoolCombination) {
    setError(null);
    try {
      const res = await apiFetch<{ combinations: SchoolCombination[] }>(
        `/api/admin/combinations/${comb.id}`,
        { method: 'DELETE' }
      );
      setSchoolCombinations(res.combinations);
      showToast(`Removed combination "${comb.name}".`);
      await loadAllAdminData();
      await syncAdminPublicStateToCloud({ combinations: res.combinations });
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete combination.');
    }
  }

  function openCreateClassModal(presetFromClass?: SchoolClass) {
    setEditingClass(null);
    if (presetFromClass) {
      const base =
        presetFromClass.baseClass?.trim() ||
        (presetFromClass.subClass &&
        presetFromClass.name.toLowerCase().endsWith(` ${presetFromClass.subClass.toLowerCase()}`)
          ? presetFromClass.name
              .slice(0, presetFromClass.name.length - presetFromClass.subClass.length)
              .trim()
          : presetFromClass.name);
      const candidates = ['A', 'B', 'C', 'D', 'E', 'F'];
      const nextSub =
        candidates.find(
          (letter) =>
            !schoolClasses.some((c) => c.name.toLowerCase() === `${base} ${letter}`.toLowerCase())
        ) || 'B';
      setClsName(base);
      setClsSubClass(nextSub);
      setClsLevel(presetFromClass.level);
      setClsStream(nextSub);
      setClsTermFee(String(presetFromClass.defaultTermFee));
      setClsTeacher('');
      setClsRoom('');
      setClsSubjectsText((presetFromClass.subjects || []).join(', '));
    } else {
      setClsName('');
      setClsSubClass('');
      setClsLevel('Primary');
      setClsStream('A');
      setClsTermFee('45000');
      setClsTeacher('');
      setClsRoom('');
      setClsSubjectsText(defaultSubjectsTextForLevel('Primary'));
    }
    setClsModalError(null);
    setClassModalOpen(true);
  }

  function openEditClassModal(cls: SchoolClass) {
    setEditingClass(cls);
    setClsName(cls.baseClass || cls.name);
    setClsSubClass(cls.subClass || '');
    setClsLevel(cls.level);
    setClsStream(cls.stream);
    setClsTermFee(String(cls.defaultTermFee));
    setClsTeacher(cls.classTeacher || '');
    setClsRoom(cls.room || '');
    setClsSubjectsText((cls.subjects || []).join(', '));
    setClsModalError(null);
    setClassModalOpen(true);
  }

  function toggleQuickSubClass(letter: string) {
    if (editingClass) {
      setClsSubClass((prev) => (prev.trim().toUpperCase() === letter ? '' : letter));
      return;
    }
    const parts = clsSubClass
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const existsIdx = parts.findIndex((p) => p.toLowerCase() === letter.toLowerCase());
    if (existsIdx >= 0) {
      parts.splice(existsIdx, 1);
    } else {
      parts.push(letter);
    }
    setClsSubClass(parts.join(', '));
  }

  async function handleSaveClass(e: React.FormEvent) {
    e.preventDefault();
    setClsModalError(null);
    const trimmedName = clsName.trim();
    if (!trimmedName) {
      setClsModalError('Please enter a class name.');
      return;
    }
    const parsedSubs = Array.from(
      new Set(
        clsSubClass
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      )
    );
    setClsSaving(true);
    try {
      const commonPayload = {
        level: clsLevel,
        defaultTermFee: Number(clsTermFee) || 0,
        classTeacher: clsTeacher.trim(),
        room: clsRoom.trim(),
        subjects: clsSubjectsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingClass) {
        const oldName = editingClass.name;
        const singleSub = parsedSubs[0] || '';
        const resolvedName = singleSub
          ? trimmedName.toLowerCase().endsWith(` ${singleSub.toLowerCase()}`)
            ? trimmedName
            : `${trimmedName} ${singleSub}`
          : trimmedName;
        const res = await apiFetch<{ schoolClass: SchoolClass; classes: SchoolClass[] }>(
          `/api/admin/classes/${editingClass.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              ...commonPayload,
              name: resolvedName,
              baseClass: singleSub ? trimmedName : '',
              subClass: singleSub,
              stream:
                singleSub ||
                clsStream.trim() ||
                (clsLevel === 'Humanity & Politics' ? 'Stream 2' : 'A'),
            }),
          }
        );
        setSchoolClasses(res.classes);
        if (gradeClass === oldName) setGradeClass(res.schoolClass.name);
        if (attClass === oldName) setAttClass(res.schoolClass.name);
        if (classFilter === oldName) setClassFilter(res.schoolClass.name);
        showToast(
          oldName !== res.schoolClass.name
            ? `Renamed class "${oldName}" to "${res.schoolClass.name}" and updated enrolled students.`
            : `Updated class ${res.schoolClass.name}.`
        );
      } else {
        const res = await apiFetch<{
          schoolClass: SchoolClass;
          createdClasses?: SchoolClass[];
          classes: SchoolClass[];
        }>('/api/admin/classes', {
          method: 'POST',
          body: JSON.stringify({
            ...commonPayload,
            name: trimmedName,
            baseClass: parsedSubs.length > 0 ? trimmedName : undefined,
            subClasses: parsedSubs.length > 0 ? parsedSubs : undefined,
            stream:
              parsedSubs.length === 1
                ? clsStream.trim() || parsedSubs[0]
                : parsedSubs.length === 0
                  ? clsStream.trim() || (clsLevel === 'Humanity & Politics' ? 'Stream 2' : 'A')
                  : undefined,
          }),
        });
        setSchoolClasses(res.classes);
        const created = res.createdClasses || [res.schoolClass];
        if (created.length === 1) {
          setActiveClassId(created[0].id);
          showToast(`Created class "${created[0].name}". You can now add students here.`);
        } else {
          showToast(
            `Created ${created.length} subclasses: ${created.map((c) => c.name).join(', ')}.`
          );
        }
      }
      setClassModalOpen(false);
      const latestBoot = await loadAllAdminData();
      if (latestBoot) {
        await syncAdminPublicStateToCloud({
          classes: latestBoot.classes,
          stats: latestBoot.liveStats,
        });
      }
      onPublicDataChanged();
    } catch (err) {
      setClsModalError(err instanceof Error ? err.message : 'Failed to save class.');
    } finally {
      setClsSaving(false);
    }
  }

  function openDeleteClassModal(cls: SchoolClass) {
    setDeletingClass(cls);
    const fallbackDest = schoolClasses.find((c) => c.id !== cls.id)?.name || '';
    setDeleteMoveToClassName(fallbackDest);
  }

  async function handleConfirmDeleteClass() {
    if (!deletingClass) return;
    setClsDeleting(true);
    setError(null);
    try {
      const enrolledCount = students.filter((s) => s.className === deletingClass.name).length;
      const res = await apiFetch<{ classes: SchoolClass[] }>(
        `/api/admin/classes/${deletingClass.id}`,
        {
          method: 'DELETE',
          body: JSON.stringify(
            enrolledCount > 0 ? { moveToClassName: deleteMoveToClassName } : {}
          ),
        }
      );
      setSchoolClasses(res.classes);
      if (activeClassId === deletingClass.id) {
        setActiveClassId(null);
      }
      showToast(
        enrolledCount > 0
          ? `Deleted "${deletingClass.name}" and moved ${enrolledCount} learner(s) to ${deleteMoveToClassName}.`
          : `Deleted class "${deletingClass.name}".`
      );
      setDeletingClass(null);
      await loadAllAdminData();
      await syncAdminPublicStateToCloud({ classes: res.classes });
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete class.');
      setDeletingClass(null);
    } finally {
      setClsDeleting(false);
    }
  }

  function getStudentLiveSummary(student: Student, term: AcademicTerm) {
    const clsObj = schoolClasses.find((c) => c.name === student.className);
    const subjs = getEffectiveClassSubjects(clsObj, student.className, students, grades, term);
    return computeStudentAcademicSummary(student, subjs, term, grades);
  }

  const studentLevelOptions = Array.from(
    new Set([
      ...schoolClasses.map((c) => c.level).filter(Boolean),
      ...students.map((s) => s.level).filter(Boolean),
    ])
  ).sort((a, b) => a.localeCompare(b));

  function exportStudentsCsv() {
    const header = [
      'RegNo',
      'FirstName',
      'LastName',
      'Gender',
      'DateOfBirth',
      'Class',
      'Stream',
      'Level',
      'Status',
      'Guardian',
      'Phone',
      'Address',
      `${studentMetricsTerm}AveragePct`,
      `${studentMetricsTerm}Conduct`,
      'FeeTotal',
      'FeePaid',
      'FeeBalance',
    ];
    const rows = filteredStudents.map((s) => {
      const acad = getStudentLiveSummary(s, studentMetricsTerm);
      const disc = buildDisciplineSummary(s, studentMetricsTerm);
      const balance = Math.max(0, s.termFeeTotal - s.termFeePaid);
      return [
        s.regNo,
        s.firstName,
        s.lastName,
        s.gender,
        s.dateOfBirth || '',
        s.className,
        s.stream,
        s.level,
        s.status,
        s.guardianName,
        s.guardianPhone,
        s.address || '',
        acad.average !== null ? String(acad.average) : '',
        `${disc.finalScore}/${disc.maxScore}`,
        String(s.termFeeTotal),
        String(s.termFeePaid),
        String(balance),
      ];
    });
    const csv = [header, ...rows]
      .map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gs-karuganda-all-students-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const filteredStudents = students
    .filter((s) => {
      const clsObj = schoolClasses.find((c) => c.name === s.className);
      const effectiveLevel = clsObj?.level || s.level;
      const matchesLevel =
        studentLevelFilter === 'ALL' ||
        effectiveLevel === studentLevelFilter ||
        s.level === studentLevelFilter;
      const matchesClass = classFilter === 'ALL' || s.className === classFilter;
      const matchesStatus = statusFilter === 'ALL' || s.status === statusFilter;
      const q = studentQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
        s.regNo.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q) ||
        s.guardianName.toLowerCase().includes(q) ||
        s.guardianPhone.toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q);
      return matchesLevel && matchesClass && matchesStatus && matchesQuery;
    })
    .sort((a, b) => {
      if (studentSortBy === 'regNo') return a.regNo.localeCompare(b.regNo);
      if (studentSortBy === 'class') {
        const clsCmp = a.className.localeCompare(b.className);
        if (clsCmp !== 0) return clsCmp;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      if (studentSortBy === 'balance') {
        const balA = Math.max(0, a.termFeeTotal - a.termFeePaid);
        const balB = Math.max(0, b.termFeeTotal - b.termFeePaid);
        if (balB !== balA) return balB - balA;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      if (studentSortBy === 'average') {
        const avgA = getStudentLiveSummary(a, studentMetricsTerm).average ?? -1;
        const avgB = getStudentLiveSummary(b, studentMetricsTerm).average ?? -1;
        if (avgB !== avgA) return avgB - avgA;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
    });

  async function handleUpdateTeacherStatus(
    teacherId: string,
    teacherStatus: 'Approved' | 'Declined' | 'Pending'
  ) {
    setError(null);
    try {
      await apiFetch(`/api/admin/teachers/${teacherId}`, {
        method: 'PATCH',
        body: JSON.stringify({ teacherStatus }),
      });
      showToast(
        teacherStatus === 'Approved'
          ? 'Teacher approved. They can now enter student marks.'
          : teacherStatus === 'Declined'
            ? 'Teacher access declined.'
            : 'Teacher set back to pending approval.'
      );
      const latestBoot = await loadAllAdminData();
      if (latestBoot && cloudAuthorized) {
        await syncAdminPublicStateToCloud(
          { stats: latestBoot.liveStats },
          {
            users: [
              user,
              ...(latestBoot.teachers || []),
              ...(latestBoot.parents || []),
              ...(latestBoot.studentAccounts || []),
            ],
          }
        );
      }
      onPublicDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update teacher status.');
    }
  }

  function buildDisciplineSummary(student: Student, term: AcademicTerm): DisciplineSummary {
    const stuDed = studentDisciplineDeductions.find(
      (d) => d.studentId === student.id && d.term === term
    );
    const clsDed = classDeliberationDeductions.find(
      (d) => d.className === student.className && d.term === term
    );
    const teacherDeduction = stuDed ? stuDed.pointsRemoved : 0;
    const adminClassDeduction = clsDed ? clsDed.pointsRemoved : 0;
    return {
      term,
      maxScore: DISCIPLINE_MAX_SCORE,
      teacherDeduction,
      teacherReason: stuDed?.reason,
      adminClassDeduction,
      adminClassReason: clsDed?.reason,
      finalScore: Math.max(0, DISCIPLINE_MAX_SCORE - teacherDeduction - adminClassDeduction),
    };
  }

  async function handleApplyClassDeliberation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const pts = Math.round(Number(delibClassPointsInput || 0));
    if (Number.isNaN(pts) || pts < 0 || pts > DISCIPLINE_MAX_SCORE) {
      setError(`Class deliberation deduction must be between 0 and ${DISCIPLINE_MAX_SCORE}.`);
      return;
    }
    setDelibSaving(true);
    try {
      const res = await apiFetch<{
        classDeliberationDeductions: ClassDeliberationDeduction[];
      }>('/api/admin/deliberation/class-deduction', {
        method: 'POST',
        body: JSON.stringify({
          className: delibClass,
          term: delibTerm,
          pointsRemoved: pts,
          reason: delibClassReason.trim(),
        }),
      });
      delibClassDirtyRef.current = false;
      setClassDeliberationDeductions(res.classDeliberationDeductions || []);
      showToast(
        pts === 0
          ? `Cleared class-wide deliberation deduction for ${delibClass} (${delibTerm}).`
          : `Removed ${pts} discipline mark(s) across ${delibClass} (${delibTerm}) during deliberation.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply class deliberation marks.');
    } finally {
      setDelibSaving(false);
    }
  }

  async function handleClearClassDeliberation() {
    setError(null);
    setDelibSaving(true);
    try {
      const res = await apiFetch<{
        classDeliberationDeductions: ClassDeliberationDeduction[];
      }>('/api/admin/deliberation/class-deduction', {
        method: 'POST',
        body: JSON.stringify({
          className: delibClass,
          term: delibTerm,
          pointsRemoved: 0,
        }),
      });
      delibClassDirtyRef.current = false;
      setClassDeliberationDeductions(res.classDeliberationDeductions || []);
      setDelibClassPointsInput('0');
      setDelibClassReason('');
      showToast(`Cleared class deliberation deduction for ${delibClass} (${delibTerm}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear class deliberation marks.');
    } finally {
      setDelibSaving(false);
    }
  }

  async function handleSaveStudentDiscOverride(studentId: string) {
    setError(null);
    const pts = Math.round(Number(editingStudentDiscPoints || 0));
    if (Number.isNaN(pts) || pts < 0 || pts > DISCIPLINE_MAX_SCORE) {
      setError(`Student discipline deduction must be between 0 and ${DISCIPLINE_MAX_SCORE}.`);
      return;
    }
    try {
      const res = await apiFetch<{
        studentDisciplineDeductions: StudentDisciplineDeduction[];
      }>('/api/admin/deliberation/student-deduction', {
        method: 'POST',
        body: JSON.stringify({
          studentId,
          term: delibTerm,
          pointsRemoved: pts,
          reason: editingStudentDiscReason.trim(),
        }),
      });
      setStudentDisciplineDeductions(res.studentDisciplineDeductions || []);
      setEditingStudentDiscId(null);
      showToast(
        pts === 0
          ? `Cleared individual teacher discipline deduction (${delibTerm}).`
          : `Updated individual discipline deduction to -${pts} (${delibTerm}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update student discipline marks.');
    }
  }

  async function handleSaveDeliberationVerdict(
    studentId: string,
    decision: CamisDecision | 'AUTO',
    comment?: string
  ) {
    setError(null);
    try {
      const res = await apiFetch<{ deliberationVerdicts: DeliberationVerdict[] }>(
        '/api/admin/deliberation/verdict',
        {
          method: 'POST',
          body: JSON.stringify({
            studentId,
            term: delibTerm,
            decision,
            comment: comment?.trim() || undefined,
          }),
        }
      );
      setDeliberationVerdicts(res.deliberationVerdicts || []);
      showToast(
        decision === 'AUTO'
          ? `Reset CAMIS verdict to automatic calculation (${delibTerm}).`
          : `Saved CAMIS deliberation verdict: ${decision} (${delibTerm}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save CAMIS deliberation verdict.');
    }
  }

  async function handleDeleteTeacher(teacherId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/teachers/${teacherId}`, { method: 'DELETE' });
      showToast(
        'Teacher moved to Deleted Archive. You can restore them anytime via Restore Deleted Teachers.'
      );
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove teacher account.');
    }
  }

  async function handleRestoreTeacher(teacherId: string) {
    setError(null);
    try {
      const res = await apiFetch<{ teacher: UserProfile }>(
        `/api/admin/teachers/${teacherId}/restore`,
        { method: 'POST' }
      );
      showToast(`Restored ${res.teacher.fullName} back into active teachers.`);
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore teacher account.');
    }
  }

  async function handlePermanentDeleteTeacher(teacherId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/teachers/${teacherId}/permanent`, { method: 'DELETE' });
      showToast('Permanently deleted archived teacher record.');
      await loadAllAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to permanently delete teacher.');
    }
  }

  async function handleSendAdminChatReply(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!selectedChatId) return;
    const text = chatReplyDraft.trim();
    if (!text) return;
    setError(null);
    setChatReplyDraft('');
    setChatSending(true);
    const clientMessageId =
      typeof window.crypto?.randomUUID === 'function'
        ? `msg-${window.crypto.randomUUID().slice(0, 14)}`
        : `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      const res = await apiFetch<{
        thread: ChatThread;
        message: ChatMessage;
        smsDelivery?: ChatMessage['smsDelivery'];
      }>(`/api/admin/chat/threads/${selectedChatId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ text, clientMessageId }),
      });
      setChatThreads((prev) =>
        prev
          .map((t) => (t.id === res.thread.id ? res.thread : t))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      if (res.smsDelivery) {
        if (res.smsDelivery.status === 'sent') {
          showToast(`Reply sent live and by SMS to ${res.smsDelivery.phone}.`);
        } else if (res.smsDelivery.status === 'failed') {
          showToast(`Reply sent in chat; SMS to ${res.smsDelivery.phone} needs retry.`);
        } else {
          showToast(`Reply sent in chat and queued for ${res.smsDelivery.phone}.`);
        }
      }
    } catch (err) {
      setChatReplyDraft((curr) => (curr ? curr : text));
      setError(err instanceof Error ? err.message : 'Failed to send reply to visitor.');
    } finally {
      setChatSending(false);
    }
  }

  async function handleResendVisitorSms(threadId: string, msgId: string) {
    setError(null);
    try {
      const res = await apiFetch<{
        thread: ChatThread;
        smsDelivery: ChatMessage['smsDelivery'];
      }>(`/api/admin/chat/threads/${threadId}/messages/${msgId}/resend-sms`, {
        method: 'POST',
      });
      setChatThreads((prev) =>
        prev
          .map((t) => (t.id === res.thread.id ? res.thread : t))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      if (res.smsDelivery?.status === 'sent') {
        showToast(`SMS delivered to ${res.smsDelivery.phone}.`);
      } else if (res.smsDelivery) {
        showToast(res.smsDelivery.detail || `Updated SMS status for ${res.smsDelivery.phone}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend SMS.');
    }
  }

  async function handleToggleChatStatus(thread: ChatThread) {
    setError(null);
    const nextStatus = thread.status === 'resolved' ? 'open' : 'resolved';
    try {
      const res = await apiFetch<{ thread: ChatThread }>(`/api/admin/chat/threads/${thread.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, markRead: true }),
      });
      setChatThreads((prev) => prev.map((t) => (t.id === res.thread.id ? res.thread : t)));
      showToast(
        nextStatus === 'resolved'
          ? `Marked chat with ${thread.visitorName} as resolved.`
          : `Reopened chat with ${thread.visitorName}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update chat status.');
    }
  }

  async function handleDeleteChatThread(threadId: string) {
    setError(null);
    try {
      await apiFetch(`/api/admin/chat/threads/${threadId}`, { method: 'DELETE' });
      setChatThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId);
        if (selectedChatId === threadId) {
          setSelectedChatId(next[0]?.id || null);
        }
        return next;
      });
      showToast('Deleted visitor chat thread.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete chat thread.');
    }
  }

  async function handleSaveEditAdminChatMessage(threadId: string, msgId: string) {
    const cleanText = editingChatText.trim();
    if (!cleanText) return;
    setError(null);
    try {
      const res = await apiFetch<{ thread: ChatThread }>(
        `/api/admin/chat/threads/${threadId}/messages/${msgId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ text: cleanText }),
        }
      );
      setChatThreads((prev) =>
        prev.map((t) => (t.id === res.thread.id ? res.thread : t))
      );
      setEditingChatMsgId(null);
      setEditingChatText('');
      showToast('Message updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to edit message.');
    }
  }

  async function handleDeleteAdminChatMessage(threadId: string, msgId: string) {
    setError(null);
    setOpenChatMenuMsgId(null);
    try {
      const res = await apiFetch<{ thread: ChatThread }>(
        `/api/admin/chat/threads/${threadId}/messages/${msgId}`,
        { method: 'DELETE' }
      );
      setChatThreads((prev) =>
        prev.map((t) => (t.id === res.thread.id ? res.thread : t))
      );
      showToast('Message deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete message.');
    }
  }

  const confirmedFriendTargets = directConversations
    .filter((conv) => conv.participantIds.includes(user.id) && !conv.isGroup)
    .map((conv) => {
      const otherId = conv.participantIds.find((id) => id !== user.id);
      if (!otherId) return null;
      const person = socialPeople.find((p) => p.id === otherId);
      if (!person) return null;
      return { conversationId: conv.id, person };
    })
    .filter((item): item is { conversationId: string; person: ChatDirectoryPerson } => item !== null);

  function openForwardChatModal(msg: ChatMessage) {
    setOpenChatMenuMsgId(null);
    setForwardingChatMsg(msg);
    const otherThread = chatThreads.find((t) => t.id !== msg.threadId);
    if (otherThread) {
      setForwardChatTargetType('visitor');
      setForwardChatTargetId(otherThread.id);
    } else if (confirmedFriendTargets.length > 0) {
      setForwardChatTargetType('direct');
      setForwardChatTargetId(confirmedFriendTargets[0].conversationId);
    } else if (chatThreads.length > 0) {
      setForwardChatTargetType('visitor');
      setForwardChatTargetId(chatThreads[0].id);
    } else {
      setForwardChatTargetId('');
    }
  }

  async function handleConfirmForwardChatMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!forwardingChatMsg || !forwardChatTargetId) return;
    setForwardChatSubmitting(true);
    setError(null);
    try {
      if (forwardChatTargetType === 'visitor') {
        const res = await apiFetch<{ thread: ChatThread }>(
          `/api/admin/chat/threads/${forwardChatTargetId}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              text: forwardingChatMsg.text,
              forwardedFrom: forwardingChatMsg.senderName,
            }),
          }
        );
        setChatThreads((prev) =>
          prev
            .map((t) => (t.id === res.thread.id ? res.thread : t))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        );
        showToast(`Forwarded message to visitor thread (${res.thread.visitorName}).`);
      } else {
        await apiFetch(`/api/social/conversations/${forwardChatTargetId}/messages`, {
          method: 'POST',
          body: JSON.stringify({
            text: forwardingChatMsg.text,
            forwardedFrom: forwardingChatMsg.senderName,
          }),
        });
        showToast('Forwarded message to Direct Chat.');
      }
      setForwardingChatMsg(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to forward message.');
    } finally {
      setForwardChatSubmitting(false);
    }
  }

  const pendingTeachersCount = teachers.filter(
    (t) => (t.teacherStatus || 'Pending') === 'Pending'
  ).length;
  const totalChatUnread = chatThreads.reduce((acc, item) => acc + (item.unreadByAdmin || 0), 0);

  const navItems: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'classes', label: 'Classes', icon: BookOpen },
    { id: 'students', label: `All Students (${students.length})`, icon: GraduationCap },
    { id: 'attendance', label: 'Attendance', icon: CalendarCheck },
    { id: 'grades', label: 'Grades & Reports', icon: FileSpreadsheet },
    { id: 'deliberation', label: 'Deliberation', icon: Scale },
    { id: 'fees', label: 'Tuition & Fees', icon: CreditCard },
    { id: 'admissions', label: 'Admissions Queue', icon: ClipboardCheck },
    {
      id: 'teachers',
      label: pendingTeachersCount > 0 ? `Teachers (${pendingTeachersCount} pending)` : 'Teachers',
      icon: UserCheck,
    },
    {
      id: 'chat',
      label: totalChatUnread > 0 ? `Visitor Chat (${totalChatUnread} unread)` : 'Visitor Chat',
      icon: MessageSquare,
    },
    {
      id: 'friends-chat',
      label: socialBadgeCount > 0 ? `People & Chat (${socialBadgeCount})` : 'People & Chat',
      icon: UserPlus,
    },
    { id: 'announcements', label: 'Announcements', icon: Megaphone },
    { id: 'media', label: 'Site Photos & Gallery', icon: Images },
    { id: 'contacts', label: 'School Contacts', icon: Phone },
    { id: 'parents', label: 'Parents & Students', icon: Users },
    { id: 'logs', label: 'Activity Log', icon: History },
    { id: 'account', label: 'Account & Security', icon: KeyRound },
  ];

  const activeTabLabel =
    activeTab === 'classes' && activeClass
      ? `Classes / ${activeClass.name}`
      : navItems.find((n) => n.id === activeTab)?.label || 'Overview';

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#1C1917] flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-stone-200 flex flex-col shrink-0">
        <div className="h-16 px-5 flex items-center gap-2.5 border-b border-stone-200">
          <SchoolLogo
            logoUrl={mediaLogo || logoUrl || savedHomeMedia?.logoImageUrl}
            size="sm"
          />
          <span className="font-serif text-base font-semibold text-[#14532D] whitespace-nowrap truncate">
            GS Karuganda SMS
          </span>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectAdminTab(item.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'bg-[#14532D] text-white'
                    : 'text-stone-700 hover:bg-[#F2F0EB] hover:text-[#1C1917]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block p-4 border-t border-stone-200 space-y-3">
          <div className="text-xs space-y-1">
            <span className="inline-block px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider bg-[#14532D]/10 text-[#14532D] rounded">
              {t('portal.directorOfSchool')}
            </span>
            <p className="font-semibold text-[#1C1917] truncate">{user.fullName}</p>
            <p className="text-stone-500 truncate">{user.email}</p>
            <button
              type="button"
              onClick={() => selectAdminTab('account')}
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#14532D] hover:underline cursor-pointer"
            >
              <KeyRound className="w-3 h-3" />
              Change Email &amp; Password
            </button>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={onBackToSite}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Public Website
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 bg-white border-b border-stone-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-2 text-xs text-stone-500 min-w-0">
            <span className="hidden sm:inline">GS Karuganda</span>
            <span className="hidden sm:inline">/</span>
            <span className="font-medium text-[#1C1917] truncate">{activeTabLabel}</span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={manualRefreshing}
              aria-label={t('portal.refresh')}
              title={t('portal.refresh')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-300 hover:bg-stone-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${manualRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('portal.refresh')}</span>
            </button>
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() => openNewStudentModal(activeTab === 'classes' && activeClass ? activeClass : undefined)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {activeTab === 'classes' && activeClass
                ? `Add Student to ${activeClass.name}`
                : 'Enroll Student'}
            </button>
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              className="lg:hidden p-2 text-stone-700 border border-stone-300 rounded-md hover:bg-stone-100 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="p-6 space-y-6 max-w-[1320px] w-full">
          {toast && (
            <div
              role="status"
              className="px-4 py-3 text-xs font-medium text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md"
            >
              {toast}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-4 py-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md flex items-center justify-between"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-red-700 hover:underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {(['overview', 'media', 'announcements', 'contacts', 'classes', 'fees'].includes(activeTab)) && (
            <div
              className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                cloudAuthorized
                  ? 'bg-[#14532D]/5 border-[#14532D]/25 text-[#14532D]'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              <div className="flex items-start gap-2.5 text-xs">
                <Cloud className="w-4 h-4 mt-0.5 shrink-0" />
                <div className="space-y-0.5">
                  {cloudAuthorized ? (
                    <>
                      <p className="font-semibold">
                        Permanent Cloud Publishing Active ({cloudUser?.email})
                      </p>
                      <p className="text-[11px] opacity-85">
                        Uploaded school logo, hero &amp; campus photos, gallery, announcements,
                        tuition, fee payments, joined friends, and contacts stay permanently kept
                        across updates and shared URLs.
                        {cloudLastSyncedAt ? ` Last synced ${formatDateShort(cloudLastSyncedAt)}.` : ''}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-semibold">
                        {cloudPendingSync
                          ? 'Pending Cloud Sync — Connect Google to make your uploads permanent'
                          : 'Connect Google Cloud Sync for Permanent Public Visibility'}
                      </p>
                      <p className="text-[11px] opacity-85">
                        Sign in once with your authorized Google account so uploaded logos, photos,
                        announcements, and contacts remain permanently visible to every web visitor.
                      </p>
                    </>
                  )}
                  {cloudStatusError && (
                    <p className="text-[11px] font-medium text-red-700 pt-0.5">
                      {cloudStatusError}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {cloudAuthorized ? (
                  <>
                    <button
                      type="button"
                      disabled={cloudSyncing}
                      onClick={() =>
                        void syncAdminPublicStateToCloud().then((ok) => {
                          if (ok) {
                            void onPublicDataChanged();
                            showToast('All public features synced permanently to Cloud.');
                          }
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${cloudSyncing ? 'animate-spin' : ''}`} />
                      {cloudSyncing ? 'Syncing...' : 'Sync All to Cloud'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDisconnectGoogleCloudSync()}
                      className="px-2.5 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-50 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      Disconnect
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={cloudConnecting}
                    onClick={() => void handleConnectGoogleCloudSync()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    {cloudConnecting ? 'Connecting...' : 'Connect Google Cloud Sync'}
                  </button>
                )}
              </div>
            </div>
          )}

          {loading && !dashboard ? (
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-28 bg-white border border-stone-200 rounded-lg animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {/* OVERVIEW TAB */}
              {activeTab === 'overview' && dashboard && (
                <div className="space-y-6">
                  {pendingTeachersCount > 0 && (
                    <div className="bg-amber-50 border border-amber-200 rounded-lg px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs sm:text-sm text-amber-900">
                        <strong>{pendingTeachersCount} teacher signup request(s)</strong> waiting
                        for your approval before they can enter student marks.
                      </div>
                      <button
                        type="button"
                        onClick={() => selectAdminTab('teachers')}
                        className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer self-start sm:self-auto shrink-0"
                      >
                        Review &amp; Accept Teachers
                      </button>
                    </div>
                  )}
                  {deletedTeachers.length > 0 && (
                    <div className="bg-white border border-stone-200 rounded-lg px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="text-xs text-stone-700">
                        <strong>{deletedTeachers.length} deleted teacher account(s)</strong> stored
                        in the Teacher Restore Archive.
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowDeletedTeachers(true);
                          selectAdminTab('teachers');
                        }}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] hover:underline cursor-pointer self-start sm:self-auto shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore Deleted Teachers ({deletedTeachers.length})
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                    <div className="bg-white border border-stone-200 rounded-lg p-5 flex flex-col justify-between">
                      <div>
                        <p className="text-xs text-stone-500">Registered Scholars (SMS)</p>
                        <p className="font-mono text-2xl font-semibold text-[#14532D] tabular-nums mt-1">
                          {dashboard.kpis.totalActiveStudents}
                        </p>
                        <p className="text-xs text-stone-600 mt-1">
                          Nursery, Primary &amp; Humanity &amp; Politics (Stream 2)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => selectAdminTab('students')}
                        className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline cursor-pointer self-start"
                      >
                        <span>View All Students ({students.length})</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="bg-white border border-stone-200 rounded-lg p-5">
                      <p className="text-xs text-stone-500">Latest Attendance Rate</p>
                      <p className="font-mono text-2xl font-semibold text-[#1C1917] tabular-nums mt-1">
                        {dashboard.kpis.attendanceRate}%
                      </p>
                      <p className="text-xs text-stone-600 mt-1 font-mono">
                        {dashboard.kpis.latestAttendanceDate}
                      </p>
                    </div>
                    <div className="bg-white border border-stone-200 rounded-lg p-5">
                      <p className="text-xs text-stone-500">Term Fee Collection</p>
                      <p className="font-mono text-2xl font-semibold text-[#1C1917] tabular-nums mt-1">
                        {dashboard.kpis.feeCollectionRate}%
                      </p>
                      <p className="text-xs text-stone-600 mt-1 tabular-nums">
                        {formatRwf(dashboard.kpis.totalFeesCollected)} /{' '}
                        {formatRwf(dashboard.kpis.totalFeesExpected)}
                      </p>
                    </div>
                    <div className="bg-white border border-stone-200 rounded-lg p-5">
                      <p className="text-xs text-stone-500">Pending Admissions</p>
                      <p className="font-mono text-2xl font-semibold text-amber-700 tabular-nums mt-1">
                        {dashboard.kpis.pendingAdmissionsCount}
                      </p>
                      <p className="text-xs text-stone-600 mt-1 tabular-nums">
                        {dashboard.kpis.registeredParentsCount} parent accounts active
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-serif text-lg font-semibold">Enrollment by Class</h2>
                        <button
                          type="button"
                          onClick={() => selectAdminTab('students')}
                          className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                        >
                          All Students ({students.length})
                        </button>
                      </div>
                      <div className="space-y-3">
                        {dashboard.classBreakdown.map((row) => (
                          <div key={row.className} className="space-y-1">
                            <div className="flex justify-between text-xs">
                              <span className="font-medium text-stone-700">{row.className}</span>
                              <span className="font-mono tabular-nums text-stone-600">
                                {row.count} learners
                              </span>
                            </div>
                            <div className="h-2 bg-[#F2F0EB] rounded-full overflow-hidden">
                              <div
                                className="h-full bg-[#14532D] rounded-full"
                                style={{
                                  width: `${Math.min(
                                    100,
                                    Math.round((row.count / Math.max(1, dashboard.kpis.totalActiveStudents)) * 100 * 2.5)
                                  )}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
                        <h2 className="font-serif text-lg font-semibold">Recent Admission Inquiries</h2>
                        <button
                          type="button"
                          onClick={() => selectAdminTab('admissions')}
                          className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                        >
                          Manage Queue
                        </button>
                      </div>
                      <div className="divide-y divide-stone-200">
                        {dashboard.recentAdmissions.map((a) => (
                          <div
                            key={a.id}
                            className="px-6 py-3.5 flex items-center justify-between gap-4 text-sm"
                          >
                            <div>
                              <p className="font-medium text-[#1C1917]">
                                {a.studentFirstName} {a.studentLastName} · {a.applyingClass}
                              </p>
                              <p className="text-xs text-stone-500">
                                {a.trackingCode} · Parent: {a.parentName}
                              </p>
                            </div>
                            <span
                              className={`text-xs font-semibold ${
                                a.status === 'Approved'
                                  ? 'text-[#14532D]'
                                  : a.status === 'Pending'
                                    ? 'text-amber-700'
                                    : 'text-stone-600'
                              }`}
                            >
                              {a.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* CLASSES TAB */}
              {activeTab === 'classes' && (
                <div className="space-y-6">
                  {!activeClass ? (
                    <>
                      <div className="bg-white border border-stone-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                            School Classes &amp; Classrooms ({schoolClasses.length})
                          </h2>
                          <p className="text-xs text-stone-500 mt-1">
                            Create new classes, rename or edit existing ones, delete unused classes, or enter any class to view its roster and add students directly.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                          <button
                            type="button"
                            onClick={openCreateCombinationModal}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 hover:bg-[#14532D]/10 rounded-md cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-4 h-4" />
                            Add Combination
                          </button>
                          <button
                            type="button"
                            onClick={() => openCreateClassModal()}
                            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-4 h-4" />
                            Create New Class
                          </button>
                        </div>
                      </div>

                      {/* Academic Combinations Overview Strip */}
                      <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                              Upper Secondary Combinations ({schoolCombinations.length})
                            </h3>
                            <p className="text-xs text-stone-500 mt-0.5">
                              Manage available Upper Secondary combinations (e.g., Humanity &amp; Politics, MEG, PCM, HEG) and assign them when creating classes.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                          {schoolCombinations.map((comb) => {
                            const linkedClassCount = schoolClasses.filter(
                              (c) => c.level === comb.name || c.combination === comb.name
                            ).length;
                            return (
                              <div
                                key={comb.id}
                                className="bg-[#FAF9F6] border border-stone-200 rounded-md p-4 flex flex-col justify-between gap-3"
                              >
                                <div className="space-y-1.5">
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <p className="text-[11px] font-medium uppercase tracking-wider text-[#14532D]">
                                        {comb.code} · {comb.stream}
                                      </p>
                                      <h4 className="font-serif text-base font-semibold text-[#1C1917]">
                                        {comb.name}
                                      </h4>
                                    </div>
                                    <span className="font-mono text-[11px] font-medium text-stone-700 bg-white border border-stone-200 px-2 py-0.5 rounded shrink-0">
                                      {linkedClassCount} class{linkedClassCount === 1 ? '' : 'es'}
                                    </span>
                                  </div>
                                  <p className="text-xs text-stone-600">
                                    Term Fee:{' '}
                                    <strong className="font-mono text-stone-800">
                                      {formatRwf(comb.defaultTermFee)}
                                    </strong>{' '}
                                    · {comb.subjects.length} subjects
                                  </p>
                                  <p className="text-[11px] text-stone-500 line-clamp-2">
                                    {comb.subjects.join(', ')}
                                  </p>
                                </div>

                                <div className="pt-2 border-t border-stone-200 flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingClass(null);
                                      setClsName(`S4 (${comb.code})`);
                                      setClsSubClass('');
                                      setClsLevel(comb.name);
                                      setClsStream(comb.stream);
                                      setClsTermFee(String(comb.defaultTermFee));
                                      setClsTeacher('');
                                      setClsRoom('');
                                      setClsSubjectsText(comb.subjects.join(', '));
                                      setClsModalError(null);
                                      setClassModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    Add Class
                                  </button>
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => openEditCombinationModal(comb)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-stone-700 bg-white border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                                    >
                                      <Pencil className="w-3 h-3" />
                                      Edit
                                    </button>
                                    {schoolCombinations.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteCombination(comb)}
                                        aria-label={`Delete combination ${comb.name}`}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                        Remove
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
                        {schoolClasses.map((cls) => {
                          const classStudents = students.filter((s) => s.className === cls.name);
                          const activeCount = classStudents.filter((s) => s.status === 'Active').length;
                          return (
                            <article
                              key={cls.id}
                              className="bg-white border border-stone-200 rounded-lg p-5 flex flex-col justify-between gap-4 hover:border-stone-300 transition-colors"
                            >
                              <div className="space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                  <div>
                                    <p className="text-[11px] font-medium uppercase tracking-wider text-[#14532D]">
                                      {cls.level}
                                      {cls.subClass ? ` · Subclass ${cls.subClass}` : ''}
                                    </p>
                                    <h3 className="font-serif text-xl font-semibold text-[#1C1917] mt-0.5">
                                      {cls.name}
                                    </h3>
                                  </div>
                                  <span className="font-mono text-xs font-semibold text-[#14532D] bg-[#FAF9F6] border border-stone-200 px-2.5 py-1 rounded">
                                    {activeCount} Active
                                  </span>
                                </div>

                                <div className="grid grid-cols-2 gap-2 text-xs text-stone-600 pt-1">
                                  <div>
                                    <span className="text-stone-400">
                                      {cls.subClass ? 'Subclass / Stream:' : 'Default Stream:'}
                                    </span>{' '}
                                    <span className="font-medium text-stone-800">
                                      {cls.subClass || cls.stream}
                                    </span>
                                  </div>
                                  <div>
                                    <span className="text-stone-400">Term Fee:</span>{' '}
                                    <span className="font-mono font-medium text-stone-800">
                                      {formatRwf(cls.defaultTermFee)}
                                    </span>
                                  </div>
                                  {cls.classTeacher && (
                                    <div className="col-span-2">
                                      <span className="text-stone-400">Teacher:</span>{' '}
                                      <span className="font-medium text-stone-800">{cls.classTeacher}</span>
                                    </div>
                                  )}
                                  {cls.room && (
                                    <div className="col-span-2">
                                      <span className="text-stone-400">Classroom:</span>{' '}
                                      <span className="font-medium text-stone-800">{cls.room}</span>
                                    </div>
                                  )}
                                </div>

                                <p className="text-xs text-stone-500 line-clamp-2">
                                  {cls.subjects.length} subjects: {cls.subjects.join(', ')}
                                </p>
                              </div>

                              <div className="pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setActiveClassId(cls.id);
                                    setClassRosterQuery('');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                                >
                                  <span>Enter Class</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openCreateClassModal(cls)}
                                    title={`Add another subclass under ${cls.baseClass || cls.name}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#FAF9F6] rounded-md hover:bg-[#14532D]/10 cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                    Subclass
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditClassModal(cls)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                    Rename / Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openDeleteClassModal(cls)}
                                    aria-label={`Delete class ${cls.name}`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Delete
                                  </button>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    (() => {
                      const classStudents = students.filter((s) => {
                        if (s.className !== activeClass.name) return false;
                        const q = classRosterQuery.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                          s.regNo.toLowerCase().includes(q) ||
                          s.guardianName.toLowerCase().includes(q)
                        );
                      });
                      return (
                        <div className="space-y-5">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => setActiveClassId(null)}
                              className="inline-flex items-center gap-1.5 text-xs font-medium text-stone-700 hover:text-[#14532D] cursor-pointer"
                            >
                              <ArrowLeft className="w-4 h-4" />
                              Back to All Classes
                            </button>
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openNewStudentModal(activeClass)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Add Student to {activeClass.name}
                              </button>
                              <button
                                type="button"
                                onClick={() => openCreateClassModal(activeClass)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#14532D] bg-[#FAF9F6] border border-[#14532D]/30 rounded-md hover:bg-[#14532D]/10 cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                                Add Subclass
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditClassModal(activeClass)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 bg-white border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Rename / Edit Class
                              </button>
                              <button
                                type="button"
                                onClick={() => openDeleteClassModal(activeClass)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Delete Class
                              </button>
                            </div>
                          </div>

                          <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                              <div className="space-y-1">
                                <p className="text-xs font-medium uppercase tracking-wider text-[#14532D]">
                                  {activeClass.level}
                                  {activeClass.combination ? ` · ${activeClass.combination}` : ''}
                                  {activeClass.subClass ? ` · Subclass ${activeClass.subClass}` : ''}
                                </p>
                                <h2 className="font-serif text-2xl font-semibold text-[#1C1917]">
                                  Class: {activeClass.name}
                                </h2>
                                <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-stone-600 pt-1">
                                  <span>
                                    {activeClass.subClass ? 'Subclass / Stream:' : 'Default Stream:'}{' '}
                                    <strong className="text-stone-800">
                                      {activeClass.subClass || activeClass.stream}
                                    </strong>
                                  </span>
                                  <span>
                                    Term Fee:{' '}
                                    <strong className="font-mono text-stone-800">
                                      {formatRwf(activeClass.defaultTermFee)}
                                    </strong>
                                  </span>
                                  {activeClass.classTeacher && (
                                    <span>
                                      Class Teacher:{' '}
                                      <strong className="text-stone-800">
                                        {activeClass.classTeacher}
                                      </strong>
                                    </span>
                                  )}
                                  {activeClass.room && (
                                    <span>
                                      Classroom:{' '}
                                      <strong className="text-stone-800">{activeClass.room}</strong>
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAttClass(activeClass.name);
                                    selectAdminTab('attendance');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#FAF9F6] hover:bg-[#14532D]/10 rounded-md cursor-pointer"
                                >
                                  <CalendarCheck className="w-3.5 h-3.5" />
                                  Take Attendance
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setGradeClass(activeClass.name);
                                    selectAdminTab('grades');
                                  }}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#FAF9F6] hover:bg-[#14532D]/10 rounded-md cursor-pointer"
                                >
                                  <FileSpreadsheet className="w-3.5 h-3.5" />
                                  Record Grades
                                </button>
                              </div>
                            </div>

                            <div className="pt-3 border-t border-stone-200 text-xs text-stone-600">
                              <span className="font-medium text-stone-800">Subjects: </span>
                              {activeClass.subjects.join(' · ')}
                            </div>
                          </div>

                          <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                            <div className="p-4 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                                Students in {activeClass.name} (
                                {students.filter((s) => s.className === activeClass.name).length})
                              </h3>
                              <div className="relative w-full sm:w-64">
                                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={classRosterQuery}
                                  onChange={(e) => setClassRosterQuery(e.target.value)}
                                  placeholder={`Search in ${activeClass.name}...`}
                                  className="w-full pl-9 pr-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                                />
                              </div>
                            </div>

                            {classStudents.length === 0 ? (
                              <div className="p-10 text-center space-y-3">
                                <p className="text-sm text-stone-500">
                                  {students.some((s) => s.className === activeClass.name)
                                    ? 'No students in this class match your search.'
                                    : `No students are enrolled in ${activeClass.name} yet.`}
                                </p>
                                <button
                                  type="button"
                                  onClick={() => openNewStudentModal(activeClass)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  Add Student to {activeClass.name}
                                </button>
                              </div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs sm:text-sm">
                                  <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                                    <tr>
                                      <th className="py-3 px-4 text-left font-medium">Reg. No</th>
                                      <th className="py-3 px-4 text-left font-medium">Learner</th>
                                      <th className="py-3 px-4 text-left font-medium">Stream</th>
                                      <th className="py-3 px-4 text-left font-medium">Guardian</th>
                                      <th className="py-3 px-4 text-right font-medium">Fee Balance</th>
                                      <th className="py-3 px-4 text-left font-medium">Status</th>
                                      <th className="py-3 px-4 text-right font-medium">Actions</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-stone-200">
                                    {classStudents.map((s) => {
                                      const balance = Math.max(0, s.termFeeTotal - s.termFeePaid);
                                      return (
                                        <tr key={s.id} className="hover:bg-stone-50 h-11">
                                          <td className="py-2.5 px-4 font-mono text-xs text-stone-700 whitespace-nowrap">
                                            {s.regNo}
                                          </td>
                                          <td className="py-2.5 px-4 font-medium text-[#1C1917] whitespace-nowrap">
                                            <div className="flex items-center gap-2.5">
                                              {s.photoUrl ? (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setPreviewPhoto({
                                                      src: s.photoUrl!,
                                                      title: `${s.firstName} ${s.lastName}`,
                                                      subtitle: `${s.regNo} · ${s.className} ${s.stream}`,
                                                    })
                                                  }
                                                  title={`View photo of ${s.firstName} ${s.lastName}`}
                                                  className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                                >
                                                  <img
                                                    src={s.photoUrl}
                                                    alt={`${s.firstName} ${s.lastName}`}
                                                    referrerPolicy="no-referrer"
                                                    className="w-8 h-8 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                                  />
                                                </button>
                                              ) : (
                                                <div className="w-8 h-8 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                                  <User className="w-4 h-4" />
                                                </div>
                                              )}
                                              <span>
                                                {s.firstName} {s.lastName}
                                              </span>
                                            </div>
                                          </td>
                                          <td className="py-2.5 px-4 text-stone-700 whitespace-nowrap">
                                            {s.stream}
                                          </td>
                                          <td className="py-2.5 px-4 text-stone-600">
                                            <div className="flex items-center gap-2.5">
                                              {s.guardianPhotoUrl ? (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setPreviewPhoto({
                                                      src: s.guardianPhotoUrl!,
                                                      title: s.guardianName,
                                                      subtitle: `Guardian of ${s.firstName} ${s.lastName} (${s.guardianPhone})`,
                                                    })
                                                  }
                                                  title={`View photo of ${s.guardianName}`}
                                                  className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                                >
                                                  <img
                                                    src={s.guardianPhotoUrl}
                                                    alt={s.guardianName}
                                                    referrerPolicy="no-referrer"
                                                    className="w-7 h-7 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                                  />
                                                </button>
                                              ) : (
                                                <div className="w-7 h-7 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                                  <User className="w-3.5 h-3.5" />
                                                </div>
                                              )}
                                              <div>
                                                <div>{s.guardianName}</div>
                                                <div className="font-mono text-xs text-stone-500">
                                                  {s.guardianPhone}
                                                </div>
                                              </div>
                                            </div>
                                          </td>
                                          <td
                                            className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                                              balance === 0 ? 'text-[#14532D]' : 'text-amber-700'
                                            }`}
                                          >
                                            {formatRwf(balance)}
                                          </td>
                                          <td className="py-2.5 px-4 whitespace-nowrap">
                                            <span
                                              className={`text-xs font-medium ${
                                                s.status === 'Active' ? 'text-[#14532D]' : 'text-stone-500'
                                              }`}
                                            >
                                              {s.status}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                            <div className="inline-flex items-center gap-1">
                                              <button
                                                type="button"
                                                onClick={() => openStudentNewsModal(s)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 rounded cursor-pointer"
                                              >
                                                <Newspaper className="w-3.5 h-3.5 text-[#14532D]" />
                                                <span>Details &amp; News</span>
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setReportCardTerm('Term II');
                                                  setReportCardStudent(s);
                                                }}
                                                className="px-2.5 py-1 text-xs font-medium text-[#14532D] hover:bg-[#14532D]/10 rounded cursor-pointer"
                                              >
                                                Report
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => openEditStudentModal(s)}
                                                aria-label={`Edit ${s.firstName} ${s.lastName}`}
                                                className="p-1.5 text-stone-600 hover:text-stone-900 rounded hover:bg-stone-100 cursor-pointer"
                                              >
                                                <Pencil className="w-3.5 h-3.5" />
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => setDeleteConfirmId(s.id)}
                                                aria-label={`Delete ${s.firstName} ${s.lastName}`}
                                                className="p-1.5 text-red-600 hover:text-red-800 rounded hover:bg-red-50 cursor-pointer"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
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
                        </div>
                      );
                    })()
                  )}
                </div>
              )}

              {/* ALL STUDENTS DIRECTORY TAB */}
              {activeTab === 'students' && (() => {
                const activeCount = students.filter((s) => s.status === 'Active').length;
                const inactiveCount = students.length - activeCount;
                const femaleCount = filteredStudents.filter((s) => s.gender === 'Female').length;
                const maleCount = filteredStudents.filter((s) => s.gender === 'Male').length;
                const hasActiveFilters =
                  studentQuery.trim() !== '' ||
                  studentLevelFilter !== 'ALL' ||
                  classFilter !== 'ALL' ||
                  statusFilter !== 'ALL';

                // Compute live competition rank within each student's class for the selected term
                const ranksByClass: Record<string, ReturnType<typeof computeCompetitionRanks>> = {};
                for (const clsName of Array.from(new Set(filteredStudents.map((s) => s.className)))) {
                  const classPeers = students.filter(
                    (st) => st.status === 'Active' && st.className === clsName
                  );
                  ranksByClass[clsName] = computeCompetitionRanks(
                    classPeers.map((st) => {
                      const summary = getStudentLiveSummary(st, studentMetricsTerm);
                      return {
                        studentId: st.id,
                        average: summary.average,
                        totalScored: summary.totalScored,
                        scoredCount: summary.scoredCount,
                      };
                    })
                  );
                }

                return (
                <div className="space-y-4">
                  {/* Directory Header & Summary KPIs */}
                  <div className="bg-white border border-stone-200 rounded-lg p-5 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-xl font-semibold text-[#1C1917] flex items-center gap-2">
                          <GraduationCap className="w-5 h-5 text-[#14532D]" />
                          <span>All Students Directory</span>
                        </h2>
                        <p className="text-xs text-stone-500 mt-0.5">
                          Master list of every student across all classes, divisions, and enrollment statuses for school-wide management.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openNewStudentModal()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Enroll Student
                        </button>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer whitespace-nowrap"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print List
                        </button>
                        <button
                          type="button"
                          onClick={exportStudentsCsv}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Export CSV
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-stone-200">
                      <div className="p-3 rounded-md bg-[#FAF9F6] border border-stone-200">
                        <p className="text-[11px] text-stone-500 font-medium">Total Students</p>
                        <p className="font-mono text-xl font-semibold text-[#1C1917] tabular-nums mt-0.5">
                          {students.length}
                        </p>
                      </div>
                      <div className="p-3 rounded-md bg-[#FAF9F6] border border-stone-200">
                        <p className="text-[11px] text-stone-500 font-medium">Active Enrolled</p>
                        <p className="font-mono text-xl font-semibold text-[#14532D] tabular-nums mt-0.5">
                          {activeCount}
                        </p>
                      </div>
                      <div className="p-3 rounded-md bg-[#FAF9F6] border border-stone-200">
                        <p className="text-[11px] text-stone-500 font-medium">Graduated / Transferred</p>
                        <p className="font-mono text-xl font-semibold text-stone-700 tabular-nums mt-0.5">
                          {inactiveCount}
                        </p>
                      </div>
                      <div className="p-3 rounded-md bg-[#FAF9F6] border border-stone-200">
                        <p className="text-[11px] text-stone-500 font-medium">Showing Filtered</p>
                        <p className="font-mono text-xl font-semibold text-[#14532D] tabular-nums mt-0.5">
                          {filteredStudents.length}
                          <span className="text-[11px] font-normal text-stone-500 ml-1.5">
                            ({femaleCount}F / {maleCount}M)
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Filter & Sort Controls */}
                  <div className="bg-white border border-stone-200 rounded-lg p-4 flex flex-wrap items-center gap-2.5">
                    <div className="relative flex-1 min-w-[210px]">
                      <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={studentQuery}
                        onChange={(e) => setStudentQuery(e.target.value)}
                        placeholder="Search name, reg no, class, guardian, phone..."
                        className="w-full pl-9 pr-3 py-2 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                      />
                    </div>
                    <select
                      value={studentLevelFilter}
                      onChange={(e) => {
                        setStudentLevelFilter(e.target.value);
                        setClassFilter('ALL');
                      }}
                      aria-label="Filter by School Level"
                      className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                    >
                      <option value="ALL">All Levels</option>
                      {studentLevelOptions.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                    <select
                      value={classFilter}
                      onChange={(e) => setClassFilter(e.target.value)}
                      aria-label="Filter by Class"
                      className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                    >
                      <option value="ALL">All Classes</option>
                      {classNames.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                      aria-label="Filter by Status"
                      className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                    >
                      <option value="ALL">All Statuses</option>
                      <option value="Active">Active</option>
                      <option value="Graduated">Graduated</option>
                      <option value="Transferred">Transferred</option>
                    </select>
                    <select
                      value={studentMetricsTerm}
                      onChange={(e) => setStudentMetricsTerm(e.target.value as AcademicTerm)}
                      aria-label="Select Academic Term"
                      className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                    >
                      <option value="Term I">Term I</option>
                      <option value="Term II">Term II</option>
                      <option value="Term III">Term III</option>
                    </select>
                    <select
                      value={studentSortBy}
                      onChange={(e) =>
                        setStudentSortBy(
                          e.target.value as 'name' | 'class' | 'regNo' | 'balance' | 'average'
                        )
                      }
                      aria-label="Sort Students"
                      className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                    >
                      <option value="name">Sort: Name (A–Z)</option>
                      <option value="class">Sort: Class &amp; Name</option>
                      <option value="regNo">Sort: Reg. No</option>
                      <option value="average">Sort: Average (High–Low)</option>
                      <option value="balance">Sort: Fee Balance</option>
                    </select>
                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setStudentQuery('');
                          setStudentLevelFilter('ALL');
                          setClassFilter('ALL');
                          setStatusFilter('ALL');
                        }}
                        className="px-3 py-2 text-xs font-medium text-stone-600 hover:text-stone-900 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  {/* All Students Master Table */}
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs sm:text-sm">
                        <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                          <tr>
                            <th className="py-3 px-3 text-center font-medium w-10">#</th>
                            <th className="py-3 px-3 text-left font-medium">Reg. No</th>
                            <th className="py-3 px-4 text-left font-medium">Learner</th>
                            <th className="py-3 px-3 text-left font-medium">Class &amp; Level</th>
                            <th className="py-3 px-3 text-left font-medium">Guardian</th>
                            <th className="py-3 px-3 text-right font-medium">Average / Rank</th>
                            <th className="py-3 px-3 text-right font-medium">Conduct</th>
                            <th className="py-3 px-3 text-right font-medium">Fee Balance</th>
                            <th className="py-3 px-3 text-left font-medium">Status</th>
                            <th className="py-3 px-4 text-right font-medium">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {filteredStudents.length === 0 ? (
                            <tr>
                              <td colSpan={10} className="py-10 text-center text-sm text-stone-500">
                                No students match your current filters.
                              </td>
                            </tr>
                          ) : (
                            filteredStudents.map((s, idx) => {
                              const balance = Math.max(0, s.termFeeTotal - s.termFeePaid);
                              const acad = getStudentLiveSummary(s, studentMetricsTerm);
                              const disc = buildDisciplineSummary(s, studentMetricsTerm);
                              const rankEntry = ranksByClass[s.className]?.[s.id];
                              return (
                                <tr key={s.id} className="hover:bg-stone-50 h-11">
                                  <td className="py-2.5 px-3 text-center font-mono text-xs text-stone-400 tabular-nums">
                                    {idx + 1}
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-xs text-stone-700 whitespace-nowrap">
                                    {s.regNo}
                                  </td>
                                  <td className="py-2.5 px-4 font-medium text-[#1C1917] whitespace-nowrap">
                                    <div className="flex items-center gap-2.5">
                                      {s.photoUrl ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPreviewPhoto({
                                              src: s.photoUrl!,
                                              title: `${s.firstName} ${s.lastName}`,
                                              subtitle: `${s.regNo} · ${s.className} ${s.stream}`,
                                            })
                                          }
                                          title={`View photo of ${s.firstName} ${s.lastName}`}
                                          className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                        >
                                          <img
                                            src={s.photoUrl}
                                            alt={`${s.firstName} ${s.lastName}`}
                                            referrerPolicy="no-referrer"
                                            className="w-8 h-8 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                          />
                                        </button>
                                      ) : (
                                        <div className="w-8 h-8 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                          <User className="w-4 h-4" />
                                        </div>
                                      )}
                                      <div>
                                        <div>
                                          {s.firstName} {s.lastName}
                                        </div>
                                        <div className="text-[11px] font-normal text-stone-500">
                                          {s.gender}
                                          {s.dateOfBirth ? ` · ${s.dateOfBirth}` : ''}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-stone-700 whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const matchCls = schoolClasses.find(
                                          (c) => c.name === s.className
                                        );
                                        if (matchCls) setActiveClassId(matchCls.id);
                                        selectAdminTab('classes');
                                      }}
                                      className="text-left hover:text-[#14532D] hover:underline cursor-pointer"
                                      title="Open class roster"
                                    >
                                      <div className="font-medium">
                                        {s.className} {s.stream}
                                      </div>
                                      <div className="text-[11px] text-stone-500">{s.level}</div>
                                    </button>
                                  </td>
                                  <td className="py-2.5 px-3 text-stone-600">
                                    <div className="flex items-center gap-2">
                                      {s.guardianPhotoUrl ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPreviewPhoto({
                                              src: s.guardianPhotoUrl!,
                                              title: s.guardianName,
                                              subtitle: `Guardian of ${s.firstName} ${s.lastName} (${s.guardianPhone})`,
                                            })
                                          }
                                          title={`View photo of ${s.guardianName}`}
                                          className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                        >
                                          <img
                                            src={s.guardianPhotoUrl}
                                            alt={s.guardianName}
                                            referrerPolicy="no-referrer"
                                            className="w-7 h-7 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                          />
                                        </button>
                                      ) : (
                                        <div className="w-7 h-7 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                          <User className="w-3.5 h-3.5" />
                                        </div>
                                      )}
                                      <div>
                                        <div className="text-xs font-medium text-stone-800">
                                          {s.guardianName}
                                        </div>
                                        <div className="font-mono text-[11px] text-stone-500">
                                          {s.guardianPhone}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                    {acad.average !== null ? (
                                      <div>
                                        <span
                                          className={`font-semibold ${
                                            acad.average >= 50 ? 'text-[#14532D]' : 'text-red-700'
                                          }`}
                                        >
                                          {acad.average}%
                                        </span>
                                        {rankEntry?.rank ? (
                                          <span className="ml-1.5 text-[11px] text-stone-500">
                                            (#{rankEntry.rank}/{rankEntry.totalRanked})
                                          </span>
                                        ) : null}
                                      </div>
                                    ) : (
                                      <span className="text-stone-400">—</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                    <span
                                      className={`font-semibold ${
                                        disc.finalScore < 24 ? 'text-red-700' : 'text-[#14532D]'
                                      }`}
                                    >
                                      {disc.finalScore}/{disc.maxScore}
                                    </span>
                                  </td>
                                  <td
                                    className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                                      balance === 0 ? 'text-[#14532D]' : 'text-amber-700'
                                    }`}
                                  >
                                    <div>{formatRwf(balance)}</div>
                                    <div className="text-[10px] text-stone-400">
                                      {formatRwf(s.termFeePaid)} / {formatRwf(s.termFeeTotal)}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <span
                                      className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded border ${
                                        s.status === 'Active'
                                          ? 'bg-emerald-50 text-[#14532D] border-emerald-200'
                                          : 'bg-stone-100 text-stone-600 border-stone-200'
                                      }`}
                                    >
                                      {s.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-4 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => openStudentNewsModal(s)}
                                        className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100 rounded cursor-pointer"
                                      >
                                        <Newspaper className="w-3.5 h-3.5 text-[#14532D]" />
                                        <span>
                                          Details &amp; News
                                          {studentNewsList.filter((n) => n.studentId === s.id)
                                            .length > 0
                                            ? ` (${
                                                studentNewsList.filter((n) => n.studentId === s.id)
                                                  .length
                                              })`
                                            : ''}
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReportCardTerm(studentMetricsTerm);
                                          setReportCardStudent(s);
                                        }}
                                        className="px-2 py-1 text-xs font-medium text-[#14532D] hover:bg-[#14532D]/10 rounded cursor-pointer"
                                      >
                                        Report
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openEditStudentModal(s)}
                                        aria-label={`Edit ${s.firstName} ${s.lastName}`}
                                        className="p-1.5 text-stone-600 hover:text-stone-900 rounded hover:bg-stone-100 cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setDeleteConfirmId(s.id)}
                                        aria-label={`Delete ${s.firstName} ${s.lastName}`}
                                        className="p-1.5 text-red-600 hover:text-red-800 rounded hover:bg-red-50 cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
                );
              })()}

              {/* ATTENDANCE TAB */}
              {activeTab === 'attendance' && (() => {
                const filteredAttStudents = attStudents.filter((s) => {
                  const q = attSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                    s.regNo.toLowerCase().includes(q)
                  );
                });
                return (
                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  <div className="p-6 border-b border-stone-200 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Date</label>
                        <input
                          type="date"
                          value={attDate}
                          onChange={(e) => setAttDate(e.target.value)}
                          className="px-3 py-2 text-xs border border-stone-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Class</label>
                        <select
                          value={attClass}
                          onChange={(e) => setAttClass(e.target.value)}
                          className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                        >
                          <option value="ALL">All Classes</option>
                          {classNames.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Search Student</label>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={attSearch}
                            onChange={(e) => setAttSearch(e.target.value)}
                            placeholder="Name or Reg. No..."
                            className="pl-8 pr-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={attSaving || attStudents.length === 0}
                      onClick={handleSaveAttendance}
                      className="px-5 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer self-start sm:self-end"
                    >
                      {attSaving ? 'Saving...' : 'Save Attendance Register'}
                    </button>
                  </div>

                  {filteredAttStudents.length === 0 ? (
                    <div className="p-10 text-center text-sm text-stone-500">
                      {attStudents.length === 0
                        ? `No active learners enrolled in ${attClass}.`
                        : 'No learners match your search.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-stone-200">
                      {filteredAttStudents.map((s) => {
                        const status = attMap[s.id] || 'Present';
                        return (
                          <div
                            key={s.id}
                            className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div>
                              <p className="text-sm font-medium text-[#1C1917]">
                                {s.firstName} {s.lastName}
                              </p>
                              <p className="font-mono text-xs text-stone-500">
                                {s.regNo} · {s.className} {s.stream}
                              </p>
                            </div>
                            <div className="inline-flex p-1 bg-[#F2F0EB] rounded-lg gap-1 self-start sm:self-auto">
                              {(['Present', 'Late', 'Absent'] as AttendanceStatus[]).map((st) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() => {
                                    attDirtyRef.current = true;
                                    setAttMap((prev) => ({ ...prev, [s.id]: st }));
                                  }}
                                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                                    status === st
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
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                );
              })()}

              {/* GRADES & REPORTS TAB */}
              {activeTab === 'grades' && (() => {
                const activeClassStudents = students.filter(
                  (s) => s.status === 'Active' && s.className === gradeClass
                );
                const filteredGradeStudents = activeClassStudents.filter((s) => {
                  const q = gradeSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                    s.regNo.toLowerCase().includes(q)
                  );
                });
                return (
                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  <div className="p-6 border-b border-stone-200 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Class</label>
                        <select
                          value={gradeClass}
                          onChange={(e) => setGradeClass(e.target.value)}
                          className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                        >
                          {classNames.map((cls) => (
                            <option key={cls} value={cls}>
                              {cls}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Term</label>
                        <select
                          value={gradeTerm}
                          onChange={(e) => setGradeTerm(e.target.value as AcademicTerm)}
                          className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                        >
                          <option value="Term I">Term I</option>
                          <option value="Term II">Term II</option>
                          <option value="Term III">Term III</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Subject</label>
                        <select
                          value={gradeSubject}
                          onChange={(e) => setGradeSubject(e.target.value)}
                          className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                        >
                          {getResolvedSubjectsForClass(gradeClass).map((sub) => (
                            <option key={sub} value={sub}>
                              {sub}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs text-stone-500 mb-1">Search Student</label>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={gradeSearch}
                            onChange={(e) => setGradeSearch(e.target.value)}
                            placeholder="Name or Reg. No..."
                            className="pl-8 pr-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={gradeSaving}
                      onClick={handleSaveGrades}
                      className="px-5 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer self-start lg:self-auto"
                    >
                      {gradeSaving ? 'Saving Marks...' : 'Save Subject Marks'}
                    </button>
                  </div>

                  {filteredGradeStudents.length === 0 ? (
                    <div className="p-10 text-center text-sm text-stone-500">
                      {activeClassStudents.length === 0
                        ? `No active students in ${gradeClass}.`
                        : 'No students match your search.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                          <tr>
                            <th className="py-3 px-6 text-left font-medium">Reg. No</th>
                            <th className="py-3 px-6 text-left font-medium">Learner</th>
                            <th className="py-3 px-6 text-right font-medium">Score (/100)</th>
                            <th className="py-3 px-6 text-center font-medium">Grade</th>
                            <th className="py-3 px-6 text-left font-medium">CAMIS Status (≥ 50%)</th>
                            <th className="py-3 px-6 text-right font-medium">Report Card</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {filteredGradeStudents.map((s) => {
                            const raw = gradeInputs[s.id] ?? '';
                            const num = Number(raw);
                            const letter =
                              raw === '' || Number.isNaN(num)
                                ? '—'
                                : num >= 85
                                  ? 'A'
                                  : num >= 70
                                    ? 'B'
                                    : num >= 55
                                      ? 'C'
                                      : num >= 50
                                        ? 'D'
                                        : 'F';
                            const isCompetentMark = raw !== '' && !Number.isNaN(num) && num >= 50;
                            const isEntered = raw !== '' && !Number.isNaN(num);
                            return (
                              <tr key={s.id}>
                                <td className="py-3 px-6 font-mono text-xs text-stone-600">
                                  {s.regNo}
                                </td>
                                <td className="py-3 px-6 font-medium">
                                  {s.firstName} {s.lastName}
                                </td>
                                <td className="py-3 px-6 text-right">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    value={raw}
                                    onChange={(e) => {
                                      gradeInputsDirtyRef.current = true;
                                      setGradeInputs((prev) => ({
                                        ...prev,
                                        [s.id]: e.target.value,
                                      }));
                                    }}
                                    placeholder="0–100"
                                    className={`w-24 px-2.5 py-1.5 text-right font-mono text-sm border rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 ${
                                      isEntered && !isCompetentMark
                                        ? 'border-red-300 text-red-700 font-semibold'
                                        : 'border-stone-300'
                                    }`}
                                  />
                                </td>
                                <td
                                  className={`py-3 px-6 text-center font-mono font-semibold ${
                                    isEntered && !isCompetentMark ? 'text-red-700' : 'text-[#14532D]'
                                  }`}
                                >
                                  {letter}
                                </td>
                                <td className="py-3 px-6 text-xs font-medium">
                                  {!isEntered ? (
                                    <span className="text-stone-400">Not Entered</span>
                                  ) : isCompetentMark ? (
                                    <span className="text-[#14532D]">Competent</span>
                                  ) : (
                                    <span className="text-red-700">Not Yet Competent</span>
                                  )}
                                </td>
                                <td className="py-3 px-6 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReportCardTerm(gradeTerm);
                                      setReportCardStudent(s);
                                    }}
                                    className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                                  >
                                    View Transcript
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
                );
              })()}

              {/* DELIBERATION & DISCIPLINE TAB */}
              {activeTab === 'deliberation' && (() => {
                const allDelibClassStudents = students.filter(
                  (s) => s.status === 'Active' && s.className === delibClass
                );
                const delibStudents = allDelibClassStudents.filter((s) => {
                  const q = delibSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                    s.regNo.toLowerCase().includes(q)
                  );
                });
                const currentClassDedObj = classDeliberationDeductions.find(
                  (d) => d.className === delibClass && d.term === delibTerm
                );
                const currentClassDedPoints = currentClassDedObj?.pointsRemoved ?? 0;

                return (
                  <div className="space-y-6">
                    {/* Class & Term Bar + Whole-Class Deduction Card */}
                    <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
                      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-stone-200">
                        <div>
                          <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                            Class Deliberation &amp; Discipline Deductions
                          </h2>
                          <p className="text-xs text-stone-600 mt-1 max-w-2xl leading-relaxed">
                            {lang === 'kiny' ? (
                              <>
                                Imyitwarire itangirira kuri{' '}
                                <strong>
                                  {DISCIPLINE_MAX_SCORE} / {DISCIPLINE_MAX_SCORE}
                                </strong>{' '}
                                buri gihembwe. Kura amanota ku ishuri ryose mu gihe cy’inama:
                                abanyeshuri basanzwe bakuweho amanota n’umwarimu bazakurwaho{' '}
                                <strong>byombi</strong>, naho abatarakuweho bakurweho{' '}
                                <strong>gusa</strong> amanota y’inama y’ishuri.
                              </>
                            ) : (
                              <>
                                Discipline starts at{' '}
                                <strong>
                                  {DISCIPLINE_MAX_SCORE} / {DISCIPLINE_MAX_SCORE}
                                </strong>{' '}
                                per term. Remove marks from an entire class below during
                                deliberation: students who already had discipline marks removed by a
                                teacher lose <strong>both</strong> deductions (getting less), while
                                unremoved students lose <strong>only</strong> the entered admin
                                class marks.
                              </>
                            )}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 shrink-0">
                          <div>
                            <label className="block text-xs text-stone-500 mb-1">Class</label>
                            <select
                              value={delibClass}
                              onChange={(e) => setDelibClass(e.target.value)}
                              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                            >
                              {classNames.map((cls) => (
                                <option key={cls} value={cls}>
                                  {cls}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs text-stone-500 mb-1">Term</label>
                            <select
                              value={delibTerm}
                              onChange={(e) => setDelibTerm(e.target.value as AcademicTerm)}
                              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                            >
                              <option value="Term I">Term I</option>
                              <option value="Term II">Term II</option>
                              <option value="Term III">Term III</option>
                            </select>
                          </div>
                        </div>
                      </div>

                      <form
                        onSubmit={handleApplyClassDeliberation}
                        className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end bg-[#FAF9F6] border border-stone-200 rounded-md p-4"
                      >
                        <div className="md:col-span-3">
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Remove Marks for Entire Class (0–{DISCIPLINE_MAX_SCORE})
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={DISCIPLINE_MAX_SCORE}
                            value={delibClassPointsInput}
                            onChange={(e) => {
                              delibClassDirtyRef.current = true;
                              setDelibClassPointsInput(e.target.value);
                            }}
                            className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                          />
                        </div>
                        <div className="md:col-span-5">
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Deliberation Note / Reason (optional)
                          </label>
                          <input
                            type="text"
                            value={delibClassReason}
                            onChange={(e) => {
                              delibClassDirtyRef.current = true;
                              setDelibClassReason(e.target.value);
                            }}
                            placeholder="e.g. Deliberation collective conduct review"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                          />
                        </div>
                        <div className="md:col-span-4 flex flex-wrap items-center gap-2 md:justify-end">
                          <button
                            type="submit"
                            disabled={delibSaving}
                            className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                          >
                            {delibSaving ? 'Applying...' : 'Apply to Entire Class'}
                          </button>
                          {currentClassDedPoints > 0 && (
                            <button
                              type="button"
                              disabled={delibSaving}
                              onClick={handleClearClassDeliberation}
                              className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-50 rounded-md cursor-pointer"
                            >
                              Clear Class Deduction
                            </button>
                          )}
                        </div>
                      </form>

                      {currentClassDedObj && currentClassDedObj.pointsRemoved > 0 && (
                        <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            {lang === 'kiny' ? (
                              <>
                                Amanota y’Imyitwarire Yakuwe ku Ishuri rya{' '}
                                <strong>{delibClass}</strong> ({tr(delibTerm)}):{' '}
                                <strong className="font-mono">
                                  -{currentClassDedObj.pointsRemoved} amanota
                                </strong>
                                {currentClassDedObj.reason ? ` — ${currentClassDedObj.reason}` : ''}
                              </>
                            ) : (
                              <>
                                Active Class Deliberation Deduction for <strong>{delibClass}</strong>{' '}
                                ({delibTerm}):{' '}
                                <strong className="font-mono">
                                  -{currentClassDedObj.pointsRemoved} marks
                                </strong>
                                {currentClassDedObj.reason ? ` — ${currentClassDedObj.reason}` : ''}
                              </>
                            )}
                          </span>
                          <span className="text-[11px] text-amber-700 font-mono">
                            {lang === 'kiny'
                              ? `Byavuguruwe na ${currentClassDedObj.updatedBy}`
                              : `Updated by ${currentClassDedObj.updatedBy}`}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Class Deliberation Roster Table */}
                    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                        <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                          {delibClass} · {delibTerm} Deliberation Sheet ({delibStudents.length} learners)
                        </h3>
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={delibSearch}
                              onChange={(e) => setDelibSearch(e.target.value)}
                              placeholder="Search learner or Reg. No..."
                              className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                            />
                          </div>
                          <span className="text-xs font-mono text-stone-500">
                            Base Discipline: {DISCIPLINE_MAX_SCORE} / {DISCIPLINE_MAX_SCORE}
                          </span>
                        </div>
                      </div>

                      {delibStudents.length === 0 ? (
                        <div className="p-10 text-center text-sm text-stone-500">
                          {allDelibClassStudents.length === 0
                            ? `No active students enrolled in ${delibClass}.`
                            : 'No students match your search filter.'}
                        </div>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-sm">
                            <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                              <tr>
                                <th className="py-3 px-4 text-left font-medium">Reg. No</th>
                                <th className="py-3 px-4 text-left font-medium">Learner</th>
                                <th className="py-3 px-4 text-right font-medium">Academic Avg</th>
                                <th className="py-3 px-4 text-right font-medium">Teacher Removed</th>
                                <th className="py-3 px-4 text-right font-medium">Admin Class Ded.</th>
                                <th className="py-3 px-4 text-right font-medium">
                                  Final Discipline (/{DISCIPLINE_MAX_SCORE})
                                </th>
                                <th className="py-3 px-4 text-left font-medium">Standing</th>
                                <th className="py-3 px-4 text-left font-medium min-w-[230px]">
                                  CAMIS Deliberation Verdict
                                </th>
                                <th className="py-3 px-4 text-right font-medium">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-stone-200">
                              {delibStudents.map((s) => {
                                const termGrades = grades.filter(
                                  (g) => g.studentId === s.id && g.term === delibTerm
                                );
                                const academicAvg =
                                  termGrades.length > 0
                                    ? Math.round(
                                        (termGrades.reduce((sum, g) => sum + g.score, 0) /
                                          termGrades.length) *
                                          10
                                      ) / 10
                                    : null;
                                const summary = buildDisciplineSummary(s, delibTerm);
                                const pct = (summary.finalScore / DISCIPLINE_MAX_SCORE) * 100;
                                const standing =
                                  pct >= 90
                                    ? 'Exemplary'
                                    : pct >= 75
                                      ? 'Good'
                                      : pct >= 60
                                        ? 'Fair'
                                        : 'Warning';
                                const isEditingRow = editingStudentDiscId === s.id;
                                const savedVerdict =
                                  deliberationVerdicts.find(
                                    (v) => v.studentId === s.id && v.term === delibTerm
                                  ) || null;
                                const camisEval = computeCamisEvaluation(
                                  termGrades,
                                  delibTerm,
                                  summary.finalScore,
                                  savedVerdict,
                                  getResolvedSubjectsForClass(delibClass).length,
                                  lang
                                );
                                const draftComment =
                                  verdictCommentDrafts[s.id] ?? savedVerdict?.comment ?? '';

                                return (
                                  <tr key={s.id} className="hover:bg-[#FAF9F6]/60">
                                    <td className="py-3 px-4 font-mono text-xs text-stone-600">
                                      {s.regNo}
                                    </td>
                                    <td className="py-3 px-4 font-medium">
                                      {s.firstName} {s.lastName}
                                      {summary.teacherReason && (
                                        <span className="block text-[11px] font-normal text-stone-500">
                                          Note: {summary.teacherReason}
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-700">
                                      {academicAvg !== null ? `${academicAvg}%` : '—'}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                                      {isEditingRow ? (
                                        <div className="inline-flex flex-col items-end gap-1">
                                          <input
                                            type="number"
                                            min={0}
                                            max={DISCIPLINE_MAX_SCORE}
                                            value={editingStudentDiscPoints}
                                            onChange={(e) =>
                                              setEditingStudentDiscPoints(e.target.value)
                                            }
                                            className="w-20 px-2 py-1 text-right text-xs font-mono border border-stone-300 rounded"
                                          />
                                          <input
                                            type="text"
                                            value={editingStudentDiscReason}
                                            onChange={(e) =>
                                              setEditingStudentDiscReason(e.target.value)
                                            }
                                            placeholder="Reason (optional)"
                                            className="w-36 px-2 py-1 text-xs border border-stone-300 rounded"
                                          />
                                        </div>
                                      ) : summary.teacherDeduction > 0 ? (
                                        <span className="text-red-700 font-semibold">
                                          −{summary.teacherDeduction}
                                        </span>
                                      ) : (
                                        <span className="text-stone-400">0 (Unremoved)</span>
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-right font-mono tabular-nums text-stone-700">
                                      {summary.adminClassDeduction > 0 ? (
                                        <span className="text-amber-800 font-medium">
                                          −{summary.adminClassDeduction}
                                        </span>
                                      ) : (
                                        <span className="text-stone-400">0</span>
                                      )}
                                    </td>
                                    <td
                                      className={`py-3 px-4 text-right font-mono font-semibold tabular-nums ${
                                        summary.finalScore < DISCIPLINE_MAX_SCORE * 0.75
                                          ? 'text-red-700'
                                          : 'text-[#14532D]'
                                      }`}
                                    >
                                      {summary.finalScore} / {DISCIPLINE_MAX_SCORE}
                                      {summary.finalScore < 24 && (
                                        <span className="block text-[10px] font-semibold text-red-700">
                                          Low for Deliberation
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-3 px-4 text-xs text-stone-700">{standing}</td>
                                    <td className="py-3 px-4">
                                      <div className="space-y-1">
                                        <select
                                          aria-label={`CAMIS verdict for ${s.firstName} ${s.lastName}`}
                                          value={savedVerdict ? savedVerdict.decision : 'AUTO'}
                                          onChange={(e) => {
                                            const val = e.target.value as CamisDecision | 'AUTO';
                                            void handleSaveDeliberationVerdict(
                                              s.id,
                                              val,
                                              draftComment
                                            );
                                          }}
                                          className="w-full px-2 py-1 text-xs border border-stone-300 rounded bg-white text-[#1C1917]"
                                        >
                                          <option value="AUTO">
                                            Auto CAMIS: {formatCamisDecisionLabel(camisEval.decision, lang)}
                                          </option>
                                          {CAMIS_DECISIONS.map((dec) => (
                                            <option key={dec} value={dec}>
                                              {formatCamisDecisionLabel(dec, lang)}
                                            </option>
                                          ))}
                                        </select>
                                        <div className="flex items-center gap-1">
                                          <input
                                            type="text"
                                            value={draftComment}
                                            onChange={(e) =>
                                              setVerdictCommentDrafts((prev) => ({
                                                ...prev,
                                                [s.id]: e.target.value,
                                              }))
                                            }
                                            placeholder="Deliberation comment..."
                                            className="w-full px-2 py-0.5 text-[11px] border border-stone-200 rounded bg-white"
                                          />
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleSaveDeliberationVerdict(
                                                s.id,
                                                savedVerdict ? savedVerdict.decision : camisEval.decision,
                                                draftComment
                                              )
                                            }
                                            className="px-2 py-0.5 text-[11px] font-medium text-[#14532D] border border-[#14532D]/30 rounded hover:bg-[#14532D]/10 cursor-pointer shrink-0"
                                          >
                                            Save
                                          </button>
                                        </div>
                                      </div>
                                    </td>
                                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                                      {isEditingRow ? (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => handleSaveStudentDiscOverride(s.id)}
                                            className="text-xs font-medium text-white bg-[#14532D] px-2.5 py-1 rounded cursor-pointer"
                                          >
                                            Save
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setEditingStudentDiscId(null)}
                                            className="text-xs font-medium text-stone-600 border border-stone-300 px-2 py-1 rounded cursor-pointer"
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingStudentDiscId(s.id);
                                              setEditingStudentDiscPoints(
                                                String(summary.teacherDeduction)
                                              );
                                              setEditingStudentDiscReason(
                                                summary.teacherReason || ''
                                              );
                                            }}
                                            className="text-xs font-medium text-stone-700 hover:underline cursor-pointer"
                                          >
                                            Adjust
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setReportCardTerm(delibTerm);
                                              setReportCardStudent(s);
                                            }}
                                            className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                                          >
                                            View Report
                                          </button>
                                        </>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* FEES TAB */}
              {activeTab === 'fees' && (
                <div className="space-y-6">
                  {/* Homepage Term Tuition Overview Management */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <form
                      onSubmit={handleSaveTuitionItem}
                      className="lg:col-span-5 bg-white border border-stone-200 rounded-lg p-6 space-y-4 self-start"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                          {editingTuitionId
                            ? 'Edit Homepage Tuition Item'
                            : 'Add to Term Tuition Overview'}
                        </h2>
                        {editingTuitionId && (
                          <button
                            type="button"
                            onClick={resetTuitionForm}
                            className="text-xs text-stone-600 hover:underline cursor-pointer"
                          >
                            Cancel Edit
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-stone-500">
                        Manage the fee schedule displayed publicly in the Term Tuition Overview
                        box on the GS Karuganda homepage.
                      </p>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Division / Class Level Label *
                        </label>
                        <input
                          type="text"
                          required
                          value={tuitionLabel}
                          onChange={(e) => setTuitionLabel(e.target.value)}
                          placeholder="e.g. Nursery (N1 – N3) or Boarding Fee"
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Amount (RWF) *
                          </label>
                          <input
                            type="number"
                            required
                            min={0}
                            value={tuitionAmount}
                            onChange={(e) => setTuitionAmount(e.target.value)}
                            placeholder="e.g. 45000"
                            className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Period Label
                          </label>
                          <input
                            type="text"
                            value={tuitionPeriod}
                            onChange={(e) => setTuitionPeriod(e.target.value)}
                            placeholder="/ term"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Optional Note
                        </label>
                        <input
                          type="text"
                          value={tuitionNote}
                          onChange={(e) => setTuitionNote(e.target.value)}
                          placeholder="e.g. Includes textbook & exam materials"
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={tuitionSaving}
                        className="w-full py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                      >
                        {tuitionSaving
                          ? 'Saving...'
                          : editingTuitionId
                            ? 'Update Tuition Item'
                            : 'Add Tuition Overview Item'}
                      </button>
                    </form>

                    <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
                        <div>
                          <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                            Homepage Term Tuition Overview ({tuitionItems.length})
                          </h3>
                          <p className="text-xs text-stone-500">
                            Visible to prospective parents in the Admissions section.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={onBackToSite}
                          className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer whitespace-nowrap"
                        >
                          Preview on Homepage
                        </button>
                      </div>
                      {tuitionItems.length === 0 ? (
                        <div className="p-8 text-center text-sm text-stone-500">
                          No tuition overview entries yet. Add one using the form on the left.
                        </div>
                      ) : (
                        <div className="divide-y divide-stone-200">
                          {tuitionItems.map((item) => (
                            <div
                              key={item.id}
                              className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div>
                                <p className="text-sm font-medium text-[#1C1917]">{item.label}</p>
                                {item.note && (
                                  <p className="text-xs text-stone-500 mt-0.5">{item.note}</p>
                                )}
                              </div>
                              <div className="flex items-center gap-4 shrink-0">
                                <span className="font-mono text-sm font-semibold text-[#14532D] tabular-nums">
                                  {formatRwf(item.amountRwf)} {item.periodLabel}
                                </span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => startEditTuitionItem(item)}
                                    aria-label={`Edit ${item.label}`}
                                    className="p-1.5 text-stone-600 hover:text-stone-900 rounded hover:bg-stone-100 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteTuitionItem(item.id)}
                                    aria-label={`Remove ${item.label}`}
                                    className="p-1.5 text-red-600 hover:text-red-800 rounded hover:bg-red-50 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                      <h2 className="font-serif text-lg font-semibold">Student Fee Ledger (Term II)</h2>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={feeSearch}
                          onChange={(e) => setFeeSearch(e.target.value)}
                          placeholder="Search learner, Reg. No, class..."
                          className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                        />
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                          <tr>
                            <th className="py-3 px-6 text-left font-medium">Reg. No</th>
                            <th className="py-3 px-6 text-left font-medium">Learner</th>
                            <th className="py-3 px-6 text-left font-medium">Class</th>
                            <th className="py-3 px-6 text-right font-medium">Total Fee</th>
                            <th className="py-3 px-6 text-right font-medium">Paid</th>
                            <th className="py-3 px-6 text-right font-medium">Balance</th>
                            <th className="py-3 px-6 text-right font-medium">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {students
                            .filter((s) => {
                              const q = feeSearch.trim().toLowerCase();
                              if (!q) return true;
                              return (
                                `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                                s.regNo.toLowerCase().includes(q) ||
                                s.className.toLowerCase().includes(q)
                              );
                            })
                            .map((s) => {
                            const balance = Math.max(0, s.termFeeTotal - s.termFeePaid);
                            return (
                              <tr key={s.id} className="hover:bg-stone-50">
                                <td className="py-3 px-6 font-mono text-xs text-stone-600">
                                  {s.regNo}
                                </td>
                                <td className="py-3 px-6 font-medium">
                                  {s.firstName} {s.lastName}
                                </td>
                                <td className="py-3 px-6 text-stone-600">{s.className}</td>
                                <td className="py-3 px-6 text-right font-mono tabular-nums">
                                  {formatRwf(s.termFeeTotal)}
                                </td>
                                <td className="py-3 px-6 text-right font-mono tabular-nums text-[#14532D]">
                                  {formatRwf(s.termFeePaid)}
                                </td>
                                <td
                                  className={`py-3 px-6 text-right font-mono tabular-nums font-semibold ${
                                    balance === 0 ? 'text-[#14532D]' : 'text-amber-700'
                                  }`}
                                >
                                  {formatRwf(balance)}
                                </td>
                                <td className="py-3 px-6 text-right">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setFeeStudent(s);
                                      setFeeAmount(balance > 0 ? String(balance) : '');
                                    }}
                                    className="px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                                  >
                                    Record Payment
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200">
                      <h3 className="font-serif text-base font-semibold">Recent Receipts</h3>
                    </div>
                    <div className="divide-y divide-stone-200">
                      {payments.slice(0, 8).map((p) => {
                        const stu = students.find((s) => s.id === p.studentId);
                        return (
                          <div
                            key={p.id}
                            className="px-6 py-3 flex items-center justify-between text-xs sm:text-sm"
                          >
                            <div>
                              <span className="font-medium">
                                {stu ? `${stu.firstName} ${stu.lastName}` : p.studentId}
                              </span>
                              <span className="text-stone-500 ml-2">
                                · {p.method} · {p.reference}
                              </span>
                            </div>
                            <span className="font-mono font-semibold text-[#14532D] tabular-nums">
                              {formatRwf(p.amount)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* ADMISSIONS QUEUE TAB */}
              {activeTab === 'admissions' && (() => {
                const filteredAdmissions = admissions.filter((a) => {
                  const q = admSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    `${a.studentFirstName} ${a.studentLastName}`.toLowerCase().includes(q) ||
                    a.trackingCode.toLowerCase().includes(q) ||
                    a.parentName.toLowerCase().includes(q) ||
                    a.applyingClass.toLowerCase().includes(q)
                  );
                });
                return (
                <div className="space-y-4">
                  <div className="bg-white border border-stone-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                      Admissions Applications ({admissions.length})
                    </h2>
                    <div className="relative min-w-[240px]">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={admSearch}
                        onChange={(e) => setAdmSearch(e.target.value)}
                        placeholder="Search applicant, tracking code, parent..."
                        className="w-full pl-8 pr-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                      />
                    </div>
                  </div>
                  {filteredAdmissions.length === 0 ? (
                    <div className="bg-white border border-stone-200 rounded-lg p-10 text-center text-sm text-stone-500">
                      {admissions.length === 0
                        ? 'No admission applications submitted yet.'
                        : 'No admission applications match your search.'}
                    </div>
                  ) : (
                    filteredAdmissions.map((a) => (
                      <article
                        key={a.id}
                        className="bg-white border border-stone-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500">
                            <span className="font-mono font-semibold text-stone-800">
                              {a.trackingCode}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>Class: {a.applyingClass}</span>
                            <span aria-hidden="true">·</span>
                            <span>Submitted {formatDateShort(a.submittedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`font-semibold ${
                                a.status === 'Approved'
                                  ? 'text-[#14532D]'
                                  : a.status === 'Pending'
                                    ? 'text-amber-700'
                                    : 'text-stone-600'
                              }`}
                            >
                              {a.status}
                            </span>
                          </div>
                          <h3 className="font-serif text-xl font-semibold text-[#1C1917]">
                            {a.studentFirstName} {a.studentLastName}
                          </h3>
                          <p className="text-xs text-stone-600">
                            Parent: {a.parentName} ({a.parentPhone}) · Previous School:{' '}
                            {a.previousSchool}
                          </p>
                          {a.notes && <p className="text-xs text-stone-600 italic">{a.notes}</p>}
                          {a.enrolledStudentRegNo && (
                            <p className="text-xs font-mono text-[#14532D] font-semibold">
                              Enrolled as {a.enrolledStudentRegNo}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!a.enrolledStudentRegNo && (
                            <button
                              type="button"
                              onClick={() => handleUpdateAdmission(a.id, 'Approved', true)}
                              className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                            >
                              Approve &amp; Enroll
                            </button>
                          )}
                          {a.status !== 'Waitlisted' && !a.enrolledStudentRegNo && (
                            <button
                              type="button"
                              onClick={() => handleUpdateAdmission(a.id, 'Waitlisted', false)}
                              className="px-3.5 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                            >
                              Waitlist
                            </button>
                          )}
                          {a.status !== 'Declined' && !a.enrolledStudentRegNo && (
                            <button
                              type="button"
                              onClick={() => handleUpdateAdmission(a.id, 'Declined', false)}
                              className="px-3.5 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                            >
                              Decline
                            </button>
                          )}
                        </div>
                      </article>
                    ))
                  )}
                </div>
                );
              })()}

              {/* ANNOUNCEMENTS TAB */}
              {activeTab === 'announcements' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-5 bg-white border border-stone-200 rounded-lg p-6 space-y-4 self-start">
                    <div className="flex items-center justify-between gap-2">
                      <h2 className="font-serif text-lg font-semibold">
                        {editingAnnId ? 'Edit Announcement' : 'Add School Announcement'}
                      </h2>
                      {editingAnnId && (
                        <button
                          type="button"
                          onClick={resetAnnouncementForm}
                          className="text-xs text-stone-600 hover:underline cursor-pointer"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-stone-500">
                      Publish official school notices directly to the homepage Campus Bulletin and
                      Parent Portal.
                    </p>
                    <form onSubmit={handleSaveAnnouncement} className="space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Title *
                        </label>
                        <input
                          type="text"
                          required
                          value={annTitle}
                          onChange={(e) => setAnnTitle(e.target.value)}
                          placeholder="e.g. Term III Opening Assembly"
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Category
                        </label>
                        <select
                          value={annCategory}
                          onChange={(e) =>
                            setAnnCategory(
                              e.target.value as 'Academics' | 'Admissions' | 'Calendar' | 'Community'
                            )
                          }
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                        >
                          <option value="Academics">Academics</option>
                          <option value="Admissions">Admissions</option>
                          <option value="Calendar">Calendar</option>
                          <option value="Community">Community</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Short Summary *
                        </label>
                        <input
                          type="text"
                          required
                          value={annSummary}
                          onChange={(e) => setAnnSummary(e.target.value)}
                          placeholder="One-sentence overview shown on homepage"
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Full Notice Details *
                        </label>
                        <textarea
                          rows={4}
                          required
                          value={annBody}
                          onChange={(e) => setAnnBody(e.target.value)}
                          placeholder="Full message for parents and students..."
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={annPublished}
                          onChange={(e) => setAnnPublished(e.target.checked)}
                          className="rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                        />
                        <span>Publish immediately on public homepage &amp; Parent Portal</span>
                      </label>
                      <button
                        type="submit"
                        disabled={annSaving}
                        className="w-full py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                      >
                        {annSaving
                          ? 'Saving...'
                          : editingAnnId
                            ? 'Save Announcement Changes'
                            : annPublished
                              ? 'Publish Announcement'
                              : 'Save as Draft'}
                      </button>
                    </form>
                  </div>

                  <div className="lg:col-span-7 space-y-4">
                    <div className="bg-white border border-stone-200 rounded-lg px-5 py-4 flex items-center justify-between gap-3">
                      <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                        School Announcements ({announcements.length})
                      </h3>
                      <button
                        type="button"
                        onClick={onBackToSite}
                        className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                      >
                        Preview on Homepage
                      </button>
                    </div>

                    {announcements.length === 0 ? (
                      <div className="bg-white border border-stone-200 rounded-lg p-10 text-center space-y-2">
                        <p className="text-sm font-medium text-[#1C1917]">
                          No announcements have been added yet.
                        </p>
                        <p className="text-xs text-stone-500">
                          Use the form on the left to add and publish your first official notice.
                        </p>
                      </div>
                    ) : (
                      announcements.map((item) => (
                        <article
                          key={item.id}
                          className="bg-white border border-stone-200 rounded-lg p-5 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs text-stone-500">
                              {item.category} · {formatDateShort(item.publishedAt)} ·{' '}
                              <strong className={item.published ? 'text-[#14532D]' : 'text-stone-500'}>
                                {item.published ? 'Published' : 'Hidden'}
                              </strong>
                            </span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => startEditAnnouncement(item)}
                                className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleToggleAnnouncement(item)}
                                className="text-xs font-medium text-stone-700 hover:underline cursor-pointer"
                              >
                                {item.published ? 'Unpublish' : 'Publish'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteAnnouncement(item.id)}
                                className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                          <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                            {item.title}
                          </h3>
                          <p className="text-sm text-stone-600">{item.summary}</p>
                        </article>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* SITE PHOTOS & GALLERY TAB */}
              {activeTab === 'media' && (
                <div className="space-y-6">
                  {/* Visitor Gallery Access Control & Auto-Go-To-Homepage Bar */}
                  <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                            Public Homepage &amp; Portal Media Publishing
                          </h2>
                          <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-[#14532D]/10 text-[#14532D]">
                            Live for All Users
                          </span>
                        </div>
                        <p className="text-xs text-stone-600">
                          Every photograph you upload or edit here is published immediately for all
                          public visitors, parents, teachers, and administrators across the website
                          and portals.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={onBackToSite}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          View Public Homepage
                        </button>
                      </div>
                    </div>

                    <div className="pt-3 border-t border-stone-200 flex items-center justify-between gap-4 flex-wrap">
                      <label className="inline-flex items-center gap-2 text-xs text-stone-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={goHomeAfterImage}
                          onChange={(e) => setGoHomeAfterImage(e.target.checked)}
                          className="rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                        />
                        <span>
                          After adding a new gallery photo, automatically go to Homepage
                        </span>
                      </label>
                      <span className="text-[11px] text-stone-500">
                        Homepage slot uploads &amp; edits save automatically in full original quality.
                      </span>
                    </div>
                  </div>

                  {/* Homepage Featured Photographs & External Archive Link */}
                  <form
                    onSubmit={handleSaveHomeMedia}
                    className="bg-white border border-stone-200 rounded-lg p-6 space-y-6"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 pb-4">
                      <div>
                        <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                          Homepage Photographs &amp; More Photos Link
                        </h2>
                        <p className="text-xs text-stone-500 mt-1">
                          Upload or change any slot below to publish immediately for everyone, then click Save Links if you edit the external URL or button label.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                        {mediaDirty && (
                          <button
                            type="button"
                            disabled={mediaSaving}
                            onClick={handleDiscardHomeMediaDraft}
                            className="px-3.5 py-2.5 text-xs font-medium text-stone-600 border border-stone-300 hover:bg-stone-50 rounded-md cursor-pointer whitespace-nowrap"
                          >
                            Discard Link Draft
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={mediaSaving}
                          onClick={() => void saveHomeMediaRequest(false)}
                          className="px-4 py-2.5 text-xs font-medium text-[#14532D] border border-[#14532D]/40 bg-[#14532D]/5 hover:bg-[#14532D]/10 disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                        >
                          {mediaSaving ? 'Saving...' : 'Save Links & Settings'}
                        </button>
                        <button
                          type="button"
                          disabled={mediaSaving}
                          onClick={() => void saveHomeMediaRequest(true)}
                          className="px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer whitespace-nowrap"
                        >
                          {mediaSaving ? 'Saving...' : 'Save & Go to Homepage'}
                        </button>
                      </div>
                    </div>

                    {savingMediaSlot && (
                      <div className="px-4 py-2.5 text-xs text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/20 rounded-md">
                        Publishing uploaded photo to Homepage and all portals...
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2 md:col-span-2 bg-[#FAF9F6] border border-stone-200 rounded-lg p-4">
                        <PhotoUploadField
                          label="0. Official School Crest / Logo"
                          value={mediaLogo}
                          disabled={mediaSaving}
                          onChange={(val) => void handleStageSlotImage('logoImageUrl', val)}
                          preserveQuality
                          maxDim={400}
                          aspectPreview="square"
                          helperText="High-clarity 400px badge · Publishes immediately across header, footer, browser tab, portals & report cards"
                        />
                        <button
                          type="button"
                          disabled={mediaSaving || !mediaLogo}
                          onClick={() => handleResetMediaSlot('logoImageUrl')}
                          className="inline-flex items-center gap-1 text-xs text-stone-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove school logo
                        </button>
                      </div>

                      <div className="space-y-2">
                        <PhotoUploadField
                          label="1. Main Hero Campus Photo"
                          value={mediaHero}
                          disabled={mediaSaving}
                          onChange={(val) => void handleStageSlotImage('heroImageUrl', val)}
                          preserveQuality
                          aspectPreview="landscape"
                          helperText="Original quality · Publishes immediately at top of homepage for all users"
                        />
                        <button
                          type="button"
                          disabled={mediaSaving || !mediaHero}
                          onClick={() => handleResetMediaSlot('heroImageUrl')}
                          className="inline-flex items-center gap-1 text-xs text-stone-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove hero photo
                        </button>
                      </div>

                      <div className="space-y-2">
                        <PhotoUploadField
                          label="2. Nursery & Primary Division Photo"
                          value={mediaPrimary}
                          disabled={mediaSaving}
                          onChange={(val) => void handleStageSlotImage('primaryImageUrl', val)}
                          preserveQuality
                          aspectPreview="landscape"
                          helperText="Original quality · Publishes immediately on Early Childhood & Primary card"
                        />
                        <button
                          type="button"
                          disabled={mediaSaving || !mediaPrimary}
                          onClick={() => handleResetMediaSlot('primaryImageUrl')}
                          className="inline-flex items-center gap-1 text-xs text-stone-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove Nursery &amp; Primary photo
                        </button>
                      </div>

                      <div className="space-y-2">
                        <PhotoUploadField
                          label="3. Humanity & Politics (Stream 2) Photo"
                          value={mediaHumanities}
                          disabled={mediaSaving}
                          onChange={(val) => void handleStageSlotImage('humanitiesImageUrl', val)}
                          preserveQuality
                          aspectPreview="landscape"
                          helperText="Original quality · Publishes immediately on Combination card"
                        />
                        <button
                          type="button"
                          disabled={mediaSaving || !mediaHumanities}
                          onClick={() => handleResetMediaSlot('humanitiesImageUrl')}
                          className="inline-flex items-center gap-1 text-xs text-stone-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove Humanity &amp; Politics photo
                        </button>
                      </div>

                      <div className="space-y-2">
                        <PhotoUploadField
                          label="4. Library & Study Hall Photo"
                          value={mediaLibrary}
                          disabled={mediaSaving}
                          onChange={(val) => void handleStageSlotImage('libraryImageUrl', val)}
                          preserveQuality
                          aspectPreview="landscape"
                          helperText="Original quality · Publishes immediately on Library card"
                        />
                        <button
                          type="button"
                          disabled={mediaSaving || !mediaLibrary}
                          onClick={() => handleResetMediaSlot('libraryImageUrl')}
                          className="inline-flex items-center gap-1 text-xs text-stone-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Remove Library photo
                        </button>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-stone-200 space-y-4">
                      <div>
                        <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                          More Photos External Link
                        </h3>
                        <p className="text-xs text-stone-500 mt-0.5">
                          Add an external URL (e.g. Google Photos, school Drive album, or gallery
                          page) shown on the homepage and campus photo gallery for all users.
                        </p>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Link Button Label
                          </label>
                          <input
                            type="text"
                            value={morePhotosLabel}
                            onChange={(e) => {
                              mediaDirtyRef.current = true;
                              mediaEditVersionRef.current += 1;
                              setMorePhotosLabel(e.target.value);
                              setMediaDirty(true);
                            }}
                            placeholder="View More Campus Photos"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            More Photos URL (https://...)
                          </label>
                          <input
                            type="url"
                            value={morePhotosUrl}
                            onChange={(e) => {
                              mediaDirtyRef.current = true;
                              mediaEditVersionRef.current += 1;
                              setMorePhotosUrl(e.target.value);
                              setMediaDirty(true);
                            }}
                            placeholder="https://photos.google.com/share/..."
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                          />
                        </div>
                      </div>
                      {morePhotosUrl && /^https?:\/\//i.test(morePhotosUrl) && (
                        <div className="text-xs text-stone-600 flex items-center gap-2">
                          <span>Active link preview:</span>
                          <a
                            href={morePhotosUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline"
                          >
                            <span>{morePhotosLabel || 'View More Campus Photos'}</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                  </form>

                  {/* Campus Photo Gallery Uploads */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <form
                      onSubmit={handleAddGalleryPhoto}
                      className="lg:col-span-5 bg-white border border-stone-200 rounded-lg p-6 space-y-4 self-start"
                    >
                      <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                        Add Photo to Campus Gallery
                      </h3>
                      <p className="text-xs text-stone-500">
                        Upload a full-quality campus or event photograph to publish on the homepage
                        and inside all user portals.
                      </p>
                      <PhotoUploadField
                        label="Gallery Photo"
                        value={newGalleryImage}
                        onChange={setNewGalleryImage}
                        required
                        preserveQuality
                        aspectPreview="landscape"
                        helperText="Original quality preserved · Visible to every user once saved"
                      />
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Photo Title *
                        </label>
                        <input
                          type="text"
                          required
                          value={newGalleryTitle}
                          onChange={(e) => setNewGalleryTitle(e.target.value)}
                          placeholder="e.g. Humanity & Politics Stream 2 Civic Debate"
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Caption (Optional)
                        </label>
                        <textarea
                          rows={2}
                          value={newGalleryCaption}
                          onChange={(e) => setNewGalleryCaption(e.target.value)}
                          placeholder="Brief description of the event or campus activity..."
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={galleryUploading}
                        className="w-full py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                      >
                        {galleryUploading
                          ? 'Publishing Photo...'
                          : goHomeAfterImage
                            ? 'Publish Photo & Go to Homepage'
                            : 'Publish Photo to Gallery'}
                      </button>
                    </form>

                    <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
                        <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                          Uploaded Campus Gallery ({galleryPhotos.length})
                        </h3>
                        <button
                          type="button"
                          onClick={onBackToSite}
                          className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                        >
                          Preview on Public Website
                        </button>
                      </div>

                      {galleryPhotos.length === 0 ? (
                        <div className="py-10 text-center text-sm text-stone-500">
                          No additional gallery photos uploaded yet. Use the form on the left to add
                          campus event photos.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          {galleryPhotos.map((photo) => (
                            <article
                              key={photo.id}
                              className="border border-stone-200 rounded-lg overflow-hidden bg-[#FAF9F6] flex flex-col"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPhoto({
                                    src: photo.imageUrl,
                                    title: photo.title,
                                    subtitle: photo.caption || formatDateShort(photo.uploadedAt),
                                  })
                                }
                                title={`View ${photo.title}`}
                                className="group aspect-[16/10] bg-[#F2F0EB] overflow-hidden relative w-full text-left cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                              >
                                <img
                                  src={photo.imageUrl}
                                  alt={photo.title}
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                                />
                                <span className="absolute inset-0 bg-black/0 group-hover:bg-black/25 transition-colors flex items-center justify-center">
                                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/95 text-xs font-medium text-[#1C1917] shadow opacity-0 group-hover:opacity-100 transition-opacity">
                                    <Eye className="w-3.5 h-3.5 text-[#14532D]" />
                                    <span>View Photo</span>
                                  </span>
                                </span>
                                <span className="absolute top-2 right-2 px-2 py-0.5 text-[10px] font-semibold rounded bg-[#14532D] text-white">
                                  Visible to All Users
                                </span>
                              </button>
                              <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                                <div>
                                  <h4 className="text-sm font-semibold text-[#1C1917]">
                                    {photo.title}
                                  </h4>
                                  {photo.caption && (
                                    <p className="text-xs text-stone-600 mt-1">{photo.caption}</p>
                                  )}
                                </div>
                                <div className="pt-2 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="text-stone-400">
                                    {photo.editedAt
                                      ? `Edited ${formatDateShort(photo.editedAt)}`
                                      : formatDateShort(photo.uploadedAt)}
                                  </span>
                                  <div className="flex items-center gap-3">
                                    <button
                                      type="button"
                                      onClick={() => openEditGalleryPhoto(photo)}
                                      className="inline-flex items-center gap-1 font-medium text-[#14532D] hover:underline cursor-pointer"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteGalleryPhoto(photo.id)}
                                      className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      Remove
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </article>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* SCHOOL CONTACTS TAB */}
              {activeTab === 'contacts' && (
                <div className="space-y-6">
                  {/* Primary Campus Contact Desk */}
                  <div className="bg-white border border-stone-200 rounded-lg p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-200">
                      <div>
                        <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                          Main School Contact Desk &amp; Hours
                        </h2>
                        <p className="text-xs text-stone-500 mt-1">
                          Update the primary campus address, office hours, phone line, and official email displayed on the public homepage.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={onBackToSite}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] hover:underline cursor-pointer shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Preview on Homepage
                      </button>
                    </div>

                    <form onSubmit={handleSaveMainContacts} className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          School / Campus Title
                        </label>
                        <input
                          type="text"
                          value={contactCampusTitle}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactCampusTitle(e.target.value);
                          }}
                          placeholder="Groupe Scolaire Karuganda"
                          className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Campus Location / Address
                        </label>
                        <input
                          type="text"
                          value={contactCampusAddress}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactCampusAddress(e.target.value);
                          }}
                          placeholder="Karuganda Sector, Rwanda"
                          className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Weekday Administration Hours
                        </label>
                        <input
                          type="text"
                          value={contactWeekdayHours}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactWeekdayHours(e.target.value);
                          }}
                          placeholder="Monday – Friday: 07:30 – 17:00"
                          className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Weekend / Registrar Desk Hours
                        </label>
                        <input
                          type="text"
                          value={contactWeekendHours}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactWeekendHours(e.target.value);
                          }}
                          placeholder="Saturday Registrar Desk: 08:30 – 12:30"
                          className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Primary School Phone
                        </label>
                        <input
                          type="text"
                          value={contactPrimaryPhone}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactPrimaryPhone(e.target.value);
                          }}
                          placeholder="+250 788 412 900"
                          className="w-full px-3 py-2 text-sm font-mono border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Primary School Email
                        </label>
                        <input
                          type="email"
                          value={contactPrimaryEmail}
                          onChange={(e) => {
                            contactsDirtyRef.current = true;
                            setContactPrimaryEmail(e.target.value);
                          }}
                          placeholder="elietuyishime01@gmail.com"
                          className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div className="md:col-span-2 pt-2">
                        <button
                          type="submit"
                          disabled={contactsSaving}
                          className="px-5 py-2.5 bg-[#14532D] hover:bg-[#0F3F22] disabled:opacity-60 text-white text-sm font-medium rounded-md cursor-pointer transition-colors"
                        >
                          {contactsSaving ? 'Saving Contacts...' : 'Save Main School Contacts'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Additional Office / Staff Contacts */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="bg-white border border-stone-200 rounded-lg p-6">
                      <div className="flex items-center justify-between gap-2 mb-4">
                        <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                          {editingContactId ? 'Edit Posted Contact' : 'Post Office / Staff Contact'}
                        </h3>
                        {editingContactId && (
                          <button
                            type="button"
                            onClick={resetDirectoryContactForm}
                            className="text-xs font-medium text-stone-600 hover:underline cursor-pointer"
                          >
                            Cancel Edit
                          </button>
                        )}
                      </div>
                      <form onSubmit={handleSaveDirectoryContact} className="space-y-3.5">
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Office / Department Title *
                          </label>
                          <input
                            type="text"
                            required
                            value={dirOfficeName}
                            onChange={(e) => setDirOfficeName(e.target.value)}
                            placeholder="e.g., Head Teacher Office, Bursar & Fees Desk"
                            className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Contact Person / Role (optional)
                          </label>
                          <input
                            type="text"
                            value={dirPerson}
                            onChange={(e) => setDirPerson(e.target.value)}
                            placeholder="e.g., Elie Tuyishime · School Administrator"
                            className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Phone Number
                          </label>
                          <input
                            type="text"
                            value={dirPhone}
                            onChange={(e) => setDirPhone(e.target.value)}
                            placeholder="+250 788 000 000"
                            className="w-full px-3 py-2 text-sm font-mono border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Email Address
                          </label>
                          <input
                            type="email"
                            value={dirEmail}
                            onChange={(e) => setDirEmail(e.target.value)}
                            placeholder="office@gskaruganda.rw"
                            className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Available Hours (optional)
                          </label>
                          <input
                            type="text"
                            value={dirHours}
                            onChange={(e) => setDirHours(e.target.value)}
                            placeholder="Mon – Fri, 08:00 – 16:30"
                            className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Campus Office / Block (optional)
                          </label>
                          <input
                            type="text"
                            value={dirLocation}
                            onChange={(e) => setDirLocation(e.target.value)}
                            placeholder="Administration Block, Room 1"
                            className="w-full px-3 py-2 text-sm border border-stone-200 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={dirSaving}
                          className="w-full py-2.5 bg-[#14532D] hover:bg-[#0F3F22] disabled:opacity-60 text-white text-sm font-medium rounded-md cursor-pointer transition-colors"
                        >
                          {dirSaving
                            ? 'Posting Contact...'
                            : editingContactId
                              ? 'Update School Contact'
                              : 'Post School Contact'}
                        </button>
                      </form>
                    </div>

                    <div className="lg:col-span-2 bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200 flex items-center justify-between">
                        <div>
                          <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                            Posted Department &amp; Staff Contacts ({additionalContacts.length})
                          </h3>
                          <p className="text-xs text-stone-500 mt-0.5">
                            Visible to parents and visitors in the Contact section of the public website.
                          </p>
                        </div>
                      </div>
                      {additionalContacts.length === 0 ? (
                        <div className="p-10 text-center text-sm text-stone-500">
                          No additional department or staff contacts posted yet. Use the form on the left to post contacts such as Head Teacher, Admissions Registrar, Bursar Office, or Stream 2 Coordinator.
                        </div>
                      ) : (
                        <div className="divide-y divide-stone-200">
                          {additionalContacts.map((entry) => (
                            <div
                              key={entry.id}
                              className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4"
                            >
                              <div className="space-y-1">
                                <div className="text-sm font-semibold text-[#1C1917]">
                                  {entry.officeName}
                                </div>
                                {entry.contactPerson && (
                                  <div className="text-xs font-medium text-[#14532D]">
                                    {entry.contactPerson}
                                  </div>
                                )}
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-stone-600 pt-1">
                                  {entry.phone && (
                                    <span className="font-mono">{entry.phone}</span>
                                  )}
                                  {entry.email && <span>{entry.email}</span>}
                                  {entry.hours && (
                                    <span className="text-stone-500">Hours: {entry.hours}</span>
                                  )}
                                  {entry.location && (
                                    <span className="text-stone-500">Office: {entry.location}</span>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => startEditDirectoryContact(entry)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-stone-700 hover:text-[#14532D] cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDirectoryContact(entry.id)}
                                  className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Remove
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* VISITOR CHAT INBOX TAB */}
              {activeTab === 'chat' && (() => {
                const filteredThreads = chatThreads.filter((thread) => {
                  if (chatFilter !== 'all' && thread.status !== chatFilter) return false;
                  const q = chatSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    thread.visitorName.toLowerCase().includes(q) ||
                    (thread.visitorContact || '').toLowerCase().includes(q) ||
                    thread.messages.some((m) => m.text.toLowerCase().includes(q))
                  );
                });
                const selectedThread =
                  chatThreads.find((t) => t.id === selectedChatId) || filteredThreads[0] || null;

                return (
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[580px]">
                    {/* Conversation List */}
                    <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-stone-200 flex flex-col bg-[#FAF9F6]">
                      <div className="p-4 border-b border-stone-200 bg-white space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h2 className="font-serif text-base font-semibold text-[#1C1917]">
                              Visitor Messages ({chatThreads.length})
                            </h2>
                            <p className="text-[11px] text-stone-500">
                              Real-time chat with public website visitors
                            </p>
                          </div>
                          {totalChatUnread > 0 && (
                            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-amber-100 text-amber-900 border border-amber-200 rounded">
                              {totalChatUnread} new
                            </span>
                          )}
                        </div>

                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={chatSearch}
                            onChange={(e) => setChatSearch(e.target.value)}
                            placeholder="Search visitor name or message..."
                            className="w-full pl-8 pr-3 py-2 text-xs border border-stone-200 rounded-md bg-[#FAF9F6] focus:outline-none focus:border-[#14532D]"
                          />
                        </div>

                        <div className="flex items-center gap-1 bg-[#F2F0EB] p-1 rounded-md text-[11px] font-medium">
                          {(['all', 'open', 'resolved'] as const).map((statusOpt) => (
                            <button
                              key={statusOpt}
                              type="button"
                              onClick={() => setChatFilter(statusOpt)}
                              className={`flex-1 py-1.5 rounded capitalize cursor-pointer transition-colors ${
                                chatFilter === statusOpt
                                  ? 'bg-white text-[#14532D] shadow-xs'
                                  : 'text-stone-600 hover:text-stone-900'
                              }`}
                            >
                              {statusOpt}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex-1 overflow-y-auto divide-y divide-stone-200 max-h-[320px] lg:max-h-[480px]">
                        {filteredThreads.length === 0 ? (
                          <div className="p-8 text-center text-xs text-stone-500">
                            No visitor conversations match your filter yet. When visitors send a
                            message from the public website, their thread appears here live.
                          </div>
                        ) : (
                          filteredThreads.map((thread) => {
                            const lastMsg = thread.messages[thread.messages.length - 1];
                            const isSelected = selectedThread?.id === thread.id;
                            return (
                              <button
                                key={thread.id}
                                type="button"
                                onClick={() => setSelectedChatId(thread.id)}
                                className={`w-full text-left p-4 transition-colors cursor-pointer space-y-1.5 ${
                                  isSelected
                                    ? 'bg-white border-l-4 border-l-[#14532D]'
                                    : 'hover:bg-white/70'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[#1C1917] truncate">
                                    {thread.visitorName}
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {thread.unreadByAdmin > 0 && (
                                      <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold bg-[#14532D] text-white rounded">
                                        {thread.unreadByAdmin}
                                      </span>
                                    )}
                                    <span
                                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                                        thread.status === 'resolved'
                                          ? 'bg-stone-100 text-stone-600 border-stone-200'
                                          : 'bg-emerald-50 text-[#14532D] border-emerald-200'
                                      }`}
                                    >
                                      {thread.status === 'resolved' ? 'Resolved' : 'Open'}
                                    </span>
                                  </div>
                                </div>
                                {thread.visitorContact && (
                                  <p className="text-[11px] font-mono text-stone-500 truncate">
                                    {thread.visitorContact}
                                  </p>
                                )}
                                {lastMsg && (
                                  <p className="text-xs text-stone-600 line-clamp-2">
                                    <span className="font-medium text-stone-700">
                                      {lastMsg.senderRole === 'admin' ? 'You: ' : ''}
                                    </span>
                                    {lastMsg.text}
                                  </p>
                                )}
                                <p className="text-[10px] text-stone-400">
                                  {formatDateShort(thread.updatedAt)} ·{' '}
                                  {new Date(thread.updatedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </p>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>

                    {/* Active Conversation Panel */}
                    <div className="lg:col-span-8 flex flex-col bg-white">
                      {!selectedThread ? (
                        <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-2 text-stone-500">
                          <MessageSquare className="w-8 h-8 text-stone-300" />
                          <p className="font-serif text-base font-medium text-[#1C1917]">
                            Select a visitor conversation
                          </p>
                          <p className="text-xs max-w-sm">
                            Choose a visitor thread on the left to read messages and send instant
                            administrative replies.
                          </p>
                        </div>
                      ) : (
                        <>
                          <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3 bg-white">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                                  {selectedThread.visitorName}
                                </h3>
                                {(selectedThread.visitorPhone || selectedThread.visitorContact) && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-medium text-[#14532D] bg-emerald-50 border border-emerald-200 rounded">
                                    <Phone className="w-3 h-3" />
                                    {selectedThread.visitorPhone || selectedThread.visitorContact}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-stone-500 mt-0.5">
                                {selectedThread.visitorPhone || selectedThread.visitorContact
                                  ? `Replies auto-send to ${selectedThread.visitorPhone || selectedThread.visitorContact}`
                                  : 'Website Visitor'}{' '}
                                · {selectedThread.messages.length} message
                                {selectedThread.messages.length === 1 ? '' : 's'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void handleToggleChatStatus(selectedThread)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/10 rounded-md cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>
                                  {selectedThread.status === 'resolved'
                                    ? 'Reopen Thread'
                                    : 'Mark Resolved'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteChatThread(selectedThread.id)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-md cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </div>

                          <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-[#FAF9F6] max-h-[420px]">
                            {selectedThread.messages.map((msg) => {
                              const isAdmin = msg.senderRole === 'admin';
                              const timeLabel = new Date(msg.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              });
                              const isEditingThis = editingChatMsgId === msg.id;
                              const isMenuOpen = openChatMenuMsgId === msg.id;
                              return (
                                <div
                                  key={msg.id}
                                  className={`flex flex-col ${isAdmin ? 'items-end' : 'items-start'}`}
                                >
                                  <span className="text-[11px] font-medium text-stone-500 mb-1 px-1">
                                    {msg.senderName} · {timeLabel}
                                    {msg.editedAt ? ' (edited)' : ''}
                                  </span>
                                  <div className={`flex items-start gap-1.5 max-w-[85%] ${isAdmin ? 'flex-row-reverse' : 'flex-row'}`}>
                                    <div
                                      className={`px-4 py-2.5 rounded-lg text-sm leading-relaxed whitespace-pre-wrap break-words ${
                                        isAdmin
                                          ? 'bg-[#14532D] text-white'
                                          : 'bg-white border border-stone-200 text-[#1C1917]'
                                      }`}
                                    >
                                      {msg.forwardedFrom && (
                                        <span
                                          className={`flex items-center gap-1 text-[10px] italic mb-1 ${
                                            isAdmin ? 'text-emerald-200' : 'text-stone-500'
                                          }`}
                                        >
                                          <CornerUpRight className="w-3 h-3" />
                                          Forwarded from {msg.forwardedFrom}
                                        </span>
                                      )}
                                      {isEditingThis ? (
                                        <div className="space-y-2 min-w-[220px]">
                                          <textarea
                                            rows={2}
                                            value={editingChatText}
                                            onChange={(e) => setEditingChatText(e.target.value)}
                                            className="w-full px-2.5 py-1.5 text-xs text-[#1C1917] bg-white border border-stone-300 rounded resize-none focus:outline-none"
                                          />
                                          <div className="flex justify-end gap-1.5">
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setEditingChatMsgId(null);
                                                setEditingChatText('');
                                              }}
                                              className="px-2.5 py-1 text-[11px] text-stone-700 bg-white border border-stone-300 rounded cursor-pointer"
                                            >
                                              Cancel
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void handleSaveEditAdminChatMessage(
                                                  selectedThread.id,
                                                  msg.id
                                                )
                                              }
                                              className="px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded cursor-pointer"
                                            >
                                              Save
                                            </button>
                                          </div>
                                        </div>
                                      ) : (
                                        msg.text
                                      )}
                                    </div>

                                    {!isEditingThis && (
                                      <div className="relative">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setOpenChatMenuMsgId((prev) =>
                                              prev === msg.id ? null : msg.id
                                            )
                                          }
                                          aria-label="Message actions"
                                          className="p-1 text-stone-400 hover:text-stone-700 hover:bg-stone-200/70 rounded cursor-pointer"
                                        >
                                          <MoreVertical className="w-4 h-4" />
                                        </button>
                                        {isMenuOpen && (
                                          <div
                                            className={`absolute top-7 ${
                                              isAdmin ? 'right-0' : 'left-0'
                                            } z-30 w-36 bg-white border border-stone-200 rounded-md shadow-lg py-1 text-xs text-[#1C1917]`}
                                          >
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setOpenChatMenuMsgId(null);
                                                setEditingChatMsgId(msg.id);
                                                setEditingChatText(msg.text);
                                              }}
                                              className="w-full px-3 py-1.5 text-left hover:bg-stone-100 flex items-center gap-2 cursor-pointer"
                                            >
                                              <Pencil className="w-3.5 h-3.5 text-stone-500" />
                                              Edit
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => openForwardChatModal(msg)}
                                              className="w-full px-3 py-1.5 text-left hover:bg-stone-100 flex items-center gap-2 cursor-pointer"
                                            >
                                              <CornerUpRight className="w-3.5 h-3.5 text-stone-500" />
                                              Forward
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void handleDeleteAdminChatMessage(
                                                  selectedThread.id,
                                                  msg.id
                                                )
                                              }
                                              className="w-full px-3 py-1.5 text-left hover:bg-red-50 text-red-700 flex items-center gap-2 cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                              Delete
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                  {isAdmin && msg.smsDelivery && (
                                    <div className="mt-1 px-1 flex flex-wrap items-center justify-end gap-2 text-[10px] text-stone-600">
                                      <span
                                        className={`inline-flex items-center gap-1 ${
                                          msg.smsDelivery.status === 'sent'
                                            ? 'text-emerald-800 font-medium'
                                            : msg.smsDelivery.status === 'failed'
                                              ? 'text-red-700 font-medium'
                                              : 'text-stone-600'
                                        }`}
                                      >
                                        <Phone className="w-3 h-3" />
                                        {msg.smsDelivery.status === 'sent'
                                          ? `SMS sent to ${msg.smsDelivery.phone}`
                                          : msg.smsDelivery.status === 'failed'
                                            ? `SMS failed for ${msg.smsDelivery.phone}`
                                            : `Routed to ${msg.smsDelivery.phone}`}
                                      </span>
                                      {msg.smsDelivery.status !== 'sent' && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              void handleResendVisitorSms(selectedThread.id, msg.id)
                                            }
                                            className="underline hover:text-[#14532D] cursor-pointer"
                                          >
                                            Retry SMS
                                          </button>
                                          <a
                                            href={`sms:${encodeURIComponent(msg.smsDelivery.phone)}?body=${encodeURIComponent(
                                              `GS Karuganda: ${msg.text}`
                                            )}`}
                                            className="underline hover:text-[#14532D]"
                                          >
                                            Open SMS App
                                          </a>
                                          <a
                                            href={`https://wa.me/${msg.smsDelivery.phone.replace(/\D/g, '')}?text=${encodeURIComponent(
                                              `GS Karuganda: ${msg.text}`
                                            )}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="underline hover:text-[#14532D]"
                                          >
                                            WhatsApp
                                          </a>
                                        </>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                            <div ref={chatEndRef} />
                          </div>

                          <form
                            onSubmit={(e) => void handleSendAdminChatReply(e)}
                            className="p-4 border-t border-stone-200 bg-white space-y-2"
                          >
                            {(selectedThread.visitorPhone || selectedThread.visitorContact) && (
                              <p className="text-[11px] text-emerald-800 flex items-center gap-1.5">
                                <Phone className="w-3 h-3 shrink-0" />
                                <span>
                                  Your reply will appear in live chat and be sent to{' '}
                                  <strong className="font-mono">
                                    {selectedThread.visitorPhone || selectedThread.visitorContact}
                                  </strong>
                                  .
                                </span>
                              </p>
                            )}
                            <div className="flex items-end gap-3">
                              <textarea
                                rows={2}
                                value={chatReplyDraft}
                                onChange={(e) => setChatReplyDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) {
                                    e.preventDefault();
                                    void handleSendAdminChatReply();
                                  }
                                }}
                                placeholder={`Reply directly to ${selectedThread.visitorName}...`}
                                className="flex-1 resize-none px-3.5 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                              />
                              <button
                                type="submit"
                                disabled={chatSending || !chatReplyDraft.trim()}
                                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded-md cursor-pointer shrink-0"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>{chatSending ? 'Sending...' : 'Send Reply'}</span>
                              </button>
                            </div>
                          </form>
                        </>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* AUTHENTICATED FRIENDS & DIRECT CHAT TAB */}
              {activeTab === 'friends-chat' && (
                <FriendsChatPanel
                  currentUser={user}
                  refreshTick={refreshTick}
                  onBadgeChange={setSocialBadgeCount}
                />
              )}

              {/* TEACHERS APPROVAL, DIRECTORY & RESTORE ARCHIVE TAB */}
              {activeTab === 'teachers' && (() => {
                const q = teacherSearch.trim().toLowerCase();
                const filteredTeachers = teachers.filter(
                  (t) =>
                    !q ||
                    t.fullName.toLowerCase().includes(q) ||
                    t.email.toLowerCase().includes(q) ||
                    (t.subjectSpecialty || '').toLowerCase().includes(q) ||
                    (t.preferredClass || '').toLowerCase().includes(q)
                );
                const filteredDeletedTeachers = deletedTeachers.filter(
                  (dt) =>
                    !q ||
                    dt.fullName.toLowerCase().includes(q) ||
                    dt.email.toLowerCase().includes(q)
                );
                return (
                <div className="space-y-6">
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                          Teacher Accounts &amp; Approval Queue ({teachers.length})
                        </h2>
                        <p className="text-xs text-stone-500 mt-0.5">
                          New teachers must be accepted here before they can access the Teacher Marks Dashboard.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={teacherSearch}
                            onChange={(e) => setTeacherSearch(e.target.value)}
                            placeholder="Search teacher, email, class..."
                            className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowDeletedTeachers((prev) => !prev)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/10 rounded-md cursor-pointer shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>
                            {showDeletedTeachers ? 'Hide Restore Archive' : 'Restore Deleted Teachers'} (
                            {deletedTeachers.length})
                          </span>
                        </button>
                      </div>
                    </div>
                    {filteredTeachers.length === 0 ? (
                      <div className="p-10 text-center text-sm text-stone-500">
                        {teachers.length === 0
                          ? 'No active teachers in the directory. Teachers can register from the public website’s Teacher Sign Up link, or you can restore removed teachers below.'
                          : 'No teachers match your search.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-stone-200">
                        {filteredTeachers.map((t) => {
                          const status = t.teacherStatus || 'Pending';
                          return (
                            <div
                              key={t.id}
                              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                            >
                              <div className="flex items-start gap-3.5">
                                {t.photoUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewPhoto({
                                        src: t.photoUrl!,
                                        title: t.fullName,
                                        subtitle: `${formatStaffRoleLabel(t.staffRole, lang)} · ${t.email}`,
                                      })
                                    }
                                    title={`View photo of ${t.fullName}`}
                                    className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                  >
                                    <img
                                      src={t.photoUrl}
                                      alt={t.fullName}
                                      referrerPolicy="no-referrer"
                                      className="w-10 h-10 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                    />
                                  </button>
                                ) : (
                                  <div className="w-10 h-10 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                    <User className="w-5 h-5" />
                                  </div>
                                )}
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <span className="text-sm font-semibold text-[#1C1917]">
                                      {t.fullName}
                                    </span>
                                    <span className="px-2 py-0.5 text-[11px] font-medium bg-[#F2F0EB] text-stone-700 border border-stone-200 rounded">
                                      {formatStaffRoleLabel(t.staffRole, lang)}
                                    </span>
                                    <span
                                      className={`text-xs font-semibold ${
                                        status === 'Approved'
                                          ? 'text-[#14532D]'
                                          : status === 'Pending'
                                            ? 'text-amber-700'
                                            : 'text-red-700'
                                      }`}
                                    >
                                      {status}
                                    </span>
                                  </div>
                                  <div className="text-xs text-stone-600 flex flex-wrap gap-x-4 gap-y-1">
                                    <span>{t.email}</span>
                                    <span className="font-mono">{t.phone}</span>
                                    {t.subjectSpecialty && (
                                      <span>Specialty: {t.subjectSpecialty}</span>
                                    )}
                                    {t.preferredClass && (
                                      <span>Preferred Class: {t.preferredClass}</span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-stone-400">
                                    Registered {formatDateShort(t.createdAt)}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {status !== 'Approved' && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateTeacherStatus(t.id, 'Approved')}
                                    className="px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                                  >
                                    Accept Teacher
                                  </button>
                                )}
                                {status !== 'Declined' && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateTeacherStatus(t.id, 'Declined')}
                                    className="px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                                  >
                                    {status === 'Approved' ? 'Revoke Access' : 'Decline'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteTeacher(t.id)}
                                  className="px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Restore Deleted Teachers Archive Section */}
                  {showDeletedTeachers && (
                    <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                      <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                            Deleted Teachers Archive &amp; Restore ({deletedTeachers.length})
                          </h3>
                          <p className="text-xs text-stone-500 mt-0.5">
                            Deleted teachers are stored safely here. Restore an account to bring them
                            back with their previous profile and approval status.
                          </p>
                        </div>
                      </div>

                      {filteredDeletedTeachers.length === 0 ? (
                        <div className="p-8 text-center text-xs text-stone-500">
                          {deletedTeachers.length === 0
                            ? 'No deleted teachers are currently stored in the archive.'
                            : 'No deleted teachers match your search.'}
                        </div>
                      ) : (
                        <div className="divide-y divide-stone-200">
                          {filteredDeletedTeachers.map((dt) => (
                            <div
                              key={dt.id}
                              className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                            >
                              <div className="flex items-start gap-3.5">
                                {dt.photoUrl ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setPreviewPhoto({
                                        src: dt.photoUrl!,
                                        title: dt.fullName,
                                        subtitle: `${formatStaffRoleLabel(dt.staffRole, lang)} · ${dt.email}`,
                                      })
                                    }
                                    title={`View photo of ${dt.fullName}`}
                                    className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                  >
                                    <img
                                      src={dt.photoUrl}
                                      alt={dt.fullName}
                                      referrerPolicy="no-referrer"
                                      className="w-10 h-10 rounded-full object-cover border border-stone-200 opacity-85 hover:opacity-100 transition-opacity"
                                    />
                                  </button>
                                ) : (
                                  <div className="w-10 h-10 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                    <User className="w-5 h-5" />
                                  </div>
                                )}
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-semibold text-[#1C1917]">
                                      {dt.fullName}
                                    </span>
                                    <span className="px-2 py-0.5 text-[11px] font-medium bg-[#F2F0EB] text-stone-700 border border-stone-200 rounded">
                                      {formatStaffRoleLabel(dt.staffRole, lang)}
                                    </span>
                                    <span className="text-xs text-stone-500">
                                      (Previously {dt.teacherStatus || 'Pending'})
                                    </span>
                                  </div>
                                  <div className="text-xs text-stone-600 flex flex-wrap gap-x-4 gap-y-1">
                                    <span>{dt.email}</span>
                                    <span className="font-mono">{dt.phone}</span>
                                    {dt.subjectSpecialty && (
                                      <span>Specialty: {dt.subjectSpecialty}</span>
                                    )}
                                    {dt.preferredClass && (
                                      <span>Preferred Class: {dt.preferredClass}</span>
                                    )}
                                  </div>
                                  <p className="text-[11px] text-stone-400">
                                    Deleted {dt.deletedAt ? formatDateShort(dt.deletedAt) : 'recently'}
                                    {dt.deletedBy ? ` by ${dt.deletedBy}` : ''}
                                  </p>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleRestoreTeacher(dt.id)}
                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  Restore Teacher
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handlePermanentDeleteTeacher(dt.id)}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete Permanently
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                );
              })()}

              {/* PARENTS & STUDENT PORTAL ACCOUNTS DIRECTORY TAB */}
              {activeTab === 'parents' && (() => {
                const q = parentSearch.trim().toLowerCase();
                const filteredParents = parents.filter(
                  (p) =>
                    !q ||
                    p.fullName.toLowerCase().includes(q) ||
                    p.email.toLowerCase().includes(q) ||
                    p.phone.toLowerCase().includes(q) ||
                    p.linkedStudents.some(
                      (s) =>
                        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                        s.regNo.toLowerCase().includes(q)
                    )
                );
                const filteredStudentAccounts = studentAccounts.filter(
                  (sa) =>
                    !q ||
                    sa.fullName.toLowerCase().includes(q) ||
                    sa.email.toLowerCase().includes(q) ||
                    sa.phone.toLowerCase().includes(q) ||
                    sa.linkedStudents.some(
                      (s) =>
                        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
                        s.regNo.toLowerCase().includes(q)
                    )
                );
                return (
                <div className="space-y-6">
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                      <h2 className="font-serif text-lg font-semibold">
                        Registered Parent Accounts ({parents.length})
                      </h2>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={parentSearch}
                          onChange={(e) => setParentSearch(e.target.value)}
                          placeholder="Search parent, student or Reg. No..."
                          className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                        />
                      </div>
                    </div>
                    {filteredParents.length === 0 ? (
                      <div className="p-10 text-center text-sm text-stone-500">
                        {parents.length === 0
                          ? 'No parents have signed up yet. Parents can create accounts directly via the School Portal Sign Up form.'
                          : 'No parent accounts match your search.'}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                            <tr>
                              <th className="py-3 px-6 text-left font-medium">Parent Name</th>
                              <th className="py-3 px-6 text-left font-medium">Email</th>
                              <th className="py-3 px-6 text-left font-medium">Phone</th>
                              <th className="py-3 px-6 text-left font-medium">Linked Learners</th>
                              <th className="py-3 px-6 text-left font-medium">Joined</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200">
                            {filteredParents.map((p) => (
                              <tr key={p.id}>
                                <td className="py-3 px-6 font-medium">
                                  <div className="flex items-center gap-2.5">
                                    {p.photoUrl ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewPhoto({
                                            src: p.photoUrl!,
                                            title: p.fullName,
                                            subtitle: `${p.email} · ${p.phone}`,
                                          })
                                        }
                                        title={`View photo of ${p.fullName}`}
                                        className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                      >
                                        <img
                                          src={p.photoUrl}
                                          alt={p.fullName}
                                          referrerPolicy="no-referrer"
                                          className="w-8 h-8 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                        />
                                      </button>
                                    ) : (
                                      <div className="w-8 h-8 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                        <User className="w-4 h-4" />
                                      </div>
                                    )}
                                    <span>{p.fullName}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-6 text-stone-600">{p.email}</td>
                                <td className="py-3 px-6 font-mono text-xs">{p.phone}</td>
                                <td className="py-3 px-6 text-stone-700">
                                  {p.linkedStudents.length === 0
                                    ? 'None linked yet'
                                    : p.linkedStudents
                                        .map((s) => `${s.firstName} ${s.lastName} (${s.regNo})`)
                                        .join(', ')}
                                </td>
                                <td className="py-3 px-6 text-stone-500 text-xs">
                                  {formatDateShort(p.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Registered Student Portal Accounts */}
                  <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                    <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-serif text-lg font-semibold">
                          Registered Student Portal Accounts ({studentAccounts.length})
                        </h2>
                        <p className="text-xs text-stone-500 mt-0.5">
                          Learners who verified their email and linked their Registration Number to access Student Portal.
                        </p>
                      </div>
                    </div>
                    {filteredStudentAccounts.length === 0 ? (
                      <div className="p-10 text-center text-sm text-stone-500">
                        {studentAccounts.length === 0
                          ? 'No students have created a Student Portal account yet.'
                          : 'No student accounts match your search.'}
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                            <tr>
                              <th className="py-3 px-6 text-left font-medium">Student Name</th>
                              <th className="py-3 px-6 text-left font-medium">Email</th>
                              <th className="py-3 px-6 text-left font-medium">Phone</th>
                              <th className="py-3 px-6 text-left font-medium">Reg. No &amp; Class</th>
                              <th className="py-3 px-6 text-left font-medium">Joined</th>
                              <th className="py-3 px-6 text-right font-medium">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-stone-200">
                            {filteredStudentAccounts.map((sa) => (
                              <tr key={sa.id}>
                                <td className="py-3 px-6 font-medium">
                                  <div className="flex items-center gap-2.5">
                                    {sa.photoUrl ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setPreviewPhoto({
                                            src: sa.photoUrl!,
                                            title: sa.fullName,
                                            subtitle: sa.email,
                                          })
                                        }
                                        title={`View photo of ${sa.fullName}`}
                                        className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                                      >
                                        <img
                                          src={sa.photoUrl}
                                          alt={sa.fullName}
                                          referrerPolicy="no-referrer"
                                          className="w-8 h-8 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                                        />
                                      </button>
                                    ) : (
                                      <div className="w-8 h-8 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                                        <User className="w-4 h-4" />
                                      </div>
                                    )}
                                    <span>{sa.fullName}</span>
                                  </div>
                                </td>
                                <td className="py-3 px-6 text-stone-600">{sa.email}</td>
                                <td className="py-3 px-6 font-mono text-xs">{sa.phone || '—'}</td>
                                <td className="py-3 px-6 text-stone-700 font-mono text-xs">
                                  {sa.linkedStudents.length === 0
                                    ? 'Unlinked'
                                    : sa.linkedStudents
                                        .map((s) => `${s.regNo} (${s.className})`)
                                        .join(', ')}
                                </td>
                                <td className="py-3 px-6 text-stone-500 text-xs">
                                  {formatDateShort(sa.createdAt)}
                                </td>
                                <td className="py-3 px-6 text-right">
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      try {
                                        await apiFetch(`/api/admin/student-users/${sa.id}`, {
                                          method: 'DELETE',
                                        });
                                        showToast(`Removed student portal login for ${sa.fullName}.`);
                                        await loadAllAdminData({ silent: true });
                                      } catch (err) {
                                        setError(
                                          err instanceof Error
                                            ? err.message
                                            : 'Failed to remove student portal account.'
                                        );
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Remove Login
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
                );
              })()}

              {/* SYSTEM ACTIVITY LOG TAB */}
              {activeTab === 'logs' && (() => {
                const q = logSearch.trim().toLowerCase();
                const filteredLogs = activityLogs.filter(
                  (entry) =>
                    !q ||
                    entry.actorName.toLowerCase().includes(q) ||
                    entry.action.toLowerCase().includes(q) ||
                    entry.details.toLowerCase().includes(q) ||
                    entry.actorRole.toLowerCase().includes(q)
                );
                return (
                <div className="bg-white border border-stone-200 rounded-lg overflow-hidden">
                  <div className="px-6 py-4 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                        System Activity Log ({activityLogs.length})
                      </h2>
                      <p className="text-xs text-stone-500 mt-0.5">
                        Audit trail of student enrollments, mark entries, attendance &amp; conduct updates, and approvals.
                      </p>
                    </div>
                    <div className="relative min-w-[240px]">
                      <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={logSearch}
                        onChange={(e) => setLogSearch(e.target.value)}
                        placeholder="Search logs by actor, action, details..."
                        className="w-full pl-8 pr-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                      />
                    </div>
                  </div>
                  {filteredLogs.length === 0 ? (
                    <div className="p-10 text-center text-sm text-stone-500">
                      {activityLogs.length === 0
                        ? 'No system activity logs recorded yet.'
                        : 'No log entries match your search.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="bg-[#FAF9F6] border-b border-stone-200 text-xs text-stone-500">
                          <tr>
                            <th className="py-3 px-6 text-left font-medium">Timestamp</th>
                            <th className="py-3 px-6 text-left font-medium">Actor</th>
                            <th className="py-3 px-6 text-left font-medium">Action</th>
                            <th className="py-3 px-6 text-left font-medium">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {filteredLogs.map((entry) => (
                            <tr key={entry.id} className="hover:bg-[#FAF9F6]/60">
                              <td className="py-3 px-6 font-mono text-xs text-stone-500 whitespace-nowrap">
                                {formatDateShort(entry.createdAt)} ·{' '}
                                {new Date(entry.createdAt).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </td>
                              <td className="py-3 px-6 whitespace-nowrap">
                                <span className="font-medium text-[#1C1917]">{entry.actorName}</span>{' '}
                                <span className="ml-1 px-1.5 py-0.5 text-[10px] font-medium uppercase bg-[#F2F0EB] text-stone-700 border border-stone-200 rounded">
                                  {entry.actorRole}
                                </span>
                              </td>
                              <td className="py-3 px-6 font-medium text-[#14532D] whitespace-nowrap">
                                {entry.action}
                              </td>
                              <td className="py-3 px-6 text-xs text-stone-700">
                                {entry.details}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
                );
              })()}

              {/* DIRECTOR ACCOUNT & SECURITY TAB */}
              {activeTab === 'account' && (
                <div className="max-w-2xl space-y-6">
                  <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
                    <div className="pb-4 border-b border-stone-200 flex items-start justify-between gap-4">
                      <div>
                        <span className="inline-block px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider bg-[#14532D]/10 text-[#14532D] rounded mb-1.5">
                          {t('portal.directorOfSchool')}
                        </span>
                        <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                          Change Login Email &amp; Password
                        </h2>
                        <p className="text-xs text-stone-500 mt-1">
                          For security, enter your current login email and current password before setting a new email or password.
                        </p>
                      </div>
                      <KeyRound className="w-6 h-6 text-[#14532D] shrink-0" />
                    </div>

                    <div className="p-3.5 bg-[#FAF9F6] border border-stone-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-stone-600">Active Director Account:</span>
                      <span className="font-medium text-[#1C1917]">{user.email}</span>
                    </div>

                    {credError && (
                      <div
                        role="alert"
                        className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                      >
                        {credError}
                      </div>
                    )}
                    {credSuccess && (
                      <div
                        role="status"
                        className="p-3 text-xs text-[#14532D] bg-[#14532D]/10 border border-[#14532D]/25 rounded-md flex items-center gap-2"
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>{credSuccess}</span>
                      </div>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setCredError(null);
                        setCredSuccess(null);

                        const curEmail = credCurrentEmail.trim().toLowerCase();
                        const newEmail = credNewEmail.trim().toLowerCase();

                        if (!curEmail || !credCurrentPassword) {
                          setCredError('Please enter your current login email and current password.');
                          return;
                        }
                        const changingEmail = Boolean(newEmail && newEmail !== user.email.toLowerCase());
                        const changingPassword = Boolean(credNewPassword);
                        if (!changingEmail && !changingPassword) {
                          setCredError('Enter a new email address and/or a new password to save.');
                          return;
                        }
                        if (changingPassword) {
                          if (credNewPassword.length < 8) {
                            setCredError('New password must be at least 8 characters long.');
                            return;
                          }
                          if (credNewPassword !== credConfirmPassword) {
                            setCredError('New password and confirmation do not match.');
                            return;
                          }
                        }

                        setCredSaving(true);
                        try {
                          const res = await apiFetch<{
                            token: string;
                            user: UserProfile;
                            contacts?: SchoolContactsSettings;
                          }>('/api/admin/credentials', {
                            method: 'PATCH',
                            body: JSON.stringify({
                              currentEmail: curEmail,
                              currentPassword: credCurrentPassword,
                              newEmail: changingEmail ? newEmail : undefined,
                              newPassword: changingPassword ? credNewPassword : undefined,
                              syncPublicEmail: changingEmail && credSyncPublicEmail,
                            }),
                          });
                          setStoredToken(res.token);
                          onUserUpdate?.(res.user);
                          if (res.contacts) {
                            setContactPrimaryEmail(res.contacts.primaryEmail);
                            await onPublicDataChanged();
                          }
                          setCredCurrentEmail('');
                          setCredCurrentPassword('');
                          setCredNewEmail('');
                          setCredNewPassword('');
                          setCredConfirmPassword('');
                          setCredSyncPublicEmail(false);
                          setCredSuccess(
                            changingEmail && changingPassword
                              ? `Director login email updated to ${res.user.email} and password changed.`
                              : changingEmail
                                ? `Director login email updated to ${res.user.email}.`
                                : 'Director login password updated successfully.'
                          );
                          showToast('Director credentials updated.');
                        } catch (err) {
                          setCredError(
                            err instanceof Error
                              ? err.message
                              : 'Unable to update Director credentials.'
                          );
                        } finally {
                          setCredSaving(false);
                        }
                      }}
                      className="space-y-5"
                    >
                      <div className="space-y-3 pt-1">
                        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                          1. Verify Current Credentials
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-stone-700 mb-1">
                              Current Email Address *
                            </label>
                            <input
                              type="email"
                              required
                              autoComplete="email"
                              value={credCurrentEmail}
                              onChange={(e) => setCredCurrentEmail(e.target.value)}
                              placeholder="Enter your current email"
                              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-stone-700 mb-1">
                              Current Password *
                            </label>
                            <div className="relative">
                              <input
                                type={credShowCurrentPw ? 'text' : 'password'}
                                required
                                autoComplete="current-password"
                                value={credCurrentPassword}
                                onChange={(e) => setCredCurrentPassword(e.target.value)}
                                placeholder="Enter current password"
                                className="w-full pl-3 pr-9 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                              />
                              <button
                                type="button"
                                onClick={() => setCredShowCurrentPw((v) => !v)}
                                aria-label={credShowCurrentPw ? 'Hide current password' : 'Show current password'}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                              >
                                {credShowCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="space-y-3 pt-4 border-t border-stone-200">
                        <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                          2. Enter New Email and / or New Password
                        </p>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            New Login Email (optional — leave blank to keep current)
                          </label>
                          <input
                            type="email"
                            autoComplete="off"
                            value={credNewEmail}
                            onChange={(e) => setCredNewEmail(e.target.value)}
                            placeholder="new-director-email@example.com"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-medium text-stone-700 mb-1">
                              New Password (min. 8 characters, optional)
                            </label>
                            <div className="relative">
                              <input
                                type={credShowNewPw ? 'text' : 'password'}
                                minLength={8}
                                autoComplete="new-password"
                                value={credNewPassword}
                                onChange={(e) => setCredNewPassword(e.target.value)}
                                placeholder="Leave blank to keep current"
                                className="w-full pl-3 pr-9 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                              />
                              <button
                                type="button"
                                onClick={() => setCredShowNewPw((v) => !v)}
                                aria-label={credShowNewPw ? 'Hide new password' : 'Show new password'}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-400 hover:text-stone-700 cursor-pointer"
                              >
                                {credShowNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-stone-700 mb-1">
                              Confirm New Password
                            </label>
                            <input
                              type={credShowNewPw ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={credConfirmPassword}
                              onChange={(e) => setCredConfirmPassword(e.target.value)}
                              placeholder="Re-enter new password"
                              className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                            />
                          </div>
                        </div>

                        <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer pt-1">
                          <input
                            type="checkbox"
                            checked={credSyncPublicEmail}
                            onChange={(e) => setCredSyncPublicEmail(e.target.checked)}
                            className="rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                          />
                          <span>
                            Also update the public School Desk primary email on the homepage when changing email
                          </span>
                        </label>
                      </div>

                      <div className="pt-2">
                        <button
                          type="submit"
                          disabled={credSaving}
                          className="px-5 py-2.5 bg-[#14532D] hover:bg-[#0F3F22] disabled:opacity-60 text-white text-sm font-medium rounded-md cursor-pointer transition-colors"
                        >
                          {credSaving ? 'Updating Credentials...' : 'Verify & Update Credentials'}
                        </button>
                      </div>
                    </form>
                  </div>

                  <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
                    <div className="pb-4 border-b border-stone-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider rounded mb-1.5 ${
                            emailApiStatus?.configured && emailApiStatus?.canSendToAllRecipients
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {emailApiStatus?.configured
                            ? emailApiStatus.canSendToAllRecipients
                              ? `Active for All Signup Users (${emailApiStatus.provider.toUpperCase()})`
                              : 'Resend Owner-Only Test Mode (Add GMAIL_APP_PASSWORD, BREVO_API_KEY, or Verified Domain for All Users)'
                            : 'Email API Ready (Add GMAIL_APP_PASSWORD, RESEND_API_KEY, or BREVO_API_KEY in Secrets)'}
                        </span>
                        <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                          School Email API Delivery
                        </h2>
                        <p className="text-xs text-stone-500 mt-1">
                          Delivers signup verification codes, welcome emails, admissions updates, staff approvals, and tuition receipts directly to each recipient’s own inbox.
                          {emailApiStatus?.fromAddress ? ` Sender: ${emailApiStatus.fromAddress}` : ''}
                        </p>
                      </div>
                      <Mail className="w-6 h-6 text-[#14532D] shrink-0" />
                    </div>

                    {emailFeedback && (
                      <div
                        role="status"
                        className={`p-3 text-xs rounded-md border ${
                          emailFeedback.ok
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                            : 'bg-red-50 text-red-800 border-red-200'
                        }`}
                      >
                        {emailFeedback.text}
                      </div>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setEmailFeedback(null);
                        setEmailSending(true);
                        try {
                          const res = await apiFetch<{
                            sent: boolean;
                            id?: string;
                            provider?: string;
                            fromAddress?: string;
                          }>('/api/admin/email/send', {
                            method: 'POST',
                            body: JSON.stringify({
                              to: emailTo.trim(),
                              subject: emailSubject.trim(),
                              message: emailMessage.trim(),
                            }),
                          });
                          setEmailFeedback({
                            ok: true,
                            text: `Email delivered to ${emailTo.trim()} via ${res.provider?.toUpperCase() || 'Email API'}${res.id ? ` (ID: ${res.id})` : ''}.`,
                          });
                          setEmailSubject('');
                          setEmailMessage('');
                        } catch (err) {
                          setEmailFeedback({
                            ok: false,
                            text:
                              err instanceof Error ? err.message : 'Unable to send email via Email API.',
                          });
                        } finally {
                          setEmailSending(false);
                        }
                      }}
                      className="space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Recipient Email *
                          </label>
                          <input
                            type="email"
                            required
                            value={emailTo}
                            onChange={(e) => setEmailTo(e.target.value)}
                            placeholder="applicant-or-parent@gmail.com"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-stone-700 mb-1">
                            Subject *
                          </label>
                          <input
                            type="text"
                            required
                            value={emailSubject}
                            onChange={(e) => setEmailSubject(e.target.value)}
                            placeholder="GS Karuganda Official Notice"
                            className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 mb-1">
                          Email Message *
                        </label>
                        <textarea
                          rows={3}
                          required
                          value={emailMessage}
                          onChange={(e) => setEmailMessage(e.target.value)}
                          placeholder="Write an official school notice, fee reminder, or announcement..."
                          className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={emailSending}
                          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#14532D] hover:bg-[#0F3F22] disabled:opacity-60 text-white text-xs font-medium rounded-md cursor-pointer"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {emailSending ? 'Sending Email...' : 'Send Email via Email API'}
                        </button>
                      </div>
                    </form>
                  </div>

                  <div className="bg-white border border-stone-200 rounded-lg p-6">
                    <ActiveSessionsPanel onSignedOutCurrent={onLogout} />
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Add / Edit Student Modal */}
      {studentModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-lg shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold">
                {editingStudent ? `Edit ${editingStudent.regNo}` : 'Enroll New Student'}
              </h2>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStudent} className="p-6 space-y-4">
              {formModalError && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {formModalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <PhotoUploadField
                  label="Student Photo"
                  value={formStudentPhoto}
                  onChange={setFormStudentPhoto}
                  required={!editingStudent}
                  helperText="Passport / portrait photo"
                />
                <PhotoUploadField
                  label="Parent / Guardian Photo"
                  value={formGuardianPhoto}
                  onChange={setFormGuardianPhoto}
                  required={!editingStudent}
                  helperText="Guardian ID portrait"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">First Name</label>
                  <input
                    type="text"
                    required
                    value={formFirstName}
                    onChange={(e) => setFormFirstName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Last Name</label>
                  <input
                    type="text"
                    required
                    value={formLastName}
                    onChange={(e) => setFormLastName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Class</label>
                  <select
                    value={formClass}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFormClass(next);
                      const matched = schoolClasses.find((c) => c.name === next);
                      if (matched) {
                        setFormStream(matched.subClass || matched.stream);
                      } else if (next.includes('H&P')) {
                        setFormStream('Stream 2');
                      } else if (formStream === 'Stream 2') {
                        setFormStream('A');
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    {classNames.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Stream / Subclass
                  </label>
                  <select
                    value={formStream}
                    onChange={(e) => setFormStream(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    {Array.from(
                      new Set([
                        ...STREAM_OPTIONS,
                        ...schoolClasses.map((c) => c.subClass || c.stream).filter(Boolean),
                        ...(formStream ? [formStream] : []),
                      ])
                    ).map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Gender</label>
                  <select
                    value={formGender}
                    onChange={(e) => setFormGender(e.target.value as 'Female' | 'Male')}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    <option value="Female">Female</option>
                    <option value="Male">Male</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">Date of Birth</label>
                  <input
                    type="date"
                    value={formDob}
                    onChange={(e) => setFormDob(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                {editingStudent && (
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">Status</label>
                    <select
                      value={formStatus}
                      onChange={(e) =>
                        setFormStatus(e.target.value as 'Active' | 'Graduated' | 'Transferred')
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
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Guardian Name
                  </label>
                  <input
                    type="text"
                    required
                    value={formGuardianName}
                    onChange={(e) => setFormGuardianName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Guardian Phone
                  </label>
                  <input
                    type="tel"
                    required
                    value={formGuardianPhone}
                    onChange={(e) => setFormGuardianPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Address</label>
                <input
                  type="text"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Student Details / Background Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={formDetailsNote}
                  onChange={(e) => setFormDetailsNote(e.target.value)}
                  placeholder="Special talents, health notes, academic interests, or admission remarks..."
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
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
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                >
                  {editingStudent ? 'Save Changes' : 'Enroll Learner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Fee Payment Modal */}
      {feeStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold">
                Record Payment · {feeStudent.firstName} {feeStudent.lastName}
              </h2>
              <button
                type="button"
                onClick={() => setFeeStudent(null)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordPayment} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Amount (RWF)
                </label>
                <input
                  type="number"
                  required
                  min={100}
                  value={feeAmount}
                  onChange={(e) => setFeeAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Method</label>
                <select
                  value={feeMethod}
                  onChange={(e) =>
                    setFeeMethod(e.target.value as 'Mobile Money' | 'Bank Slip' | 'Cash Office')
                  }
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                >
                  <option value="Bank Slip">Bank Slip</option>
                  <option value="Mobile Money">Mobile Money</option>
                  <option value="Cash Office">Cash Office</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Receipt / Slip Reference
                </label>
                <input
                  type="text"
                  value={feeRef}
                  onChange={(e) => setFeeRef(e.target.value)}
                  placeholder="e.g. BK-2026-9910"
                  className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setFeeStudent(null)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                >
                  Save Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-sm w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-serif text-lg font-semibold">Confirm Student Removal</h3>
            <p className="text-xs text-stone-600 leading-relaxed">
              This will permanently remove the student record along with their grades and
              attendance logs from the GS Karuganda Student Management System.
            </p>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteStudent(deleteConfirmId)}
                className="px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 rounded-md cursor-pointer"
              >
                Delete Record
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Student Details & News Modal */}
      {newsModalStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={`Details and news for ${newsModalStudent.firstName} ${newsModalStudent.lastName}`}
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-4xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                {newsModalStudent.photoUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewPhoto({
                        src: newsModalStudent.photoUrl!,
                        title: `${newsModalStudent.firstName} ${newsModalStudent.lastName}`,
                        subtitle: `${newsModalStudent.regNo} · ${newsModalStudent.className} ${newsModalStudent.stream}`,
                      })
                    }
                    title={`View photo of ${newsModalStudent.firstName} ${newsModalStudent.lastName}`}
                    className="rounded-full shrink-0 cursor-zoom-in focus:outline-none focus:ring-2 focus:ring-[#14532D]/40"
                  >
                    <img
                      src={newsModalStudent.photoUrl}
                      alt={`${newsModalStudent.firstName} ${newsModalStudent.lastName}`}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-full object-cover border border-stone-200 hover:opacity-90 transition-opacity"
                    />
                  </button>
                ) : (
                  <div className="w-11 h-11 rounded-full bg-[#F2F0EB] border border-stone-200 flex items-center justify-center text-stone-500 shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <h2 className="font-serif text-lg font-semibold text-[#1C1917] truncate">
                    {newsModalStudent.firstName} {newsModalStudent.lastName} · Student Details &amp; News
                  </h2>
                  <p className="text-xs text-stone-500 font-mono truncate">
                    {newsModalStudent.regNo} · {newsModalStudent.className} {newsModalStudent.stream} · Guardian:{' '}
                    {newsModalStudent.guardianName} ({newsModalStudent.guardianPhone})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewsModalStudent(null)}
                aria-label="Close student details and news"
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Profile Details + Add/Edit Student News */}
              <div className="lg:col-span-5 space-y-6">
                <form
                  onSubmit={handleSaveStudentProfileDetails}
                  className="bg-[#FAF9F6] border border-stone-200 rounded-lg p-4 space-y-3"
                >
                  <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                    Student Profile Details
                  </h3>
                  <p className="text-xs text-stone-500">
                    General information about {newsModalStudent.firstName} (e.g., background,
                    special interests, health or boarding notes).
                  </p>
                  <textarea
                    rows={3}
                    value={newsProfileDetails}
                    onChange={(e) => setNewsProfileDetails(e.target.value)}
                    placeholder={`Add profile details about ${newsModalStudent.firstName}...`}
                    className="w-full px-3 py-2 text-sm bg-white border border-stone-300 rounded-md"
                  />
                  <button
                    type="submit"
                    disabled={newsSaving}
                    className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {newsSaving ? 'Saving...' : 'Save Profile Details'}
                  </button>
                </form>

                <form
                  onSubmit={handleSaveStudentNews}
                  className="bg-white border border-stone-200 rounded-lg p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                      {editingStudentNewsId
                        ? 'Edit Student News Update'
                        : `Add News About ${newsModalStudent.firstName}`}
                    </h3>
                    {editingStudentNewsId && (
                      <button
                        type="button"
                        onClick={resetStudentNewsForm}
                        className="text-xs text-stone-600 hover:underline cursor-pointer"
                      >
                        Cancel Edit
                      </button>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Headline / Subject *
                    </label>
                    <input
                      type="text"
                      required
                      value={newsTitle}
                      onChange={(e) => setNewsTitle(e.target.value)}
                      placeholder="e.g. Selected for Humanity & Politics Debate Team"
                      className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Category
                    </label>
                    <select
                      value={newsCategory}
                      onChange={(e) => setNewsCategory(e.target.value as StudentNewsCategory)}
                      className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                    >
                      <option value="Academic Progress">Academic Progress</option>
                      <option value="Conduct & Character">Conduct &amp; Character</option>
                      <option value="Achievement">Achievement</option>
                      <option value="Health & Welfare">Health &amp; Welfare</option>
                      <option value="General Update">General Update</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1">
                      Details / News Message *
                    </label>
                    <textarea
                      rows={3}
                      required
                      value={newsContent}
                      onChange={(e) => setNewsContent(e.target.value)}
                      placeholder={`Write update or news about ${newsModalStudent.firstName} ${newsModalStudent.lastName}...`}
                      className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newsVisibleToParent}
                      onChange={(e) => setNewsVisibleToParent(e.target.checked)}
                      className="rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                    />
                    <span>Show this news in the Parent Portal</span>
                  </label>
                  <button
                    type="submit"
                    disabled={newsSaving}
                    className="w-full py-2.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    {newsSaving
                      ? 'Saving...'
                      : editingStudentNewsId
                        ? 'Save News Changes'
                        : 'Add Student News'}
                  </button>
                </form>
              </div>

              {/* Right Column: Recorded Student News Timeline */}
              <div className="lg:col-span-7 space-y-3">
                <div className="flex items-center justify-between border-b border-stone-200 pb-2">
                  <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                    Recorded News &amp; Updates (
                    {studentNewsList.filter((n) => n.studentId === newsModalStudent.id).length})
                  </h3>
                  <span className="text-xs text-stone-500">
                    Enrolled {newsModalStudent.enrolledDate} · Address: {newsModalStudent.address}
                  </span>
                </div>

                {studentNewsList.filter((n) => n.studentId === newsModalStudent.id).length === 0 ? (
                  <div className="p-8 bg-[#FAF9F6] border border-stone-200 rounded-lg text-center space-y-1">
                    <p className="text-sm font-medium text-[#1C1917]">
                      No news updates recorded for {newsModalStudent.firstName} yet.
                    </p>
                    <p className="text-xs text-stone-500">
                      Use the form on the left to add progress notes, achievements, or parent
                      updates about this student.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {studentNewsList
                      .filter((n) => n.studentId === newsModalStudent.id)
                      .map((item) => (
                        <article
                          key={item.id}
                          className="bg-[#FAF9F6] border border-stone-200 rounded-lg p-4 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
                            <span>
                              <strong className="text-[#14532D] font-medium">
                                {item.category}
                              </strong>{' '}
                              · {formatDateShort(item.createdAt)} ·{' '}
                              <span>
                                {item.visibleToParent ? 'Visible to Parent' : 'Admin Only'}
                              </span>
                            </span>
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => startEditStudentNews(item)}
                                className="text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteStudentNews(item.id)}
                                className="text-xs font-medium text-red-700 hover:underline cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                          <h4 className="font-serif text-base font-semibold text-[#1C1917]">
                            {item.title}
                          </h4>
                          <p className="text-sm text-stone-700 leading-relaxed whitespace-pre-line">
                            {item.content}
                          </p>
                          <p className="text-[11px] text-stone-400">Recorded by {item.authorName}</p>
                        </article>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Create / Rename / Edit Class Modal */}
      {classModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-lg shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                {editingClass ? `Rename / Edit Class · ${editingClass.name}` : 'Create New Class'}
              </h2>
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveClass} className="p-6 space-y-4">
              {clsModalError && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {clsModalError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    {editingClass ? 'Class / Base Name *' : 'Class Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={clsName}
                    onChange={(e) => setClsName(e.target.value)}
                    placeholder="e.g., P1, N1, S4 (H&P)"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    {editingClass ? 'Subclass / Section (Optional)' : 'Subclass(es) (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={clsSubClass}
                    onChange={(e) => setClsSubClass(e.target.value)}
                    placeholder={editingClass ? 'e.g., A or B' : 'e.g., A or A, B, C'}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                  />
                </div>
              </div>

              <div className="bg-[#FAF9F6] border border-stone-200 rounded-md p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-stone-600">
                    {editingClass
                      ? 'Quick set subclass:'
                      : 'Quick add subclasses (click to add P1 A, P1 B, and more):'}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {['A', 'B', 'C', 'D', 'E'].map((letter) => {
                      const active = clsSubClass
                        .split(',')
                        .map((s) => s.trim().toLowerCase())
                        .includes(letter.toLowerCase());
                      return (
                        <button
                          key={letter}
                          type="button"
                          onClick={() => toggleQuickSubClass(letter)}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded border cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#14532D] text-white border-[#14532D]'
                              : 'bg-white text-stone-700 border-stone-300 hover:border-[#14532D]'
                          }`}
                        >
                          {active ? letter : `+ ${letter}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {(() => {
                  const base = clsName.trim();
                  const subs = Array.from(
                    new Set(
                      clsSubClass
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                  );
                  if (!base) return null;
                  const previewList =
                    subs.length > 0
                      ? (editingClass ? subs.slice(0, 1) : subs).map((sub) =>
                          base.toLowerCase().endsWith(` ${sub.toLowerCase()}`)
                            ? base
                            : `${base} ${sub}`
                        )
                      : [base];
                  return (
                    <div className="text-[11px] text-stone-700">
                      <span className="text-stone-500">
                        {editingClass ? 'Resulting class name:' : 'Class(es) to create:'}
                      </span>{' '}
                      <strong className="text-[#14532D]">{previewList.join(', ')}</strong>
                      {editingClass && previewList[0] !== editingClass.name && (
                        <span className="block text-[11px] text-[#14532D] mt-0.5">
                          Renaming updates all enrolled students, attendance, and admissions from{' '}
                          {editingClass.name} to {previewList[0]}.
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Division / Combination
                  </label>
                  <select
                    value={clsLevel}
                    onChange={(e) => {
                      const nextLevel = e.target.value as SchoolLevel;
                      setClsLevel(nextLevel);
                      if (!editingClass) {
                        const matchedComb = schoolCombinations.find((c) => c.name === nextLevel);
                        setClsStream(
                          matchedComb
                            ? matchedComb.stream
                            : nextLevel === 'Nursery' || nextLevel === 'Primary'
                              ? 'A'
                              : 'Stream 2'
                        );
                        setClsTermFee(
                          matchedComb
                            ? String(matchedComb.defaultTermFee)
                            : nextLevel === 'Nursery'
                              ? '35000'
                              : nextLevel === 'Primary'
                                ? '45000'
                                : '85000'
                        );
                        setClsSubjectsText(defaultSubjectsTextForLevel(nextLevel));
                      }
                    }}
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                  >
                    <option value="Nursery">Nursery</option>
                    <option value="Primary">Primary</option>
                    {schoolCombinations.map((comb) => (
                      <option key={comb.id} value={comb.name}>
                        {comb.name} ({comb.code})
                      </option>
                    ))}
                    {clsLevel !== 'Nursery' &&
                      clsLevel !== 'Primary' &&
                      !schoolCombinations.some((c) => c.name === clsLevel) && (
                        <option value={clsLevel}>{clsLevel}</option>
                      )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Default Stream
                  </label>
                  <input
                    type="text"
                    value={clsStream}
                    onChange={(e) => setClsStream(e.target.value)}
                    placeholder="A, B, or Stream 2"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Term Fee (RWF)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={clsTermFee}
                    onChange={(e) => setClsTermFee(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Class Teacher (Optional)
                  </label>
                  <input
                    type="text"
                    value={clsTeacher}
                    onChange={(e) => setClsTeacher(e.target.value)}
                    placeholder="e.g., Class Teacher Name"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Classroom / Room (Optional)
                  </label>
                  <input
                    type="text"
                    value={clsRoom}
                    onChange={(e) => setClsRoom(e.target.value)}
                    placeholder="e.g., Block B, Room 4"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Subjects (comma-separated)
                </label>
                <textarea
                  rows={2}
                  value={clsSubjectsText}
                  onChange={(e) => setClsSubjectsText(e.target.value)}
                  placeholder="Mathematics, English, Kinyarwanda..."
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setClassModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={clsSaving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {clsSaving ? 'Saving...' : editingClass ? 'Save Class Changes' : 'Create Class'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create / Edit Academic Combination Modal */}
      {combinationModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg w-full max-w-lg shadow-xl overflow-hidden my-6">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between">
              <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                {editingCombination
                  ? `Edit Combination · ${editingCombination.code}`
                  : 'Add Upper Secondary Combination'}
              </h2>
              <button
                type="button"
                onClick={() => setCombinationModalOpen(false)}
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCombination} className="p-6 space-y-4">
              {combModalError && (
                <div
                  role="alert"
                  className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
                >
                  {combModalError}
                </div>
              )}

              {!editingCombination && (
                <div className="bg-[#FAF9F6] border border-stone-200 rounded-md p-3 space-y-2">
                  <p className="text-[11px] font-medium text-stone-600">
                    Quick presets (or enter any custom combination below):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      {
                        name: 'Mathematics, Economics & Geography',
                        code: 'MEG',
                        stream: 'Stream 1',
                        subjects:
                          'Mathematics, Economics, Geography, Entrepreneurship, General Studies & Communication, Kinyarwanda & Culture',
                        description:
                          'Quantitative social science combination preparing scholars for economics, urban planning, and business.',
                      },
                      {
                        name: 'Physics, Chemistry & Mathematics',
                        code: 'PCM',
                        stream: 'Stream 1',
                        subjects:
                          'Physics, Chemistry, Mathematics, Entrepreneurship, General Studies & Communication',
                        description:
                          'Pure science & engineering track focusing on analytical problem-solving and laboratory experimentation.',
                      },
                      {
                        name: 'History, Economics & Geography',
                        code: 'HEG',
                        stream: 'Stream 2',
                        subjects:
                          'History, Economics, Geography, Entrepreneurship, General Studies & Communication, Literature in English',
                        description:
                          'Humanities & civic analysis track exploring history, economic policy, and geography.',
                      },
                      {
                        name: 'Physics, Chemistry & Biology',
                        code: 'PCB',
                        stream: 'Stream 1',
                        subjects:
                          'Physics, Chemistry, Biology, Entrepreneurship, General Studies & Communication',
                        description:
                          'Life and medical sciences track grounded in laboratory biology, chemistry, and physics.',
                      },
                      {
                        name: 'Literature, Economics & Geography',
                        code: 'LEG',
                        stream: 'Stream 2',
                        subjects:
                          'Literature in English, Economics, Geography, Kinyarwanda & Culture, General Studies & Communication, Entrepreneurship',
                        description:
                          'Communication, literature, and applied social economics track.',
                      },
                    ].map((preset) => (
                      <button
                        key={preset.code}
                        type="button"
                        onClick={() => applyCombinationTemplate(preset)}
                        className="px-2.5 py-1 text-[11px] font-medium text-[#14532D] bg-white border border-stone-300 hover:border-[#14532D] rounded cursor-pointer"
                      >
                        + {preset.code}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Combination Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={combName}
                    onChange={(e) => setCombName(e.target.value)}
                    placeholder="e.g., Mathematics, Economics & Geography"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md focus:outline-none focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Short Code
                  </label>
                  <input
                    type="text"
                    value={combCode}
                    onChange={(e) => setCombCode(e.target.value)}
                    placeholder="e.g., MEG"
                    className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Stream Label
                  </label>
                  <input
                    type="text"
                    value={combStream}
                    onChange={(e) => setCombStream(e.target.value)}
                    placeholder="e.g., Stream 1 or Stream 2"
                    className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1">
                    Default Term Fee (RWF)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={combFee}
                    onChange={(e) => setCombFee(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Core &amp; Subsidiary Subjects (comma-separated)
                </label>
                <textarea
                  rows={2}
                  value={combSubjectsText}
                  onChange={(e) => setCombSubjectsText(e.target.value)}
                  placeholder="Mathematics, Economics, Geography, Entrepreneurship, General Studies..."
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Description (Optional · Shown on Public Website)
                </label>
                <textarea
                  rows={2}
                  value={combDescription}
                  onChange={(e) => setCombDescription(e.target.value)}
                  placeholder="Brief summary of this academic track for prospective families..."
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>

              {!editingCombination && (
                <label className="flex items-start gap-2.5 p-3 bg-[#FAF9F6] border border-stone-200 rounded-md text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={combAutoCreateClasses}
                    onChange={(e) => setCombAutoCreateClasses(e.target.checked)}
                    className="mt-0.5 rounded border-stone-300 text-[#14532D] focus:ring-[#14532D]"
                  />
                  <span>
                    Automatically create{' '}
                    <strong>
                      S4 ({combCode.trim() || 'CODE'}), S5 ({combCode.trim() || 'CODE'}), and S6 (
                      {combCode.trim() || 'CODE'})
                    </strong>{' '}
                    classes for this combination right away
                  </span>
                </label>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setCombinationModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={combSaving}
                  className="px-5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {combSaving
                    ? 'Saving...'
                    : editingCombination
                      ? 'Save Combination'
                      : 'Add Combination'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Class Modal */}
      {deletingClass && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
              Delete Class · {deletingClass.name}
            </h3>
            {(() => {
              const count = students.filter((s) => s.className === deletingClass.name).length;
              const otherClasses = schoolClasses.filter((c) => c.id !== deletingClass.id);
              if (otherClasses.length === 0) {
                return (
                  <p className="text-xs text-red-700 leading-relaxed">
                    At least one class must remain in GS Karuganda. Create another class before deleting {deletingClass.name}.
                  </p>
                );
              }
              if (count > 0) {
                return (
                  <div className="space-y-3">
                    <p className="text-xs text-stone-600 leading-relaxed">
                      There {count === 1 ? 'is' : 'are'} currently{' '}
                      <strong className="text-[#1C1917]">{count} student(s)</strong> enrolled in{' '}
                      <strong>{deletingClass.name}</strong>. Select which class to transfer them to before deleting:
                    </p>
                    <div>
                      <label className="block text-xs font-medium text-stone-700 mb-1">
                        Move Students To
                      </label>
                      <select
                        value={deleteMoveToClassName}
                        onChange={(e) => setDeleteMoveToClassName(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
                      >
                        {otherClasses.map((c) => (
                          <option key={c.id} value={c.name}>
                            {c.name} ({c.level})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              }
              return (
                <p className="text-xs text-stone-600 leading-relaxed">
                  {lang === 'kiny' ? (
                    <>
                      Uremeza ko ushaka gukura <strong>{deletingClass.name}</strong> ku rutonde
                      rw’amashuri y’ikigo?
                    </>
                  ) : (
                    <>
                      Are you sure you want to remove <strong>{deletingClass.name}</strong> from the
                      school class list?
                    </>
                  )}
                </p>
              );
            })()}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingClass(null)}
                className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              {schoolClasses.filter((c) => c.id !== deletingClass.id).length > 0 && (
                <button
                  type="button"
                  disabled={clsDeleting}
                  onClick={handleConfirmDeleteClass}
                  className="px-4 py-2 text-xs font-medium text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {clsDeleting ? 'Deleting...' : 'Confirm Delete Class'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Forward Visitor Chat Message Modal */}
      {forwardingChatMsg && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                Forward Message
              </h3>
              <button
                type="button"
                onClick={() => setForwardingChatMsg(null)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 rounded-md bg-[#FAF9F6] border border-stone-200 text-xs text-stone-700 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
              <span className="block font-medium text-stone-500 mb-1">
                From {forwardingChatMsg.senderName}:
              </span>
              {forwardingChatMsg.text}
            </div>
            <form onSubmit={(e) => void handleConfirmForwardChatMessage(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Destination Type
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setForwardChatTargetType('visitor');
                      setForwardChatTargetId(chatThreads[0]?.id || '');
                    }}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      forwardChatTargetType === 'visitor'
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white text-stone-700 border-stone-300'
                    }`}
                  >
                    Visitor Chat Thread
                  </button>
                  <button
                    type="button"
                    disabled={confirmedFriendTargets.length === 0}
                    onClick={() => {
                      setForwardChatTargetType('direct');
                      setForwardChatTargetId(confirmedFriendTargets[0]?.conversationId || '');
                    }}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md border cursor-pointer disabled:opacity-50 ${
                      forwardChatTargetType === 'direct'
                        ? 'bg-[#14532D] text-white border-[#14532D]'
                        : 'bg-white text-stone-700 border-stone-300'
                    }`}
                  >
                    Confirmed Friend ({confirmedFriendTargets.length})
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  {forwardChatTargetType === 'visitor'
                    ? 'Select Visitor Thread'
                    : 'Select Confirmed Friend'}
                </label>
                <select
                  value={forwardChatTargetId}
                  onChange={(e) => setForwardChatTargetId(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  {forwardChatTargetType === 'visitor'
                    ? chatThreads.map((th) => (
                        <option key={th.id} value={th.id}>
                          {th.visitorName}
                          {th.visitorContact ? ` (${th.visitorContact})` : ''}
                        </option>
                      ))
                    : confirmedFriendTargets.map((item) => (
                        <option key={item.conversationId} value={item.conversationId}>
                          {item.person.fullName} ({item.person.role})
                        </option>
                      ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setForwardingChatMsg(null)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={forwardChatSubmitting || !forwardChatTargetId}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded-md cursor-pointer"
                >
                  <CornerUpRight className="w-3.5 h-3.5" />
                  <span>{forwardChatSubmitting ? 'Forwarding...' : 'Forward Message'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Gallery Photo Modal */}
      {editingGalleryPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Campus Gallery Photo"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-lg w-full shadow-xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] uppercase tracking-widest text-stone-500 font-medium">
                  Edit Campus Upload
                </p>
                <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                  Update Gallery Photograph
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingGalleryPhoto(null)}
                aria-label="Close edit photo modal"
                className="p-1.5 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditGalleryPhoto} className="p-6 space-y-4">
              <PhotoUploadField
                label="Photograph"
                value={editGalleryImage}
                onChange={setEditGalleryImage}
                required
                disabled={editGallerySaving}
                preserveQuality
                aspectPreview="landscape"
                helperText="Original quality preserved · Visible to all users immediately after saving"
              />
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Photo Title *
                </label>
                <input
                  type="text"
                  required
                  value={editGalleryTitle}
                  onChange={(e) => setEditGalleryTitle(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Caption (Optional)
                </label>
                <textarea
                  rows={3}
                  value={editGalleryCaption}
                  onChange={(e) => setEditGalleryCaption(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
                <button
                  type="button"
                  onClick={() => setEditingGalleryPhoto(null)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editGallerySaving || !editGalleryImage || !editGalleryTitle.trim()}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                >
                  {editGallerySaving ? 'Saving Changes...' : 'Save & Publish for All Users'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Report Card Modal */}
      {reportCardStudent && (
        <ReportCardModal
          student={reportCardStudent}
          logoUrl={mediaLogo || logoUrl || savedHomeMedia?.logoImageUrl}
          expectedSubjectCount={getResolvedSubjectsForClass(reportCardStudent.className).length}
          grades={grades.filter((g) => g.studentId === reportCardStudent.id)}
          term={reportCardTerm}
          discipline={buildDisciplineSummary(reportCardStudent, reportCardTerm)}
          deliberationVerdict={
            deliberationVerdicts.find(
              (v) => v.studentId === reportCardStudent.id && v.term === reportCardTerm
            ) || undefined
          }
          onClose={() => setReportCardStudent(null)}
        />
      )}

      {/* Full-Size Photo Viewer Lightbox */}
      <PhotoLightboxModal photo={previewPhoto} onClose={() => setPreviewPhoto(null)} />
    </div>
  );
}
