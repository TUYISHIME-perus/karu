import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getLanguageCookie, setLanguageCookie } from './cookies';
import { translateTextToKinyarwanda } from './kinyarwandaDict';
import {
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type CamisDecision,
  type DeliberationVerdict,
  type GradeRecord,
  type TeacherStaffRole,
} from '../types/school';

export type AppLang = 'eng' | 'kiny';

const STORAGE_KEY = 'gs_karuganda_lang';

const TRANSLATIONS: Record<AppLang, Record<string, string>> = {
  eng: {
    'nav.academics': 'Academics',
    'nav.announcements': 'Announcements',
    'nav.admissions': 'Admissions',
    'nav.contact': 'Contact',
    'auth.signIn': 'Sign In',
    'auth.parentSignUp': 'Parent Sign Up',
    'auth.studentSignUp': 'Student Sign Up',
    'auth.teacherSignUp': 'Teacher Sign Up',
    'auth.schoolPortal': 'GS Karuganda Portal',
    'auth.staffRole': 'School Responsibility / Staff Role',
    'auth.emailOrPhone': 'Email Address, Phone, or Student Reg. No. *',
    'auth.emailOrPhonePlaceholder': 'name@example.com, +250 788 ..., or GSK-2026-001',
    'auth.password': 'Password *',
    'auth.passwordPlaceholder': 'Enter your password',
    'auth.signInBtn': 'Sign In to Portal',
    'auth.signingIn': 'Signing in...',
    'auth.signInDesc':
      'Sign in with your email, phone number, or Student Reg. No. and password. The Director of the School reaches the full SMS Dashboard, approved Teachers (including Director of Studies on the Academic Bridge & Director of Discipline) reach their workspaces, Students reach the Student Portal, and Parents reach the Parent Portal.',
    'portal.schoolSite': 'School Site',
    'portal.publicWebsite': 'Public Website',
    'portal.signOut': 'Sign Out',
    'portal.parentPortal': 'Parent Portal',
    'portal.studentPortal': 'Student Portal',
    'portal.teacherPortal': 'Teacher Portal',
    'portal.academicBridge': 'Academic Bridge (DOS)',
    'portal.disciplineCommand': 'Discipline & Conduct (DOD)',
    'portal.adminDashboard': 'Open Director Dashboard',
    'portal.directorOfSchool': 'Director of the School',
    'portal.refresh': 'Refresh',
    'hero.badge': 'Excellence · Discipline · Service · Karuganda Sector',
    'hero.title': 'Groupe Scolaire Karuganda — Nursery, Primary & Humanity & Politics',
    'hero.subtitle':
      'A disciplined academic institution serving Nursery (N1–N3), Primary (P1–P6), and Upper Secondary Humanity & Politics (Stream 2, S4–S6) with transparent term tracking for every family.',
    'hero.applyBtn': 'Apply for Admission',
    'hero.parentPortalBtn': 'Open Parent Portal',
    'gallery.title': 'Campus Life & Photography',
    'gallery.browseBtn': 'Browse Campus Photo Gallery',
    'gallery.disabledNotice':
      'Campus Photo Gallery uploads & gallery link are currently disabled for visitors.',
    'report.headerTitle': 'Official Term Report Card',
    'report.print': 'Print Report',
    'report.transcript': 'Academic Assessment Transcript',
    'report.learnerName': 'Learner Name',
    'report.guardian': 'Guardian',
    'report.termAverage': 'Term Average',
    'report.discipline': 'Discipline',
    'report.attendanceRate': 'Attendance Rate',
    'report.subject': 'Subject',
    'report.max': 'Max',
    'report.score': 'Score',
    'report.grade': 'Grade',
    'report.remark': 'Teacher Remark',
    'report.disciplineRow': 'Discipline & Conduct',
    'report.overallMean': 'Overall Mean Percentage',
    'report.camisHeading': 'CAMIS Deliberation Rules & Official Comment',
    'report.camisRuleNote':
      'Per CAMIS standards: every subject must be at least 50% for a student to be Competent, with at least 24/40 (60%) conduct required for first-setting promotion.',
    'report.camisDecision.promoted': 'Promoted on First Setting',
    'report.camisDecision.repeatAfter': 'Repeat after Assessment',
    'report.camisDecision.dismissed': 'Dismissed',
    'report.camisDecision.advised': 'Advised to Repeat',
    'report.commentLabel': 'Deliberation Comment',
    'report.signaturesHeading': 'Official Signatures & Verification',
    'report.sigClassTeacher': 'Class Teacher Signature',
    'report.sigDirector': 'Director of Studies / Head Teacher & Stamp',
    'report.sigParent': 'Parent / Guardian Signature',
    'report.sigDate': 'Date Issued',
    'report.verifiedBy': 'Verified by Office of the Director of Studies · GS Karuganda',
    'chat.launcher': 'Chat with Admin',
    'chat.title': 'GS Karuganda Admin Desk',
    'chat.subtitle': 'Live messaging with School Administration',
    'chat.nameLabel': 'Your Name *',
    'chat.namePlaceholder': 'Your full name',
    'chat.contactLabel': 'Phone Number (for Admin reply) *',
    'chat.contactPlaceholder': '+250 788 123 456 or 0788 123 456',
    'chat.messagePlaceholder': 'Write your message to the school admin...',
    'chat.send': 'Send',
    'chat.emptyHint': 'Enter your phone number and message below. When the School Admin replies, the response is sent live here and to your phone number.',
    'chat.resolvedNotice': 'Marked as resolved by Admin. Send a new message anytime to reopen.',
  },
  kiny: {
    'nav.academics': 'Amasomo',
    'nav.announcements': 'Amatangazo',
    'nav.admissions': 'Kwiyandikisha',
    'nav.contact': 'Tuvugishe',
    'auth.signIn': 'Injira',
    'auth.parentSignUp': 'Kwiyandikisha (Umubyeyi)',
    'auth.studentSignUp': 'Kwiyandikisha (Umunyeshuri)',
    'auth.teacherSignUp': 'Kwiyandikisha (Umwarimu)',
    'auth.schoolPortal': 'Irembo rya GS Karuganda',
    'auth.staffRole': 'Inshingano ku Ishuri',
    'auth.emailOrPhone': 'Imeri, Telefoni, cyangwa Nimero y’Umunyeshuri *',
    'auth.emailOrPhonePlaceholder': 'izina@example.com, +250 788 ..., cyangwa GSK-2026-001',
    'auth.password': 'Ijambobanga (Password) *',
    'auth.passwordPlaceholder': 'Andika ijambobanga ryawe',
    'auth.signInBtn': 'Injira mu Irembo',
    'auth.signingIn': 'Kwinjira birimo gukorwa...',
    'auth.signInDesc':
      'Injira ukoresheje imeri, telefoni, cyangwa Reg. No. y’umunyeshuri n’ijambobanga. Umuyobozi w’Ishuri ajya muri Dashboard yuzuye, Abarimu bemewe (barimo DOS ku Kiraro cy’Amasomo & DOD mu Kinyabupfura) bajya mu irembo ryabo, Abanyeshuri bakajya mu Irembo ry’Umunyeshuri, n’Ababyeyi bakajya mu Irembo ry’Umubyeyi.',
    'portal.schoolSite': 'Urubuga rw’Ishuri',
    'portal.publicWebsite': 'Urubuga Rusange',
    'portal.signOut': 'Sohoka',
    'portal.parentPortal': 'Irembo ry’Umubyeyi',
    'portal.studentPortal': 'Irembo ry’Umunyeshuri',
    'portal.teacherPortal': 'Irembo ry’Umwarimu',
    'portal.academicBridge': 'Ikiraro cy’Amasomo (DOS)',
    'portal.disciplineCommand': 'Ikinyabupfura n’Imyitwarire (DOD)',
    'portal.adminDashboard': 'Ibiro by’Umuyobozi w’Ishuri',
    'portal.directorOfSchool': 'Umuyobozi w’Ishuri',
    'portal.refresh': 'Vugurura',
    'hero.badge': 'Ubuhanga · Ikinyabupfura · Umurimo · Umurenge wa Karuganda',
    'hero.title': 'Groupe Scolaire Karuganda — Incuke, Abanza na Humanity & Politics',
    'hero.subtitle':
      'Ikigo cy’uburezi cyigisha mu mashuri y’Incuke (N1–N3), Abanza (P1–P6), n’Ayisumbuye muri Humanity & Politics (Stream 2, S4–S6) gifite gahunda isobanutse yo gukurikirana abanyeshuri.',
    'hero.applyBtn': 'Saba Kwinjira mu Ishuri',
    'hero.parentPortalBtn': 'Fungura Irembo ry’Umubyeyi',
    'gallery.title': 'Ubuzima ku Ishuri n’Amafoto',
    'gallery.browseBtn': 'Reba Amafoto y’Ishuri (Gallery)',
    'gallery.disabledNotice':
      'Amafoto yo muri Gallery ubu afunzwe ku basuye urubuga n’ubuyobozi.',
    'report.headerTitle': 'Indangamanota y’Igihembwe',
    'report.print': 'Sohora Indangamanota',
    'report.transcript': 'Inyandiko y’Amanota y’Igihembwe',
    'report.learnerName': 'Amazina y’Umunyeshuri',
    'report.guardian': 'Umubyeyi / Umurera',
    'report.termAverage': 'Impuzandengo',
    'report.discipline': 'Imyitwarire',
    'report.attendanceRate': 'Kwitabira Ishuri',
    'report.subject': 'Isomo',
    'report.max': 'Ayashoboka',
    'report.score': 'Ayabonetse',
    'report.grade': 'Icyiciro',
    'report.remark': 'Icyo Umwarimu Avuga',
    'report.disciplineRow': 'Imyitwarire n’Ikinyabupfura',
    'report.overallMean': 'Impuzandengo Rusange (%)',
    'report.camisHeading': 'Amabwiriza ya CAMIS n’Umwanzuro w’Inama',
    'report.camisRuleNote':
      'Hakurikijwe amabwiriza ya CAMIS: umunyeshuri agomba kugira nibura 50% muri buri somo ryose kugira ngo abe Competent, n’imyitwarire nibura 24/40 (60%) kugira ngo yimurwe bwa mbere.',
    'report.camisDecision.promoted': 'Yimuriwe mu cyiciro gikurikira (Promoted on First Setting)',
    'report.camisDecision.repeatAfter': 'Gusibira nyuma y’isuzuma (Repeat after Assessment)',
    'report.camisDecision.dismissed': 'Yirukanwe ku ishuri (Dismissed)',
    'report.camisDecision.advised': 'Agiriwe inama yo gusibira (Advised to Repeat)',
    'report.commentLabel': 'Icyemezo cy’Inama (Comment)',
    'report.signaturesHeading': 'Imikono n’Icyemezo cya Oficiali',
    'report.sigClassTeacher': 'Umukono w’Umwarimu w’Ishuri',
    'report.sigDirector': 'Umukono w’Ushinzwe Amasomo / Umuyobozi & Kashe',
    'report.sigParent': 'Umukono w’Umubyeyi / Umurera',
    'report.sigDate': 'Itariki',
    'report.verifiedBy': 'Byemejwe n’Ibiro bishinzwe Amasomo (DOS) · GS Karuganda',
    'chat.launcher': 'Vugana n’Umuyobozi',
    'chat.title': 'Ibiro by’Umuyobozi · GS Karuganda',
    'chat.subtitle': 'Ubutumwa bw’ako kanya n’ubuyobozi bw’ishuri',
    'chat.nameLabel': 'Amazina yawe *',
    'chat.namePlaceholder': 'Amazina yawe yose',
    'chat.contactLabel': 'Nimero ya Telefoni (yo kohererezwaho igisubizo) *',
    'chat.contactPlaceholder': '+250 788 123 456 cyangwa 0788 123 456',
    'chat.messagePlaceholder': 'Andikira umuyobozi w’ishuri ubutumwa bwawe...',
    'chat.send': 'Ohereza',
    'chat.emptyHint': 'Shyiramo nimero ya telefoni n’ubutumwa bwawe. Umuyobozi nasubiza, igisubizo kizoherezwa hano no kuri telefoni yawe.',
    'chat.resolvedNotice': 'Ikiganiro cyasojwe n’Umuyobozi. Ohereza ubundi butumwa kugira ngo wongere ufungure.',
  },
};

export function formatStaffRoleLabel(role: TeacherStaffRole | undefined, lang: AppLang): string {
  const r = role || 'Just Teacher';
  if (lang === 'eng') return r;
  switch (r) {
    case 'Director of Discipline':
      return 'Ushinzwe Imyitwarire (Director of Discipline)';
    case 'Director of Studies':
      return 'Ushinzwe Amasomo (Director of Studies)';
    case 'Patron':
      return 'Patron (Ushinzwe Abahungu)';
    case 'Matron':
      return 'Matron (Ushinzwe Abakobwa)';
    default:
      return 'Umwarimu (Just Teacher)';
  }
}

export function formatCamisDecisionLabel(decision: CamisDecision, lang: AppLang): string {
  if (lang === 'eng') return decision;
  switch (decision) {
    case 'Promoted on First Setting':
      return TRANSLATIONS.kiny['report.camisDecision.promoted'];
    case 'Repeat after Assessment':
      return TRANSLATIONS.kiny['report.camisDecision.repeatAfter'];
    case 'Dismissed':
      return TRANSLATIONS.kiny['report.camisDecision.dismissed'];
    case 'Advised to Repeat':
      return TRANSLATIONS.kiny['report.camisDecision.advised'];
  }
}

export function computeCamisEvaluation(
  grades: GradeRecord[],
  term: AcademicTerm | string,
  disciplineFinalScore: number,
  override?: DeliberationVerdict | null,
  expectedSubjectCount?: number,
  lang: AppLang = 'eng'
): {
  decision: CamisDecision;
  average: number;
  failedSubjects: number;
  competentSubjects: number;
  totalSubjects: number;
  isCompetent: boolean;
  isManualOverride: boolean;
  comment: string;
} {
  const termGrades = grades.filter((g) => g.term === term);
  const average =
    termGrades.length > 0
      ? Math.round((termGrades.reduce((sum, g) => sum + g.score, 0) / termGrades.length) * 10) / 10
      : 0;
  const failedSubjects = termGrades.filter((g) => g.score < 50).length;
  const competentSubjects = termGrades.filter((g) => g.score >= 50).length;
  const totalSubjects =
    expectedSubjectCount && expectedSubjectCount > termGrades.length
      ? expectedSubjectCount
      : termGrades.length;
  const allSubjectsScored =
    termGrades.length > 0 && (!expectedSubjectCount || termGrades.length >= expectedSubjectCount);
  const isCompetent = allSubjectsScored && failedSubjects === 0 && disciplineFinalScore >= 24;
  const termLabel = lang === 'kiny' ? translateTextToKinyarwanda(String(term)) : String(term);

  if (override) {
    return {
      decision: override.decision,
      average,
      failedSubjects,
      competentSubjects,
      totalSubjects,
      isCompetent,
      isManualOverride: true,
      comment:
        override.comment ||
        (lang === 'kiny'
          ? `Umwanzuro w’inama washyizweho na ${override.updatedBy} hakurikijwe amabwiriza ya CAMIS.`
          : `Deliberation verdict set by ${override.updatedBy} under CAMIS guidelines.`),
    };
  }

  let decision: CamisDecision = 'Promoted on First Setting';
  let comment =
    lang === 'kiny'
      ? `Ashoboye mu masomo yose ${termGrades.length} (impuzandengo ${average}%, imyitwarire ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}).`
      : `Competent across all ${termGrades.length} subject(s) (${average}% academic mean, ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE} discipline).`;

  if (disciplineFinalScore < 16 || (termGrades.length > 0 && average < 30 && disciplineFinalScore < 20)) {
    decision = 'Dismissed';
    comment =
      lang === 'kiny'
        ? `Ntiyujuje ibipimo bya CAMIS mu myitwarire no mu masomo (imyitwarire ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}${termGrades.length > 0 ? `, impuzandengo ${average}%` : ''}).`
        : `CAMIS conduct & performance threshold not met (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE} conduct${termGrades.length > 0 ? `, ${average}% mean` : ''}).`;
  } else if (termGrades.length > 0 && (average < 40 || (disciplineFinalScore < 24 && average < 60))) {
    decision = 'Advised to Repeat';
    comment =
      lang === 'kiny'
        ? `Ntiyujuje ibisabwa na CAMIS mu masomo cyangwa imyitwarire (impuzandengo ${average}%, imyitwarire ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}). Agiriwe inama yo gusibira.`
        : `CAMIS academic/conduct requirement not satisfied (${average}% mean, ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE} discipline). Advised to repeat level.`;
  } else if (termGrades.length > 0 && (average < 50 || failedSubjects >= 1)) {
    decision = 'Repeat after Assessment';
    comment =
      lang === 'kiny'
        ? `Ntaratsinda bihagije muri CAMIS: afite amasomo ${failedSubjects} ari munsi ya 50% (impuzandengo ${average}%). Agomba gutsinda amasomo yose kuri >= 50%.`
        : `Not Yet Competent under CAMIS: ${failedSubjects} subject(s) below 50% (${average}% mean). Must pass all subjects at >= 50%.`;
  } else if (termGrades.length > 0 && disciplineFinalScore < 24) {
    decision = 'Advised to Repeat';
    comment =
      lang === 'kiny'
        ? `Imyitwarire iri munsi ya 60% (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}) mu nama ya CAMIS.`
        : `Conduct standing below 60% (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}) for CAMIS deliberation.`;
  } else if (termGrades.length === 0 && disciplineFinalScore < 24) {
    decision = 'Advised to Repeat';
    comment =
      lang === 'kiny'
        ? `Imyitwarire iri munsi ya 60% (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}).`
        : `Conduct standing below 60% (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}).`;
  } else if (termGrades.length === 0) {
    comment =
      lang === 'kiny'
        ? `Nta manota arashyirwamo muri ${termLabel} (imyitwarire ${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE}).`
        : `No marks entered yet for ${term} (${disciplineFinalScore}/${DISCIPLINE_MAX_SCORE} discipline).`;
  } else if (!allSubjectsScored) {
    decision = 'Repeat after Assessment';
    comment =
      lang === 'kiny'
        ? `Amanota ya CAMIS ntaruzura (amasomo ${termGrades.length}/${totalSubjects} yandikiwe amanota). Amasomo yose agomba kugera >= 50%.`
        : `Incomplete CAMIS subject marks (${termGrades.length}/${totalSubjects} subjects scored). All subjects must reach >= 50% to be Competent.`;
  }

  return {
    decision,
    average,
    failedSubjects,
    competentSubjects,
    totalSubjects,
    isCompetent,
    isManualOverride: false,
    comment,
  };
}

const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label', 'alt'] as const;
const SKIP_TAG_NAMES = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'NOSCRIPT', 'TEXTAREA']);

const textRegistry = new WeakMap<Text, { original: string; translated: string }>();
const attrRegistry = new WeakMap<Element, Map<string, { original: string; translated: string }>>();

function isInsideSkippedSubtree(node: Node | null): boolean {
  let cur: Node | null = node;
  while (cur) {
    if (cur.nodeType === Node.ELEMENT_NODE) {
      const el = cur as Element;
      if (SKIP_TAG_NAMES.has(el.tagName)) return true;
      if (el.getAttribute('data-no-translate') === 'true') return true;
    }
    cur = cur.parentNode;
  }
  return false;
}

function applyKinyarwandaToTextNode(node: Text) {
  const current = node.nodeValue;
  if (!current || !current.trim()) return;
  if (isInsideSkippedSubtree(node.parentNode)) return;

  const existing = textRegistry.get(node);
  if (existing && current === existing.translated) return;

  const original = current;
  const translated = translateTextToKinyarwanda(original);
  if (translated !== original) {
    textRegistry.set(node, { original, translated });
    node.nodeValue = translated;
  } else if (existing) {
    textRegistry.delete(node);
  }
}

function restoreTextNode(node: Text) {
  const existing = textRegistry.get(node);
  if (!existing) return;
  if (node.nodeValue === existing.translated) {
    node.nodeValue = existing.original;
  }
  textRegistry.delete(node);
}

function applyKinyarwandaToElementAttrs(el: Element) {
  if (SKIP_TAG_NAMES.has(el.tagName) || el.closest('[data-no-translate="true"]')) return;
  let attrMap = attrRegistry.get(el);

  for (const attr of TRANSLATABLE_ATTRS) {
    const val = el.getAttribute(attr);
    if (!val || !val.trim()) continue;
    const prev = attrMap?.get(attr);
    if (prev && val === prev.translated) continue;

    const translated = translateTextToKinyarwanda(val);
    if (translated !== val) {
      if (!attrMap) {
        attrMap = new Map();
        attrRegistry.set(el, attrMap);
      }
      attrMap.set(attr, { original: val, translated });
      el.setAttribute(attr, translated);
    } else if (prev) {
      attrMap?.delete(attr);
    }
  }
}

function restoreElementAttrs(el: Element) {
  const attrMap = attrRegistry.get(el);
  if (!attrMap) return;
  for (const [attr, entry] of attrMap.entries()) {
    if (el.getAttribute(attr) === entry.translated) {
      el.setAttribute(attr, entry.original);
    }
  }
  attrRegistry.delete(el);
}

function walkAndProcessSubtree(root: Node, mode: 'apply' | 'restore') {
  if (!root) return;
  if (root.nodeType === Node.TEXT_NODE) {
    if (mode === 'apply') applyKinyarwandaToTextNode(root as Text);
    else restoreTextNode(root as Text);
    return;
  }
  if (root.nodeType === Node.ELEMENT_NODE) {
    if (mode === 'apply') applyKinyarwandaToElementAttrs(root as Element);
    else restoreElementAttrs(root as Element);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (mode === 'apply') applyKinyarwandaToTextNode(node as Text);
      else restoreTextNode(node as Text);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      if (mode === 'apply') applyKinyarwandaToElementAttrs(node as Element);
      else restoreElementAttrs(node as Element);
    }
    node = walker.nextNode();
  }
}

function KinyarwandaDomTranslator({ lang }: { lang: AppLang }) {
  useEffect(() => {
    document.documentElement.lang = lang === 'kiny' ? 'rw' : 'en';
    const root = document.body;
    if (!root) return;

    if (lang === 'eng') {
      walkAndProcessSubtree(root, 'restore');
      return;
    }

    let isApplying = false;
    const runSafe = (fn: () => void) => {
      if (isApplying) return;
      isApplying = true;
      try {
        fn();
      } finally {
        isApplying = false;
      }
    };

    runSafe(() => walkAndProcessSubtree(root, 'apply'));

    const observer = new MutationObserver((mutations) => {
      if (isApplying) return;
      runSafe(() => {
        for (const m of mutations) {
          if (m.type === 'characterData') {
            if (m.target.nodeType === Node.TEXT_NODE) {
              applyKinyarwandaToTextNode(m.target as Text);
            }
          } else if (m.type === 'attributes') {
            if (m.target.nodeType === Node.ELEMENT_NODE) {
              applyKinyarwandaToElementAttrs(m.target as Element);
            }
          } else if (m.type === 'childList') {
            m.addedNodes.forEach((added) => walkAndProcessSubtree(added, 'apply'));
          }
        }
      });
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...TRANSLATABLE_ATTRS],
    });

    return () => {
      observer.disconnect();
    };
  }, [lang]);

  return null;
}

interface LanguageContextValue {
  lang: AppLang;
  setLang: (next: AppLang) => void;
  t: (key: string) => string;
  tr: (eng: string, kiny?: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'eng',
  setLang: () => undefined,
  t: (key) => TRANSLATIONS.eng[key] || key,
  tr: (eng) => eng,
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLang>(() => {
    const fromCookie = getLanguageCookie();
    if (fromCookie) return fromCookie;
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'kiny' || saved === 'eng') {
        setLanguageCookie(saved);
        return saved;
      }
      return 'eng';
    } catch {
      return 'eng';
    }
  });

  function setLang(next: AppLang) {
    setLangState(next);
    setLanguageCookie(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage failures in restricted contexts
    }
  }

  function t(key: string): string {
    return TRANSLATIONS[lang][key] || TRANSLATIONS.eng[key] || key;
  }

  function tr(eng: string, kiny?: string): string {
    if (lang === 'eng') return eng;
    return kiny ?? translateTextToKinyarwanda(eng);
  }

  return (
    <LanguageContext.Provider value={{ lang, setLang, t, tr }}>
      <KinyarwandaDomTranslator lang={lang} />
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function LanguageSwitcher({ compact = false }: { compact?: boolean }) {
  const { lang, setLang } = useLanguage();
  return (
    <div
      data-no-translate="true"
      className="inline-flex items-center border border-stone-300 rounded-md overflow-hidden bg-white shrink-0"
      role="group"
      aria-label="Language selection: English or Kinyarwanda"
    >
      <button
        type="button"
        onClick={() => setLang('eng')}
        title="English"
        className={`${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } font-medium transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'eng'
            ? 'bg-[#14532D] text-white'
            : 'text-stone-700 hover:bg-stone-100'
        }`}
      >
        ENG
      </button>
      <button
        type="button"
        onClick={() => setLang('kiny')}
        title="Kinyarwanda"
        className={`${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'
        } font-medium border-l border-stone-300 transition-colors cursor-pointer whitespace-nowrap ${
          lang === 'kiny'
            ? 'bg-[#14532D] text-white'
            : 'text-stone-700 hover:bg-stone-100'
        }`}
      >
        KINY
      </button>
    </div>
  );
}
