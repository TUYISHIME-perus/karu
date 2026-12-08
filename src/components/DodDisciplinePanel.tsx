import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CalendarCheck,
  CheckCircle2,
  Eye,
  FileText,
  Lock,
  Newspaper,
  RotateCcw,
  Save,
  Scale,
  Search,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { apiFetch, formatDateShort } from '../lib/api';
import { useLanguage } from '../lib/i18n';
import {
  computeCompetitionRanks,
  computeStudentAcademicSummary,
  getEffectiveClassSubjects,
} from '../lib/academicStats';
import {
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type AttendanceRecord,
  type ClassDeliberationDeduction,
  type GradeRecord,
  type SchoolClass,
  type Student,
  type StudentDisciplineDeduction,
  type StudentNewsCategory,
  type StudentNewsItem,
} from '../types/school';

interface DodOverviewResponse {
  classes: SchoolClass[];
  students: Student[];
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  studentDisciplineDeductions: StudentDisciplineDeduction[];
  classDeliberationDeductions: ClassDeliberationDeduction[];
  studentNews: StudentNewsItem[];
}

interface DodDisciplinePanelProps {
  selectedTerm: AcademicTerm;
  refreshTick?: number;
  onSelectTerm: (term: AcademicTerm) => void;
  onOpenReport: (student: Student) => void;
  onWorkspaceUpdated: () => Promise<void> | void;
  onToast: (msg: string) => void;
}

export function DodDisciplinePanel({
  selectedTerm,
  refreshTick = 0,
  onSelectTerm,
  onOpenReport,
  onWorkspaceUpdated,
  onToast,
}: DodDisciplinePanelProps) {
  const { lang } = useLanguage();
  const [subView, setSubView] = useState<'ledger' | 'classes' | 'attendance' | 'bulletins'>(
    'ledger'
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [grades, setGrades] = useState<GradeRecord[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [studentDeductions, setStudentDeductions] = useState<StudentDisciplineDeduction[]>([]);
  const [classDeductions, setClassDeductions] = useState<ClassDeliberationDeduction[]>([]);
  const [studentNews, setStudentNews] = useState<StudentNewsItem[]>([]);

  // View-only School Classes tab state
  const [viewClassLevel, setViewClassLevel] = useState<string>('ALL');
  const [viewClassSearch, setViewClassSearch] = useState('');
  const [selectedViewClassName, setSelectedViewClassName] = useState<string>('');

  // Conduct ledger filters & inline drafts
  const [filterClass, setFilterClass] = useState<string>('ALL');
  const [filterStanding, setFilterStanding] = useState<'ALL' | 'FLAGGED' | 'DEDUCTED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [deductionDrafts, setDeductionDrafts] = useState<Record<string, string>>({});
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);

  // School-wide Attendance monitor filters
  const [monitorDate, setMonitorDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [monitorStatus, setMonitorStatus] = useState<'ALL' | 'Absent' | 'Late' | 'Present'>('ALL');
  const [monitorClass, setMonitorClass] = useState<string>('ALL');

  // Post Conduct Bulletin Modal
  const [bulletinStudent, setBulletinStudent] = useState<Student | null>(null);
  const [bulletinTitle, setBulletinTitle] = useState('');
  const [bulletinCategory, setBulletinCategory] =
    useState<StudentNewsCategory>('Conduct & Character');
  const [bulletinContent, setBulletinContent] = useState('');
  const [bulletinVisible, setBulletinVisible] = useState(true);
  const [bulletinSaving, setBulletinSaving] = useState(false);

  async function loadDodOverview(silent = false) {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<DodOverviewResponse>('/api/teacher/dod/overview');
      const loadedClasses = data.classes || [];
      setClasses(loadedClasses);
      setStudents(data.students || []);
      setGrades(data.grades || []);
      setAttendance(data.attendance || []);
      setStudentDeductions(data.studentDisciplineDeductions || []);
      setClassDeductions(data.classDeliberationDeductions || []);
      setStudentNews(data.studentNews || []);
      setSelectedViewClassName((prev) => {
        if (prev && loadedClasses.some((c) => c.name === prev)) return prev;
        return loadedClasses[0]?.name || '';
      });
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof Error ? err.message : 'Unable to load Director of Discipline overview.'
        );
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void loadDodOverview();
  }, []);

  useEffect(() => {
    if (refreshTick > 0) {
      void loadDodOverview(true);
    }
  }, [refreshTick]);

  // Sync draft fields when term or loaded deductions change
  useEffect(() => {
    const nextPts: Record<string, string> = {};
    const nextReasons: Record<string, string> = {};
    for (const s of students) {
      const match = studentDeductions.find(
        (d) => d.studentId === s.id && d.term === selectedTerm
      );
      nextPts[s.id] = match ? String(match.pointsRemoved) : '0';
      nextReasons[s.id] = match?.reason || '';
    }
    setDeductionDrafts(nextPts);
    setReasonDrafts(nextReasons);
  }, [students, studentDeductions, selectedTerm]);

  function getStudentConductStanding(student: Student) {
    const stuDed = studentDeductions.find(
      (d) => d.studentId === student.id && d.term === selectedTerm
    );
    const clsDed = classDeductions.find(
      (d) => d.className === student.className && d.term === selectedTerm
    );
    const teacherDeduction = stuDed?.pointsRemoved || 0;
    const classDeduction = clsDed?.pointsRemoved || 0;
    const finalScore = Math.max(0, DISCIPLINE_MAX_SCORE - teacherDeduction - classDeduction);
    return {
      teacherDeduction,
      teacherReason: stuDed?.reason || '',
      classDeduction,
      finalScore,
      isFlagged: finalScore < 24,
    };
  }

  const kpis = useMemo(() => {
    let flaggedCount = 0;
    let deductedCount = 0;
    for (const s of students) {
      const st = getStudentConductStanding(s);
      if (st.isFlagged) flaggedCount += 1;
      if (st.teacherDeduction > 0 || st.classDeduction > 0) deductedCount += 1;
    }
    const dayAttendance = attendance.filter((a) => a.date === monitorDate);
    const dayAbsentOrLate = dayAttendance.filter(
      (a) => a.status === 'Absent' || a.status === 'Late'
    ).length;

    return {
      totalStudents: students.length,
      flaggedCount,
      deductedCount,
      dayAbsentOrLate,
    };
  }, [students, studentDeductions, classDeductions, selectedTerm, attendance, monitorDate]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return students.filter((s) => {
      if (filterClass !== 'ALL' && s.className !== filterClass) return false;
      const st = getStudentConductStanding(s);
      if (filterStanding === 'FLAGGED' && !st.isFlagged) return false;
      if (filterStanding === 'DEDUCTED' && st.teacherDeduction === 0 && st.classDeduction === 0) {
        return false;
      }
      if (!q) return true;
      return (
        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
        s.regNo.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q)
      );
    });
  }, [
    students,
    filterClass,
    filterStanding,
    searchQuery,
    studentDeductions,
    classDeductions,
    selectedTerm,
  ]);

  const filteredMonitorAttendance = useMemo(() => {
    return attendance.filter((rec) => {
      if (rec.date !== monitorDate) return false;
      if (monitorClass !== 'ALL' && rec.className !== monitorClass) return false;
      if (monitorStatus !== 'ALL' && rec.status !== monitorStatus) return false;
      return true;
    });
  }, [attendance, monitorDate, monitorClass, monitorStatus]);

  const viewClassLevels = useMemo(
    () => Array.from(new Set(classes.map((c) => c.level).filter(Boolean))),
    [classes]
  );

  const filteredViewClasses = useMemo(() => {
    const q = viewClassSearch.trim().toLowerCase();
    return classes.filter((c) => {
      if (viewClassLevel !== 'ALL' && c.level !== viewClassLevel) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.level.toLowerCase().includes(q) ||
        (c.subjects || []).some((sub) => sub.toLowerCase().includes(q))
      );
    });
  }, [classes, viewClassLevel, viewClassSearch]);

  const activeViewClassObj = useMemo(
    () =>
      filteredViewClasses.find((c) => c.name === selectedViewClassName) ||
      classes.find((c) => c.name === selectedViewClassName) ||
      filteredViewClasses[0] ||
      classes[0] ||
      null,
    [filteredViewClasses, classes, selectedViewClassName]
  );

  const viewClassSubjects = useMemo(() => {
    if (!activeViewClassObj) return [];
    return getEffectiveClassSubjects(
      activeViewClassObj,
      activeViewClassObj.name,
      students,
      grades,
      selectedTerm
    );
  }, [activeViewClassObj, students, grades, selectedTerm]);

  const viewClassRosterWithStandings = useMemo(() => {
    if (!activeViewClassObj) return { rows: [], ranksById: {} as Record<string, { rank: number | null; totalRanked: number }> };
    const clsStudents = students.filter((s) => s.className === activeViewClassObj.name);
    const items = clsStudents.map((s) => {
      const summary = computeStudentAcademicSummary(
        s,
        viewClassSubjects,
        selectedTerm,
        grades
      );
      return {
        student: s,
        summary,
        studentId: s.id,
        average: summary.average,
        totalScored: summary.totalScored,
        scoredCount: summary.scoredCount,
      };
    });
    const ranksById = computeCompetitionRanks(items);
    const sorted = [...items].sort((a, b) => {
      const rA = ranksById[a.studentId]?.rank ?? Number.MAX_SAFE_INTEGER;
      const rB = ranksById[b.studentId]?.rank ?? Number.MAX_SAFE_INTEGER;
      if (rA !== rB) return rA - rB;
      return `${a.student.firstName} ${a.student.lastName}`.localeCompare(
        `${b.student.firstName} ${b.student.lastName}`
      );
    });
    return { rows: sorted, ranksById };
  }, [activeViewClassObj, students, viewClassSubjects, selectedTerm, grades]);

  async function handleSaveStudentDeduction(student: Student, overridePoints?: number) {
    setError(null);
    const rawPts =
      overridePoints !== undefined ? overridePoints : Number(deductionDrafts[student.id] || 0);
    const pts = Math.round(rawPts);
    if (Number.isNaN(pts) || pts < 0 || pts > DISCIPLINE_MAX_SCORE) {
      setError(`Points removed must be between 0 and ${DISCIPLINE_MAX_SCORE}.`);
      return;
    }
    const reason =
      overridePoints === 0
        ? ''
        : (reasonDrafts[student.id] || '').trim();

    setSavingStudentId(student.id);
    try {
      const res = await apiFetch<{ studentDisciplineDeductions: StudentDisciplineDeduction[] }>(
        '/api/admin/deliberation/student-deduction',
        {
          method: 'POST',
          body: JSON.stringify({
            studentId: student.id,
            term: selectedTerm,
            pointsRemoved: pts,
            reason: reason || undefined,
          }),
        }
      );
      setStudentDeductions(res.studentDisciplineDeductions || []);
      await onWorkspaceUpdated();
      onToast(
        pts === 0
          ? `Restored full individual conduct standing for ${student.firstName} ${student.lastName} (${selectedTerm}).`
          : `Updated conduct deduction (-${pts} pts) for ${student.firstName} ${student.lastName} (${selectedTerm}).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save conduct update.');
    } finally {
      setSavingStudentId(null);
    }
  }

  async function handlePostBulletin(e: React.FormEvent) {
    e.preventDefault();
    if (!bulletinStudent || !bulletinTitle.trim() || !bulletinContent.trim()) {
      setError('Please enter a bulletin headline and message.');
      return;
    }
    setBulletinSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ newsItem: StudentNewsItem }>('/api/teacher/dod/student-news', {
        method: 'POST',
        body: JSON.stringify({
          studentId: bulletinStudent.id,
          title: bulletinTitle.trim(),
          category: bulletinCategory,
          content: bulletinContent.trim(),
          visibleToParent: bulletinVisible,
        }),
      });
      setStudentNews((prev) => [res.newsItem, ...prev]);
      setBulletinStudent(null);
      setBulletinTitle('');
      setBulletinContent('');
      onToast('Published Conduct & Student bulletin to Student & Parent Portals.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish bulletin.');
    } finally {
      setBulletinSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* DOD Command Header */}
      <section className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#14532D]/10 text-[#14532D] text-[11px] font-semibold uppercase tracking-wider">
              <Scale className="w-3.5 h-3.5" />
              <span>Office of the Director of Discipline · Conduct Command</span>
            </div>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] mt-2">
              School-Wide Discipline &amp; Conduct Center
            </h1>
            <p className="text-xs text-stone-600 mt-1 max-w-2xl leading-relaxed">
              Monitor learner conduct standing (/40), review CAMIS 24/40 deliberation eligibility,
              inspect cross-class absences/lateness, and notify students and families.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={selectedTerm}
              onChange={(e) => onSelectTerm(e.target.value as AcademicTerm)}
              aria-label="Director of Discipline Term"
              className="px-3 py-2 text-xs font-medium border border-stone-300 rounded-md bg-white"
            >
              <option value="Term I">Term I</option>
              <option value="Term II">Term II</option>
              <option value="Term III">Term III</option>
            </select>
            <button
              type="button"
              onClick={() => void loadDodOverview()}
              className="px-3.5 py-2 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#FAF9F6] hover:bg-[#14532D]/10 rounded-md cursor-pointer"
            >
              Sync Conduct Data
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-stone-200">
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Active Scholars Monitored</p>
            <p className="font-mono text-2xl font-semibold text-[#1C1917] mt-0.5 tabular-nums">
              {kpis.totalStudents}
            </p>
            <p className="text-[11px] text-stone-500">Across {classes.length} class(es)</p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">
              Flagged Low Conduct (&lt;24/40)
            </p>
            <p
              className={`font-mono text-2xl font-semibold mt-0.5 tabular-nums ${
                kpis.flaggedCount > 0 ? 'text-red-700' : 'text-[#14532D]'
              }`}
            >
              {kpis.flaggedCount}
            </p>
            <p className="text-[11px] text-stone-500">CAMIS deliberation threshold alert</p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Learners With Deductions</p>
            <p className="font-mono text-2xl font-semibold text-amber-700 mt-0.5 tabular-nums">
              {kpis.deductedCount}
            </p>
            <p className="text-[11px] text-stone-500">{selectedTerm} conduct adjustments</p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Absent / Late ({monitorDate})</p>
            <p
              className={`font-mono text-2xl font-semibold mt-0.5 tabular-nums ${
                kpis.dayAbsentOrLate > 0 ? 'text-amber-700' : 'text-[#14532D]'
              }`}
            >
              {kpis.dayAbsentOrLate}
            </p>
            <p className="text-[11px] text-stone-500">Reported across all classes</p>
          </div>
        </div>

        {/* Sub-view Switcher */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {(
            [
              { id: 'ledger', label: 'Cross-Class Conduct Ledger', icon: Scale },
              {
                id: 'classes',
                label: `School Classes (${classes.length}) · View Only`,
                icon: BookOpen,
              },
              { id: 'attendance', label: 'School-Wide Absence & Late Monitor', icon: CalendarCheck },
              {
                id: 'bulletins',
                label: `Conduct Bulletins (${studentNews.length})`,
                icon: Newspaper,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubView(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                  active
                    ? 'bg-[#14532D] text-white'
                    : 'bg-white border border-stone-300 text-stone-700 hover:bg-stone-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="px-4 py-3 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-stone-200 rounded-lg p-10 text-center text-xs text-stone-500">
          Loading school-wide discipline &amp; attendance ledger...
        </div>
      ) : subView === 'ledger' ? (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search learner name or Reg. No...."
                className="w-full pl-9 pr-3 py-2 text-xs border border-stone-300 rounded-md"
              />
            </div>
            <select
              value={filterClass}
              onChange={(e) => setFilterClass(e.target.value)}
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">All Classes ({students.length})</option>
              {classes.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={filterStanding}
              onChange={(e) =>
                setFilterStanding(e.target.value as 'ALL' | 'FLAGGED' | 'DEDUCTED')
              }
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">All Standings</option>
              <option value="FLAGGED">Flagged Low Conduct (&lt;24/40)</option>
              <option value="DEDUCTED">With Deductions (&lt;40/40)</option>
            </select>
          </div>

          <div className="overflow-x-auto border border-stone-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                  <th className="py-2.5 px-3 font-semibold">Learner</th>
                  <th className="py-2.5 px-3 font-semibold">Class</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Conduct (/40)</th>
                  <th className="py-2.5 px-3 font-semibold">CAMIS Eligibility</th>
                  <th className="py-2.5 px-3 font-semibold">Deduct Pts (0–40)</th>
                  <th className="py-2.5 px-3 font-semibold">Incident / Reason</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredStudents.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-stone-500">
                      No learners match the current discipline filter.
                    </td>
                  </tr>
                ) : (
                  filteredStudents.map((s) => {
                    const standing = getStudentConductStanding(s);
                    const isSaving = savingStudentId === s.id;
                    return (
                      <tr key={s.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-[#1C1917]">
                            {s.firstName} {s.lastName}
                          </div>
                          <div className="font-mono text-[11px] text-[#14532D]">{s.regNo}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">{s.className}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap">
                          <span className={standing.isFlagged ? 'text-red-700' : 'text-[#14532D]'}>
                            {standing.finalScore}/{DISCIPLINE_MAX_SCORE}
                          </span>
                          {standing.classDeduction > 0 && (
                            <span className="block text-[10px] text-stone-500">
                              (incl. -{standing.classDeduction} class)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {standing.isFlagged ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 text-[11px] font-medium">
                              <ShieldAlert className="w-3 h-3" />
                              Low Conduct Alert
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              Good Standing
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <input
                            type="number"
                            min={0}
                            max={DISCIPLINE_MAX_SCORE}
                            value={deductionDrafts[s.id] ?? '0'}
                            onChange={(e) =>
                              setDeductionDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))
                            }
                            aria-label={`Points removed for ${s.firstName} ${s.lastName}`}
                            className="w-16 px-2 py-1 font-mono text-xs border border-stone-300 rounded bg-white"
                          />
                        </td>
                        <td className="py-2.5 px-3 min-w-[180px]">
                          <input
                            type="text"
                            value={reasonDrafts[s.id] ?? ''}
                            onChange={(e) =>
                              setReasonDrafts((prev) => ({ ...prev, [s.id]: e.target.value }))
                            }
                            placeholder="Reason (e.g. uniform, tardiness)..."
                            className="w-full px-2 py-1 text-xs border border-stone-300 rounded bg-white"
                          />
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveStudentDeduction(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded cursor-pointer"
                            >
                              <Save className="w-3 h-3" />
                              Save
                            </button>
                            {standing.teacherDeduction > 0 && (
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => void handleSaveStudentDeduction(s, 0)}
                                title="Restore points back to 0 deduction"
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-100 rounded cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Restore
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setBulletinStudent(s);
                                setBulletinTitle('');
                                setBulletinCategory('Conduct & Character');
                                setBulletinContent('');
                                setBulletinVisible(true);
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-[#14532D] bg-[#14532D]/10 hover:bg-[#14532D]/20 rounded cursor-pointer"
                            >
                              Notify
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenReport(s)}
                              title="View Report Card"
                              className="p-1 text-stone-600 hover:text-[#14532D] cursor-pointer"
                            >
                              <FileText className="w-3.5 h-3.5" />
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
      ) : subView === 'classes' ? (
        <div className="space-y-6">
          {/* View-Only Role Notice */}
          <div className="bg-amber-50/80 border border-amber-200 rounded-lg px-5 py-3.5 flex items-start gap-3 text-xs text-amber-900">
            <Lock className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              {lang === 'kiny' ? (
                <>
                  <strong>Kureba Gusa Urutonde rw’Amashuri n’Amanota:</strong> Ushinzwe Imyitwarire
                  ashobora kureba amashuri yose, abanyeshuri banditswe, impuzandengo, imyanya
                  n’imyitwarire. Gusa <strong>Ushinzwe Amasomo (DOS)</strong> cyangwa{' '}
                  <strong>Umuyobozi w’Ishuri</strong> nibo bashobora gukora cyangwa guhindura
                  amazina y’amashuri no kwandika abanyeshuri, kandi abarimu nibo batanga amanota.
                </>
              ) : (
                <>
                  <strong>View-Only Class &amp; Academic Marks Directory:</strong> Director of
                  Discipline can view all school classes, enrolled learners, averages, rankings,
                  and conduct standings. Only the <strong>Director of Studies</strong> or{' '}
                  <strong>Director of the School</strong> can create or edit class names and add
                  students, and subject teachers/DOS enter academic marks.
                </>
              )}
            </div>
          </div>

          {/* Read-Only School Class Names Table */}
          <section className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#1C1917] flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-[#14532D]" />
                  <span>School Class Names Table ({filteredViewClasses.length})</span>
                </h2>
                <p className="text-xs text-stone-500">
                  Select any class below to inspect its registered learners, read-only subject marks,
                  averages, rankings, and conduct standing.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={viewClassSearch}
                    onChange={(e) => setViewClassSearch(e.target.value)}
                    placeholder="Search class or subject..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white w-48"
                  />
                </div>
                <select
                  value={viewClassLevel}
                  onChange={(e) => setViewClassLevel(e.target.value)}
                  className="px-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="ALL">All Levels ({classes.length})</option>
                  {viewClassLevels.map((lvl) => (
                    <option key={lvl} value={lvl}>
                      {lvl}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="overflow-x-auto border border-stone-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                    <th className="py-2.5 px-4 font-semibold">Class Name</th>
                    <th className="py-2.5 px-4 font-semibold">Level / Division</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Stream</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Registered Students</th>
                    <th className="py-2.5 px-3 font-semibold text-center">Low Conduct (&lt;24/40)</th>
                    <th className="py-2.5 px-4 font-semibold">Curriculum Subjects</th>
                    <th className="py-2.5 px-4 font-semibold text-right">View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {filteredViewClasses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-stone-500">
                        No school classes match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredViewClasses.map((cls) => {
                      const clsStudents = students.filter((s) => s.className === cls.name);
                      const flaggedInCls = clsStudents.filter(
                        (s) => getStudentConductStanding(s).isFlagged
                      ).length;
                      const isSelected = activeViewClassObj?.name === cls.name;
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
                            {clsStudents.length}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-semibold">
                            <span className={flaggedInCls > 0 ? 'text-red-700' : 'text-stone-500'}>
                              {flaggedInCls}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-stone-500 max-w-[280px] truncate">
                            {(cls.subjects || []).join(', ') || 'Default'}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedViewClassName(cls.name)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer ${
                                  isSelected
                                    ? 'bg-[#14532D] text-white'
                                    : 'text-[#14532D] border border-[#14532D]/30 hover:bg-[#14532D]/10'
                                }`}
                              >
                                <Eye className="w-3 h-3" />
                                <span>{isSelected ? 'Viewing Class' : 'View Standings'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setFilterClass(cls.name);
                                  setSubView('ledger');
                                }}
                                className="px-2.5 py-1 rounded text-[11px] font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-100 cursor-pointer"
                              >
                                Conduct Ledger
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
          </section>

          {/* Read-Only Class Roster, Subject Marks, Averages & Rankings */}
          {activeViewClassObj && (
            <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                    {activeViewClassObj.name} ({activeViewClassObj.level}) · Read-Only Class Standings (
                    {viewClassRosterWithStandings.rows.length} Students · {selectedTerm})
                  </h3>
                  <p className="text-xs text-stone-500">
                    Read-only academic marks, averages, class ranks, and conduct standings. Marks entry
                    is disabled for Director of Discipline.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-stone-100 border border-stone-200 text-[11px] font-medium text-stone-700">
                  <Lock className="w-3 h-3 text-stone-500" />
                  <span>View Only · Cannot Add Marks</span>
                </span>
              </div>

              {viewClassRosterWithStandings.rows.length === 0 ? (
                <div className="p-8 text-center text-xs text-stone-500">
                  No active students are enrolled in {activeViewClassObj.name} yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                        <th className="py-2.5 px-3 font-semibold text-center">Rank</th>
                        <th className="py-2.5 px-4 font-semibold">Student</th>
                        {viewClassSubjects.map((subj) => (
                          <th key={subj} className="py-2.5 px-2.5 font-semibold text-center">
                            {subj}
                          </th>
                        ))}
                        <th className="py-2.5 px-3 font-semibold text-right bg-[#F2F0EB]/60">
                          Average (%)
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-center bg-[#F2F0EB]/60">
                          Grade
                        </th>
                        <th className="py-2.5 px-3 font-semibold text-center bg-amber-50/70">
                          Conduct (/40)
                        </th>
                        <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100">
                      {viewClassRosterWithStandings.rows.map(({ student, summary }) => {
                        const rk = viewClassRosterWithStandings.ranksById[student.id];
                        const cond = getStudentConductStanding(student);
                        return (
                          <tr key={student.id} className="hover:bg-stone-50/70">
                            <td className="py-2.5 px-3 text-center">
                              {rk?.rank ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-[#FAF9F6] text-[#14532D] border border-stone-200">
                                  #{rk.rank}/{rk.totalRanked}
                                </span>
                              ) : (
                                <span className="text-stone-400 font-mono">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-[#1C1917]">
                                {student.firstName} {student.lastName}
                              </div>
                              <div className="font-mono text-[11px] text-[#14532D]">{student.regNo}</div>
                            </td>
                            {viewClassSubjects.map((subj) => {
                              const rec = grades.find(
                                (g) =>
                                  g.studentId === student.id &&
                                  g.term === selectedTerm &&
                                  g.subject === subj
                              );
                              return (
                                <td
                                  key={subj}
                                  className={`py-2.5 px-2.5 text-center font-mono tabular-nums ${
                                    rec
                                      ? rec.score < 50
                                        ? 'text-red-700 font-semibold'
                                        : 'text-[#1C1917]'
                                      : 'text-stone-400'
                                  }`}
                                >
                                  {rec ? rec.score : '—'}
                                </td>
                              );
                            })}
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-[#14532D] bg-[#FAF9F6] tabular-nums">
                              {summary.average !== null ? `${summary.average}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D] bg-[#FAF9F6]">
                              {summary.letter}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-center font-mono font-semibold bg-amber-50/20 ${
                                cond.isFlagged ? 'text-red-700' : 'text-[#14532D]'
                              }`}
                            >
                              {cond.finalScore}/{DISCIPLINE_MAX_SCORE}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => onOpenReport(student)}
                                className="inline-flex items-center gap-1 text-[#14532D] font-medium hover:underline cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Report</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      ) : subView === 'attendance' ? (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                School-Wide Attendance &amp; Lateness Monitor
              </h2>
              <p className="text-xs text-stone-500">
                Inspect attendance submitted by teachers across every class on any date
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={monitorDate}
                onChange={(e) => setMonitorDate(e.target.value)}
                className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
              />
              <select
                value={monitorClass}
                onChange={(e) => setMonitorClass(e.target.value)}
                className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
              >
                <option value="ALL">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={monitorStatus}
                onChange={(e) =>
                  setMonitorStatus(e.target.value as 'ALL' | 'Absent' | 'Late' | 'Present')
                }
                className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="Absent">Absent Only</option>
                <option value="Late">Late Only</option>
                <option value="Present">Present Only</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto border border-stone-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                  <th className="py-2.5 px-3 font-semibold">Learner</th>
                  <th className="py-2.5 px-3 font-semibold">Class</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold">Note</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Follow-Up</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredMonitorAttendance.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-stone-500">
                      No attendance records match {monitorDate} with this filter.
                    </td>
                  </tr>
                ) : (
                  filteredMonitorAttendance.map((rec) => {
                    const stu = students.find((s) => s.id === rec.studentId);
                    return (
                      <tr key={rec.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3 font-medium text-[#1C1917]">
                          {stu ? `${stu.firstName} ${stu.lastName} (${stu.regNo})` : rec.studentId}
                        </td>
                        <td className="py-2.5 px-3">{rec.className}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium ${
                              rec.status === 'Present'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : rec.status === 'Late'
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-red-50 text-red-800 border border-red-200'
                            }`}
                          >
                            {rec.status === 'Absent' && <AlertTriangle className="w-3 h-3" />}
                            <span>{rec.status}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-stone-600">{rec.note || '—'}</td>
                        <td className="py-2.5 px-3 text-right">
                          {stu && (
                            <button
                              type="button"
                              onClick={() => {
                                setBulletinStudent(stu);
                                setBulletinTitle(`${rec.status} Attendance Notice (${rec.date})`);
                                setBulletinCategory('Conduct & Character');
                                setBulletinContent(
                                  `Recorded ${rec.status.toLowerCase()} in ${rec.className} on ${rec.date}.${rec.note ? ` Note: ${rec.note}` : ''}`
                                );
                                setBulletinVisible(true);
                              }}
                              className="text-[#14532D] font-medium hover:underline cursor-pointer"
                            >
                              Post Conduct Notice
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                Conduct &amp; Character Bulletins ({studentNews.length})
              </h2>
              <p className="text-xs text-stone-500">
                Notices posted to Student &amp; Parent Portals regarding conduct, character, or
                achievements
              </p>
            </div>
            {students.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setBulletinStudent(students[0]);
                  setBulletinTitle('');
                  setBulletinCategory('Conduct & Character');
                  setBulletinContent('');
                  setBulletinVisible(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                New Conduct Bulletin
              </button>
            )}
          </div>

          {studentNews.length === 0 ? (
            <p className="py-8 text-center text-xs text-stone-500">
              No student conduct bulletins recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {studentNews.map((item) => {
                const stu = students.find((s) => s.id === item.studentId);
                return (
                  <article
                    key={item.id}
                    className="p-4 rounded-md border border-stone-200 bg-[#FAF9F6] space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 font-semibold bg-[#14532D]/10 text-[#14532D] rounded">
                          {item.category}
                        </span>
                        {stu && (
                          <span className="font-medium text-stone-700">
                            {stu.firstName} {stu.lastName} ({stu.className})
                          </span>
                        )}
                      </div>
                      <span className="text-stone-500">{formatDateShort(item.createdAt)}</span>
                    </div>
                    <h3 className="text-sm font-semibold text-[#1C1917]">{item.title}</h3>
                    <p className="text-xs text-stone-700 leading-relaxed">{item.content}</p>
                    <p className="text-[11px] text-stone-500">Posted by {item.authorName}</p>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Post Conduct Bulletin Modal */}
      {bulletinStudent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Post Student Conduct Bulletin"
        >
          <div className="bg-white border border-stone-200 rounded-lg max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-semibold text-[#1C1917]">
                Notify Learner &amp; Family
              </h3>
              <button
                type="button"
                onClick={() => setBulletinStudent(null)}
                className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePostBulletin} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Learner *</label>
                <select
                  value={bulletinStudent.id}
                  onChange={(e) => {
                    const found = students.find((s) => s.id === e.target.value);
                    if (found) setBulletinStudent(found);
                  }}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  {students.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.firstName} {s.lastName} ({s.regNo} · {s.className})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Category *</label>
                <select
                  value={bulletinCategory}
                  onChange={(e) => setBulletinCategory(e.target.value as StudentNewsCategory)}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="Conduct & Character">Conduct &amp; Character</option>
                  <option value="Achievement">Achievement</option>
                  <option value="Health & Welfare">Health &amp; Welfare</option>
                  <option value="Academic Progress">Academic Progress</option>
                  <option value="General Update">General Update</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">
                  Bulletin Headline *
                </label>
                <input
                  type="text"
                  required
                  value={bulletinTitle}
                  onChange={(e) => setBulletinTitle(e.target.value)}
                  placeholder="e.g. Conduct Review & Punctuality Warning"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700 mb-1">Details *</label>
                <textarea
                  rows={3}
                  required
                  value={bulletinContent}
                  onChange={(e) => setBulletinContent(e.target.value)}
                  placeholder="Provide clear factual guidance for the student and parent..."
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulletinVisible}
                  onChange={(e) => setBulletinVisible(e.target.checked)}
                  className="rounded border-stone-300 text-[#14532D]"
                />
                <span>Visible inside Student Portal &amp; Parent Portal</span>
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulletinStudent(null)}
                  className="px-4 py-2 text-xs font-medium text-stone-700 border border-stone-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bulletinSaving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer disabled:opacity-60"
                >
                  <Send className="w-3.5 h-3.5" />
                  {bulletinSaving ? 'Posting...' : 'Publish Bulletin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
