import nodemailer from 'nodemailer';
import { Resend } from 'resend';

export type EmailProviderName = 'resend' | 'smtp' | 'brevo' | 'not_configured';

export interface EmailSendResult {
  sent: boolean;
  id?: string;
  provider: EmailProviderName;
  fromAddress: string;
  sandboxRestricted?: boolean;
  error?: string;
}

export interface EmailApiStatus {
  configured: boolean;
  provider: 'resend' | 'smtp' | 'brevo' | 'none';
  providers: {
    resend: boolean;
    smtp: boolean;
    brevo: boolean;
  };
  fromAddress: string;
  canSendToAllRecipients: boolean;
}

const DEFAULT_RESEND_SANDBOX_FROM = 'GS Karuganda <onboarding@resend.dev>';

function getResendApiKey(): string {
  return (process.env.RESEND_API_KEY || '').trim();
}

export function getResendFromAddress(): string {
  const configured = (process.env.RESEND_FROM_EMAIL || '').trim();
  return configured || DEFAULT_RESEND_SANDBOX_FROM;
}

function hasCustomVerifiedResendFrom(): boolean {
  const from = getResendFromAddress().toLowerCase();
  return Boolean(from) && !from.includes('onboarding@resend.dev');
}

function getSmtpConfig(): {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
} | null {
  const user = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const pass = (process.env.SMTP_PASS || process.env.GMAIL_APP_PASSWORD || '').trim();
  if (!user || !pass) return null;
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || '465') || 465;
  const customFrom = (process.env.RESEND_FROM_EMAIL || '').trim();
  const from =
    customFrom && !customFrom.toLowerCase().includes('onboarding@resend.dev')
      ? customFrom
      : `GS Karuganda <${user}>`;
  return { host, port, user, pass, from };
}

function getBrevoConfig(): {
  apiKey: string;
  fromEmail: string;
  fromName: string;
} | null {
  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  if (!apiKey) return null;
  const rawFrom = (
    process.env.BREVO_FROM_EMAIL ||
    process.env.GMAIL_USER ||
    process.env.SMTP_USER ||
    process.env.ADMIN_EMAIL ||
    ''
  ).trim();
  if (!rawFrom) return null;
  const angleMatch = rawFrom.match(/^(.+?)\s*<([^>]+)>$/);
  return {
    apiKey,
    fromName: angleMatch ? angleMatch[1].trim() : 'GS Karuganda',
    fromEmail: angleMatch ? angleMatch[2].trim() : rawFrom,
  };
}

export function getEmailApiStatus(): EmailApiStatus {
  const hasResend = Boolean(getResendApiKey());
  const smtp = getSmtpConfig();
  const brevo = getBrevoConfig();

  const provider: EmailApiStatus['provider'] =
    hasResend && hasCustomVerifiedResendFrom()
      ? 'resend'
      : smtp
        ? 'smtp'
        : brevo
          ? 'brevo'
          : hasResend
            ? 'resend'
            : 'none';

  const fromAddress =
    provider === 'smtp' && smtp
      ? smtp.from
      : provider === 'brevo' && brevo
        ? `${brevo.fromName} <${brevo.fromEmail}>`
        : getResendFromAddress();

  return {
    configured: hasResend || Boolean(smtp) || Boolean(brevo),
    provider,
    providers: {
      resend: hasResend,
      smtp: Boolean(smtp),
      brevo: Boolean(brevo),
    },
    fromAddress,
    canSendToAllRecipients:
      Boolean(smtp) || Boolean(brevo) || (hasResend && hasCustomVerifiedResendFrom()),
  };
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderSchoolEmailHtml(params: {
  badge: string;
  heading: string;
  greeting: string;
  paragraphs: string[];
  highlightLabel?: string;
  highlightValue?: string;
  highlightSub?: string;
  footerNote?: string;
}): string {
  const safeParagraphs = params.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 12px 0;font-size:14px;line-height:1.6;color:#292524;">${escapeEmailHtml(p)}</p>`
    )
    .join('');

  const highlightBlock = params.highlightValue
    ? `<div style="margin:18px 0;padding:16px;background-color:#F5F5F4;border:1px solid #E7E5E4;border-left:4px solid #14532D;border-radius:6px;">
        ${
          params.highlightLabel
            ? `<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:#57534E;margin-bottom:6px;">${escapeEmailHtml(params.highlightLabel)}</div>`
            : ''
        }
        <div style="font-size:24px;font-weight:700;letter-spacing:0.12em;color:#14532D;font-family:monospace;">${escapeEmailHtml(params.highlightValue)}</div>
        ${
          params.highlightSub
            ? `<div style="font-size:12px;color:#57534E;margin-top:6px;">${escapeEmailHtml(params.highlightSub)}</div>`
            : ''
        }
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background-color:#FAF9F6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1C1917;">
  <div style="max-width:560px;margin:0 auto;background-color:#FFFFFF;border:1px solid #E7E5E4;border-radius:8px;overflow:hidden;">
    <div style="background-color:#14532D;padding:20px 24px;color:#FFFFFF;">
      <div style="font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:#FDE68A;font-weight:600;">${escapeEmailHtml(params.badge)}</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px;">GS Karuganda</div>
    </div>
    <div style="padding:24px;">
      <h1 style="margin:0 0 14px 0;font-size:18px;font-weight:700;color:#1C1917;">${escapeEmailHtml(params.heading)}</h1>
      <p style="margin:0 0 14px 0;font-size:14px;font-weight:600;color:#1C1917;">${escapeEmailHtml(params.greeting)}</p>
      ${safeParagraphs}
      ${highlightBlock}
    </div>
    <div style="padding:14px 24px;background-color:#FAF9F6;border-top:1px solid #E7E5E4;font-size:11px;color:#78716C;line-height:1.5;">
      ${escapeEmailHtml(params.footerNote || 'Groupe Scolaire Karuganda · Karuganda Sector, Rwanda · Official School Notification')}
    </div>
  </div>
</body>
</html>`;
}

async function sendViaResend(params: {
  apiKey: string;
  fromAddress: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<EmailSendResult> {
  const resend = new Resend(params.apiKey);
  try {
    let response = await resend.emails.send({
      from: params.fromAddress,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text: params.text,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    });

    if (
      response.error &&
      params.fromAddress !== DEFAULT_RESEND_SANDBOX_FROM &&
      /domain.*not verified|verify a domain/i.test(response.error.message || '')
    ) {
      response = await resend.emails.send({
        from: DEFAULT_RESEND_SANDBOX_FROM,
        to: params.to,
        subject: params.subject,
        html: params.html,
        text: params.text,
        ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      });
    }

    if (response.error) {
      const msg = response.error.message || 'Resend email delivery failed.';
      const sandboxRestricted =
        /only send testing emails|own email address|verify a domain/i.test(msg);
      return {
        sent: false,
        provider: 'resend',
        fromAddress: params.fromAddress,
        sandboxRestricted,
        error: sandboxRestricted
          ? 'Resend testing sender (onboarding@resend.dev) can only send to the Resend owner email. Configure a verified Resend domain (RESEND_FROM_EMAIL), Gmail SMTP (GMAIL_USER / GMAIL_APP_PASSWORD), or BREVO_API_KEY so the email goes directly to the person signing up.'
          : msg,
      };
    }

    return {
      sent: true,
      id: response.data?.id,
      provider: 'resend',
      fromAddress: params.fromAddress,
    };
  } catch (err) {
    return {
      sent: false,
      provider: 'resend',
      fromAddress: params.fromAddress,
      error: err instanceof Error ? err.message : 'Unable to reach Resend Email API.',
    };
  }
}

async function sendViaSmtp(params: {
  config: NonNullable<ReturnType<typeof getSmtpConfig>>;
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<EmailSendResult> {
  try {
    const transporter = nodemailer.createTransport({
      host: params.config.host,
      port: params.config.port,
      secure: params.config.port === 465,
      auth: {
        user: params.config.user,
        pass: params.config.pass,
      },
    });
    const info = await transporter.sendMail({
      from: params.config.from,
      to: params.to.join(', '),
      subject: params.subject,
      html: params.html,
      text: params.text,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
    });
    return {
      sent: true,
      id: info.messageId,
      provider: 'smtp',
      fromAddress: params.config.from,
    };
  } catch (err) {
    return {
      sent: false,
      provider: 'smtp',
      fromAddress: params.config.from,
      error: err instanceof Error ? err.message : 'SMTP email delivery failed.',
    };
  }
}

async function sendViaBrevo(params: {
  config: NonNullable<ReturnType<typeof getBrevoConfig>>;
  to: string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<EmailSendResult> {
  try {
    const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': params.config.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: params.config.fromName, email: params.config.fromEmail },
        to: params.to.map((email) => ({ email })),
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
        ...(params.replyTo ? { replyTo: { email: params.replyTo } } : {}),
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (!resp.ok) {
      return {
        sent: false,
        provider: 'brevo',
        fromAddress: `${params.config.fromName} <${params.config.fromEmail}>`,
        error: json.message || `Brevo API error (${resp.status})`,
      };
    }
    return {
      sent: true,
      id: json.messageId,
      provider: 'brevo',
      fromAddress: `${params.config.fromName} <${params.config.fromEmail}>`,
    };
  } catch (err) {
    return {
      sent: false,
      provider: 'brevo',
      fromAddress: `${params.config.fromName} <${params.config.fromEmail}>`,
      error: err instanceof Error ? err.message : 'Unable to reach Brevo Email API.',
    };
  }
}

export async function sendTransactionalEmail(params: {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
}): Promise<EmailSendResult> {
  const resendKey = getResendApiKey();
  const resendFrom = getResendFromAddress();
  const smtpConfig = getSmtpConfig();
  const brevoConfig = getBrevoConfig();

  const recipients = (Array.isArray(params.to) ? params.to : [params.to])
    .map((addr) => addr.trim().toLowerCase())
    .filter((addr) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr));

  if (recipients.length === 0) {
    return {
      sent: false,
      provider: 'not_configured',
      fromAddress: resendFrom,
      error: 'No valid recipient email address provided.',
    };
  }

  if (!resendKey && !smtpConfig && !brevoConfig) {
    return {
      sent: false,
      provider: 'not_configured',
      fromAddress: resendFrom,
      error:
        'No email delivery credentials configured (RESEND_API_KEY, GMAIL_APP_PASSWORD, or BREVO_API_KEY).',
    };
  }

  // Delivery order guarantees the email actually reaches the signing-up person's own inbox:
  // 1) Resend with a verified custom domain (Lovable default)
  // 2) Gmail / Custom SMTP (Nodemailer) — delivers to any recipient with no custom domain required
  // 3) Brevo REST API — delivers to any recipient
  // 4) Resend sandbox (onboarding@resend.dev) if no SMTP/Brevo fallback is configured
  const attempts: Array<() => Promise<EmailSendResult>> = [];
  if (resendKey && hasCustomVerifiedResendFrom()) {
    attempts.push(() =>
      sendViaResend({
        apiKey: resendKey,
        fromAddress: resendFrom,
        to: recipients,
        subject: params.subject,
        html: params.html,
        text: params.text,
        replyTo: params.replyTo,
      })
    );
  }
  if (smtpConfig) {
    attempts.push(() =>
      sendViaSmtp({
        config: smtpConfig,
        to: recipients,
        subject: params.subject,
        html: params.html,
        text: params.text,
        replyTo: params.replyTo,
      })
    );
  }
  if (brevoConfig) {
    attempts.push(() =>
      sendViaBrevo({
        config: brevoConfig,
        to: recipients,
        subject: params.subject,
        html: params.html,
        text: params.text,
        replyTo: params.replyTo,
      })
    );
  }
  if (resendKey && !hasCustomVerifiedResendFrom()) {
    attempts.push(() =>
      sendViaResend({
        apiKey: resendKey,
        fromAddress: resendFrom,
        to: recipients,
        subject: params.subject,
        html: params.html,
        text: params.text,
        replyTo: params.replyTo,
      })
    );
  }

  let lastFailure: EmailSendResult = {
    sent: false,
    provider: 'not_configured',
    fromAddress: resendFrom,
    error: 'Email delivery failed.',
  };

  for (const run of attempts) {
    const res = await run();
    if (res.sent) return res;
    lastFailure = res;
  }

  return lastFailure;
}

export async function sendVerificationCodeEmail(params: {
  to: string;
  code: string;
  fullName?: string;
}): Promise<EmailSendResult> {
  const applicant = params.fullName?.trim() || 'Applicant';
  const html = renderSchoolEmailHtml({
    badge: 'Email Verification',
    heading: 'Verify your email address',
    greeting: `Hello ${applicant},`,
    paragraphs: [
      'Use the 6-digit verification code below to confirm your email address and finish creating your GS Karuganda portal account.',
    ],
    highlightLabel: '6-Digit Verification Code',
    highlightValue: params.code,
    highlightSub:
      'Sent exclusively to the person creating this account. Expires in 15 minutes.',
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: 'GS Karuganda Email Verification Code',
    html,
    text: `Hello ${applicant}, your GS Karuganda email verification code is ${params.code}. It expires in 15 minutes.`,
  });
}

export async function sendWelcomeEmail(params: {
  to: string;
  fullName: string;
  roleLabel: string;
  studentRegNo?: string;
  pendingApproval?: boolean;
}): Promise<EmailSendResult> {
  const paragraphs = [
    `Your GS Karuganda ${params.roleLabel} account is now registered with verified email access.`,
  ];
  if (params.pendingApproval) {
    paragraphs.push(
      'Your staff account is currently pending approval from the GS Karuganda School Administrator. You will receive an update once approved.'
    );
  } else {
    paragraphs.push(
      'You can now sign in anytime to view school announcements, records, fees, and direct messages.'
    );
  }

  const html = renderSchoolEmailHtml({
    badge: 'Welcome to GS Karuganda',
    heading: `${params.roleLabel} Account Created`,
    greeting: `Hello ${params.fullName},`,
    paragraphs,
    ...(params.studentRegNo
      ? {
          highlightLabel: 'Linked Student Registration No.',
          highlightValue: params.studentRegNo,
        }
      : {}),
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: `Welcome to GS Karuganda (${params.roleLabel})`,
    html,
    text: `Hello ${params.fullName}, ${paragraphs.join(' ')}`,
  });
}

export async function sendAdmissionConfirmationEmail(params: {
  to: string;
  parentName: string;
  studentName: string;
  applyingClass: string;
  trackingCode: string;
}): Promise<EmailSendResult> {
  const html = renderSchoolEmailHtml({
    badge: 'Admissions Office',
    heading: 'Application Received',
    greeting: `Dear ${params.parentName},`,
    paragraphs: [
      `We have received the admission application for ${params.studentName} (${params.applyingClass}) at Groupe Scolaire Karuganda.`,
      'Use your tracking code below on the GS Karuganda Admissions page to follow the review status.',
    ],
    highlightLabel: 'Application Tracking Code',
    highlightValue: params.trackingCode,
    highlightSub: `Applicant: ${params.studentName} · Class: ${params.applyingClass}`,
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: `GS Karuganda Admission Received · ${params.trackingCode}`,
    html,
    text: `Dear ${params.parentName}, we received the admission application for ${params.studentName} (${params.applyingClass}). Tracking code: ${params.trackingCode}.`,
  });
}

export async function sendAdmissionDecisionEmail(params: {
  to: string;
  parentName: string;
  studentName: string;
  applyingClass: string;
  trackingCode: string;
  status: string;
  enrolledStudentRegNo?: string;
}): Promise<EmailSendResult> {
  const paragraphs = [
    `The admission application (${params.trackingCode}) for ${params.studentName} applying to ${params.applyingClass} has been updated to: ${params.status}.`,
  ];
  if (params.enrolledStudentRegNo) {
    paragraphs.push(
      `Your child has been officially enrolled. Use the Student Registration Number below when linking your Parent Portal or activating the Student Portal.`
    );
  }

  const html = renderSchoolEmailHtml({
    badge: 'Admissions Update',
    heading: `Admission Status: ${params.status}`,
    greeting: `Dear ${params.parentName},`,
    paragraphs,
    highlightLabel: params.enrolledStudentRegNo ? 'Assigned Student Reg. No.' : 'Tracking Reference',
    highlightValue: params.enrolledStudentRegNo || params.trackingCode,
    highlightSub: `Application Status: ${params.status}`,
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: `GS Karuganda Admission Update (${params.status}) · ${params.trackingCode}`,
    html,
    text: `Dear ${params.parentName}, ${paragraphs.join(' ')}`,
  });
}

export async function sendTeacherStatusEmail(params: {
  to: string;
  fullName: string;
  staffRole: string;
  status: 'Approved' | 'Declined';
}): Promise<EmailSendResult> {
  const isApproved = params.status === 'Approved';
  const html = renderSchoolEmailHtml({
    badge: 'Staff Administration',
    heading: isApproved ? 'Staff Account Approved' : 'Staff Application Update',
    greeting: `Hello ${params.fullName},`,
    paragraphs: isApproved
      ? [
          `Your GS Karuganda ${params.staffRole} account has been approved by the School Administrator.`,
          'You can now sign in to access your classes, student rosters, marks, and school messaging.',
        ]
      : [
          `Your GS Karuganda ${params.staffRole} registration was declined by the School Administrator.`,
          'Please contact the school administration office if you believe this was an error.',
        ],
    highlightLabel: 'Staff Status',
    highlightValue: params.status,
    highlightSub: `Assigned Role: ${params.staffRole}`,
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: `GS Karuganda Staff Account ${params.status}`,
    html,
    text: `Hello ${params.fullName}, your GS Karuganda ${params.staffRole} account status is now ${params.status}.`,
  });
}

export async function sendFeePaymentReceiptEmail(params: {
  to: string;
  guardianName: string;
  studentName: string;
  regNo: string;
  amountRwf: number;
  term: string;
  method: string;
  reference: string;
  remainingBalanceRwf: number;
}): Promise<EmailSendResult> {
  const html = renderSchoolEmailHtml({
    badge: 'Bursar & Tuition Receipt',
    heading: 'Tuition Fee Payment Recorded',
    greeting: `Dear ${params.guardianName},`,
    paragraphs: [
      `A tuition payment of ${params.amountRwf.toLocaleString()} RWF (${params.method}) has been recorded for ${params.studentName} (${params.regNo}) for ${params.term}.`,
      `Remaining term balance: ${Math.max(0, params.remainingBalanceRwf).toLocaleString()} RWF.`,
    ],
    highlightLabel: 'Receipt Reference',
    highlightValue: params.reference,
    highlightSub: `Paid: ${params.amountRwf.toLocaleString()} RWF · Balance: ${Math.max(0, params.remainingBalanceRwf).toLocaleString()} RWF`,
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: `GS Karuganda Tuition Receipt · ${params.reference}`,
    html,
    text: `Dear ${params.guardianName}, payment of ${params.amountRwf.toLocaleString()} RWF (${params.method}, ref ${params.reference}) was recorded for ${params.studentName} (${params.regNo}). Remaining balance: ${Math.max(0, params.remainingBalanceRwf).toLocaleString()} RWF.`,
  });
}

export async function sendCustomAdminEmail(params: {
  to: string;
  subject: string;
  message: string;
  senderName: string;
}): Promise<EmailSendResult> {
  const paragraphs = params.message
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const html = renderSchoolEmailHtml({
    badge: 'Official School Communication',
    heading: params.subject,
    greeting: 'Dear Recipient,',
    paragraphs: paragraphs.length > 0 ? paragraphs : [params.message],
    footerNote: `Sent by ${params.senderName} · Groupe Scolaire Karuganda Administration`,
  });

  return sendTransactionalEmail({
    to: params.to,
    subject: params.subject,
    html,
    text: params.message,
  });
}
