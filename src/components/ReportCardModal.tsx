import { CheckSquare, Printer, Square, X } from 'lucide-react';
import {
  computeCamisEvaluation,
  formatCamisDecisionLabel,
  LanguageSwitcher,
  useLanguage,
} from '../lib/i18n';
import {
  CAMIS_DECISIONS,
  DISCIPLINE_MAX_SCORE,
  type DeliberationVerdict,
  type DisciplineSummary,
  type GradeRecord,
  type Student,
} from '../types/school';
import { SchoolLogo } from './SchoolLogo';

interface ReportCardModalProps {
  student: Student;
  grades: GradeRecord[];
  attendanceRate?: number;
  discipline?: DisciplineSummary;
  deliberationVerdict?: DeliberationVerdict;
  term?: string;
  logoUrl?: string;
  expectedSubjectCount?: number;
  onClose: () => void;
}

function getDisciplineStanding(score: number, maxScore: number): string {
  const pct = maxScore > 0 ? (score / maxScore) * 100 : 100;
  if (pct >= 90) return 'Exemplary Conduct';
  if (pct >= 75) return 'Good Conduct';
  if (pct >= 60) return 'Fair Conduct';
  return 'Conduct Warning';
}

export function ReportCardModal({
  student,
  grades,
  attendanceRate,
  discipline,
  deliberationVerdict,
  term = 'Term II',
  logoUrl,
  expectedSubjectCount,
  onClose,
}: ReportCardModalProps) {
  const { lang, t } = useLanguage();
  const termGrades = grades.filter((g) => g.term === term);
  const average =
    termGrades.length > 0
      ? Math.round((termGrades.reduce((sum, g) => sum + g.score, 0) / termGrades.length) * 10) / 10
      : 0;
  const maxDisc = discipline?.maxScore ?? DISCIPLINE_MAX_SCORE;
  const discScore = discipline ? discipline.finalScore : maxDisc;
  const teacherDed = discipline?.teacherDeduction ?? 0;
  const adminDed = discipline?.adminClassDeduction ?? 0;

  const camis = computeCamisEvaluation(
    grades,
    term,
    discScore,
    deliberationVerdict,
    expectedSubjectCount,
    lang
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Academic Report Card for ${student.firstName} ${student.lastName}`}
    >
      <div className="bg-white border border-stone-200 rounded-lg w-full max-w-3xl shadow-xl overflow-hidden my-8">
        <div className="no-print flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-[#FAF9F6] gap-3">
          <p className="text-sm font-medium text-stone-700 truncate">
            {t('report.headerTitle')} · {student.regNo}
          </p>
          <div className="flex items-center gap-2.5 shrink-0">
            <LanguageSwitcher compact />
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-[#14532D] text-white rounded-md hover:bg-[#114224] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {t('report.print')}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report card"
              className="p-2 text-stone-500 hover:text-stone-900 rounded-md hover:bg-stone-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-8 space-y-6 text-[#1C1917]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-stone-200">
            <div className="flex items-center gap-4">
              <SchoolLogo logoUrl={logoUrl} size="md" />
              {student.photoUrl && (
                <img
                  src={student.photoUrl}
                  alt={`${student.firstName} ${student.lastName}`}
                  referrerPolicy="no-referrer"
                  className="w-16 h-16 rounded-md object-cover border border-stone-200 shrink-0"
                />
              )}
              <div>
                <p className="text-xs uppercase tracking-widest text-stone-500 font-medium">
                  Republic of Rwanda · Karuganda Sector
                </p>
                <h2 className="font-serif text-2xl font-semibold text-[#14532D] mt-1">
                  Groupe Scolaire Karuganda
                </h2>
                <p className="text-sm text-stone-600 mt-0.5">
                  {t('report.transcript')} — {term}, 2026
                </p>
              </div>
            </div>
            <div className="text-left sm:text-right font-mono text-xs text-stone-600 tabular-nums">
              <p>Reg. No: {student.regNo}</p>
              <p>Class: {student.className} {student.stream}</p>
              <p>Level: {student.level}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 py-3 border-b border-stone-200 text-sm">
            <div>
              <p className="text-xs text-stone-500">{t('report.learnerName')}</p>
              <p className="font-semibold mt-0.5">
                {student.firstName} {student.lastName}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{t('report.guardian')}</p>
              <p className="font-medium mt-0.5">{student.guardianName}</p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{t('report.termAverage')}</p>
              <p className="font-mono font-semibold text-[#14532D] tabular-nums mt-0.5">
                {termGrades.length > 0 ? `${average}%` : 'Pending'}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{t('report.discipline')}</p>
              <p
                className={`font-mono font-semibold tabular-nums mt-0.5 ${
                  discScore < maxDisc * 0.75 ? 'text-red-700' : 'text-[#14532D]'
                }`}
              >
                {discScore} / {maxDisc}
              </p>
            </div>
            <div>
              <p className="text-xs text-stone-500">{t('report.attendanceRate')}</p>
              <p className="font-mono font-semibold tabular-nums mt-0.5">
                {typeof attendanceRate === 'number' ? `${attendanceRate}%` : 'Recorded'}
              </p>
            </div>
          </div>

          {termGrades.length === 0 ? (
            <div className="py-8 text-center border border-dashed border-stone-200 rounded-md">
              <p className="text-sm text-stone-600">
                No assessment marks recorded for {term} yet. Discipline standing: {discScore}/{maxDisc}.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="border-b border-stone-300 text-xs text-stone-500">
                    <th className="py-2.5 text-left font-medium">{t('report.subject')}</th>
                    <th className="py-2.5 text-right font-medium">{t('report.max')}</th>
                    <th className="py-2.5 text-right font-medium">{t('report.score')}</th>
                    <th className="py-2.5 text-center font-medium">{t('report.grade')}</th>
                    <th className="py-2.5 text-left font-medium pl-4">CAMIS Status</th>
                    <th className="py-2.5 text-left font-medium pl-4">{t('report.remark')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {termGrades.map((g) => {
                    const isSubjectCompetent = g.score >= 50;
                    return (
                      <tr key={g.id} className="h-10">
                        <td className="py-2 font-medium text-stone-900">{g.subject}</td>
                        <td className="py-2 text-right font-mono tabular-nums text-stone-500">
                          {g.maxScore}
                        </td>
                        <td
                          className={`py-2 text-right font-mono tabular-nums font-semibold ${
                            isSubjectCompetent ? 'text-stone-900' : 'text-red-700'
                          }`}
                        >
                          {g.score}
                        </td>
                        <td
                          className={`py-2 text-center font-mono font-semibold ${
                            isSubjectCompetent ? 'text-[#14532D]' : 'text-red-700'
                          }`}
                        >
                          {g.gradeLetter}
                        </td>
                        <td className="py-2 pl-4">
                          <span
                            className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded ${
                              isSubjectCompetent
                                ? 'bg-emerald-50 text-[#14532D] border border-emerald-200'
                                : 'bg-red-50 text-red-700 border border-red-200'
                            }`}
                          >
                            {isSubjectCompetent ? 'Competent' : 'Not Yet Competent'}
                          </span>
                        </td>
                        <td className="py-2 pl-4 text-stone-600">{g.remark}</td>
                      </tr>
                    );
                  })}
                  <tr className="h-10 bg-[#FAF9F6]">
                    <td className="py-2 font-medium text-stone-900">
                      {t('report.disciplineRow')}
                      {(teacherDed > 0 || adminDed > 0) && (
                        <span className="block text-[11px] text-stone-500 font-normal">
                          Base {maxDisc}
                          {teacherDed > 0 ? ` − ${teacherDed} teacher deduction` : ''}
                          {adminDed > 0 ? ` − ${adminDed} class deliberation` : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-stone-500">
                      {maxDisc}
                    </td>
                    <td
                      className={`py-2 text-right font-mono tabular-nums font-semibold ${
                        discScore < 24 ? 'text-red-700' : 'text-[#14532D]'
                      }`}
                    >
                      {discScore}
                    </td>
                    <td className="py-2 text-center font-mono font-semibold text-[#14532D]">
                      {discScore >= 34 ? 'A' : discScore >= 28 ? 'B' : discScore >= 24 ? 'C' : 'D'}
                    </td>
                    <td className="py-2 pl-4">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[11px] font-medium rounded ${
                          discScore >= 24
                            ? 'bg-emerald-50 text-[#14532D] border border-emerald-200'
                            : 'bg-red-50 text-red-700 border border-red-200'
                        }`}
                      >
                        {discScore >= 24 ? 'Competent Conduct' : 'Low for Deliberation'}
                      </span>
                    </td>
                    <td className="py-2 pl-4 text-stone-600">
                      {getDisciplineStanding(discScore, maxDisc)}
                    </td>
                  </tr>
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-stone-300 bg-[#FAF9F6]">
                    <td className="py-3 font-semibold">{t('report.overallMean')}</td>
                    <td className="py-3 text-right font-mono tabular-nums text-stone-500">100</td>
                    <td className="py-3 text-right font-mono tabular-nums font-bold text-[#14532D]">
                      {average}%
                    </td>
                    <td className="py-3 text-center font-mono font-bold text-[#14532D]">
                      {average >= 85 ? 'A' : average >= 70 ? 'B' : average >= 55 ? 'C' : average >= 50 ? 'D' : 'F'}
                    </td>
                    <td className="py-3 pl-4">
                      <span
                        className={`inline-flex px-2 py-0.5 text-[11px] font-semibold rounded ${
                          camis.isCompetent
                            ? 'bg-[#14532D] text-white'
                            : 'bg-red-100 text-red-800 border border-red-300'
                        }`}
                      >
                        {camis.isCompetent ? 'Competent (All Subjects >= 50%)' : 'Not Yet Competent'}
                      </span>
                    </td>
                    <td className="py-3 pl-4 text-stone-700 font-medium">
                      {formatCamisDecisionLabel(camis.decision, lang)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}

          {/* CAMIS Deliberation Rules & Official Comment */}
          <div className="border border-stone-300 rounded-md p-4 bg-[#FAF9F6] space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-xs uppercase tracking-wider font-semibold text-[#1C1917]">
                {t('report.camisHeading')}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded ${
                    camis.isCompetent
                      ? 'bg-emerald-50 text-[#14532D] border border-emerald-300'
                      : 'bg-red-50 text-red-800 border border-red-300'
                  }`}
                >
                  {camis.isCompetent ? 'Competent (All Subjects >= 50%)' : 'Not Yet Competent'}
                </span>
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold rounded ${
                    camis.decision === 'Promoted on First Setting'
                      ? 'bg-[#14532D] text-white'
                      : camis.decision === 'Dismissed'
                        ? 'bg-red-700 text-white'
                        : 'bg-amber-100 text-amber-900 border border-amber-300'
                  }`}
                >
                  {formatCamisDecisionLabel(camis.decision, lang)}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-stone-600 leading-relaxed">
              {t('report.camisRuleNote')}
            </p>
            {discScore < 24 && (
              <p className="text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded px-3 py-1.5">
                Low for Deliberation: Conduct below 24/40 ({discScore}/{maxDisc}). Indiscipline deductions affect promotion standing.
              </p>
            )}

            {/* 4 Official CAMIS Options Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {CAMIS_DECISIONS.map((option) => {
                const selected = camis.decision === option;
                return (
                  <div
                    key={option}
                    className={`flex items-center gap-2 px-3 py-2 rounded border text-xs ${
                      selected
                        ? option === 'Dismissed'
                          ? 'bg-red-50 border-red-300 text-red-900 font-semibold'
                          : option === 'Promoted on First Setting'
                            ? 'bg-[#14532D]/10 border-[#14532D]/40 text-[#14532D] font-semibold'
                            : 'bg-amber-50 border-amber-300 text-amber-900 font-semibold'
                        : 'bg-white border-stone-200 text-stone-500'
                    }`}
                  >
                    {selected ? (
                      <CheckSquare className="w-4 h-4 shrink-0" />
                    ) : (
                      <Square className="w-4 h-4 shrink-0 opacity-60" />
                    )}
                    <span>{formatCamisDecisionLabel(option, lang)}</span>
                  </div>
                );
              })}
            </div>

            <div className="text-xs text-stone-700 pt-1 border-t border-stone-200">
              <span className="font-semibold">{t('report.commentLabel')}: </span>
              <span>{camis.comment}</span>
            </div>
          </div>

          {/* Official Signature Space directly below CAMIS Comment */}
          <div className="border-t border-stone-300 pt-5 space-y-4">
            <p className="text-[11px] uppercase tracking-wider font-semibold text-stone-500">
              {t('report.signaturesHeading')}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 pt-2">
              <div className="space-y-6">
                <p className="text-xs font-medium text-stone-700">{t('report.sigClassTeacher')}</p>
                <div className="border-b border-dashed border-stone-400 h-6" />
              </div>
              <div className="space-y-6">
                <p className="text-xs font-medium text-stone-700">{t('report.sigDirector')}</p>
                <div className="border-b border-dashed border-stone-400 h-6" />
              </div>
              <div className="space-y-6">
                <p className="text-xs font-medium text-stone-700">{t('report.sigParent')}</p>
                <div className="border-b border-dashed border-stone-400 h-6" />
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-stone-200 flex flex-col sm:flex-row justify-between gap-4 text-xs text-stone-500">
            <p>{t('report.verifiedBy')}</p>
            <p className="font-mono">
              {t('report.sigDate')}: {new Date().toISOString().slice(0, 10)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
