import type { ChurchEvent, EventType } from '../types/church';
import { toLocalIsoDate } from './dateUtils';

export interface FixedWeeklyService {
  id: 'svc_escuela_dominical' | 'svc_culto_oracion';
  titulo: string;
  shortLabel: string;
  diaSemana: number; // 0 = Domingo, 4 = Jueves
  diaNombre: string;
  frecuenciaLabel: string;
  horaInicio: string;
  horaLabel: string;
  ubicacion: string;
  tipo: EventType;
  capacidadEsperada: number;
  descripcion: string;
}

export const FIXED_WEEKLY_SERVICES: FixedWeeklyService[] = [
  {
    id: 'svc_escuela_dominical',
    titulo: 'Escuela Dominical',
    shortLabel: 'Domingo · Escuela Dominical',
    diaSemana: 0,
    diaNombre: 'Domingo',
    frecuenciaLabel: 'Todos los domingos',
    horaInicio: '08:00',
    horaLabel: '8:00 a. m.',
    ubicacion: 'Templo IBM Casa de Dios',
    tipo: 'Culto Dominical',
    capacidadEsperada: 130,
    descripcion: 'Servicio fijo semanal de enseñanza bíblica y escuela dominical.',
  },
  {
    id: 'svc_culto_oracion',
    titulo: 'Culto de Oración',
    shortLabel: 'Jueves · Culto de Oración',
    diaSemana: 4,
    diaNombre: 'Jueves',
    frecuenciaLabel: 'Todos los jueves',
    horaInicio: '18:30',
    horaLabel: '6:30 p. m.',
    ubicacion: 'Templo IBM Casa de Dios',
    tipo: 'Oración',
    capacidadEsperada: 80,
    descripcion: 'Servicio fijo semanal de intercesión y oración congregacional.',
  },
];

export const FIXED_WEEKLY_SERVICE_IDS: ReadonlySet<string> = new Set(
  FIXED_WEEKLY_SERVICES.map((s) => s.id)
);

export function isFixedWeeklyServiceId(eventId: string): boolean {
  return FIXED_WEEKLY_SERVICE_IDS.has(eventId);
}

export function getFixedWeeklyServiceById(eventId: string): FixedWeeklyService | undefined {
  return FIXED_WEEKLY_SERVICES.find((s) => s.id === eventId);
}

export function resolveAttendanceEventTitle(eventoId: string, events: ChurchEvent[]): string {
  const fixed = getFixedWeeklyServiceById(eventoId);
  if (fixed) return fixed.titulo;
  return events.find((e) => e.id === eventoId)?.titulo ?? eventoId;
}

/**
 * Returns the YYYY-MM-DD date of the most recent occurrence of `dayOfWeek`
 * (0 = Sunday .. 6 = Saturday), including today if today matches `dayOfWeek`.
 */
export function getMostRecentWeekdayDate(dayOfWeek: number, referenceDate: Date = new Date()): string {
  const base = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate(),
    12,
    0,
    0
  );
  const diff = (base.getDay() - dayOfWeek + 7) % 7;
  base.setDate(base.getDate() - diff);
  return toLocalIsoDate(base);
}

/**
 * Returns the last `count` weekly occurrences of `dayOfWeek` (most recent first).
 */
export function getRecentServiceDates(
  dayOfWeek: number,
  count = 6,
  referenceDate: Date = new Date()
): string[] {
  const latestIso = getMostRecentWeekdayDate(dayOfWeek, referenceDate);
  const [y, m, d] = latestIso.split('-').map(Number);
  const dates: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const dt = new Date(y, m - 1, d - i * 7, 12, 0, 0);
    dates.push(toLocalIsoDate(dt));
  }
  return dates;
}

const SHORT_WEEKDAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const SHORT_MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

export function formatServiceDateSpanish(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return `${SHORT_WEEKDAYS[dt.getDay()]} ${d} ${SHORT_MONTHS[dt.getMonth()]} ${y}`;
}
