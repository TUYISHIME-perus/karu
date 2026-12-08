import { useState } from 'react';
import { CheckCircle2, ExternalLink, Eye, EyeOff, Lock, Mail, MailCheck, X } from 'lucide-react';
import { apiFetch, CLASS_OPTIONS, setStoredToken } from '../lib/api';
import { signInUserWithGmail } from '../lib/firebase';
import {
  formatStaffRoleLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import {
  TEACHER_STAFF_ROLES,
  type TeacherStaffRole,
  type UserProfile,
} from '../types/school';
import { PhotoUploadField } from './PhotoUploadField';
import { SchoolLogo } from './SchoolLogo';

export type AuthModalMode = 'signin' | 'signup' | 'student-signup' | 'teacher-signup';

interface AuthModalProps {
  initialMode?: AuthModalMode;
  availableClasses?: string[];
  logoUrl?: string;
  onClose: () => void;
  onSuccess: (user: UserProfile) => void;
}

export function AuthModal({
  initialMode = 'signin',
  availableClasses,
  logoUrl,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const { lang, t } = useLanguage();
  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [parentPhoto, setParentPhoto] = useState('');
  const [teacherPhoto, setTeacherPhoto] = useState('');
  const [studentPhoto, setStudentPhoto] = useState('');
  const [studentRegNo, setStudentRegNo] = useState('');
  const [staffRole, setStaffRole] = useState<TeacherStaffRole>('Just Teacher');
  const [subjectSpecialty, setSubjectSpecialty] = useState('');
  const [preferredClass, setPreferredClass] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Email verification before account creation
  const [verificationCode, setVerificationCode] = useState('');
  const [codeSentToEmail, setCodeSentToEmail] = useState('');
  const [verifiedEmail, setVerifiedEmail] = useState('');
  const [emailVerificationToken, setEmailVerificationToken] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [googleVerifying, setGoogleVerifying] = useState(false);
  const [verifyMethod, setVerifyMethod] = useState<'gmail' | 'code' | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);
  const [previewVerifyCode, setPreviewVerifyCode] = useState<string | null>(null);

  const classList =
    availableClasses && availableClasses.length > 0 ? availableClasses : [...CLASS_OPTIONS];

  const normalizedEmail = email.trim().toLowerCase();
  const isEmailVerified =
    Boolean(emailVerificationToken) && Boolean(normalizedEmail) && verifiedEmail === normalizedEmail;
  const isCodeSentForCurrentEmail = Boolean(normalizedEmail) && codeSentToEmail === normalizedEmail;

  function resetEmailVerificationState() {
    setVerificationCode('');
    setCodeSentToEmail('');
    setVerifiedEmail('');
    setEmailVerificationToken('');
    setVerifyMethod(null);
    setVerifyFeedback(null);
    setPreviewVerifyCode(null);
  }

  async function handleVerifyWithGmail() {
    setError(null);
    setVerifyFeedback(null);
    setGoogleVerifying(true);
    try {
      const fbUser = await signInUserWithGmail(normalizedEmail || undefined);
      const idToken = await fbUser.getIdToken();
      const res = await apiFetch<{
        verified: boolean;
        email: string;
        fullName?: string;
        photoUrl?: string;
        firebaseUid?: string;
        emailVerificationToken: string;
      }>('/api/auth/verify-google-email', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      if (res.verified && res.emailVerificationToken) {
        setEmail(res.email);
        setVerifiedEmail(res.email);
        setEmailVerificationToken(res.emailVerificationToken);
        setVerifyMethod('gmail');
        setPreviewVerifyCode(null);
        if (!fullName.trim() && res.fullName) {
          setFullName(res.fullName);
        }
        setVerifyFeedback(`Verified via Gmail Sign-In (${res.email}).`);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to verify your email with Gmail Sign-In.'
      );
    } finally {
      setGoogleVerifying(false);
    }
  }

  async function handleSignInWithGmail() {
    setError(null);
    setGoogleVerifying(true);
    try {
      const fbUser = await signInUserWithGmail(normalizedEmail || undefined);
      const idToken = await fbUser.getIdToken();
      const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login-google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setStoredToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in with Gmail.');
    } finally {
      setGoogleVerifying(false);
    }
  }

  async function handleSendVerificationCode() {
    setError(null);
    setVerifyFeedback(null);
    if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Please enter a valid email address first, then click Send Code.');
      return;
    }
    setSendingCode(true);
    try {
      const res = await apiFetch<{
        sent: boolean;
        email: string;
        deliveryMode: 'inbox' | 'preview' | 'blocked';
        provider?: 'resend' | 'smtp' | 'brevo' | 'not_configured';
        sandboxRestricted?: boolean;
        warning?: string;
        previewCode?: string;
      }>('/api/auth/send-verification-code', {
        method: 'POST',
        body: JSON.stringify({
          email: normalizedEmail,
          fullName: fullName.trim() || undefined,
        }),
      });

      if (!res.sent || res.deliveryMode === 'blocked') {
        setCodeSentToEmail('');
        setVerifiedEmail('');
        setEmailVerificationToken('');
        setPreviewVerifyCode(null);
        setError(
          res.sandboxRestricted
            ? `Could not send verification email to ${res.email}: the email sender is currently in owner-only test mode and cannot deliver to external signup emails. Click "Sign in with Gmail" below to verify ${res.email} directly, or ask Admin to set Gmail SMTP (GMAIL_USER & GMAIL_APP_PASSWORD), BREVO_API_KEY, or a verified Resend domain.`
            : res.warning || 'Could not send verification code to your email.'
        );
        return;
      }

      setCodeSentToEmail(res.email);
      setVerifiedEmail('');
      setEmailVerificationToken('');
      setPreviewVerifyCode(res.deliveryMode === 'preview' ? res.previewCode || null : null);
      setVerifyFeedback(
        res.deliveryMode === 'inbox'
          ? `Sent exclusively to ${res.email} (the applicant's inbox only). Open ${res.email} in Gmail and enter the 6-digit code below.`
          : `Email API preview mode (${res.warning || 'No email delivery secret set'}). Enter the 6-digit code below or click Sign in with Gmail.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send verification code.');
    } finally {
      setSendingCode(false);
    }
  }

  async function handleVerifyEmailCode() {
    setError(null);
    const code = verificationCode.trim();
    if (!code) {
      setError('Please enter the 6-digit verification code sent to your email.');
      return;
    }
    setVerifyingCode(true);
    try {
      const res = await apiFetch<{
        verified: boolean;
        email: string;
        emailVerificationToken: string;
      }>('/api/auth/verify-email-code', {
        method: 'POST',
        body: JSON.stringify({
          email: normalizedEmail,
          code,
        }),
      });
      if (res.verified && res.emailVerificationToken) {
        setVerifiedEmail(res.email);
        setEmailVerificationToken(res.emailVerificationToken);
        setPreviewVerifyCode(null);
        setVerifyFeedback('Email verified! You can now complete creating your account.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify email code.');
    } finally {
      setVerifyingCode(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (
      (mode === 'signup' || mode === 'student-signup' || mode === 'teacher-signup') &&
      !isEmailVerified
    ) {
      setError(
        'Please verify your email first by clicking "Verify by Signing In with Gmail" (or via Gmail / 6-digit email code).'
      );
      return;
    }
    setLoading(true);
    try {
      if (mode === 'signin') {
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ identifier: email.trim(), email: email.trim(), password }),
        });
        setStoredToken(res.token);
        onSuccess(res.user);
      } else if (mode === 'signup') {
        if (!parentPhoto) {
          setError('Please upload your parent/guardian photo to complete registration.');
          setLoading(false);
          return;
        }
        const res = await apiFetch<{ token: string; user: UserProfile }>('/api/auth/signup', {
          method: 'POST',
          body: JSON.stringify({
            fullName: fullName.trim(),
            email: normalizedEmail,
            phone: phone.trim(),
            password,
            photoDataUrl: parentPhoto,
            studentRegNo: studentRegNo.trim() || undefined,
            emailVerificationToken,
          }),
        });
        setStoredToken(res.token);
        onSuccess(res.user);
      } else if (mode === 'student-signup') {
        if (!studentRegNo.trim() || !fullName.trim()) {
          setError('Please enter your Student Registration Number and full name.');
          setLoading(false);
          return;
        }
        const res = await apiFetch<{ token: string; user: UserProfile }>(
          '/api/auth/signup-student',
          {
            method: 'POST',
            body: JSON.stringify({
              regNo: studentRegNo.trim(),
              studentName: fullName.trim(),
              email: normalizedEmail,
              phone: phone.trim(),
              password,
              photoDataUrl: studentPhoto || undefined,
              emailVerificationToken,
            }),
          }
        );
        setStoredToken(res.token);
        onSuccess(res.user);
      } else {
        const res = await apiFetch<{ token: string; user: UserProfile }>(
          '/api/auth/signup-teacher',
          {
            method: 'POST',
            body: JSON.stringify({
              fullName: fullName.trim(),
              email: normalizedEmail,
              phone: phone.trim(),
              password,
              staffRole,
              subjectSpecialty: subjectSpecialty.trim() || undefined,
              preferredClass: preferredClass || undefined,
              photoDataUrl: teacherPhoto || undefined,
              emailVerificationToken,
            }),
          }
        );
        setStoredToken(res.token);
        onSuccess(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete authentication.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="GS Karuganda School Portal Sign In"
    >
      <div className="bg-white border border-stone-200 rounded-lg w-full max-w-md shadow-xl overflow-hidden my-6">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-[#FAF9F6]">
          <div className="flex items-center gap-2.5 text-[#14532D]">
            <SchoolLogo logoUrl={logoUrl} size="sm" />
            <div>
              <span className="font-serif text-base sm:text-lg font-semibold text-[#1C1917] block leading-tight">
                {t('auth.schoolPortal')}
              </span>
              <span className="text-[11px] text-stone-500 flex items-center gap-1">
                <Lock className="w-3 h-3" />
                <span>Verified Access</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sign in dialog"
              className="p-2 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#F2F0EB] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className={`py-2 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'signin'
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              {t('auth.signIn')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`py-2 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'signup'
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Parent
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('student-signup');
                setError(null);
              }}
              className={`py-2 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'student-signup'
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Student
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('teacher-signup');
                setError(null);
              }}
              className={`py-2 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'teacher-signup'
                  ? 'bg-white text-[#1C1917] shadow-sm'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Teacher
            </button>
          </div>

          <p className="text-xs text-stone-600 leading-relaxed">
            {mode === 'signin'
              ? t('auth.signInDesc')
              : mode === 'signup'
                ? 'Create a GS Karuganda Parent Portal account to track your child’s academic reports, daily attendance, and tuition fee statements.'
                : mode === 'student-signup'
                  ? 'Activate your personal GS Karuganda Student Portal account using your official Student Reg. No. and verified email to view your grades, attendance, conduct, fees, and school notices.'
                  : 'Register as a GS Karuganda staff member (Teacher, Director of Studies, Director of Discipline, Patron, or Matron). Admin approval is required before access.'}
          </p>

          {error && (
            <div
              role="alert"
              className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(mode === 'signup' || mode === 'student-signup' || mode === 'teacher-signup') && (
              <>
                {mode === 'student-signup' && (
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Official Student Reg. No. *
                    </label>
                    <input
                      type="text"
                      required
                      value={studentRegNo}
                      onChange={(e) => setStudentRegNo(e.target.value)}
                      placeholder="e.g. GSK-2026-001"
                      className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    {mode === 'teacher-signup'
                      ? 'Teacher Full Name *'
                      : mode === 'student-signup'
                        ? 'Learner Full Name (First or Full Name) *'
                        : 'Parent / Guardian Full Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={
                      mode === 'teacher-signup'
                        ? 'e.g. Teacher Full Name'
                        : mode === 'student-signup'
                          ? 'Exact student name on school register'
                          : 'e.g. Parent Full Name'
                    }
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    {mode === 'student-signup'
                      ? 'Phone Number (Student or Guardian Contact)'
                      : 'Phone Number *'}
                  </label>
                  <input
                    type="tel"
                    required={mode !== 'student-signup'}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+250 788 000 000"
                    className="w-full px-3.5 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                  />
                </div>
              </>
            )}

            {mode === 'teacher-signup' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    {t('auth.staffRole')} *
                  </label>
                  <select
                    required
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as TeacherStaffRole)}
                    className="w-full px-3 py-2.5 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                  >
                    {TEACHER_STAFF_ROLES.map((roleOpt) => (
                      <option key={roleOpt} value={roleOpt}>
                        {formatStaffRoleLabel(roleOpt, lang)}
                      </option>
                    ))}
                  </select>
                  {staffRole === 'Director of Studies' && (
                    <p className="text-[11px] text-[#14532D] mt-1">
                      Once approved by Admin, Director of Studies can create &amp; manage classes and enroll students.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Subject / Specialty
                    </label>
                    <input
                      type="text"
                      value={subjectSpecialty}
                      onChange={(e) => setSubjectSpecialty(e.target.value)}
                      placeholder="e.g. Mathematics, H&P"
                      className="w-full px-3 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700 mb-1.5">
                      Primary Class (Optional)
                    </label>
                    <select
                      value={preferredClass}
                      onChange={(e) => setPreferredClass(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                    >
                      <option value="">All / Multiple Classes</option>
                      {classList.map((cls) => (
                        <option key={cls} value={cls}>
                          {cls}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">
                {mode === 'signin' ? t('auth.emailOrPhone') : 'Email Address *'}
              </label>

              <div className="flex items-center gap-2">
                <input
                  type={mode === 'signin' ? 'text' : 'email'}
                  required
                  autoComplete={mode === 'signin' ? 'username' : 'email'}
                  value={email}
                  readOnly={isEmailVerified && verifyMethod === 'gmail'}
                  onChange={(e) => {
                    const next = e.target.value;
                    setEmail(next);
                    if (next.trim().toLowerCase() !== verifiedEmail && emailVerificationToken) {
                      resetEmailVerificationState();
                    } else if (
                      codeSentToEmail &&
                      next.trim().toLowerCase() !== codeSentToEmail
                    ) {
                      resetEmailVerificationState();
                    }
                  }}
                  placeholder={
                    mode === 'signin' ? t('auth.emailOrPhonePlaceholder') : 'name@gmail.com'
                  }
                  className={`flex-1 min-w-0 px-3.5 py-2.5 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D] ${
                    isEmailVerified && verifyMethod === 'gmail' ? 'bg-stone-50 text-stone-700' : ''
                  }`}
                />
                {(mode === 'signup' || mode === 'student-signup' || mode === 'teacher-signup') && (
                  <button
                    type="button"
                    disabled={sendingCode || isEmailVerified || !email.trim()}
                    onClick={() => void handleSendVerificationCode()}
                    className={`px-3 py-2.5 text-xs font-medium rounded-md shrink-0 cursor-pointer transition-colors disabled:opacity-60 ${
                      isEmailVerified
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                        : 'bg-[#14532D] hover:bg-[#114224] text-white'
                    }`}
                  >
                    {isEmailVerified
                      ? 'Verified'
                      : sendingCode
                        ? 'Sending...'
                        : isCodeSentForCurrentEmail
                          ? 'Resend'
                          : 'Send Email'}
                  </button>
                )}
              </div>

              {(mode === 'signup' || mode === 'student-signup' || mode === 'teacher-signup') && (
                <div className="mt-2.5 space-y-2.5">
                  {isEmailVerified ? (
                    <div className="px-3 py-2 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-md flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span className="truncate">
                          {verifyMethod === 'gmail'
                            ? `Verified via Gmail (${verifiedEmail})`
                            : `Email verified (${verifiedEmail}).`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={resetEmailVerificationState}
                        className="text-[11px] font-medium text-emerald-800 hover:underline shrink-0 cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <>
                      {isCodeSentForCurrentEmail && (
                        <div className="p-3 bg-[#FAF9F6] border border-stone-200 rounded-md space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            {verifyFeedback && (
                              <p className="text-[11px] text-stone-700 flex items-start gap-1.5">
                                <MailCheck className="w-3.5 h-3.5 text-[#14532D] shrink-0 mt-0.5" />
                                <span>{verifyFeedback}</span>
                              </p>
                            )}
                            <a
                              href="https://mail.google.com"
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#14532D] bg-white border border-[#14532D]/25 hover:bg-[#14532D]/5 rounded shrink-0"
                            >
                              <span>Open Gmail</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          {previewVerifyCode && (
                            <div className="px-2.5 py-1.5 text-[11px] bg-amber-50 border border-amber-200 text-amber-900 rounded">
                              {lang === 'kiny' ? 'Kode yo kwemeza:' : 'Verification code:'}{' '}
                              <strong className="font-mono tracking-wider text-xs">
                                {previewVerifyCode}
                              </strong>
                            </div>
                          )}
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={verificationCode}
                              onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ''))}
                              placeholder="Enter 6-digit code"
                              className="flex-1 min-w-0 px-3 py-2 text-sm font-mono tracking-widest border border-stone-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30"
                            />
                            <button
                              type="button"
                              disabled={verifyingCode || verificationCode.trim().length < 6}
                              onClick={() => void handleVerifyEmailCode()}
                              className="px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {verifyingCode ? 'Checking...' : 'Verify Code'}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="p-2.5 bg-[#FAF9F6] border border-stone-200 rounded-md flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <span className="text-[11px] text-stone-600">
                          Click <strong>Send Email</strong> to get a code in Gmail, or verify directly:
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={googleVerifying || loading}
                            onClick={() => void handleVerifyWithGmail()}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded cursor-pointer"
                          >
                            <MailCheck className="w-3.5 h-3.5" />
                            <span>
                              {googleVerifying ? 'Connecting...' : 'Sign in with Gmail'}
                            </span>
                          </button>
                          <a
                            href="https://mail.google.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-[#14532D] bg-white border border-stone-300 hover:bg-stone-50 rounded"
                          >
                            <Mail className="w-3 h-3" />
                            <span>Gmail</span>
                          </a>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1.5">
                {t('auth.password')}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  minLength={mode === 'signin' ? 1 : 6}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t('auth.passwordPlaceholder')}
                  className="w-full px-3.5 py-2.5 pr-10 text-sm border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-stone-500 hover:text-stone-800 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {mode === 'signup' && (
              <>
                <PhotoUploadField
                  label="Parent / Guardian Photo"
                  value={parentPhoto}
                  onChange={setParentPhoto}
                  required
                  helperText="Clear portrait photo for parent verification"
                />
                <div>
                  <label className="block text-xs font-medium text-stone-700 mb-1.5">
                    Child Student Reg. No. (Optional)
                  </label>
                  <input
                    type="text"
                    value={studentRegNo}
                    onChange={(e) => setStudentRegNo(e.target.value)}
                    placeholder="Student Reg. No. (or link after signup)"
                    className="w-full px-3.5 py-2.5 text-sm font-mono border border-stone-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 focus:border-[#14532D]"
                  />
                </div>
              </>
            )}

            {mode === 'student-signup' && (
              <PhotoUploadField
                label="Student Portrait Photo (Optional)"
                value={studentPhoto}
                onChange={setStudentPhoto}
                helperText="Optional portrait for your Student Portal & Chat profile"
              />
            )}

            {mode === 'teacher-signup' && (
              <PhotoUploadField
                label="Teacher Portrait Photo (Optional)"
                value={teacherPhoto}
                onChange={setTeacherPhoto}
                helperText="Optional profile portrait for staff directory"
              />
            )}

            <button
              type="submit"
              disabled={loading || googleVerifying}
              className="w-full py-2.5 px-4 text-sm font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
            >
              {loading
                ? mode === 'signin'
                  ? t('auth.signingIn')
                  : mode === 'signup'
                    ? 'Creating parent account...'
                    : mode === 'student-signup'
                      ? 'Activating student portal...'
                      : 'Submitting teacher registration...'
                : mode === 'signin'
                  ? t('auth.signInBtn')
                  : mode === 'signup'
                    ? isEmailVerified
                      ? 'Create Parent Account'
                      : 'Verify Email via Gmail to Create Account'
                    : mode === 'student-signup'
                      ? isEmailVerified
                        ? 'Activate Student Portal'
                        : 'Verify Email via Gmail to Activate'
                      : isEmailVerified
                        ? 'Register as Teacher'
                        : 'Verify Email via Gmail to Register'}
            </button>

            {mode === 'signin' && (
              <div className="pt-1 space-y-2">
                <div className="flex items-center gap-2 text-[11px] text-stone-400">
                  <span className="flex-1 h-px bg-stone-200" />
                  <span>or</span>
                  <span className="flex-1 h-px bg-stone-200" />
                </div>
                <button
                  type="button"
                  disabled={loading || googleVerifying}
                  onClick={() => void handleSignInWithGmail()}
                  className="w-full py-2.5 px-4 text-xs font-medium text-[#1C1917] bg-[#FAF9F6] hover:bg-stone-100 border border-stone-300 disabled:opacity-60 rounded-md transition-colors cursor-pointer flex items-center justify-center gap-2"
                >
                  <MailCheck className="w-4 h-4 text-[#14532D]" />
                  <span>
                    {googleVerifying ? 'Signing in with Gmail...' : 'Sign in with Verified Gmail'}
                  </span>
                </button>
              </div>
            )}
          </form>

          <p className="text-center text-xs text-stone-500 pt-1 border-t border-stone-100">
            {mode === 'signin' ? (
              <>
                {lang === 'kiny' ? 'Ukeneye konti?' : 'Need an account?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                  className="text-[#14532D] font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  Parent
                </button>{' '}
                ·{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('student-signup');
                    setError(null);
                  }}
                  className="text-[#14532D] font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  Student
                </button>{' '}
                ·{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('teacher-signup');
                    setError(null);
                  }}
                  className="text-[#14532D] font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  Teacher
                </button>
              </>
            ) : (
              <>
                {lang === 'kiny' ? 'Usanzwe ufite konti?' : 'Already have an account?'}{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                  className="text-[#14532D] font-medium hover:underline underline-offset-4 cursor-pointer"
                >
                  Sign in here
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
