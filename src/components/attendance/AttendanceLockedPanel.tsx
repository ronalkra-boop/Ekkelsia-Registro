import React from 'react';
import { Archive, Lock, Search, ShieldCheck, Unlock } from 'lucide-react';
import type { AttendanceRecord, AttendanceSession } from '../../types/church';
import { formatSavedTimestamp } from './formatSavedTimestamp';

interface AttendanceLockedPanelProps {
  savedSession: AttendanceSession;
  savedSessionRecordsCount: number;
  filteredLockedRecords: AttendanceRecord[];
  lockedSearch: string;
  onSearchChange: (val: string) => void;
  canUnlock: boolean;
  confirmUnlockOpen: boolean;
  onRequestUnlock: () => void;
  onCancelUnlock: () => void;
  onConfirmUnlock: () => void;
  onViewHistory: () => void;
}

export function AttendanceLockedPanel({
  savedSession,
  savedSessionRecordsCount,
  filteredLockedRecords,
  lockedSearch,
  onSearchChange,
  canUnlock,
  confirmUnlockOpen,
  onRequestUnlock,
  onCancelUnlock,
  onConfirmUnlock,
  onViewHistory,
}: AttendanceLockedPanelProps) {
  return (
    <div className="space-y-5" data-testid="attendance-locked-panel">
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-slate-900">
                Asistencia guardada y resguardada
              </h2>
              <p className="text-xs text-slate-700">
                <strong className="font-mono">{savedSession.totalPresentes} presentes</strong>{' '}
                ({savedSession.totalMiembros} miembros · {savedSession.totalVisitantes} visitantes)
                {' · '}Guardado por <span className="font-medium">{savedSession.guardadoPor}</span>
                {savedSession.updatedAt ? ` el ${formatSavedTimestamp(savedSession.updatedAt)}` : ''}
                {savedSession.edicionesCount > 0
                  ? ` · ${savedSession.edicionesCount} ${
                      savedSession.edicionesCount === 1 ? 'corrección' : 'correcciones'
                    }`
                  : ''}
              </p>
              {savedSession.observaciones && (
                <p className="text-xs text-slate-600">
                  Observaciones: {savedSession.observaciones}
                </p>
              )}
              {!canUnlock && (
                <p className="text-xs text-slate-600">
                  Solo Pastor o Secretaría pueden desbloquear un acta ya resguardada para corregirla.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onViewHistory}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              <Archive className="w-3.5 h-3.5" />
              Ver historial
            </button>
            {canUnlock && (
              <button
                type="button"
                onClick={onRequestUnlock}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-900 bg-white border border-amber-300 hover:bg-amber-50 rounded-md"
              >
                <Unlock className="w-3.5 h-3.5" />
                Habilitar corrección
              </button>
            )}
          </div>
        </div>

        {canUnlock && confirmUnlockOpen && (
          <div
            role="alertdialog"
            aria-label="Confirmar desbloqueo para corrección"
            className="bg-amber-50 border border-amber-300 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="text-xs text-amber-950 space-y-0.5">
              <p className="font-semibold">
                ¿Desbloquear este registro resguardado para corregirlo?
              </p>
              <p className="text-amber-900">
                Podrás ajustar la lista de asistentes y al terminar deberás pulsar «Guardar corrección» para volver a protegerlo.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onCancelUnlock}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={onConfirmUnlock}
                className="px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 rounded-md"
              >
                Sí, desbloquear para corregir
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Lista de solo lectura de asistentes registrados */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-700" />
              Lista resguardada de asistentes ({savedSessionRecordsCount})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {canUnlock
                ? 'Solo lectura para evitar cambios accidentales. Usa «Habilitar corrección» si necesitas modificarla.'
                : 'Registro protegido de solo lectura.'}
            </p>
          </div>
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <label htmlFor="att-locked-search" className="sr-only">
              Buscar en lista guardada
            </label>
            <input
              id="att-locked-search"
              type="search"
              value={lockedSearch}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar asistente..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[460px] overflow-y-auto">
          {filteredLockedRecords.map((rec) => (
            <div key={rec.id} className="px-5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900 truncate">{rec.nombreAsistente}</p>
                {rec.observaciones && (
                  <p className="text-xs text-slate-500 truncate">{rec.observaciones}</p>
                )}
              </div>
              <span
                className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                  rec.tipoAsistente === 'Miembro' ? 'text-slate-600' : 'text-amber-700'
                }`}
              >
                {rec.tipoAsistente}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
