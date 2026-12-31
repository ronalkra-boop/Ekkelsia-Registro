import type {
  AttendanceRecord,
  AttendanceSession,
  AttendeeType,
  Member,
} from '../types/church';
import { clipString, generateSafeId } from './validation';

export interface DraftVisitor {
  id: string;
  nombreAsistente: string;
  tipoAsistente: AttendeeType;
  observaciones: string;
}

export interface SavedAttendanceStats {
  totalSessions: number;
  averageOverall: number;
  escuelaDominicalCount: number;
  averageEscuelaDominical: number;
  cultoOracionCount: number;
  averageCultoOracion: number;
  totalPeopleRecorded: number;
}

/**
 * Generates a deterministic, Firestore-safe document ID for an attendance session
 * uniquely keyed by (eventoId, fecha).
 */
export function makeAttendanceSessionId(eventoId: string, fecha: string): string {
  const safeEvent = eventoId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const safeDate = fecha.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 20);
  return `${safeEvent}__${safeDate}`.slice(0, 128);
}

/**
 * Computes consistent attendance counts (total, members, visitors) from draft state.
 */
export function summarizeAttendanceDraft(
  presentMembers: Member[],
  visitors: DraftVisitor[]
): { totalPresentes: number; totalMiembros: number; totalVisitantes: number } {
  let totalMiembros = 0;
  let totalVisitantes = 0;

  for (const member of presentMembers) {
    if (member.estadoMembresia === 'Visitante') {
      totalVisitantes += 1;
    } else {
      totalMiembros += 1;
    }
  }

  totalVisitantes += visitors.length;

  return {
    totalPresentes: totalMiembros + totalVisitantes,
    totalMiembros,
    totalVisitantes,
  };
}

/**
 * Reconciles existing attendance records for a given (eventoId, fecha) against
 * the newly submitted draft so saving or correcting never creates duplicates or orphans.
 */
export function reconcileAttendanceSessionDraft(params: {
  eventoId: string;
  fecha: string;
  ownerUid: string;
  existingRecords: AttendanceRecord[];
  presentMembers: Member[];
  visitors: DraftVisitor[];
}): {
  recordsToUpsert: AttendanceRecord[];
  recordIdsToDelete: string[];
} {
  const { eventoId, fecha, ownerUid, existingRecords, presentMembers, visitors } = params;
  const sessionExisting = existingRecords.filter(
    (r) => r.eventoId === eventoId && r.fecha === fecha
  );

  const existingByMemberId = new Map<string, AttendanceRecord>();
  const existingVisitorsById = new Map<string, AttendanceRecord>();

  for (const rec of sessionExisting) {
    if (rec.miembroId) {
      existingByMemberId.set(rec.miembroId, rec);
    } else {
      existingVisitorsById.set(rec.id, rec);
    }
  }

  const desiredMemberIds = new Set(presentMembers.map((m) => m.id));
  const desiredVisitorIds = new Set(visitors.map((v) => v.id));

  const recordsToUpsert: AttendanceRecord[] = [];
  const recordIdsToDelete: string[] = [];

  // Delete previously saved records that are no longer checked/present
  for (const rec of sessionExisting) {
    if (rec.miembroId) {
      if (!desiredMemberIds.has(rec.miembroId)) {
        recordIdsToDelete.push(rec.id);
      }
    } else if (!desiredVisitorIds.has(rec.id)) {
      recordIdsToDelete.push(rec.id);
    }
  }

  // Upsert present members
  for (const member of presentMembers) {
    const existing = existingByMemberId.get(member.id);
    const fullName = clipString(`${member.nombres} ${member.apellidos}`, 160);
    const tipoAsistente: AttendeeType =
      member.estadoMembresia === 'Visitante' ? 'Visitante' : 'Miembro';

    recordsToUpsert.push({
      id: existing?.id ?? generateSafeId('ast'),
      ownerUid: existing?.ownerUid ?? ownerUid,
      eventoId,
      miembroId: member.id,
      nombreAsistente: fullName,
      fecha,
      tipoAsistente,
      presente: true,
      observaciones: existing?.observaciones ?? '',
    });
  }

  // Upsert visitors
  for (const visitor of visitors) {
    const existing = existingVisitorsById.get(visitor.id);
    recordsToUpsert.push({
      id: existing?.id ?? (visitor.id.startsWith('ast_') ? visitor.id : generateSafeId('ast')),
      ownerUid: existing?.ownerUid ?? ownerUid,
      eventoId,
      miembroId: '',
      nombreAsistente: clipString(visitor.nombreAsistente, 160),
      fecha,
      tipoAsistente: visitor.tipoAsistente,
      presente: true,
      observaciones: clipString(visitor.observaciones, 400),
    });
  }

  return { recordsToUpsert, recordIdsToDelete };
}

/**
 * Computes statistical averages exclusively from saved/locked attendance sessions.
 */
export function computeSavedAttendanceStats(
  sessions: AttendanceSession[]
): SavedAttendanceStats {
  const totalSessions = sessions.length;
  const totalPeopleRecorded = sessions.reduce((sum, s) => sum + s.totalPresentes, 0);
  const averageOverall =
    totalSessions > 0 ? Math.round(totalPeopleRecorded / totalSessions) : 0;

  const edSessions = sessions.filter((s) => s.eventoId === 'svc_escuela_dominical');
  const coSessions = sessions.filter((s) => s.eventoId === 'svc_culto_oracion');

  const averageEscuelaDominical =
    edSessions.length > 0
      ? Math.round(edSessions.reduce((sum, s) => sum + s.totalPresentes, 0) / edSessions.length)
      : 0;

  const averageCultoOracion =
    coSessions.length > 0
      ? Math.round(coSessions.reduce((sum, s) => sum + s.totalPresentes, 0) / coSessions.length)
      : 0;

  return {
    totalSessions,
    averageOverall,
    escuelaDominicalCount: edSessions.length,
    averageEscuelaDominical,
    cultoOracionCount: coSessions.length,
    averageCultoOracion,
    totalPeopleRecorded,
  };
}

export function sortAttendanceSessions(sessions: AttendanceSession[]): AttendanceSession[] {
  return [...sessions].sort(
    (a, b) =>
      b.fecha.localeCompare(a.fecha) || a.tituloServicio.localeCompare(b.tituloServicio, 'es')
  );
}
