import { getSubjectsForClass } from './api';
import type { AcademicTerm, GradeRecord, SchoolClass, Student } from '../types/school';

export interface StudentAcademicSummary {
  totalScored: number;
  maxScored: number;
  scoredCount: number;
  totalSubjects: number;
  average: number | null;
  percentage: number | null;
  letter: string;
}

export function getGradeLetterFromAverage(avg: number | null): string {
  if (avg === null) return '—';
  if (avg >= 85) return 'A';
  if (avg >= 70) return 'B';
  if (avg >= 55) return 'C';
  if (avg >= 50) return 'D';
  return 'F';
}

/**
 * Returns the ordered list of subjects for a class, merging configured class
 * subjects with any custom subjects already recorded in grades for students
 * of that class in the active term.
 */
export function getEffectiveClassSubjects(
  classObj: SchoolClass | null | undefined,
  className: string,
  students: Student[],
  grades: GradeRecord[],
  term: AcademicTerm
): string[] {
  const baseSubjects =
    classObj?.subjects && classObj.subjects.length > 0
      ? classObj.subjects
      : className && className !== 'ALL'
        ? getSubjectsForClass(className)
        : [];

  const result: string[] = [];
  const seen = new Set<string>();

  for (const subj of baseSubjects) {
    const cleaned = subj.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }

  if (className && className !== 'ALL') {
    const classStudentIds = new Set(
      students.filter((s) => s.className === className).map((s) => s.id)
    );
    for (const g of grades) {
      if (g.term !== term || !classStudentIds.has(g.studentId)) continue;
      const cleaned = g.subject.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(cleaned);
      }
    }
  }

  return result;
}

/**
 * Computes total marks, scored count, mean average (/100), percentage, and grade letter
 * from either live editable matrix inputs or saved grade records.
 */
export function computeStudentAcademicSummary(
  student: Student,
  subjects: string[],
  term: AcademicTerm,
  grades: GradeRecord[],
  liveRow?: Record<string, string>
): StudentAcademicSummary {
  let totalScored = 0;
  let scoredCount = 0;

  if (liveRow) {
    for (const subj of subjects) {
      const raw = (liveRow[subj] ?? '').trim();
      if (raw === '') continue;
      const n = Number(raw);
      if (!Number.isNaN(n) && n >= 0 && n <= 100) {
        totalScored += n;
        scoredCount += 1;
      }
    }
  } else {
    for (const subj of subjects) {
      const rec = grades.find(
        (g) => g.studentId === student.id && g.term === term && g.subject === subj
      );
      if (rec) {
        totalScored += rec.score;
        scoredCount += 1;
      }
    }
  }

  const maxScored = scoredCount * 100;
  const average =
    scoredCount > 0 ? Math.round((totalScored / scoredCount) * 10) / 10 : null;
  return {
    totalScored,
    maxScored,
    scoredCount,
    totalSubjects: subjects.length,
    average,
    percentage: average,
    letter: getGradeLetterFromAverage(average),
  };
}

export interface RankEntry {
  rank: number | null;
  totalRanked: number;
}

/**
 * Assigns standard competition ranks (1, 1, 3, ...) based on average descending
 * (and totalScored descending only if averages differ; identical averages tie).
 */
export function computeCompetitionRanks(
  items: Array<{ studentId: string; average: number | null; totalScored: number; scoredCount: number }>
): Record<string, RankEntry> {
  const scored = items
    .filter((item) => item.scoredCount > 0 && item.average !== null)
    .sort((a, b) => {
      const avgDiff = (b.average ?? -1) - (a.average ?? -1);
      if (avgDiff !== 0) return avgDiff;
      return b.totalScored - a.totalScored;
    });

  const totalRanked = scored.length;
  const map: Record<string, RankEntry> = {};

  for (const item of items) {
    map[item.studentId] = { rank: null, totalRanked };
  }

  let currentRank = 0;
  let prevAvg: number | null = null;

  scored.forEach((item, index) => {
    if (prevAvg === null || item.average !== prevAvg) {
      currentRank = index + 1;
      prevAvg = item.average;
    }
    map[item.studentId] = { rank: currentRank, totalRanked };
  });

  return map;
}
