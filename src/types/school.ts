export type UserRole = 'admin' | 'parent' | 'teacher' | 'student';
export type TeacherApprovalStatus = 'Pending' | 'Approved' | 'Declined';

export const TEACHER_STAFF_ROLES = [
  'Just Teacher',
  'Director of Discipline',
  'Director of Studies',
  'Patron',
  'Matron',
] as const;

export type TeacherStaffRole = (typeof TEACHER_STAFF_ROLES)[number];

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  phone: string;
  role: UserRole;
  staffRole?: TeacherStaffRole;
  photoUrl?: string;
  linkedStudentIds: string[];
  teacherStatus?: TeacherApprovalStatus;
  subjectSpecialty?: string;
  preferredClass?: string;
  emailVerified?: boolean;
  firebaseUid?: string;
  deletedAt?: string;
  deletedBy?: string;
  createdAt: string;
}

export type SchoolLevel = string;
export type StudentStatus = 'Active' | 'Graduated' | 'Transferred';
export type Gender = 'Female' | 'Male';

export interface SchoolCombination {
  id: string;
  name: string;
  code: string;
  stream: string;
  description?: string;
  defaultTermFee: number;
  subjects: string[];
  createdAt: string;
}

export interface SchoolClass {
  id: string;
  name: string;
  baseClass?: string;
  subClass?: string;
  level: SchoolLevel;
  stream: string;
  combination?: string;
  defaultTermFee: number;
  subjects: string[];
  classTeacher?: string;
  room?: string;
  createdAt: string;
}

export interface Student {
  id: string;
  regNo: string;
  firstName: string;
  lastName: string;
  gender: Gender;
  dateOfBirth: string;
  level: SchoolLevel;
  className: string; // e.g., N1-N3, P1-P6, S4 (H&P)-S6 (H&P)
  stream: string; // e.g., Stream 2, A, B
  combination?: string; // e.g., Humanity & Politics
  photoUrl?: string;
  guardianName: string;
  guardianPhone: string;
  guardianEmail?: string;
  guardianPhotoUrl?: string;
  address: string;
  detailsNote?: string;
  status: StudentStatus;
  enrolledDate: string;
  termFeeTotal: number;
  termFeePaid: number;
}

export type AttendanceStatus = 'Present' | 'Absent' | 'Late';

export interface AttendanceRecord {
  id: string;
  studentId: string;
  className: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  note?: string;
}

export type AcademicTerm = 'Term I' | 'Term II' | 'Term III';

export interface GradeRecord {
  id: string;
  studentId: string;
  term: AcademicTerm;
  academicYear: string;
  subject: string;
  score: number; // 0 - 100
  maxScore: number;
  gradeLetter: string;
  remark: string;
  updatedAt: string;
}

export const DISCIPLINE_MAX_SCORE = 40;

export interface StudentDisciplineDeduction {
  id: string;
  studentId: string;
  term: AcademicTerm;
  academicYear: string;
  pointsRemoved: number;
  reason?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface ClassDeliberationDeduction {
  id: string;
  className: string;
  term: AcademicTerm;
  academicYear: string;
  pointsRemoved: number;
  reason?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DisciplineSummary {
  term: AcademicTerm;
  maxScore: number;
  teacherDeduction: number;
  teacherReason?: string;
  adminClassDeduction: number;
  adminClassReason?: string;
  finalScore: number;
}

export const CAMIS_DECISIONS = [
  'Promoted on First Setting',
  'Repeat after Assessment',
  'Advised to Repeat',
  'Dismissed',
] as const;

export type CamisDecision = (typeof CAMIS_DECISIONS)[number];

export interface DeliberationVerdict {
  id: string;
  studentId: string;
  term: AcademicTerm;
  academicYear: string;
  decision: CamisDecision;
  comment?: string;
  updatedBy: string;
  updatedAt: string;
}

export interface FeePayment {
  id: string;
  studentId: string;
  amount: number;
  term: AcademicTerm;
  method: 'Mobile Money' | 'Bank Slip' | 'Cash Office';
  reference: string;
  paidAt: string;
  recordedBy: string;
}

export type AdmissionStatus = 'Pending' | 'Approved' | 'Waitlisted' | 'Declined';

export interface AdmissionApplication {
  id: string;
  trackingCode: string;
  studentFirstName: string;
  studentLastName: string;
  dateOfBirth: string;
  gender: Gender;
  applyingClass: string;
  previousSchool: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  notes: string;
  status: AdmissionStatus;
  submittedAt: string;
  reviewedAt?: string;
  enrolledStudentRegNo?: string;
}

export interface Announcement {
  id: string;
  title: string;
  category: 'Academics' | 'Admissions' | 'Calendar' | 'Community';
  summary: string;
  body: string;
  published: boolean;
  publishedAt: string;
  authorName: string;
}

export interface GalleryPhoto {
  id: string;
  title: string;
  caption: string;
  imageUrl: string;
  uploadedAt: string;
  editedAt?: string;
  visibleToVisitors?: boolean;
}

export interface HomeMediaSettings {
  logoImageUrl?: string;
  heroImageUrl: string;
  primaryImageUrl: string;
  humanitiesImageUrl: string;
  libraryImageUrl: string;
  morePhotosUrl: string;
  morePhotosLabel: string;
  galleryEnabledForVisitors?: boolean;
  galleryPhotos: GalleryPhoto[];
}

export interface TuitionOverviewItem {
  id: string;
  label: string;
  amountRwf: number;
  periodLabel: string;
  note?: string;
}

export interface SchoolContactEntry {
  id: string;
  officeName: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  hours?: string;
  location?: string;
}

export interface SchoolContactsSettings {
  campusTitle: string;
  campusAddress: string;
  officeHoursWeekday: string;
  officeHoursWeekend: string;
  primaryPhone: string;
  primaryEmail: string;
  additionalContacts: SchoolContactEntry[];
}

export interface PublicOverviewResponse {
  serverBootId?: string;
  dbVersion?: number;
  schoolName: string;
  motto: string;
  location: string;
  stats: {
    enrolledStudents: number;
    nationalPassRate: string;
    educatorsCount: number;
    classesCount: number;
  };
  announcements: Announcement[];
  homeMedia: HomeMediaSettings;
  tuitionOverview: TuitionOverviewItem[];
  contacts: SchoolContactsSettings;
  classes: SchoolClass[];
  combinations: SchoolCombination[];
}

export type StudentNewsCategory =
  | 'Academic Progress'
  | 'Conduct & Character'
  | 'Achievement'
  | 'Health & Welfare'
  | 'General Update';

export interface StudentNewsItem {
  id: string;
  studentId: string;
  title: string;
  category: StudentNewsCategory;
  content: string;
  visibleToParent: boolean;
  authorName: string;
  createdAt: string;
}

export interface ChildBundle {
  student: Student;
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  payments: FeePayment[];
  studentNews: StudentNewsItem[];
  discipline?: DisciplineSummary[];
  deliberationVerdicts?: DeliberationVerdict[];
  attendanceSummary: {
    present: number;
    absent: number;
    late: number;
    total: number;
    rate: number;
  };
  termAverage: number;
}

export interface ChatSmsDelivery {
  phone: string;
  status: 'sent' | 'queued' | 'failed';
  provider: 'twilio' | 'africastalking' | 'webhook' | 'gateway_unconfigured';
  detail?: string;
  sentAt: string;
}

export interface ChatMessage {
  id: string;
  threadId: string;
  senderRole: 'visitor' | 'admin';
  senderName: string;
  text: string;
  editedAt?: string;
  forwardedFrom?: string;
  smsDelivery?: ChatSmsDelivery;
  createdAt: string;
}

export interface ChatThread {
  id: string;
  visitorName: string;
  visitorPhone?: string;
  visitorContact?: string;
  status: 'open' | 'resolved';
  unreadByAdmin: number;
  unreadByVisitor: number;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export type FriendRequestStatus = 'pending' | 'accepted' | 'declined';

export interface FriendRequest {
  id: string;
  fromUserId: string;
  toUserId: string;
  status: FriendRequestStatus;
  createdAt: string;
  respondedAt?: string;
}

export interface DirectChatMessage {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderName: string;
  senderRole: UserRole;
  text: string;
  editedAt?: string;
  forwardedFrom?: string;
  createdAt: string;
}

export interface DirectConversation {
  id: string;
  isGroup?: boolean;
  name?: string;
  createdByUserId?: string;
  participantIds: string[];
  messages: DirectChatMessage[];
  unreadCounts: Record<string, number>;
  createdAt: string;
  updatedAt: string;
}

export type CallMediaType = 'audio' | 'video';

export interface ActiveCallSession {
  id: string;
  conversationId: string;
  mediaType: CallMediaType;
  initiatorUserId: string;
  initiatorName: string;
  participantIds: string[];
  startedAt: string;
}

export interface ChatDirectoryPerson {
  id: string;
  fullName: string;
  role: UserRole;
  staffRole?: TeacherStaffRole;
  photoUrl?: string;
  subjectSpecialty?: string;
  preferredClass?: string;
  emailKey?: string;
  isOnline: boolean;
}

export interface ActivityLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | 'visitor' | 'system';
  action: string;
  details: string;
  createdAt: string;
}

export interface UserSessionInfo {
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
  isCurrent?: boolean;
}

export type CookieConsentChoice = 'all' | 'essential';

