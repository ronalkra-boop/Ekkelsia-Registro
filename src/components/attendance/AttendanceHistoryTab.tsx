import React from 'react';
import { Eye, Lock } from 'lucide-react';
import type { AttendanceSession } from '../../types/church';
import { formatServiceDateSpanish } from '../../utils/weeklyServices';
import { formatSavedTimestamp } from './formatSavedTimestamp';

export type HistoryFilter =
  | 'todos'
  | 'svc_escuela_dominical'
  | 'svc_culto_oracion'
  | 'especiales';

interface SavedAttendanceStats {
  totalSessions: number;
  averageOverall: number;
  escuelaDominicalCount: number;
  averageEscuelaDominical: number;
  cultoOracionCount: number;
  averageCultoOracion: number;
  totalPeopleRecorded: number;
}

interface AttendanceHistoryTabProps {
  savedStats: SavedAttendanceStats;
  historyFilter: HistoryFilter;
  onChangeFilter: (filter: HistoryFilter) => void;
  totalSessionsCount: number;
  filteredHistorySessions: AttendanceSession[];
  onGoToTakeAttendance: () => void;
  onViewDetail: (session: AttendanceSession) => void;
}

export function AttendanceHistoryTab({
  savedStats,
  historyFilter,
  onChangeFilter,
  totalSessionsCount,
  filteredHistorySessions,
  onGoToTakeAttendance,
  onViewDetail,
}: AttendanceHistoryTabProps) {
  return (
    <div className="space-y-6" data-testid="attendance-history-view">
      {/* Promedios estadísticos calculados únicamente desde actas guardadas */}
      <section
        aria-label="Promedios de asistencia guardada"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
      >
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Promedio general por culto</p>
          <p
            className="mt-1.5 text-2xl font-semibold font-mono text-slate-900 tabular-nums"
            data-testid="history-avg-overall"
          >
            {savedStats.averageOverall}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            Base: {savedStats.totalSessions}{' '}
            {savedStats.totalSessions === 1 ? 'culto resguardado' : 'cultos resguardados'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Promedio Escuela Dominical</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-blue-900 tabular-nums">
            {savedStats.averageEscuelaDominical}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {savedStats.escuelaDominicalCount}{' '}
            {savedStats.escuelaDominicalCount === 1 ? 'domingo guardado' : 'domingos guardados'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Promedio Culto de Oración</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-blue-900 tabular-nums">
            {savedStats.averageCultoOracion}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {savedStats.cultoOracionCount}{' '}
            {savedStats.cultoOracionCount === 1 ? 'jueves guardado' : 'jueves guardados'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs font-medium text-slate-500">Total asistencias archivadas</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono text-slate-900 tabular-nums">
            {savedStats.totalPeopleRecorded}
          </p>
          <p className="mt-1 text-xs text-slate-500">Solo registros cerrados y resguardados</p>
        </div>
      </section>

      {/* Filtros y lista de actas guardadas */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Archivo de asistencias guardadas
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Estos registros están protegidos contra cambios accidentales y alimentan tus promedios estadísticos.
            </p>
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filtrar historial por culto"
          >
            {(
              [
                { id: 'todos', label: 'Todos' },
                { id: 'svc_escuela_dominical', label: 'Escuela Dominical' },
                { id: 'svc_culto_oracion', label: 'Culto de Oración' },
                { id: 'especiales', label: 'Eventos programados' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeFilter(opt.id)}
                aria-pressed={historyFilter === opt.id}
                className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                  historyFilter === opt.id
                    ? 'bg-blue-900 text-white border-blue-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredHistorySessions.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <Lock className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-800">
                {totalSessionsCount === 0
                  ? 'Aún no hay registros de asistencia guardados'
                  : 'No hay registros guardados en esta categoría'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Marca los asistentes en «Tomar asistencia» y presiona «Guardar y resguardar asistencia» para archivar el acta de cada culto aquí.
              </p>
            </div>
            <button
              type="button"
              onClick={onGoToTakeAttendance}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md"
            >
              Ir a tomar asistencia
            </button>
          </div>
        ) : (
          <>
            {/* Tarjetas móviles */}
            <div className="md:hidden divide-y divide-slate-200">
              {filteredHistorySessions.map((session) => (
                <article key={session.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-mono text-slate-500 tabular-nums">
                        {formatServiceDateSpanish(session.fecha)}
                      </p>
                      <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                        {session.tituloServicio}
                      </h3>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 shrink-0">
                      <Lock className="w-3 h-3" />
                      Resguardado
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span className="font-mono font-semibold text-slate-900">
                      {session.totalPresentes} presentes
                    </span>
                    <span>
                      {session.totalMiembros} miembros · {session.totalVisitantes} visitantes
                    </span>
                    {session.edicionesCount > 0 && (
                      <span className="text-amber-700">
                        {session.edicionesCount}{' '}
                        {session.edicionesCount === 1 ? 'corrección' : 'correcciones'}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                    <span className="text-[11px] text-slate-500 truncate">
                      Guardado por {session.guardadoPor}
                    </span>
                    <button
                      type="button"
                      onClick={() => onViewDetail(session)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded-md shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Ver detalle
                    </button>
                  </div>
                </article>
              ))}
            </div>

            {/* Tabla escritorio */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <th className="py-2.5 px-5 font-medium">Fecha</th>
                    <th className="py-2.5 px-4 font-medium">Culto / Evento</th>
                    <th className="py-2.5 px-4 font-medium">Estado</th>
                    <th className="py-2.5 px-4 font-medium text-right">Asistencia</th>
                    <th className="py-2.5 px-4 font-medium">Guardado por</th>
                    <th className="py-2.5 px-5 font-medium text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistorySessions.map((session) => (
                    <tr key={session.id} className="hover:bg-slate-50/75">
                      <td className="py-3 px-5 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                        {formatServiceDateSpanish(session.fecha)}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{session.tituloServicio}</div>
                        {session.observaciones && (
                          <div className="text-xs text-slate-500 truncate max-w-xs">
                            {session.observaciones}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                          <Lock className="w-3.5 h-3.5" />
                          Resguardado
                        </span>
                        {session.edicionesCount > 0 && (
                          <span className="block text-[11px] text-amber-700 mt-0.5">
                            {session.edicionesCount}{' '}
                            {session.edicionesCount === 1 ? 'corrección' : 'correcciones'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap tabular-nums">
                        <div className="font-mono font-semibold text-slate-900">
                          {session.totalPresentes} presentes
                        </div>
                        <div className="text-xs text-slate-500">
                          {session.totalMiembros} miem. · {session.totalVisitantes} vis.
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        <div className="truncate max-w-[180px]">{session.guardadoPor}</div>
                        {session.updatedAt && (
                          <div className="text-[11px] text-slate-400">
                            {formatSavedTimestamp(session.updatedAt)}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onViewDetail(session)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-900 hover:bg-blue-50 rounded-md transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Ver detalle
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
