import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownUp,
  Award,
  BookOpen,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  Layers,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { formatRwf, getSubjectsForClass } from '../lib/api';
import {
  computeCompetitionRanks,
  computeStudentAcademicSummary,
  getEffectiveClassSubjects,
  type RankEntry,
  type StudentAcademicSummary,
} from '../lib/academicStats';
import {
  computeCamisEvaluation,
  formatCamisDecisionLabel,
  useLanguage,
} from '../lib/i18n';
import {
  CAMIS_DECISIONS,
  DISCIPLINE_MAX_SCORE,
  type AcademicTerm,
  type CamisDecision,
  type ClassDeliberationDeduction,
  type DeliberationVerdict,
  type GradeRecord,
  type SchoolClass,
  type SchoolCombination,
  type SchoolLevel,
  type Student,
  type StudentDisciplineDeduction,
} from '../types/school';

const QUICK_SUBJECT_SUGGESTIONS = [
  'Mathematics',
  'English',
  'Kinyarwanda',
  'French',
  'Science',
  'Physics',
  'Chemistry',
  'Biology',
  'Geography',
  'History',
  'ICT',
  'Entrepreneurship',
  'Social Studies',
  'Religious Studies',
  'Creative Arts',
];

interface AcademicBridgePanelProps {
  classes: SchoolClass[];
  combinations: SchoolCombination[];
  students: Student[];
  grades: GradeRecord[];
  studentDisciplineDeductions: StudentDisciplineDeduction[];
  classDeliberationDeductions: ClassDeliberationDeduction[];
  deliberationVerdicts: DeliberationVerdict[];
  selectedClassName: string;
  selectedTerm: AcademicTerm;
  onSelectClassName: (name: string) => void;
  onSelectTerm: (term: AcademicTerm) => void;
  onEnterMarksForClass: (className: string) => void;
  onOpenReport: (student: Student) => void;
  onSaveVerdict: (studentId: string, decision: CamisDecision | 'AUTO') => Promise<void>;
  onSaveClassMarks: (
    className: string,
    entries: Array<{ studentId: string; subject: string; score: number }>
  ) => Promise<void>;
  onUpdateClassSubjects: (cls: SchoolClass, nextSubjects: string[]) => Promise<void>;
  onQuickAddStudent: (input: {
    firstName: string;
    lastName: string;
    gender: 'Female' | 'Male';
    className: string;
    stream?: string;
    guardianName?: string;
    guardianPhone?: string;
  }) => Promise<void>;
  // Class management callbacks
  dosNewClassName: string;
  dosNewSubClasses: string;
  dosNewLevel: SchoolLevel;
  dosNewFee: string;
  dosNewSubjects: string;
  dosClassSaving: boolean;
  onChangeDosNewClassName: (v: string) => void;
  onChangeDosNewSubClasses: (v: string) => void;
  onChangeDosNewLevel: (v: SchoolLevel) => void;
  onChangeDosNewFee: (v: string) => void;
  onChangeDosNewSubjects: (v: string) => void;
  onCreateClass: (e: React.FormEvent) => Promise<void>;
  editingClass: SchoolClass | null;
  editClassName: string;
  editClassStream: string;
  editClassSubjects: string;
  onChangeEditClassName: (v: string) => void;
  onChangeEditClassStream: (v: string) => void;
  onChangeEditClassSubjects: (v: string) => void;
  onOpenEditClass: (cls: SchoolClass) => void;
  onCancelEditClass: () => void;
  onSaveEditClass: (e: React.FormEvent) => Promise<void>;
  onDeleteClass: (cls: SchoolClass) => Promise<void>;
  // Student management callbacks
  onOpenNewStudentModal: (presetClass?: string) => void;
  onOpenEditStudentModal: (s: Student) => void;
  onDeleteStudent: (s: Student) => Promise<void>;
}

function computeLetterFromPct(pct: number | null): string {
  if (pct === null) return '—';
  if (pct >= 85) return 'A';
  if (pct >= 70) return 'B';
  if (pct >= 55) return 'C';
  if (pct >= 50) return 'D';
  return 'F';
}

export function AcademicBridgePanel({
  classes,
  combinations,
  students,
  grades,
  studentDisciplineDeductions,
  classDeliberationDeductions,
  deliberationVerdicts,
  selectedClassName,
  selectedTerm,
  onSelectClassName,
  onSelectTerm,
  onEnterMarksForClass,
  onOpenReport,
  onSaveVerdict,
  onSaveClassMarks,
  onUpdateClassSubjects,
  onQuickAddStudent,
  dosNewClassName,
  dosNewSubClasses,
  dosNewLevel,
  dosNewFee,
  dosNewSubjects,
  dosClassSaving,
  onChangeDosNewClassName,
  onChangeDosNewSubClasses,
  onChangeDosNewLevel,
  onChangeDosNewFee,
  onChangeDosNewSubjects,
  onCreateClass,
  editingClass,
  editClassName,
  editClassStream,
  editClassSubjects,
  onChangeEditClassName,
  onChangeEditClassStream,
  onChangeEditClassSubjects,
  onOpenEditClass,
  onCancelEditClass,
  onSaveEditClass,
  onDeleteClass,
  onOpenNewStudentModal,
  onOpenEditStudentModal,
  onDeleteStudent,
}: AcademicBridgePanelProps) {
  const { lang } = useLanguage();
  const [bridgeView, setBridgeView] = useState<'overview' | 'classes' | 'roster' | 'deliberation'>(
    'overview'
  );
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [rosterClassFilter, setRosterClassFilter] = useState<string>('ALL');
  const [rosterStatusFilter, setRosterStatusFilter] = useState<
    'ALL' | 'Active' | 'Graduated' | 'Transferred'
  >('ALL');
  const [rosterSortBy, setRosterSortBy] = useState<
    'class' | 'name' | 'regNo' | 'average' | 'conduct'
  >('class');
  const [rosterSearch, setRosterSearch] = useState('');
  const [delibSearch, setDelibSearch] = useState('');

  // Quick Create Class inline drawer on overview
  const [inlineCreateClassOpen, setInlineCreateClassOpen] = useState(false);

  // Quick Add Student inline state (for rapid DOS enrollment straight into a class table)
  const [quickFirstName, setQuickFirstName] = useState('');
  const [quickLastName, setQuickLastName] = useState('');
  const [quickGender, setQuickGender] = useState<'Female' | 'Male'>('Female');
  const [quickClassName, setQuickClassName] = useState('');
  const [quickGuardianName, setQuickGuardianName] = useState('');
  const [quickAdding, setQuickAdding] = useState(false);
  const [quickAddError, setQuickAddError] = useState<string | null>(null);

  // Inline editable marks matrix + custom subject adder + ranking sort
  const [inlineMarks, setInlineMarks] = useState<Record<string, Record<string, string>>>({});
  const [inlineDirty, setInlineDirty] = useState(false);
  const [marksSaving, setMarksSaving] = useState(false);
  const [marksError, setMarksError] = useState<string | null>(null);
  const [newSubjectInput, setNewSubjectInput] = useState('');
  const [subjectSaving, setSubjectSaving] = useState(false);
  const [sortByRank, setSortByRank] = useState<'roster' | 'rank'>('roster');
  const [allViewSortByRank, setAllViewSortByRank] = useState<'roster' | 'rank'>('rank');

  const activeStudents = useMemo(
    () => students.filter((s) => s.status === 'Active'),
    [students]
  );

  // Dynamic level options (Nursery, Primary, combinations)
  const levelOptions = useMemo(() => {
    const set = new Set<string>(['Primary', 'Nursery']);
    for (const c of classes) {
      if (c.level) set.add(c.level);
    }
    for (const comb of combinations) {
      if (comb.name) set.add(comb.name);
    }
    return Array.from(set);
  }, [classes, combinations]);

  const filteredClasses = useMemo(() => {
    if (levelFilter === 'ALL') return classes;
    return classes.filter((c) => c.level === levelFilter);
  }, [classes, levelFilter]);

  const isAllClassesSelected = selectedClassName === 'ALL';

  const selectedClassObj = useMemo(() => {
    if (isAllClassesSelected) return null;
    return (
      filteredClasses.find((c) => c.name === selectedClassName) ||
      classes.find((c) => c.name === selectedClassName) ||
      filteredClasses[0] ||
      classes[0] ||
      null
    );
  }, [isAllClassesSelected, filteredClasses, classes, selectedClassName]);

  // Keep quickAdd target class synchronized with current selection
  useEffect(() => {
    if (selectedClassObj) {
      setQuickClassName(selectedClassObj.name);
    } else if (filteredClasses[0]) {
      setQuickClassName(filteredClasses[0].name);
    } else if (classes[0]) {
      setQuickClassName(classes[0].name);
    }
  }, [selectedClassObj?.name, filteredClasses, classes]);

  const classSubjects = useMemo(() => {
    if (!selectedClassObj) return [];
    return getEffectiveClassSubjects(
      selectedClassObj,
      selectedClassObj.name,
      activeStudents,
      grades,
      selectedTerm
    );
  }, [selectedClassObj, activeStudents, grades, selectedTerm]);

  // Registered students matching levelFilter + selectedClassName
  const levelStudents = useMemo(() => {
    if (levelFilter === 'ALL') return activeStudents;
    return activeStudents.filter((s) => {
      if (s.level === levelFilter) return true;
      const cls = classes.find((c) => c.name === s.className);
      return cls?.level === levelFilter;
    });
  }, [activeStudents, levelFilter, classes]);

  const classRoster = useMemo(() => {
    if (isAllClassesSelected) return levelStudents;
    if (!selectedClassObj) return [];
    return activeStudents.filter((s) => s.className === selectedClassObj.name);
  }, [isAllClassesSelected, levelStudents, activeStudents, selectedClassObj]);

  // Sync inline editable marks when selectedClassObj, selectedTerm, students, or grades update
  useEffect(() => {
    setInlineDirty(false);
    setMarksError(null);
  }, [selectedClassObj?.name, selectedTerm]);

  useEffect(() => {
    if (!selectedClassObj || inlineDirty) return;
    const next: Record<string, Record<string, string>> = {};
    const roster = activeStudents.filter((s) => s.className === selectedClassObj.name);
    for (const s of roster) {
      const row: Record<string, string> = {};
      for (const subj of classSubjects) {
        const g = grades.find(
          (rec) => rec.studentId === s.id && rec.term === selectedTerm && rec.subject === subj
        );
        row[subj] = g ? String(g.score) : '';
      }
      next[s.id] = row;
    }
    setInlineMarks(next);
  }, [selectedClassObj, selectedTerm, activeStudents, grades, classSubjects, inlineDirty]);

  function handleLevelChoiceChange(nextLevel: string) {
    setLevelFilter(nextLevel);
    setRosterClassFilter('ALL');
    const matching =
      nextLevel === 'ALL' ? classes : classes.filter((c) => c.level === nextLevel);
    if (selectedClassName !== 'ALL' && !matching.some((c) => c.name === selectedClassName)) {
      onSelectClassName(matching.length > 0 ? matching[0].name : 'ALL');
    }
  }

  function handleInlineMarkChange(studentId: string, subject: string, value: string) {
    setInlineDirty(true);
    setInlineMarks((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        [subject]: value,
      },
    }));
  }

  async function handleSaveInlineMarks() {
    if (!selectedClassObj) return;
    setMarksError(null);
    const entries: Array<{ studentId: string; subject: string; score: number }> = [];
    const roster = activeStudents.filter((s) => s.className === selectedClassObj.name);

    for (const s of roster) {
      const row = inlineMarks[s.id] || {};
      for (const subj of classSubjects) {
        const raw = (row[subj] ?? '').trim();
        if (raw === '') continue;
        const val = Number(raw);
        if (Number.isNaN(val) || val < 0 || val > 100) {
          setMarksError(
            `Please enter a valid mark between 0 and 100 for ${s.firstName} ${s.lastName} in ${subj}.`
          );
          return;
        }
        entries.push({ studentId: s.id, subject: subj, score: Math.round(val) });
      }
    }

    if (entries.length === 0) {
      setMarksError('Enter at least one subject mark (0–100) before saving.');
      return;
    }

    setMarksSaving(true);
    try {
      await onSaveClassMarks(selectedClassObj.name, entries);
      setInlineDirty(false);
    } catch (err) {
      setMarksError(err instanceof Error ? err.message : 'Unable to save marks.');
    } finally {
      setMarksSaving(false);
    }
  }

  async function handleQuickAddSubmit(e: React.FormEvent) {
    e.preventDefault();
    setQuickAddError(null);
    const targetClass = quickClassName || selectedClassObj?.name || filteredClasses[0]?.name || 'P1';
    if (!quickFirstName.trim() || !quickLastName.trim()) {
      setQuickAddError('Please enter both first name and last name.');
      return;
    }
    const matchedCls = classes.find((c) => c.name === targetClass);
    setQuickAdding(true);
    try {
      await onQuickAddStudent({
        firstName: quickFirstName.trim(),
        lastName: quickLastName.trim(),
        gender: quickGender,
        className: targetClass,
        stream: matchedCls?.stream || 'A',
        guardianName: quickGuardianName.trim() || undefined,
      });
      setQuickFirstName('');
      setQuickLastName('');
      setQuickGuardianName('');
      if (selectedClassName !== targetClass && selectedClassName !== 'ALL') {
        onSelectClassName(targetClass);
      }
    } catch (err) {
      setQuickAddError(err instanceof Error ? err.message : 'Unable to add student.');
    } finally {
      setQuickAdding(false);
    }
  }

  async function handleAddSubjectToSelectedClass(subjectRaw: string) {
    if (!selectedClassObj) return;
    const cleaned = subjectRaw.trim();
    if (!cleaned) return;
    if (classSubjects.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setMarksError(`Subject "${cleaned}" is already in ${selectedClassObj.name}.`);
      return;
    }
    setMarksError(null);
    setSubjectSaving(true);
    try {
      const nextSubjects = [...classSubjects, cleaned];
      await onUpdateClassSubjects(selectedClassObj, nextSubjects);
      setNewSubjectInput('');
    } catch (err) {
      setMarksError(err instanceof Error ? err.message : 'Unable to add subject.');
    } finally {
      setSubjectSaving(false);
    }
  }

  async function handleRemoveSubjectFromSelectedClass(subject: string) {
    if (!selectedClassObj) return;
    if (classSubjects.length <= 1) {
      setMarksError('A class must keep at least one subject.');
      return;
    }
    const hasGrades = classRoster.some((s) =>
      grades.some((g) => g.studentId === s.id && g.term === selectedTerm && g.subject === subject)
    );
    if (hasGrades) {
      setMarksError(
        `Cannot remove "${subject}" while students already have saved ${selectedTerm} marks in it.`
      );
      return;
    }
    setMarksError(null);
    setSubjectSaving(true);
    try {
      const nextSubjects = classSubjects.filter((s) => s !== subject);
      await onUpdateClassSubjects(selectedClassObj, nextSubjects);
    } catch (err) {
      setMarksError(err instanceof Error ? err.message : 'Unable to remove subject.');
    } finally {
      setSubjectSaving(false);
    }
  }

  function computeLiveStudentStats(s: Student): StudentAcademicSummary {
    const cls = classes.find((c) => c.name === s.className);
    const subjects = getEffectiveClassSubjects(cls, s.className, activeStudents, grades, selectedTerm);
    const useInline = !isAllClassesSelected && selectedClassObj?.name === s.className;
    return computeStudentAcademicSummary(
      s,
      subjects,
      selectedTerm,
      grades,
      useInline ? inlineMarks[s.id] || {} : undefined
    );
  }

  // Live stats + competition rank map for the active single class
  const singleClassComputed = useMemo(() => {
    const statsById: Record<string, StudentAcademicSummary> = {};
    const rankInputs: Array<{
      studentId: string;
      average: number | null;
      totalScored: number;
      scoredCount: number;
    }> = [];

    for (const s of classRoster) {
      const summary = computeStudentAcademicSummary(
        s,
        classSubjects,
        selectedTerm,
        grades,
        inlineMarks[s.id] || {}
      );
      statsById[s.id] = summary;
      rankInputs.push({
        studentId: s.id,
        average: summary.average,
        totalScored: summary.totalScored,
        scoredCount: summary.scoredCount,
      });
    }

    const ranksById = computeCompetitionRanks(rankInputs);
    const scoredItems = rankInputs.filter((i) => i.scoredCount > 0 && i.average !== null);
    const classMeanAverage =
      scoredItems.length > 0
        ? Math.round(
            (scoredItems.reduce((sum, item) => sum + (item.average ?? 0), 0) / scoredItems.length) *
              10
          ) / 10
        : null;
    const highestAvg =
      scoredItems.length > 0
        ? Math.max(...scoredItems.map((i) => i.average ?? 0))
        : null;
    const topPerformers =
      highestAvg !== null
        ? classRoster.filter((s) => ranksById[s.id]?.rank === 1)
        : [];
    const passCount = scoredItems.filter((i) => (i.average ?? 0) >= 50).length;

    const sortedRoster =
      sortByRank === 'rank'
        ? [...classRoster].sort((a, b) => {
            const rA = ranksById[a.id]?.rank ?? Number.MAX_SAFE_INTEGER;
            const rB = ranksById[b.id]?.rank ?? Number.MAX_SAFE_INTEGER;
            if (rA !== rB) return rA - rB;
            return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
          })
        : classRoster;

    return {
      statsById,
      ranksById,
      sortedRoster,
      classMeanAverage,
      highestAvg,
      topPerformers,
      scoredCount: scoredItems.length,
      passCount,
    };
  }, [classRoster, classSubjects, selectedTerm, grades, inlineMarks, sortByRank]);

  // Per-class saved rankings & stats across all students (for ALL classes view & All Students directory)
  const allStudentsComputed = useMemo(() => {
    const statsById: Record<string, StudentAcademicSummary> = {};
    const ranksById: Record<string, RankEntry> = {};

    const byClass = new Map<string, Student[]>();
    for (const s of students) {
      const list = byClass.get(s.className) || [];
      list.push(s);
      byClass.set(s.className, list);
    }

    for (const [clsName, clsStudents] of byClass.entries()) {
      const clsObj = classes.find((c) => c.name === clsName);
      const subjs = getEffectiveClassSubjects(clsObj, clsName, students, grades, selectedTerm);
      const activeInputs: Array<{
        studentId: string;
        average: number | null;
        totalScored: number;
        scoredCount: number;
      }> = [];
      for (const s of clsStudents) {
        const st = computeStudentAcademicSummary(s, subjs, selectedTerm, grades);
        statsById[s.id] = st;
        if (s.status === 'Active') {
          activeInputs.push({
            studentId: s.id,
            average: st.average,
            totalScored: st.totalScored,
            scoredCount: st.scoredCount,
          });
        }
      }
      const clsRanks = computeCompetitionRanks(activeInputs);
      for (const s of clsStudents) {
        if (clsRanks[s.id]) {
          ranksById[s.id] = clsRanks[s.id];
        }
      }
    }

    return { statsById, ranksById };
  }, [students, classes, grades, selectedTerm]);

  function getStudentConductScore(s: Student): number {
    const stuDisc = studentDisciplineDeductions.find(
      (d) => d.studentId === s.id && d.term === selectedTerm
    );
    const clsDisc = classDeliberationDeductions.find(
      (d) => d.className === s.className && d.term === selectedTerm
    );
    return Math.max(
      0,
      DISCIPLINE_MAX_SCORE - (stuDisc?.pointsRemoved || 0) - (clsDisc?.pointsRemoved || 0)
    );
  }

  const sortedLevelStudents = useMemo(() => {
    if (allViewSortByRank !== 'rank') return levelStudents;
    return [...levelStudents].sort((a, b) => {
      const avgA = allStudentsComputed.statsById[a.id]?.average ?? -1;
      const avgB = allStudentsComputed.statsById[b.id]?.average ?? -1;
      if (avgA !== avgB) return avgB - avgA;
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
    });
  }, [levelStudents, allViewSortByRank, allStudentsComputed]);

  function handleExportRankingCsv() {
    if (!selectedClassObj) return;
    const headers = [
      'Rank',
      'Reg. No.',
      'Student Name',
      'Class',
      ...classSubjects,
      'Total Marks',
      'Max Marks',
      'Average (/100)',
      'Percentage (%)',
      'Grade',
    ];
    const rows = [...classRoster]
      .sort((a, b) => {
        const rA = singleClassComputed.ranksById[a.id]?.rank ?? Number.MAX_SAFE_INTEGER;
        const rB = singleClassComputed.ranksById[b.id]?.rank ?? Number.MAX_SAFE_INTEGER;
        if (rA !== rB) return rA - rB;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      })
      .map((s) => {
        const st = singleClassComputed.statsById[s.id];
        const rk = singleClassComputed.ranksById[s.id]?.rank;
        const row = inlineMarks[s.id] || {};
        return [
          rk ? String(rk) : 'Unranked',
          s.regNo,
          `${s.firstName} ${s.lastName}`,
          s.className,
          ...classSubjects.map((subj) => (row[subj] ?? '').trim() || ''),
          st?.scoredCount ? String(st.totalScored) : '',
          st?.scoredCount ? String(st.maxScored) : '',
          st?.average !== null && st?.average !== undefined ? String(st.average) : '',
          st?.percentage !== null && st?.percentage !== undefined ? `${st.percentage}%` : '',
          st?.letter || '—',
        ];
      });
    const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const csv = [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join(
      '\n'
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedClassObj.name.replace(/\s+/g, '_')}_${selectedTerm.replace(/\s+/g, '_')}_ranking.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Executive KPIs across the Academic Bridge (respecting levelFilter)
  const bridgeMetrics = useMemo(() => {
    let expectedTotalCells = 0;
    let filledTotalCells = 0;
    let competentLearners = 0;
    let conductAlerts = 0;

    for (const s of levelStudents) {
      const cls = classes.find((c) => c.name === s.className);
      const subjs =
        cls?.subjects && cls.subjects.length > 0 ? cls.subjects : getSubjectsForClass(s.className);
      expectedTotalCells += subjs.length;
      const stuGrades = grades.filter((g) => g.studentId === s.id && g.term === selectedTerm);
      filledTotalCells += Math.min(subjs.length, stuGrades.length);

      const stuDisc = studentDisciplineDeductions.find(
        (d) => d.studentId === s.id && d.term === selectedTerm
      );
      const clsDisc = classDeliberationDeductions.find(
        (d) => d.className === s.className && d.term === selectedTerm
      );
      const finalDisc = Math.max(
        0,
        DISCIPLINE_MAX_SCORE - (stuDisc?.pointsRemoved || 0) - (clsDisc?.pointsRemoved || 0)
      );
      if (finalDisc < 24) conductAlerts += 1;

      const verdict = deliberationVerdicts.find(
        (v) => v.studentId === s.id && v.term === selectedTerm
      );
      const evalRes = computeCamisEvaluation(
        stuGrades,
        selectedTerm,
        finalDisc,
        verdict,
        subjs.length,
        lang
      );
      if (evalRes.decision === 'Promoted on First Setting') {
        competentLearners += 1;
      }
    }

    const marksCompletionPct =
      expectedTotalCells > 0 ? Math.round((filledTotalCells / expectedTotalCells) * 100) : 0;
    const camisPassPct =
      levelStudents.length > 0 ? Math.round((competentLearners / levelStudents.length) * 100) : 0;

    return {
      marksCompletionPct,
      camisPassPct,
      competentLearners,
      conductAlerts,
      filledTotalCells,
      expectedTotalCells,
    };
  }, [
    levelStudents,
    classes,
    grades,
    selectedTerm,
    studentDisciplineDeductions,
    classDeliberationDeductions,
    deliberationVerdicts,
  ]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    const list = students.filter((s) => {
      if (levelFilter !== 'ALL') {
        const cls = classes.find((c) => c.name === s.className);
        if (s.level !== levelFilter && cls?.level !== levelFilter) return false;
      }
      if (rosterClassFilter !== 'ALL' && s.className !== rosterClassFilter) return false;
      if (rosterStatusFilter !== 'ALL' && s.status !== rosterStatusFilter) return false;
      if (!q) return true;
      return (
        `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) ||
        s.regNo.toLowerCase().includes(q) ||
        s.className.toLowerCase().includes(q) ||
        s.level.toLowerCase().includes(q) ||
        s.guardianName.toLowerCase().includes(q) ||
        s.guardianPhone.toLowerCase().includes(q) ||
        (s.address || '').toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (rosterSortBy === 'name') {
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      if (rosterSortBy === 'regNo') {
        return a.regNo.localeCompare(b.regNo);
      }
      if (rosterSortBy === 'average') {
        const avgA = allStudentsComputed.statsById[a.id]?.average ?? -1;
        const avgB = allStudentsComputed.statsById[b.id]?.average ?? -1;
        if (avgA !== avgB) return avgB - avgA;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      if (rosterSortBy === 'conduct') {
        const diff = getStudentConductScore(a) - getStudentConductScore(b);
        if (diff !== 0) return diff;
        return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
      }
      const clsDiff = a.className.localeCompare(b.className);
      if (clsDiff !== 0) return clsDiff;
      return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`);
    });
  }, [
    students,
    classes,
    levelFilter,
    rosterClassFilter,
    rosterStatusFilter,
    rosterSearch,
    rosterSortBy,
    allStudentsComputed,
    studentDisciplineDeductions,
    classDeliberationDeductions,
    selectedTerm,
  ]);

  function handleExportAllStudentsCsv() {
    const headers = [
      'Reg. No.',
      'First Name',
      'Last Name',
      'Gender',
      'Date of Birth',
      'Class',
      'Stream',
      'Level',
      'Status',
      'Term',
      'Total Marks',
      'Max Marks',
      'Average (%)',
      'Class Rank',
      'Conduct (/40)',
      'Guardian',
      'Phone',
      'Address',
    ];
    const rows = filteredRoster.map((s) => {
      const stats = allStudentsComputed.statsById[s.id];
      const rankEntry = allStudentsComputed.ranksById[s.id];
      const conduct = getStudentConductScore(s);
      return [
        s.regNo,
        s.firstName,
        s.lastName,
        s.gender,
        s.dateOfBirth,
        s.className,
        s.stream || '',
        s.level,
        s.status,
        selectedTerm,
        stats?.scoredCount ? String(stats.totalScored) : '',
        stats?.scoredCount ? String(stats.maxScored) : '',
        stats?.average !== null && stats?.average !== undefined ? `${stats.average}%` : '',
        rankEntry?.rank ? `#${rankEntry.rank}/${rankEntry.totalRanked}` : '',
        `${conduct}/${DISCIPLINE_MAX_SCORE}`,
        s.guardianName,
        s.guardianPhone,
        s.address || '',
      ];
    });
    const escapeCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const csv = [
      headers.map(escapeCell).join(','),
      ...rows.map((r) => r.map(escapeCell).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gs-karuganda-dos-all-students-${selectedTerm.replace(/\s+/g, '-').toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  const deliberationTargetClass = selectedClassObj || filteredClasses[0] || classes[0] || null;
  const deliberationClassSubjects = useMemo(() => {
    if (!deliberationTargetClass) return [];
    if (deliberationTargetClass.subjects && deliberationTargetClass.subjects.length > 0) {
      return deliberationTargetClass.subjects;
    }
    return getSubjectsForClass(deliberationTargetClass.name);
  }, [deliberationTargetClass]);

  const classAdminDedPoints = useMemo(() => {
    if (!deliberationTargetClass) return 0;
    const match = classDeliberationDeductions.find(
      (d) => d.className === deliberationTargetClass.name && d.term === selectedTerm
    );
    return match ? Math.max(0, Math.min(DISCIPLINE_MAX_SCORE, match.pointsRemoved)) : 0;
  }, [classDeliberationDeductions, deliberationTargetClass, selectedTerm]);

  const filteredDelibStudents = useMemo(() => {
    if (!deliberationTargetClass) return [];
    const roster = activeStudents.filter((s) => s.className === deliberationTargetClass.name);
    const q = delibSearch.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (s) => `${s.firstName} ${s.lastName}`.toLowerCase().includes(q) || s.regNo.toLowerCase().includes(q)
    );
  }, [activeStudents, deliberationTargetClass, delibSearch]);

  return (
    <div className="space-y-6">
      {/* Academic Bridge Header Banner */}
      <section className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#14532D]/10 text-[#14532D] text-[11px] font-semibold uppercase tracking-wider">
              <Layers className="w-3.5 h-3.5" />
              <span>Office of the Director of Studies · Academic Bridge</span>
            </div>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#1C1917] mt-2">
              Academic Bridge Command
            </h1>
            <p className="text-xs text-stone-600 mt-1 max-w-2xl leading-relaxed">
              Create classes, enroll learners directly into class tables, enter subject marks with
              automatic percentage calculation, and manage CAMIS promotion deliberation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <select
              value={selectedTerm}
              onChange={(e) => onSelectTerm(e.target.value as AcademicTerm)}
              aria-label="Academic Bridge Term"
              className="px-3 py-2 text-xs font-medium border border-stone-300 rounded-md bg-white"
            >
              <option value="Term I">Term I</option>
              <option value="Term II">Term II</option>
              <option value="Term III">Term III</option>
            </select>
            <select
              value={levelFilter}
              onChange={(e) => handleLevelChoiceChange(e.target.value)}
              aria-label="Academic Bridge Level Filter"
              className="px-3 py-2 text-xs font-medium border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">All Levels ({activeStudents.length})</option>
              {levelOptions.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
            <select
              value={isAllClassesSelected ? 'ALL' : selectedClassObj?.name || 'ALL'}
              onChange={(e) => onSelectClassName(e.target.value)}
              aria-label="Academic Bridge Class"
              className="px-3 py-2 text-xs font-medium border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">
                All Registered Students ({levelFilter === 'ALL' ? 'All Levels' : levelFilter})
              </option>
              {filteredClasses.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name} ({c.level})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setBridgeView('roster')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md cursor-pointer ${
                bridgeView === 'roster'
                  ? 'bg-[#14532D] text-white'
                  : 'text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/15'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>All Students ({students.length})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setBridgeView('overview');
                setInlineCreateClassOpen((prev) => !prev);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{inlineCreateClassOpen ? 'Hide Class Form' : 'Create Class'}</span>
            </button>
            {selectedClassObj && (
              <button
                type="button"
                onClick={() => onEnterMarksForClass(selectedClassObj.name)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/15 rounded-md cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                <span>Full Marks Sheet</span>
              </button>
            )}
          </div>
        </div>

        {/* 5-Column Academic Bridge KPI Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-stone-200">
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Classes ({levelFilter})</p>
            <p className="font-mono text-2xl font-semibold text-[#1C1917] mt-0.5 tabular-nums">
              {filteredClasses.length}
            </p>
            <p className="text-[11px] text-stone-500">{classes.length} total school classes</p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Registered Scholars</p>
            <p className="font-mono text-2xl font-semibold text-[#14532D] mt-0.5 tabular-nums">
              {levelStudents.length}
            </p>
            <p className="text-[11px] text-stone-500">
              {selectedClassObj ? `${classRoster.length} in ${selectedClassObj.name}` : levelFilter === 'ALL' ? 'All levels' : `${levelFilter} list`}
            </p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">Marks Matrix Sync</p>
            <p className="font-mono text-2xl font-semibold text-[#1C1917] mt-0.5 tabular-nums">
              {bridgeMetrics.marksCompletionPct}%
            </p>
            <p className="text-[11px] text-stone-500">
              {bridgeMetrics.filledTotalCells}/{bridgeMetrics.expectedTotalCells} subject entries
            </p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
            <p className="text-[11px] font-medium text-stone-500">CAMIS Promotion Ready</p>
            <p className="font-mono text-2xl font-semibold text-[#14532D] mt-0.5 tabular-nums">
              {bridgeMetrics.camisPassPct}%
            </p>
            <p className="text-[11px] text-stone-500">
              {bridgeMetrics.competentLearners} scholar(s) on track
            </p>
          </div>
          <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200 col-span-2 lg:col-span-1">
            <p className="text-[11px] font-medium text-stone-500">Conduct Alerts (&lt;24/40)</p>
            <p
              className={`font-mono text-2xl font-semibold mt-0.5 tabular-nums ${
                bridgeMetrics.conductAlerts > 0 ? 'text-red-700' : 'text-[#14532D]'
              }`}
            >
              {bridgeMetrics.conductAlerts}
            </p>
            <p className="text-[11px] text-stone-500">{selectedTerm} deliberation risk</p>
          </div>
        </div>

        {/* Sub-Navigation Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {(
            [
              { id: 'overview', label: 'Marks, Averages & Ranking', icon: Trophy },
              { id: 'classes', label: `Create & Manage Classes (${filteredClasses.length})`, icon: BookOpen },
              { id: 'roster', label: `All Students (${students.length})`, icon: Users },
              { id: 'deliberation', label: 'CAMIS Deliberation & Report Cards', icon: Award },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = bridgeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setBridgeView(item.id)}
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

      {/* SUBVIEW 1: Create Class + Add Student + Live Marks on Any Subject + Average & Ranking */}
      {bridgeView === 'overview' && (
        <div className="space-y-6">
          {/* Inline Create Class Drawer (Right in Main DOS Workspace) */}
          {inlineCreateClassOpen && (
            <section className="bg-white border-2 border-[#14532D]/30 rounded-lg p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-semibold text-[#1C1917] flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-[#14532D]" />
                    <span>Create New Class (Auto-Opens Marks &amp; Ranking Table)</span>
                  </h2>
                  <p className="text-xs text-stone-500">
                    Define the class name, level, and any custom subjects. Once created, the class
                    is selected automatically so you can add students and enter marks right away.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setInlineCreateClassOpen(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-stone-600 border border-stone-300 rounded hover:bg-stone-50 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Close</span>
                </button>
              </div>

              <form
                onSubmit={async (e) => {
                  await onCreateClass(e);
                  setInlineCreateClassOpen(false);
                }}
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end"
              >
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-medium text-stone-700 mb-1">
                    Class Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={dosNewClassName}
                    onChange={(e) => onChangeDosNewClassName(e.target.value)}
                    placeholder="e.g. P4 or S4 (Science)"
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-medium text-stone-700 mb-1">
                    Subclasses (opt.)
                  </label>
                  <input
                    type="text"
                    value={dosNewSubClasses}
                    onChange={(e) => onChangeDosNewSubClasses(e.target.value)}
                    placeholder="e.g. A, B"
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-medium text-stone-700 mb-1">
                    Level / Division
                  </label>
                  <select
                    value={dosNewLevel}
                    onChange={(e) => onChangeDosNewLevel(e.target.value as SchoolLevel)}
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                  >
                    <option value="Nursery">Nursery</option>
                    <option value="Primary">Primary</option>
                    <option value="Humanity & Politics">Humanity &amp; Politics</option>
                    {combinations
                      .filter(
                        (c) =>
                          c.name !== 'Humanity & Politics' &&
                          c.name !== 'Nursery' &&
                          c.name !== 'Primary'
                      )
                      .map((c) => (
                        <option key={c.id} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-[11px] font-medium text-stone-700 mb-1">
                    Term Fee (RWF)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={dosNewFee}
                    onChange={(e) => onChangeDosNewFee(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-stone-300 rounded-md"
                  />
                </div>
                <div className="lg:col-span-4 flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <label className="block text-[11px] font-medium text-stone-700 mb-1">
                      Subjects (any, comma-separated)
                    </label>
                    <input
                      type="text"
                      value={dosNewSubjects}
                      onChange={(e) => onChangeDosNewSubjects(e.target.value)}
                      placeholder="e.g. Mathematics, English, Physics"
                      className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={dosClassSaving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{dosClassSaving ? 'Creating...' : 'Create Class'}</span>
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Quick Add Student Strip (No Mandatory Photos) */}
          <section className="bg-white border border-stone-200 rounded-lg p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-semibold text-[#1C1917] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#14532D]" />
                  <span>Quick Add Student to Class Table (DOS Only)</span>
                </h2>
                <p className="text-xs text-stone-500">
                  Enter a student’s name and class so they appear immediately in the subject marks,
                  average &amp; ranking table below.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!inlineCreateClassOpen && (
                  <button
                    type="button"
                    onClick={() => setInlineCreateClassOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-50 rounded-md cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-[#14532D]" />
                    <span>+ Create New Class</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenNewStudentModal(selectedClassObj?.name)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#14532D] border border-[#14532D]/30 bg-[#14532D]/5 hover:bg-[#14532D]/15 rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Full Enrollment Form</span>
                </button>
              </div>
            </div>

            {quickAddError && (
              <div
                role="alert"
                className="p-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {quickAddError}
              </div>
            )}

            <form
              onSubmit={handleQuickAddSubmit}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end pt-1"
            >
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-medium text-stone-700 mb-1">
                  Target Class *
                </label>
                <select
                  value={quickClassName}
                  onChange={(e) => setQuickClassName(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  {(filteredClasses.length > 0 ? filteredClasses : classes).map((cls) => (
                    <option key={cls.id} value={cls.name}>
                      {cls.name} ({cls.level})
                    </option>
                  ))}
                </select>
              </div>
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-stone-700 mb-1">
                  First Name *
                </label>
                <input
                  type="text"
                  required
                  value={quickFirstName}
                  onChange={(e) => setQuickFirstName(e.target.value)}
                  placeholder="e.g. Aline"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                />
              </div>
              <div className="lg:col-span-3">
                <label className="block text-[11px] font-medium text-stone-700 mb-1">
                  Last Name *
                </label>
                <input
                  type="text"
                  required
                  value={quickLastName}
                  onChange={(e) => setQuickLastName(e.target.value)}
                  placeholder="e.g. Uwase"
                  className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                />
              </div>
              <div className="lg:col-span-1">
                <label className="block text-[11px] font-medium text-stone-700 mb-1">Gender</label>
                <select
                  value={quickGender}
                  onChange={(e) => setQuickGender(e.target.value as 'Female' | 'Male')}
                  className="w-full px-2 py-2 text-xs border border-stone-300 rounded-md bg-white"
                >
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                </select>
              </div>
              <div className="lg:col-span-3 flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <label className="block text-[11px] font-medium text-stone-700 mb-1">
                    Guardian (Opt.)
                  </label>
                  <input
                    type="text"
                    value={quickGuardianName}
                    onChange={(e) => setQuickGuardianName(e.target.value)}
                    placeholder="Parent name"
                    className="w-full px-3 py-2 text-xs border border-stone-300 rounded-md"
                  />
                </div>
                <button
                  type="submit"
                  disabled={quickAdding || classes.length === 0}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{quickAdding ? 'Adding...' : 'Add Student'}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Main Student Marks, Average & Ranking Table */}
          <section className="bg-white border border-stone-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-stone-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                  {isAllClassesSelected || !selectedClassObj
                    ? `Registered Students, Averages & Class Rankings · ${
                        levelFilter === 'ALL' ? 'All Levels' : levelFilter
                      } (${levelStudents.length})`
                    : `${selectedClassObj.name} (${selectedClassObj.level}) · Marks, Average & Student Ranking (${classRoster.length})`}
                </h2>
                <p className="text-xs text-stone-500">
                  {isAllClassesSelected || !selectedClassObj
                    ? `Showing active registered learners matching ${
                        levelFilter === 'ALL' ? 'All Levels' : levelFilter
                      } in ${selectedTerm}, ranked within each class by average.`
                    : `Add any subject column, enter marks (0–100), and view live Total Marks, Average (/100), Percentage (%), and Class Rank for ${selectedTerm}.`}
                </p>
              </div>

              {isAllClassesSelected || !selectedClassObj ? (
                <button
                  type="button"
                  onClick={() =>
                    setAllViewSortByRank((prev) => (prev === 'rank' ? 'roster' : 'rank'))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-50 rounded-md cursor-pointer"
                >
                  <ArrowDownUp className="w-3.5 h-3.5 text-[#14532D]" />
                  <span>
                    {allViewSortByRank === 'rank'
                      ? 'Sorted: Highest Average First'
                      : 'Sorted: Enrollment Order'}
                  </span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSortByRank((prev) => (prev === 'rank' ? 'roster' : 'rank'))}
                    className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md cursor-pointer border ${
                      sortByRank === 'rank'
                        ? 'bg-amber-50 text-amber-900 border-amber-300'
                        : 'bg-white text-stone-700 border-stone-300 hover:bg-stone-50'
                    }`}
                  >
                    <Trophy className="w-3.5 h-3.5 text-amber-600" />
                    <span>{sortByRank === 'rank' ? 'Sorted by Rank (#1→Last)' : 'Sort by Rank'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={classRoster.length === 0}
                    onClick={handleExportRankingCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-stone-700 border border-stone-300 bg-white hover:bg-stone-50 disabled:opacity-50 rounded-md cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#14532D]" />
                    <span>Export Ranking CSV</span>
                  </button>
                  <button
                    type="button"
                    disabled={marksSaving || classRoster.length === 0}
                    onClick={() => void handleSaveInlineMarks()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {marksSaving ? 'Saving Marks...' : `Save Marks (${selectedClassObj.name})`}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Single-class Custom Subject Adder + Live Average & Ranking Summary Bar */}
            {selectedClassObj && !isAllClassesSelected && (
              <div className="px-6 py-3.5 bg-[#FAF9F6] border-b border-stone-200 space-y-3">
                {/* Live Ranking & Average Summary */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="bg-white border border-stone-200 rounded-md px-3 py-2">
                    <p className="text-[11px] text-stone-500">Class Mean Average</p>
                    <p className="font-mono text-base font-bold text-[#14532D] tabular-nums">
                      {singleClassComputed.classMeanAverage !== null
                        ? `${singleClassComputed.classMeanAverage} / 100 (${singleClassComputed.classMeanAverage}%)`
                        : '—'}
                    </p>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-md px-3 py-2">
                    <p className="text-[11px] text-stone-500">Top Ranked (#1)</p>
                    <p className="text-xs font-semibold text-[#1C1917] truncate mt-0.5">
                      {singleClassComputed.topPerformers.length > 0
                        ? `${singleClassComputed.topPerformers
                            .map((s) => `${s.firstName} ${s.lastName}`)
                            .join(', ')} (${singleClassComputed.highestAvg}%)`
                        : 'No marks entered yet'}
                    </p>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-md px-3 py-2">
                    <p className="text-[11px] text-stone-500">Students Ranked</p>
                    <p className="font-mono text-base font-semibold text-[#1C1917] tabular-nums">
                      {singleClassComputed.scoredCount} / {classRoster.length}
                    </p>
                  </div>
                  <div className="bg-white border border-stone-200 rounded-md px-3 py-2">
                    <p className="text-[11px] text-stone-500">Passing (&ge; 50% Avg)</p>
                    <p className="font-mono text-base font-semibold text-[#14532D] tabular-nums">
                      {singleClassComputed.passCount} / {singleClassComputed.scoredCount}
                    </p>
                  </div>
                </div>

                {/* Add Any Subject Column */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-1">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleAddSubjectToSelectedClass(newSubjectInput);
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <label className="text-[11px] font-semibold text-stone-700 whitespace-nowrap">
                      Add Any Subject:
                    </label>
                    <input
                      type="text"
                      value={newSubjectInput}
                      onChange={(e) => setNewSubjectInput(e.target.value)}
                      placeholder="e.g. Physics, ICT, Biology..."
                      className="px-3 py-1.5 text-xs border border-stone-300 rounded-md bg-white w-52 focus:outline-none focus:border-[#14532D]"
                    />
                    <button
                      type="submit"
                      disabled={subjectSaving || !newSubjectInput.trim()}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-50 rounded-md cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{subjectSaving ? 'Adding...' : 'Add Subject Column'}</span>
                    </button>
                  </form>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-stone-500 mr-0.5">Quick add:</span>
                    {QUICK_SUBJECT_SUGGESTIONS.filter(
                      (sub) => !classSubjects.some((c) => c.toLowerCase() === sub.toLowerCase())
                    )
                      .slice(0, 6)
                      .map((sub) => (
                        <button
                          key={sub}
                          type="button"
                          disabled={subjectSaving}
                          onClick={() => void handleAddSubjectToSelectedClass(sub)}
                          className="px-2 py-0.5 text-[11px] font-medium text-[#14532D] bg-white border border-[#14532D]/30 hover:bg-[#14532D]/10 rounded cursor-pointer disabled:opacity-50"
                        >
                          + {sub}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}

            {marksError && (
              <div
                role="alert"
                className="mx-6 mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {marksError}
              </div>
            )}

            {isAllClassesSelected || !selectedClassObj ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                      <th className="py-2.5 px-3 font-semibold text-center">Class Rank</th>
                      <th className="py-2.5 px-4 font-semibold">Reg. No.</th>
                      <th className="py-2.5 px-4 font-semibold">Student Name</th>
                      <th className="py-2.5 px-4 font-semibold">Class &amp; Level</th>
                      <th className="py-2.5 px-3 font-semibold text-center">Subjects Scored</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Total Marks</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Average (/100)</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Percentage (%)</th>
                      <th className="py-2.5 px-3 font-semibold text-center">Grade</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {sortedLevelStudents.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-10 text-center text-stone-500">
                          No registered students found for{' '}
                          {levelFilter === 'ALL' ? 'the selected filter' : levelFilter}. Use the
                          Quick Add Student form above to enroll learners.
                        </td>
                      </tr>
                    ) : (
                      sortedLevelStudents.map((s) => {
                        const stats =
                          allStudentsComputed.statsById[s.id] || computeLiveStudentStats(s);
                        const rankInfo = allStudentsComputed.ranksById[s.id];
                        return (
                          <tr key={s.id} className="hover:bg-stone-50/70">
                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              {rankInfo?.rank ? (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono font-bold text-[11px] ${
                                    rankInfo.rank === 1
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : rankInfo.rank === 2
                                        ? 'bg-stone-200 text-stone-800 border border-stone-300'
                                        : rankInfo.rank === 3
                                          ? 'bg-orange-100 text-orange-900 border border-orange-300'
                                          : 'bg-[#FAF9F6] text-[#14532D] border border-stone-200'
                                  }`}
                                >
                                  #{rankInfo.rank}
                                  <span className="font-normal text-[10px] opacity-75">
                                    /{rankInfo.totalRanked}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-stone-400 font-mono">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono font-medium text-[#14532D]">
                              {s.regNo}
                            </td>
                            <td className="py-2.5 px-4 font-medium text-[#1C1917]">
                              {s.firstName} {s.lastName}
                            </td>
                            <td className="py-2.5 px-4 text-stone-600">
                              <span className="font-semibold text-[#1C1917]">{s.className}</span> ·{' '}
                              {s.level}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono text-stone-600">
                              {stats.scoredCount}/{stats.totalSubjects}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-medium text-[#1C1917] tabular-nums">
                              {stats.scoredCount > 0
                                ? `${stats.totalScored}/${stats.maxScored}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1C1917] tabular-nums">
                              {stats.average !== null ? `${stats.average}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-[#14532D] tabular-nums">
                              {stats.percentage !== null ? `${stats.percentage}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D]">
                              {stats.letter}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onSelectClassName(s.className)}
                                  className="text-[#14532D] font-medium hover:underline cursor-pointer"
                                >
                                  Open Marks
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenReport(s)}
                                  className="text-stone-700 hover:underline cursor-pointer"
                                >
                                  Report
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenEditStudentModal(s)}
                                  className="text-stone-600 hover:text-[#1C1917] cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onDeleteStudent(s)}
                                  className="text-red-700 hover:underline cursor-pointer"
                                >
                                  Remove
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
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                      <th className="py-3 px-4 font-semibold sticky left-0 bg-[#FAF9F6] z-10 border-r border-stone-200 min-w-[200px]">
                        Student
                      </th>
                      {classSubjects.map((subject) => {
                        const hasSavedMarks = classRoster.some((s) =>
                          grades.some(
                            (g) =>
                              g.studentId === s.id &&
                              g.term === selectedTerm &&
                              g.subject === subject
                          )
                        );
                        return (
                          <th
                            key={subject}
                            className="py-3 px-2.5 font-semibold text-center min-w-[125px]"
                          >
                            <div className="inline-flex items-center gap-1 justify-center">
                              <span>{subject} (/100)</span>
                              {classSubjects.length > 1 && !hasSavedMarks && (
                                <button
                                  type="button"
                                  disabled={subjectSaving}
                                  onClick={() => void handleRemoveSubjectFromSelectedClass(subject)}
                                  title={`Remove ${subject} column`}
                                  aria-label={`Remove ${subject} column`}
                                  className="text-stone-400 hover:text-red-600 p-0.5 rounded cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </th>
                        );
                      })}
                      <th className="py-3 px-3 font-semibold text-right bg-[#F2F0EB]/60 border-l border-stone-200 min-w-[95px]">
                        Total Marks
                      </th>
                      <th className="py-3 px-3 font-semibold text-right bg-[#F2F0EB]/60 min-w-[95px]">
                        Average (/100)
                      </th>
                      <th className="py-3 px-3 font-semibold text-right bg-[#F2F0EB]/60 min-w-[90px]">
                        Percentage (%)
                      </th>
                      <th className="py-3 px-3 font-semibold text-center bg-[#F2F0EB]/60 min-w-[60px]">
                        Grade
                      </th>
                      <th className="py-3 px-3 font-semibold text-center bg-amber-50/70 min-w-[85px]">
                        Rank
                      </th>
                      <th className="py-3 px-4 font-semibold text-right min-w-[175px]">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {singleClassComputed.sortedRoster.length === 0 ? (
                      <tr>
                        <td
                          colSpan={classSubjects.length + 7}
                          className="py-10 text-center text-stone-500"
                        >
                          No students enrolled in {selectedClassObj.name} yet. Use the Quick Add
                          Student form above to enter student names.
                        </td>
                      </tr>
                    ) : (
                      singleClassComputed.sortedRoster.map((s) => {
                        const stats =
                          singleClassComputed.statsById[s.id] || computeLiveStudentStats(s);
                        const rankInfo = singleClassComputed.ranksById[s.id];
                        return (
                          <tr key={s.id} className="hover:bg-stone-50/70">
                            <td className="py-2.5 px-4 sticky left-0 bg-white z-10 border-r border-stone-200">
                              <p className="font-semibold text-[#1C1917]">
                                {s.firstName} {s.lastName}
                              </p>
                              <p className="font-mono text-[11px] text-[#14532D]">{s.regNo}</p>
                            </td>
                            {classSubjects.map((subject) => {
                              const raw = inlineMarks[s.id]?.[subject] ?? '';
                              const num = Number(raw);
                              const tone =
                                raw === '' || Number.isNaN(num)
                                  ? 'border-stone-300'
                                  : num >= 70
                                    ? 'border-[#14532D]/40 text-[#14532D] font-semibold'
                                    : num < 50
                                      ? 'border-red-300 text-red-700 font-semibold'
                                      : 'border-stone-300';
                              return (
                                <td key={subject} className="py-2 px-2 text-center">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    aria-label={`${s.firstName} ${s.lastName} ${subject} mark`}
                                    value={raw}
                                    onChange={(e) =>
                                      handleInlineMarkChange(s.id, subject, e.target.value)
                                    }
                                    placeholder="0–100"
                                    className={`w-20 px-2 py-1.5 text-center font-mono text-xs border rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#14532D]/30 ${tone}`}
                                  />
                                </td>
                              );
                            })}
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1C1917] bg-[#FAF9F6] border-l border-stone-200 tabular-nums">
                              {stats.scoredCount > 0
                                ? `${stats.totalScored}/${stats.maxScored}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1C1917] bg-[#FAF9F6] tabular-nums">
                              {stats.average !== null ? `${stats.average}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold text-[#14532D] bg-[#FAF9F6] tabular-nums">
                              {stats.percentage !== null ? `${stats.percentage}%` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-[#14532D] bg-[#FAF9F6]">
                              {stats.letter}
                            </td>
                            <td className="py-2.5 px-3 text-center bg-amber-50/30 whitespace-nowrap">
                              {rankInfo?.rank ? (
                                <span
                                  className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded font-mono font-bold text-[11px] ${
                                    rankInfo.rank === 1
                                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                      : rankInfo.rank === 2
                                        ? 'bg-stone-200 text-stone-800 border border-stone-300'
                                        : rankInfo.rank === 3
                                          ? 'bg-orange-100 text-orange-900 border border-orange-300'
                                          : 'bg-white text-[#14532D] border border-stone-200'
                                  }`}
                                >
                                  #{rankInfo.rank}
                                  <span className="font-normal text-[10px] opacity-75">
                                    /{rankInfo.totalRanked}
                                  </span>
                                </span>
                              ) : (
                                <span className="text-stone-400 font-mono">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => onOpenReport(s)}
                                  className="text-[#14532D] font-medium hover:underline cursor-pointer"
                                >
                                  Report
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenEditStudentModal(s)}
                                  className="text-stone-700 hover:underline cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void onDeleteStudent(s)}
                                  className="text-red-700 hover:underline cursor-pointer"
                                >
                                  Remove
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
            )}
          </section>

          {/* Class Names Table + Subject Coverage Bridge */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-stone-200 rounded-lg p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                    School Class Names Table ({filteredClasses.length})
                  </h2>
                  <p className="text-xs text-stone-500">
                    Classes filtered by {levelFilter === 'ALL' ? 'All Levels' : levelFilter}. Click
                    any class to open its student marks &amp; percentage table.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setBridgeView('classes')}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create Class
                </button>
              </div>

              <div className="overflow-x-auto border border-stone-200 rounded-md max-h-[340px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                      <th className="py-2.5 px-3 font-semibold">Class Name</th>
                      <th className="py-2.5 px-3 font-semibold">Level</th>
                      <th className="py-2.5 px-3 font-semibold text-center">Registered</th>
                      <th className="py-2.5 px-3 font-semibold">Subjects</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {filteredClasses.map((cls) => {
                      const count = activeStudents.filter((s) => s.className === cls.name).length;
                      const isSel = !isAllClassesSelected && selectedClassObj?.name === cls.name;
                      return (
                        <tr
                          key={cls.id}
                          className={isSel ? 'bg-[#14532D]/5' : 'hover:bg-stone-50/70'}
                        >
                          <td className="py-2.5 px-3 font-semibold text-[#1C1917]">{cls.name}</td>
                          <td className="py-2.5 px-3 text-stone-600">{cls.level}</td>
                          <td className="py-2.5 px-3 text-center font-mono font-semibold text-[#14532D]">
                            {count}
                          </td>
                          <td className="py-2.5 px-3 text-stone-500 max-w-[220px] truncate">
                            {cls.subjects.join(', ')}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => onSelectClassName(cls.name)}
                                className="text-[#14532D] font-medium hover:underline cursor-pointer"
                              >
                                {isSel ? 'Selected' : 'Open Table'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onOpenEditClass(cls);
                                  setBridgeView('classes');
                                }}
                                className="text-stone-600 hover:text-[#1C1917] hover:underline cursor-pointer"
                              >
                                Edit Name
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white border border-stone-200 rounded-lg p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-lg font-semibold text-[#1C1917]">
                    Subject Completion · {selectedClassObj?.name || 'Select a Class'} ({selectedTerm})
                  </h2>
                  <p className="text-xs text-stone-500">
                    Mean percentage and completion per subject
                  </p>
                </div>
              </div>

              {!selectedClassObj || classSubjects.length === 0 ? (
                <p className="text-xs text-stone-500 py-8 text-center">
                  Select a specific class to inspect per-subject completion and means.
                </p>
              ) : (
                <div className="space-y-3 max-h-[310px] overflow-y-auto pr-1">
                  {classSubjects.map((subject) => {
                    const clsStudents = activeStudents.filter(
                      (s) => s.className === selectedClassObj.name
                    );
                    const scoredCount = clsStudents.filter((s) =>
                      grades.some(
                        (g) =>
                          g.studentId === s.id && g.term === selectedTerm && g.subject === subject
                      )
                    ).length;
                    const pct =
                      clsStudents.length > 0
                        ? Math.round((scoredCount / clsStudents.length) * 100)
                        : 0;
                    const subjectGrades = clsStudents
                      .map((s) =>
                        grades.find(
                          (g) =>
                            g.studentId === s.id && g.term === selectedTerm && g.subject === subject
                        )
                      )
                      .filter((g): g is GradeRecord => Boolean(g));
                    const mean =
                      subjectGrades.length > 0
                        ? Math.round(
                            (subjectGrades.reduce((a, b) => a + b.score, 0) /
                              subjectGrades.length) *
                              10
                          ) / 10
                        : null;

                    return (
                      <div key={subject} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1C1917]">{subject}</span>
                          <span className="font-mono text-stone-600 tabular-nums">
                            {scoredCount}/{clsStudents.length} ({pct}%)
                            {mean !== null ? ` · Mean ${mean}%` : ''}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              pct === 100
                                ? 'bg-[#14532D]'
                                : pct > 0
                                  ? 'bg-amber-500'
                                  : 'bg-stone-300'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUBVIEW 2: Classes & Combinations */}
      {bridgeView === 'classes' && (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
          <div>
            <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
              Create &amp; Manage School Classes
            </h2>
            <p className="text-xs text-stone-500 mt-1">
              Configure classes, subclasses (e.g. &ldquo;A, B&rdquo;), levels (Primary, Nursery,
              Secondary), term fees, and subjects across the school.
            </p>
          </div>

          <form
            onSubmit={onCreateClass}
            className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-2 border-t border-stone-200 items-end"
          >
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">Class Name *</label>
              <input
                type="text"
                required
                value={dosNewClassName}
                onChange={(e) => onChangeDosNewClassName(e.target.value)}
                placeholder="e.g. P4 or S4 (H&P)"
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Subclasses (opt.)
              </label>
              <input
                type="text"
                value={dosNewSubClasses}
                onChange={(e) => onChangeDosNewSubClasses(e.target.value)}
                placeholder="e.g. A, B"
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Level / Combination
              </label>
              <select
                value={dosNewLevel}
                onChange={(e) => onChangeDosNewLevel(e.target.value as SchoolLevel)}
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md bg-white"
              >
                <option value="Nursery">Nursery</option>
                <option value="Primary">Primary</option>
                <option value="Humanity & Politics">Humanity &amp; Politics</option>
                {combinations
                  .filter(
                    (c) =>
                      c.name !== 'Humanity & Politics' &&
                      c.name !== 'Nursery' &&
                      c.name !== 'Primary'
                  )
                  .map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Term Fee (RWF)
              </label>
              <input
                type="number"
                min={0}
                value={dosNewFee}
                onChange={(e) => onChangeDosNewFee(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-stone-300 rounded-md"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Subjects (comma-sep.)
              </label>
              <input
                type="text"
                value={dosNewSubjects}
                onChange={(e) => onChangeDosNewSubjects(e.target.value)}
                placeholder="Default by level"
                className="w-full px-3 py-2 text-sm border border-stone-300 rounded-md"
              />
            </div>
            <div className="md:col-span-2">
              <button
                type="submit"
                disabled={dosClassSaving}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] disabled:opacity-60 rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {dosClassSaving ? 'Creating...' : 'Create Class'}
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
            {filteredClasses.map((cls) => {
              const count = activeStudents.filter((s) => s.className === cls.name).length;
              const isEditingCls = editingClass?.id === cls.id;
              return (
                <div
                  key={cls.id}
                  className="border border-stone-200 rounded-lg p-4 bg-[#FAF9F6] space-y-2.5"
                >
                  {isEditingCls ? (
                    <form onSubmit={onSaveEditClass} className="space-y-2">
                      <input
                        type="text"
                        required
                        value={editClassName}
                        onChange={(e) => onChangeEditClassName(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-sm border border-stone-300 rounded bg-white"
                      />
                      <input
                        type="text"
                        value={editClassStream}
                        onChange={(e) => onChangeEditClassStream(e.target.value)}
                        placeholder="Stream (A, B...)"
                        className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded bg-white"
                      />
                      <input
                        type="text"
                        value={editClassSubjects}
                        onChange={(e) => onChangeEditClassSubjects(e.target.value)}
                        placeholder="Subjects (comma-separated)"
                        className="w-full px-2.5 py-1.5 text-xs border border-stone-300 rounded bg-white"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="submit"
                          disabled={dosClassSaving}
                          className="px-3 py-1 text-xs font-medium text-white bg-[#14532D] rounded cursor-pointer"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={onCancelEditClass}
                          className="px-3 py-1 text-xs text-stone-700 border border-stone-300 rounded bg-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-serif text-base font-semibold text-[#1C1917]">
                            {cls.name}
                          </h3>
                          <p className="text-xs text-stone-500">
                            {cls.level} · Stream {cls.stream} · {count} active learner(s)
                          </p>
                          <p className="text-[11px] font-mono text-stone-500 mt-0.5">
                            {formatRwf(cls.defaultTermFee)} / term
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenEditClass(cls)}
                            className="px-2 py-1 text-[11px] font-medium text-stone-700 border border-stone-300 bg-white rounded hover:bg-stone-100 cursor-pointer"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteClass(cls)}
                            className="px-2 py-1 text-[11px] font-medium text-red-700 border border-red-200 bg-white rounded hover:bg-red-50 cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-stone-200/70">
                        <button
                          type="button"
                          onClick={() => onOpenNewStudentModal(cls.name)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] hover:underline cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Student
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectClassName(cls.name);
                            setBridgeView('overview');
                          }}
                          className="text-xs font-medium text-stone-700 hover:text-[#14532D] hover:underline cursor-pointer"
                        >
                          Marks &amp; % Table →
                        </button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* SUBVIEW 3: All Students Master Directory */}
      {bridgeView === 'roster' && (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                All Students Directory · {levelFilter === 'ALL' ? 'All Levels' : levelFilter}
              </h2>
              <p className="text-xs text-stone-500">
                Complete school-wide student list across every class, level, and enrollment status —
                inspect {selectedTerm} averages, class ranks, conduct, and jump directly to marks or
                report cards
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  onOpenNewStudentModal(rosterClassFilter === 'ALL' ? undefined : rosterClassFilter)
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-[#14532D] hover:bg-[#114224] rounded-md cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Enroll New Student</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print List</span>
              </button>
              <button
                type="button"
                onClick={handleExportAllStudentsCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-stone-300 rounded-md hover:bg-stone-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {/* All Students Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
              <p className="text-[11px] font-medium text-stone-500">Total Students</p>
              <p className="font-mono text-2xl font-semibold text-[#1C1917] mt-0.5 tabular-nums">
                {students.length}
              </p>
              <p className="text-[11px] text-stone-500">Across {classes.length} school classes</p>
            </div>
            <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
              <p className="text-[11px] font-medium text-stone-500">Active Enrolled</p>
              <p className="font-mono text-2xl font-semibold text-[#14532D] mt-0.5 tabular-nums">
                {activeStudents.length}
              </p>
              <p className="text-[11px] text-stone-500">Currently attending classes</p>
            </div>
            <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
              <p className="text-[11px] font-medium text-stone-500">Graduated / Transferred</p>
              <p className="font-mono text-2xl font-semibold text-stone-700 mt-0.5 tabular-nums">
                {students.length - activeStudents.length}
              </p>
              <p className="text-[11px] text-stone-500">Archived student records</p>
            </div>
            <div className="p-3.5 rounded-md bg-[#FAF9F6] border border-stone-200">
              <p className="text-[11px] font-medium text-stone-500">Showing Filtered</p>
              <p className="font-mono text-2xl font-semibold text-[#1C1917] mt-0.5 tabular-nums">
                {filteredRoster.length}
              </p>
              <p className="text-[11px] text-stone-500">
                F: {filteredRoster.filter((s) => s.gender === 'Female').length} · M:{' '}
                {filteredRoster.filter((s) => s.gender === 'Male').length}
              </p>
            </div>
          </div>

          {/* Search, Filter & Sort Toolbar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="Search name, reg no, class, guardian, phone..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-stone-300 rounded-md"
              />
            </div>
            <select
              value={levelFilter}
              onChange={(e) => handleLevelChoiceChange(e.target.value)}
              aria-label="Filter DOS students by level"
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">All Levels ({students.length})</option>
              {levelOptions.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
            <select
              value={rosterClassFilter}
              onChange={(e) => setRosterClassFilter(e.target.value)}
              aria-label="Filter DOS students by class"
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">
                All {levelFilter === 'ALL' ? '' : `${levelFilter} `}Classes
              </option>
              {filteredClasses.map((c) => (
                <option key={c.id} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <select
              value={rosterStatusFilter}
              onChange={(e) =>
                setRosterStatusFilter(
                  e.target.value as 'ALL' | 'Active' | 'Graduated' | 'Transferred'
                )
              }
              aria-label="Filter DOS students by status"
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="Active">Active</option>
              <option value="Graduated">Graduated</option>
              <option value="Transferred">Transferred</option>
            </select>
            <select
              value={selectedTerm}
              onChange={(e) => onSelectTerm(e.target.value as AcademicTerm)}
              aria-label="Select metrics term"
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="Term I">Term I</option>
              <option value="Term II">Term II</option>
              <option value="Term III">Term III</option>
            </select>
            <select
              value={rosterSortBy}
              onChange={(e) =>
                setRosterSortBy(
                  e.target.value as 'class' | 'name' | 'regNo' | 'average' | 'conduct'
                )
              }
              aria-label="Sort DOS student list"
              className="px-3 py-2 text-xs border border-stone-300 rounded-md bg-white"
            >
              <option value="class">Sort: Class &amp; Name</option>
              <option value="name">Sort: Name (A–Z)</option>
              <option value="regNo">Sort: Reg. No</option>
              <option value="average">Sort: Average (High–Low)</option>
              <option value="conduct">Sort: Conduct (Low–High)</option>
            </select>
            {(rosterSearch ||
              levelFilter !== 'ALL' ||
              rosterClassFilter !== 'ALL' ||
              rosterStatusFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setRosterSearch('');
                  handleLevelChoiceChange('ALL');
                  setRosterClassFilter('ALL');
                  setRosterStatusFilter('ALL');
                }}
                className="px-2.5 py-2 text-xs font-medium text-stone-600 hover:text-[#1C1917] border border-stone-300 rounded-md cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>

          <div className="overflow-x-auto border border-stone-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                  <th className="py-2.5 px-3 font-semibold text-center w-10">#</th>
                  <th className="py-2.5 px-3 font-semibold">Reg. No.</th>
                  <th className="py-2.5 px-3 font-semibold">Learner</th>
                  <th className="py-2.5 px-3 font-semibold">Class &amp; Level</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Total Marks</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Average / Rank</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Conduct</th>
                  <th className="py-2.5 px-3 font-semibold">Guardian</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredRoster.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-stone-500">
                      No learners match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRoster.map((s, idx) => {
                    const stats = allStudentsComputed.statsById[s.id];
                    const rankEntry = allStudentsComputed.ranksById[s.id];
                    const conduct = getStudentConductScore(s);
                    return (
                      <tr key={s.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3 text-center font-mono text-stone-400">
                          {idx + 1}
                        </td>
                        <td className="py-2.5 px-3 font-mono font-medium text-[#14532D] whitespace-nowrap">
                          {s.regNo}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[#1C1917]">
                          <div className="flex items-center gap-2">
                            {s.photoUrl ? (
                              <img
                                src={s.photoUrl}
                                alt={s.firstName}
                                referrerPolicy="no-referrer"
                                className="w-7 h-7 rounded-full object-cover border border-stone-200 shrink-0"
                              />
                            ) : (
                              <div className="w-7 h-7 rounded-full bg-stone-100 border border-stone-200 flex items-center justify-center text-stone-400 shrink-0">
                                <GraduationCap className="w-3.5 h-3.5" />
                              </div>
                            )}
                            <div>
                              <p className="font-medium text-[#1C1917]">
                                {s.firstName} {s.lastName}
                              </p>
                              <p className="text-[11px] text-stone-500">
                                {s.gender} · {s.dateOfBirth}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectClassName(s.className);
                              setBridgeView('overview');
                            }}
                            title="Open class marks & ranking table"
                            className="text-left hover:text-[#14532D] hover:underline cursor-pointer"
                          >
                            <span className="font-medium text-[#1C1917]">{s.className}</span>
                            <span className="block text-[11px] text-stone-500">
                              {s.level}
                              {s.stream ? ` · ${s.stream}` : ''}
                            </span>
                          </button>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {stats && stats.scoredCount > 0
                            ? `${stats.totalScored}/${stats.maxScored}`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {stats && stats.average !== null ? (
                            <div>
                              <span
                                className={`font-bold ${
                                  stats.average >= 50 ? 'text-[#14532D]' : 'text-red-700'
                                }`}
                              >
                                {stats.average}%
                              </span>
                              <span className="text-[11px] text-stone-500 ml-1">
                                ({stats.letter})
                              </span>
                              {rankEntry?.rank && (
                                <span className="block text-[10px] text-stone-500">
                                  #{rankEntry.rank} / {rankEntry.totalRanked}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-stone-400">—</span>
                          )}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            conduct < 24 ? 'text-red-700 font-semibold' : 'text-[#14532D]'
                          }`}
                        >
                          {conduct}/{DISCIPLINE_MAX_SCORE}
                        </td>
                        <td className="py-2.5 px-3 text-stone-600">
                          <p className="font-medium text-[#1C1917]">{s.guardianName}</p>
                          <p className="text-[11px] text-stone-500">{s.guardianPhone}</p>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${
                              s.status === 'Active'
                                ? 'bg-[#14532D]/10 text-[#14532D] border-[#14532D]/20'
                                : s.status === 'Graduated'
                                  ? 'bg-stone-100 text-stone-700 border-stone-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {s.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                onSelectClassName(s.className);
                                onEnterMarksForClass(s.className);
                              }}
                              className="text-stone-700 hover:text-[#14532D] font-medium hover:underline cursor-pointer"
                            >
                              Marks
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenReport(s)}
                              className="text-[#14532D] font-medium hover:underline cursor-pointer"
                            >
                              Report
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenEditStudentModal(s)}
                              className="inline-flex items-center gap-1 text-stone-700 hover:text-[#1C1917] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteStudent(s)}
                              className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Remove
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
      )}

      {/* SUBVIEW 4: CAMIS Deliberation & Official Report Cards */}
      {bridgeView === 'deliberation' && (
        <div className="bg-white border border-stone-200 rounded-lg p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl font-semibold text-[#1C1917]">
                CAMIS Deliberation Verdicts · {deliberationTargetClass?.name || 'Class'} (
                {selectedTerm})
              </h2>
              <p className="text-xs text-stone-500">
                Review automatic CAMIS pass thresholds (&ge;50% all subjects &amp; &ge;24/40
                conduct), set manual deliberation verdicts, and issue official report cards.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={delibSearch}
                onChange={(e) => setDelibSearch(e.target.value)}
                placeholder="Search learner..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-stone-300 rounded-md"
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-stone-200 rounded-md">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#FAF9F6] border-b border-stone-200 text-stone-600">
                  <th className="py-2.5 px-3 font-semibold text-center">Class Rank</th>
                  <th className="py-2.5 px-3 font-semibold">Reg. No.</th>
                  <th className="py-2.5 px-3 font-semibold">Learner</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Average (%)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Conduct</th>
                  <th className="py-2.5 px-3 font-semibold">CAMIS Standing</th>
                  <th className="py-2.5 px-3 font-semibold">DOS Deliberation Verdict</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Report Card</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {filteredDelibStudents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-stone-500">
                      No active learners in {deliberationTargetClass?.name || 'selected class'}.
                    </td>
                  </tr>
                ) : (
                  [...filteredDelibStudents]
                    .sort((a, b) => {
                      const rA =
                        allStudentsComputed.ranksById[a.id]?.rank ?? Number.MAX_SAFE_INTEGER;
                      const rB =
                        allStudentsComputed.ranksById[b.id]?.rank ?? Number.MAX_SAFE_INTEGER;
                      if (rA !== rB) return rA - rB;
                      return `${a.firstName} ${a.lastName}`.localeCompare(
                        `${b.firstName} ${b.lastName}`
                      );
                    })
                    .map((s) => {
                    const stuGrades = grades.filter(
                      (g) => g.studentId === s.id && g.term === selectedTerm
                    );
                    const stuDisc = studentDisciplineDeductions.find(
                      (d) => d.studentId === s.id && d.term === selectedTerm
                    );
                    const finalDisc = Math.max(
                      0,
                      DISCIPLINE_MAX_SCORE - (stuDisc?.pointsRemoved || 0) - classAdminDedPoints
                    );
                    const manualVerdict = deliberationVerdicts.find(
                      (v) => v.studentId === s.id && v.term === selectedTerm
                    );
                    const evalRes = computeCamisEvaluation(
                      stuGrades,
                      selectedTerm,
                      finalDisc,
                      manualVerdict,
                      deliberationClassSubjects.length,
                      lang
                    );
                    const rankInfo = allStudentsComputed.ranksById[s.id];

                    return (
                      <tr key={s.id} className="hover:bg-stone-50/70">
                        <td className="py-2.5 px-3 text-center">
                          {rankInfo?.rank ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded font-mono font-bold text-[11px] bg-[#FAF9F6] text-[#14532D] border border-stone-200">
                              #{rankInfo.rank}/{rankInfo.totalRanked}
                            </span>
                          ) : (
                            <span className="text-stone-400 font-mono">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[#14532D]">{s.regNo}</td>
                        <td className="py-2.5 px-3 font-medium text-[#1C1917]">
                          {s.firstName} {s.lastName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">
                          {stuGrades.length > 0 ? `${evalRes.average}%` : '—'}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono font-semibold ${
                            finalDisc < 24 ? 'text-red-700' : 'text-[#14532D]'
                          }`}
                        >
                          {finalDisc}/{DISCIPLINE_MAX_SCORE}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium ${
                              evalRes.decision === 'Promoted on First Setting'
                                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                : evalRes.decision === 'Dismissed'
                                  ? 'bg-red-50 text-red-800 border border-red-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                            }`}
                          >
                            {evalRes.decision === 'Promoted on First Setting' && (
                              <CheckCircle2 className="w-3 h-3" />
                            )}
                            <span>{formatCamisDecisionLabel(evalRes.decision, lang)}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <select
                            value={manualVerdict?.decision || 'AUTO'}
                            onChange={(e) =>
                              void onSaveVerdict(
                                s.id,
                                e.target.value as CamisDecision | 'AUTO'
                              )
                            }
                            aria-label={`CAMIS Verdict for ${s.firstName} ${s.lastName}`}
                            className="px-2 py-1 text-xs border border-stone-300 rounded bg-white"
                          >
                            <option value="AUTO">Auto (CAMIS Formula)</option>
                            {CAMIS_DECISIONS.map((dec) => (
                              <option key={dec} value={dec}>
                                {dec}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenReport(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-[#14532D] bg-[#14532D]/10 hover:bg-[#14532D]/20 rounded cursor-pointer"
                          >
                            <FileText className="w-3 h-3" />
                            Report Card
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
