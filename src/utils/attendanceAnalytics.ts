import type { AttendanceRecord, AttendanceSession, Member } from '../types/church';
import { isChildOrYouthMember, isMinorMember } from './memberSegmentation';
import { isFixedWeeklyServiceId } from './weeklyServices';

export type ReportGranularity = 'semanal' | 'mensual' | 'anual';

export type StatsServiceFilter =
  | 'todos'
  | 'svc_escuela_dominical'
  | 'svc_culto_oracion'
  | 'especiales';

export interface DemographicCounts {
  total: number;
  mujeres: number;
  hombres: number;
  jovenes: number;
  ninos: number;
  visitantes: number;
  otros: number;
  totalFemenino: number;
  totalMasculino: number;
}

export interface PeriodAttendancePoint extends DemographicCounts {
  periodKey: string;
  label: string;
  shortLabel: string;
  sessionsCount: number;
  averagePerSession: number;
}

export interface AttendanceAnalyticsReport {
  granularity: ReportGranularity;
  year: string;
  availableYears: string[];
  sessionsCount: number;
  totals: DemographicCounts;
  averages: DemographicCounts;
  series: PeriodAttendancePoint[];
}

const MONTH_SHORT_NAMES = [
  'Ene',
  'Feb',
  'Mar',
  'Abr',
  'May',
  'Jun',
  'Jul',
  'Ago',
  'Sep',
  'Oct',
  'Nov',
  'Dic',
];

const MONTH_FULL_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function createEmptyCounts(): DemographicCounts {
  return {
    total: 0,
    mujeres: 0,
    hombres: 0,
    jovenes: 0,
    ninos: 0,
    visitantes: 0,
    otros: 0,
    totalFemenino: 0,
    totalMasculino: 0,
  };
}

function addCounts(target: DemographicCounts, delta: DemographicCounts): void {
  target.total += delta.total;
  target.mujeres += delta.mujeres;
  target.hombres += delta.hombres;
  target.jovenes += delta.jovenes;
  target.ninos += delta.ninos;
  target.visitantes += delta.visitantes;
  target.otros += delta.otros;
  target.totalFemenino += delta.totalFemenino;
  target.totalMasculino += delta.totalMasculino;
}

function divideCounts(totals: DemographicCounts, divisor: number): DemographicCounts {
  if (divisor <= 0) return createEmptyCounts();
  return {
    total: Math.round(totals.total / divisor),
    mujeres: Math.round(totals.mujeres / divisor),
    hombres: Math.round(totals.hombres / divisor),
    jovenes: Math.round(totals.jovenes / divisor),
    ninos: Math.round(totals.ninos / divisor),
    visitantes: Math.round(totals.visitantes / divisor),
    otros: Math.round(totals.otros / divisor),
    totalFemenino: Math.round(totals.totalFemenino / divisor),
    totalMasculino: Math.round(totals.totalMasculino / divisor),
  };
}

function parseIsoDateNoon(isoDate: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  return new Date();
}

/**
 * Returns ISO week key (`YYYY-Www`) and human-readable Spanish range for a given YYYY-MM-DD date.
 */
export function getIsoWeekBucket(isoDate: string): {
  key: string;
  label: string;
  shortLabel: string;
} {
  const dt = parseIsoDateNoon(isoDate);
  // ISO week date calculation (Monday = 1 .. Sunday = 7)
  const dayNum = dt.getDay() === 0 ? 7 : dt.getDay();
  const thursday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + (4 - dayNum), 12, 0, 0);
  const isoYear = thursday.getFullYear();
  const jan4 = new Date(isoYear, 0, 4, 12, 0, 0);
  const jan4Day = jan4.getDay() === 0 ? 7 : jan4.getDay();
  const firstMonday = new Date(isoYear, 0, 4 - (jan4Day - 1), 12, 0, 0);
  const weekNum = Math.round((thursday.getTime() - firstMonday.getTime()) / (7 * 86400000)) + 1;

  const monday = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - (dayNum - 1), 12, 0, 0);
  const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6, 12, 0, 0);

  const mStart = MONTH_SHORT_NAMES[monday.getMonth()].toLowerCase();
  const mEnd = MONTH_SHORT_NAMES[sunday.getMonth()].toLowerCase();
  const rangeText =
    monday.getMonth() === sunday.getMonth()
      ? `${monday.getDate()}–${sunday.getDate()} ${mStart}`
      : `${monday.getDate()} ${mStart}–${sunday.getDate()} ${mEnd}`;

  const paddedWeek = String(weekNum).padStart(2, '0');
  return {
    key: `${isoYear}-W${paddedWeek}`,
    label: `Semana ${weekNum} (${rangeText})`,
    shortLabel: `S${weekNum}`,
  };
}

export function filterSessionsByService(
  sessions: AttendanceSession[],
  filter: StatsServiceFilter
): AttendanceSession[] {
  if (filter === 'todos') return sessions;
  if (filter === 'especiales') {
    return sessions.filter((s) => !isFixedWeeklyServiceId(s.eventoId));
  }
  return sessions.filter((s) => s.eventoId === filter);
}

/**
 * Computes demographic breakdown for a single saved attendance session using
 * its attendance records and member profiles.
 */
export function computeSessionDemographics(
  session: AttendanceSession,
  records: AttendanceRecord[],
  memberById: Map<string, Member>
): DemographicCounts {
  const counts = createEmptyCounts();
  const sessionRecords = records.filter(
    (r) => r.eventoId === session.eventoId && r.fecha === session.fecha && r.presente
  );

  if (sessionRecords.length === 0) {
    counts.total = session.totalPresentes;
    counts.visitantes = session.totalVisitantes;
    counts.otros = Math.max(0, session.totalPresentes - session.totalVisitantes);
    return counts;
  }

  const refDate = parseIsoDateNoon(session.fecha);

  for (const rec of sessionRecords) {
    counts.total += 1;

    if (rec.tipoAsistente !== 'Miembro' || !rec.miembroId) {
      counts.visitantes += 1;
      continue;
    }

    const member = memberById.get(rec.miembroId);
    if (!member || member.estadoMembresia === 'Visitante') {
      counts.visitantes += 1;
      continue;
    }

    if (member.genero === 'Femenino') counts.totalFemenino += 1;
    else if (member.genero === 'Masculino') counts.totalMasculino += 1;

    if (isMinorMember(member, refDate)) {
      counts.ninos += 1;
    } else if (isChildOrYouthMember(member, refDate)) {
      counts.jovenes += 1;
    } else if (member.genero === 'Femenino') {
      counts.mujeres += 1;
    } else if (member.genero === 'Masculino') {
      counts.hombres += 1;
    } else {
      counts.otros += 1;
    }
  }

  return counts;
}

export function extractAvailableYears(
  sessions: AttendanceSession[],
  fallbackYear: string = String(new Date().getFullYear())
): string[] {
  const years = new Set<string>([fallbackYear]);
  for (const s of sessions) {
    if (/^\d{4}/.test(s.fecha)) {
      years.add(s.fecha.slice(0, 4));
    }
  }
  return Array.from(years).sort((a, b) => b.localeCompare(a));
}

export function buildAttendanceAnalyticsReport(params: {
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  members: Member[];
  granularity: ReportGranularity;
  serviceFilter: StatsServiceFilter;
  selectedYear: string;
}): AttendanceAnalyticsReport {
  const { sessions, records, members, granularity, serviceFilter, selectedYear } = params;
  const availableYears = extractAvailableYears(sessions, selectedYear);
  const year = availableYears.includes(selectedYear) ? selectedYear : availableYears[0];
  const memberById = new Map(members.map((m) => [m.id, m]));

  const serviceFiltered = filterSessionsByService(sessions, serviceFilter);
  const scopedSessions =
    granularity === 'anual'
      ? serviceFiltered
      : serviceFiltered.filter((s) => s.fecha.startsWith(`${year}-`));

  const totals = createEmptyCounts();
  const buckets = new Map<string, PeriodAttendancePoint>();

  if (granularity === 'mensual') {
    for (let idx = 0; idx < 12; idx += 1) {
      const mm = String(idx + 1).padStart(2, '0');
      const key = `${year}-${mm}`;
      buckets.set(key, {
        ...createEmptyCounts(),
        periodKey: key,
        label: `${MONTH_FULL_NAMES[idx]} ${year}`,
        shortLabel: MONTH_SHORT_NAMES[idx],
        sessionsCount: 0,
        averagePerSession: 0,
      });
    }
  }

  for (const session of scopedSessions) {
    const demo = computeSessionDemographics(session, records, memberById);
    addCounts(totals, demo);

    let key = '';
    let label = '';
    let shortLabel = '';

    if (granularity === 'semanal') {
      const week = getIsoWeekBucket(session.fecha);
      key = week.key;
      label = week.label;
      shortLabel = week.shortLabel;
    } else if (granularity === 'mensual') {
      key = session.fecha.slice(0, 7);
      const monthIdx = Number(session.fecha.slice(5, 7)) - 1;
      label = `${MONTH_FULL_NAMES[monthIdx] ?? key} ${year}`;
      shortLabel = MONTH_SHORT_NAMES[monthIdx] ?? key;
    } else {
      key = session.fecha.slice(0, 4);
      label = `Año ${key}`;
      shortLabel = key;
    }

    const existing = buckets.get(key) ?? {
      ...createEmptyCounts(),
      periodKey: key,
      label,
      shortLabel,
      sessionsCount: 0,
      averagePerSession: 0,
    };

    addCounts(existing, demo);
    existing.sessionsCount += 1;
    existing.averagePerSession = Math.round(existing.total / existing.sessionsCount);
    buckets.set(key, existing);
  }

  const series = Array.from(buckets.values()).sort((a, b) =>
    a.periodKey.localeCompare(b.periodKey)
  );

  return {
    granularity,
    year,
    availableYears,
    sessionsCount: scopedSessions.length,
    totals,
    averages: divideCounts(totals, scopedSessions.length),
    series,
  };
}