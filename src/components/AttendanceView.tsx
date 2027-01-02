import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, BarChart3, Calendar, Check, Lock } from 'lucide-react';
import { useChurchStore } from '../context/ChurchStoreContext';
import type { AttendanceSession, AttendeeType } from '../types/church';
import { generateSafeId, validateAttendanceInput } from '../utils/validation';
import {
  FIXED_WEEKLY_SERVICES,
  formatServiceDateSpanish,
  getFixedWeeklyServiceById,
  getMostRecentWeekdayDate,
  getRecentServiceDates,
  isFixedWeeklyServiceId,
  type FixedWeeklyService,
} from '../utils/weeklyServices';
import {
  computeSavedAttendanceStats,
  makeAttendanceSessionId,
  sortAttendanceSessions,
  summarizeAttendanceDraft,
  type DraftVisitor,
} from '../utils/attendanceSessions';
import { AttendanceHistoryTab, type HistoryFilter } from './attendance/AttendanceHistoryTab';
import { AttendanceLockedPanel } from './attendance/AttendanceLockedPanel';
import { AttendanceStatsTab } from './attendance/AttendanceStatsTab';
import { AttendanceTakePanel } from './attendance/AttendanceTakePanel';
import { AttendanceDetailModal } from './attendance/AttendanceDetailModal';

interface AttendanceViewProps {
  initialEventId?: string;
}

type AttendanceViewMode = 'take' | 'history' | 'stats';
type AttendanceScope = 'fixed' | 'scheduled';

export function AttendanceView({ initialEventId }: AttendanceViewProps) {
  const {
    events,
    members,
    attendances,
    attendanceSessions,
    isCloudMode,
    capabilities,
    commitAttendanceSession,
  } = useChurchStore();

  const canTakeAttendance = capabilities.canTakeAttendance;
  const canUnlockAttendance = capabilities.canUnlockAttendance;

  const sortedEvents = useMemo(
    () => [...events].sort((a, b) => b.fecha.localeCompare(a.fecha)),
    [events]
  );

  const initialScope: AttendanceScope =
    initialEventId && !isFixedWeeklyServiceId(initialEventId) ? 'scheduled' : 'fixed';

  const initialFixedId: FixedWeeklyService['id'] =
    initialEventId && isFixedWeeklyServiceId(initialEventId)
      ? (initialEventId as FixedWeeklyService['id'])
      : 'svc_escuela_dominical';

  const [viewMode, setViewMode] = useState<AttendanceViewMode>('take');
  const [scope, setScope] = useState<AttendanceScope>(initialScope);
  const [selectedFixedId, setSelectedFixedId] = useState<FixedWeeklyService['id']>(initialFixedId);
  const [selectedSessionDate, setSelectedSessionDate] = useState<string>(() => {
    const svc = getFixedWeeklyServiceById(initialFixedId) ?? FIXED_WEEKLY_SERVICES[0];
    return getMostRecentWeekdayDate(svc.diaSemana);
  });
  const [selectedScheduledEventId, setSelectedScheduledEventId] = useState<string>(
    initialScope === 'scheduled' && initialEventId ? initialEventId : sortedEvents[0]?.id || ''
  );

  // Local draft state (nothing mutates the database or stats until user clicks Save)
  const [draftMemberIds, setDraftMemberIds] = useState<Set<string>>(() => new Set());
  const [draftVisitors, setDraftVisitors] = useState<DraftVisitor[]>([]);
  const [sessionNotes, setSessionNotes] = useState('');
  const [isUnlockedForCorrection, setIsUnlockedForCorrection] = useState(false);
  const [confirmUnlockOpen, setConfirmUnlockOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Search & visitor form state
  const [memberSearch, setMemberSearch] = useState('');
  const [lockedSearch, setLockedSearch] = useState('');
  const [visitorName, setVisitorName] = useState('');
  const [visitorType, setVisitorType] = useState<AttendeeType>('Primera Vez');
  const [visitorNotes, setVisitorNotes] = useState('');
  const [visitorError, setVisitorError] = useState('');

  // History view state
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('todos');
  const [detailSession, setDetailSession] = useState<AttendanceSession | null>(null);
  const pendingUnlockConfirmRef = useRef(false);

  useEffect(() => {
    if (!initialEventId) {
      setScope('fixed');
      return;
    }
    setViewMode('take');
    if (isFixedWeeklyServiceId(initialEventId)) {
      const fixedId = initialEventId as FixedWeeklyService['id'];
      const svc = getFixedWeeklyServiceById(fixedId) ?? FIXED_WEEKLY_SERVICES[0];
      setScope('fixed');
      setSelectedFixedId(fixedId);
      setSelectedSessionDate(getMostRecentWeekdayDate(svc.diaSemana));
    } else {
      setScope('scheduled');
      setSelectedScheduledEventId(initialEventId);
    }
  }, [initialEventId]);

  const activeFixedService = useMemo(
    () => getFixedWeeklyServiceById(selectedFixedId) ?? FIXED_WEEKLY_SERVICES[0],
    [selectedFixedId]
  );

  const recentDatesForFixed = useMemo(() => {
    const baseDates = getRecentServiceDates(activeFixedService.diaSemana, 8);
    if (selectedSessionDate && !baseDates.includes(selectedSessionDate)) {
      return [selectedSessionDate, ...baseDates];
    }
    return baseDates;
  }, [activeFixedService.diaSemana, selectedSessionDate]);

  const activeScheduledEvent = useMemo(
    () => events.find((e) => e.id === selectedScheduledEventId) ?? sortedEvents[0] ?? null,
    [events, selectedScheduledEventId, sortedEvents]
  );

  const activeTarget = useMemo(() => {
    if (scope === 'fixed') {
      return {
        id: activeFixedService.id,
        titulo: activeFixedService.titulo,
        fecha: selectedSessionDate,
        capacidadEsperada: activeFixedService.capacidadEsperada,
      };
    }
    if (!activeScheduledEvent) return null;
    return {
      id: activeScheduledEvent.id,
      titulo: activeScheduledEvent.titulo,
      fecha: activeScheduledEvent.fecha,
      capacidadEsperada: activeScheduledEvent.capacidadEsperada,
    };
  }, [scope, activeFixedService, selectedSessionDate, activeScheduledEvent]);

  const activeSessionId = useMemo(
    () => (activeTarget ? makeAttendanceSessionId(activeTarget.id, activeTarget.fecha) : ''),
    [activeTarget]
  );

  const savedSession = useMemo(
    () => attendanceSessions.find((s) => s.id === activeSessionId) ?? null,
    [attendanceSessions, activeSessionId]
  );

  const savedSessionRecords = useMemo(() => {
    if (!activeTarget) return [];
    return attendances.filter(
      (a) => a.eventoId === activeTarget.id && a.fecha === activeTarget.fecha && a.presente
    );
  }, [activeTarget, attendances]);

  useEffect(() => {
    setIsUnlockedForCorrection(false);
    setConfirmUnlockOpen(pendingUnlockConfirmRef.current && canUnlockAttendance);
    pendingUnlockConfirmRef.current = false;
    setSaveError('');
    setVisitorError('');
    setLockedSearch('');

    if (!activeTarget) {
      setDraftMemberIds(new Set());
      setDraftVisitors([]);
      setSessionNotes('');
      return;
    }

    const existing = attendanceSessions.find(
      (s) => s.id === makeAttendanceSessionId(activeTarget.id, activeTarget.fecha)
    );
    if (existing) {
      setSessionNotes(existing.observaciones || '');
    } else {
      setDraftMemberIds(new Set());
      setDraftVisitors([]);
      setSessionNotes('');
    }
  }, [activeTarget?.id, activeTarget?.fecha, canUnlockAttendance]);

  const isLockedView = Boolean(savedSession && !isUnlockedForCorrection);

  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const draftPresentMembers = useMemo(
    () =>
      Array.from(draftMemberIds)
        .map((id) => memberById.get(id))
        .filter((m): m is NonNullable<typeof m> => Boolean(m)),
    [draftMemberIds, memberById]
  );

  const draftSummary = useMemo(
    () => summarizeAttendanceDraft(draftPresentMembers, draftVisitors),
    [draftPresentMembers, draftVisitors]
  );

  const displayedPresentCount = isLockedView
    ? savedSession?.totalPresentes ?? savedSessionRecords.length
    : draftSummary.totalPresentes;

  const displayedVisitorsCount = isLockedView
    ? savedSession?.totalVisitantes ??
      savedSessionRecords.filter((r) => r.tipoAsistente !== 'Miembro').length
    : draftSummary.totalVisitantes;

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        `${m.nombres} ${m.apellidos}`.toLowerCase().includes(q) ||
        m.codigoMiembro.toLowerCase().includes(q)
    );
  }, [members, memberSearch]);

  const filteredLockedRecords = useMemo(() => {
    const q = lockedSearch.trim().toLowerCase();
    const sorted = [...savedSessionRecords].sort((a, b) =>
      a.nombreAsistente.localeCompare(b.nombreAsistente, 'es')
    );
    if (!q) return sorted;
    return sorted.filter(
      (rec) =>
        rec.nombreAsistente.toLowerCase().includes(q) ||
        rec.tipoAsistente.toLowerCase().includes(q)
    );
  }, [savedSessionRecords, lockedSearch]);

  const sortedSavedSessions = useMemo(
    () => sortAttendanceSessions(attendanceSessions),
    [attendanceSessions]
  );

  const savedStats = useMemo(
    () => computeSavedAttendanceStats(attendanceSessions),
    [attendanceSessions]
  );

  const filteredHistorySessions = useMemo(() => {
    if (historyFilter === 'todos') return sortedSavedSessions;
    if (historyFilter === 'especiales') {
      return sortedSavedSessions.filter((s) => !isFixedWeeklyServiceId(s.eventoId));
    }
    return sortedSavedSessions.filter((s) => s.eventoId === historyFilter);
  }, [sortedSavedSessions, historyFilter]);

  const detailSessionAttendees = useMemo(() => {
    if (!detailSession) return [];
    return attendances
      .filter(
        (a) =>
          a.eventoId === detailSession.eventoId &&
          a.fecha === detailSession.fecha &&
          a.presente
      )
      .sort((a, b) => a.nombreAsistente.localeCompare(b.nombreAsistente, 'es'));
  }, [detailSession, attendances]);

  const handleSelectFixedService = (svc: FixedWeeklyService) => {
    setSelectedFixedId(svc.id);
    setSelectedSessionDate(getMostRecentWeekdayDate(svc.diaSemana));
  };

  const handleToggleDraftMember = (memberId: string) => {
    if (isLockedView || !canTakeAttendance) return;
    setSaveError('');
    setDraftMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(memberId)) next.delete(memberId);
      else next.add(memberId);
      return next;
    });
  };

  const handleAddDraftVisitor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTarget || isLockedView || !canTakeAttendance) return;
    const errs = validateAttendanceInput({
      eventoId: activeTarget.id,
      nombreAsistente: visitorName,
      fecha: activeTarget.fecha,
    });
    if (Object.keys(errs).length > 0) {
      setVisitorError(errs.nombreAsistente || 'Ingresa el nombre completo del visitante.');
      return;
    }
    setVisitorError('');
    setSaveError('');
    setDraftVisitors((prev) => [
      {
        id: generateSafeId('vis'),
        nombreAsistente: visitorName.trim(),
        tipoAsistente: visitorType,
        observaciones: visitorNotes.trim(),
      },
      ...prev,
    ]);
    setVisitorName('');
    setVisitorNotes('');
  };

  const handleRemoveDraftVisitor = (id: string) => {
    if (isLockedView || !canTakeAttendance) return;
    setDraftVisitors((prev) => prev.filter((v) => v.id !== id));
  };

  const handleClearDraft = () => {
    setDraftMemberIds(new Set());
    setDraftVisitors([]);
    setSessionNotes('');
    setSaveError('');
  };

  const handleConfirmUnlockForCorrection = () => {
    if (!canUnlockAttendance) return;
    const memberIds = new Set(
      savedSessionRecords.filter((r) => r.miembroId).map((r) => r.miembroId)
    );
    const visitors: DraftVisitor[] = savedSessionRecords
      .filter((r) => !r.miembroId)
      .map((r) => ({
        id: r.id,
        nombreAsistente: r.nombreAsistente,
        tipoAsistente: r.tipoAsistente,
        observaciones: r.observaciones,
      }));
    setDraftMemberIds(memberIds);
    setDraftVisitors(visitors);
    setSessionNotes(savedSession?.observaciones ?? '');
    setConfirmUnlockOpen(false);
    setIsUnlockedForCorrection(true);
    setSaveError('');
  };

  const handleCancelCorrection = () => {
    setIsUnlockedForCorrection(false);
    setConfirmUnlockOpen(false);
    setSaveError('');
  };

  const handleCommitSession = async () => {
    if (!activeTarget || isSaving || !canTakeAttendance) return;
    if (draftSummary.totalPresentes === 0) {
      setSaveError(
        'Marca al menos un miembro presente o agrega un visitante antes de guardar la asistencia.'
      );
      return;
    }
    setSaveError('');
    setIsSaving(true);
    try {
      await commitAttendanceSession({
        eventoId: activeTarget.id,
        tituloServicio: activeTarget.titulo,
        fecha: activeTarget.fecha,
        presentMembers: draftPresentMembers,
        visitors: draftVisitors,
        observaciones: sessionNotes.trim(),
        isCorrection: Boolean(savedSession),
      });
      setIsUnlockedForCorrection(false);
      setConfirmUnlockOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestCorrectionFromHistory = (session: AttendanceSession) => {
    if (!canUnlockAttendance) return;
    setDetailSession(null);
    const sameTarget =
      activeTarget?.id === session.eventoId && activeTarget?.fecha === session.fecha;
    if (sameTarget) {
      setViewMode('take');
      setConfirmUnlockOpen(true);
      return;
    }
    pendingUnlockConfirmRef.current = true;
    if (isFixedWeeklyServiceId(session.eventoId)) {
      setScope('fixed');
      setSelectedFixedId(session.eventoId as FixedWeeklyService['id']);
      setSelectedSessionDate(session.fecha);
    } else {
      setScope('scheduled');
      setSelectedScheduledEventId(session.eventoId);
    }
    setViewMode('take');
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
        <div
          className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start max-w-full overflow-x-auto"
          role="tablist"
          aria-label="Secciones de asistencia"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'take'}
            onClick={() => setViewMode('take')}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              viewMode === 'take'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span className="sm:hidden">Tomar</span>
            <span className="hidden sm:inline">Tomar asistencia</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'history'}
            onClick={() => setViewMode('history')}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              viewMode === 'history'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span className="sm:hidden">Historial ({attendanceSessions.length})</span>
            <span className="hidden sm:inline">
              Historial guardado ({attendanceSessions.length})
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'stats'}
            onClick={() => setViewMode('stats')}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              viewMode === 'stats'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Estadísticas</span>
          </button>
        </div>

        <p className="hidden sm:block text-xs text-slate-500">
          {isCloudMode
            ? 'Al guardar, el acta queda resguardada en la base de datos en la nube.'
            : 'Al guardar, el acta queda resguardada en este dispositivo. Conecta Google para sincronizar en la nube.'}
        </p>
      </div>

      {viewMode === 'stats' ? (
        <AttendanceStatsTab
          sessions={attendanceSessions}
          records={attendances}
          members={members}
          onGoToTakeAttendance={() => setViewMode('take')}
        />
      ) : viewMode === 'history' ? (
        <AttendanceHistoryTab
          savedStats={savedStats}
          historyFilter={historyFilter}
          onChangeFilter={setHistoryFilter}
          totalSessionsCount={attendanceSessions.length}
          filteredHistorySessions={filteredHistorySessions}
          onGoToTakeAttendance={() => setViewMode('take')}
          onViewDetail={setDetailSession}
        />
      ) : (
        <>
          {/* Selector de Cultos Semanales Fijos o Eventos Programados aparte */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md self-start max-w-full overflow-x-auto"
                role="tablist"
                aria-label="Tipo de registro de asistencia"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'fixed'}
                  onClick={() => setScope('fixed')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    scope === 'fixed'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">Cultos fijos</span>
                  <span className="hidden sm:inline">Cultos semanales fijos</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scope === 'scheduled'}
                  onClick={() => setScope('scheduled')}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                    scope === 'scheduled'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="sm:hidden">Eventos ({sortedEvents.length})</span>
                  <span className="hidden sm:inline">
                    Eventos programados ({sortedEvents.length})
                  </span>
                </button>
              </div>

              {activeTarget && (
                <div className="grid grid-cols-3 sm:flex sm:items-center gap-2 sm:gap-6 text-sm shrink-0 bg-slate-50 sm:bg-transparent rounded-md p-2 sm:p-0">
                  <div>
                    <p className="text-[11px] sm:text-xs text-slate-500">Presentes</p>
                    <p
                      className="text-lg sm:text-2xl font-semibold font-mono text-slate-900 tabular-nums"
                      data-testid="attendance-present-count"
                    >
                      {displayedPresentCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] sm:text-xs text-slate-500">Visitantes</p>
                    <p className="text-lg sm:text-2xl font-semibold font-mono text-blue-900 tabular-nums">
                      {displayedVisitorsCount}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] sm:text-xs text-slate-500">Aforo</p>
                    <p className="text-lg sm:text-2xl font-semibold font-mono text-slate-500 tabular-nums">
                      {activeTarget.capacidadEsperada}
                    </p>
                  </div>
                </div>
              )}
            </div>

            {scope === 'fixed' ? (
              <div className="space-y-3 pt-1">
                <div
                  className="grid grid-cols-2 gap-2 sm:gap-3"
                  role="group"
                  aria-label="Seleccionar culto fijo semanal"
                >
                  {FIXED_WEEKLY_SERVICES.map((svc) => {
                    const isSelected = selectedFixedId === svc.id;
                    const defaultDate = getMostRecentWeekdayDate(svc.diaSemana);
                    const dateToCheck = isSelected ? selectedSessionDate : defaultDate;
                    const sessionForDate = attendanceSessions.find(
                      (s) => s.id === makeAttendanceSessionId(svc.id, dateToCheck)
                    );

                    return (
                      <button
                        key={svc.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectFixedService(svc)}
                        className={`text-left rounded-lg border p-3 sm:p-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-800/30 ${
                          isSelected
                            ? 'bg-blue-50/70 border-blue-900 ring-1 ring-blue-900/15'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="text-[11px] sm:text-xs font-medium text-blue-900 truncate">
                            <span className="sm:hidden">{svc.diaNombre} · {svc.horaLabel}</span>
                            <span className="hidden sm:inline">{svc.frecuenciaLabel} · {svc.horaLabel}</span>
                          </span>
                          {sessionForDate ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 shrink-0">
                              <Lock className="w-3 h-3" />
                              <span className="hidden sm:inline">Guardada</span>
                            </span>
                          ) : isSelected ? (
                            <span className="hidden sm:inline text-[11px] font-medium text-blue-900">
                              Seleccionado
                            </span>
                          ) : null}
                        </div>
                        <p className="text-sm sm:text-base font-semibold text-slate-900 mt-1 truncate">
                          {svc.titulo}
                        </p>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-1 tabular-nums truncate">
                          {formatServiceDateSpanish(dateToCheck)}
                          <span className="hidden sm:inline">
                            {' · '}
                            {sessionForDate ? (
                              <span className="font-medium text-slate-700">
                                {sessionForDate.totalPresentes} presentes (resguardada)
                              </span>
                            ) : (
                              <span>Sin guardar aún</span>
                            )}
                          </span>
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-2 text-xs text-slate-600">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      Sesión activa:{' '}
                      <strong className="text-slate-900">
                        {activeFixedService.titulo} ({formatServiceDateSpanish(selectedSessionDate)})
                      </strong>
                    </span>
                  </div>

                  <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
                    <label
                      htmlFor="att-fixed-date"
                      className="text-xs text-slate-500 whitespace-nowrap shrink-0"
                    >
                      Cambiar fecha:
                    </label>
                    <select
                      id="att-fixed-date"
                      value={selectedSessionDate}
                      onChange={(e) => setSelectedSessionDate(e.target.value)}
                      className="min-w-0 flex-1 sm:flex-initial max-w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-700 tabular-nums truncate"
                    >
                      {recentDatesForFixed.map((iso, idx) => {
                        const isSaved = attendanceSessions.some(
                          (s) => s.id === makeAttendanceSessionId(activeFixedService.id, iso)
                        );
                        return (
                          <option key={iso} value={iso}>
                            {formatServiceDateSpanish(iso)}
                            {idx === 0 ? ' (Reciente)' : ''}
                            {isSaved ? ' · Guardada' : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                </div>
              </div>
            ) : (
              <div className="pt-1 max-w-xl">
                <label
                  htmlFor="att-event-select"
                  className="block text-xs font-medium text-slate-600 mb-1.5"
                >
                  Seleccionar evento especial programado
                </label>
                {sortedEvents.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No hay eventos especiales programados. Puedes crear uno desde el módulo de Cultos y Eventos.
                  </p>
                ) : (
                  <select
                    id="att-event-select"
                    value={activeScheduledEvent?.id ?? ''}
                    onChange={(e) => setSelectedScheduledEventId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-blue-800"
                  >
                    {sortedEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.fecha} — {ev.titulo} ({ev.estado})
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}
          </div>

          {!activeTarget ? (
            <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              No hay eventos especiales programados. Cambia a «Cultos semanales fijos» para tomar asistencia de Escuela Dominical o Culto de Oración.
            </div>
          ) : isLockedView && savedSession ? (
            <AttendanceLockedPanel
              savedSession={savedSession}
              savedSessionRecordsCount={savedSessionRecords.length}
              filteredLockedRecords={filteredLockedRecords}
              lockedSearch={lockedSearch}
              onSearchChange={setLockedSearch}
              canUnlock={canUnlockAttendance}
              confirmUnlockOpen={confirmUnlockOpen}
              onRequestUnlock={() => setConfirmUnlockOpen(true)}
              onCancelUnlock={() => setConfirmUnlockOpen(false)}
              onConfirmUnlock={handleConfirmUnlockForCorrection}
              onViewHistory={() => setViewMode('history')}
            />
          ) : (
            <AttendanceTakePanel
              activeTargetTitle={activeTarget.titulo}
              canTakeAttendance={canTakeAttendance}
              isUnlockedForCorrection={isUnlockedForCorrection}
              isSaving={isSaving}
              totalPresentes={draftSummary.totalPresentes}
              sessionNotes={sessionNotes}
              onSessionNotesChange={setSessionNotes}
              saveError={saveError}
              onCommitSession={() => void handleCommitSession()}
              onCancelCorrection={handleCancelCorrection}
              onClearDraft={handleClearDraft}
              filteredMembers={filteredMembers}
              draftMemberIds={draftMemberIds}
              onToggleMember={handleToggleDraftMember}
              memberSearch={memberSearch}
              onMemberSearchChange={setMemberSearch}
              visitorName={visitorName}
              onVisitorNameChange={setVisitorName}
              visitorType={visitorType}
              onVisitorTypeChange={setVisitorType}
              visitorNotes={visitorNotes}
              onVisitorNotesChange={setVisitorNotes}
              visitorError={visitorError}
              onAddVisitor={handleAddDraftVisitor}
              draftVisitors={draftVisitors}
              onRemoveVisitor={handleRemoveDraftVisitor}
            />
          )}
        </>
      )}

      <AttendanceDetailModal
        session={detailSession}
        attendees={detailSessionAttendees}
        canUnlock={canUnlockAttendance}
        onRequestCorrection={handleRequestCorrectionFromHistory}
        onClose={() => setDetailSession(null)}
      />
    </div>
  );
}