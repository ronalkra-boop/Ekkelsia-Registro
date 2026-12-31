import React from 'react';
import { Unlock } from 'lucide-react';
import type { AttendanceRecord, AttendanceSession } from '../../types/church';
import { formatServiceDateSpanish } from '../../utils/weeklyServices';
import { Modal } from '../Modal';
import { formatSavedTimestamp } from './formatSavedTimestamp';

interface AttendanceDetailModalProps {
  session: AttendanceSession | null;
  attendees: AttendanceRecord[];
  canUnlock: boolean;
  onRequestCorrection: (session: AttendanceSession) => void;
  onClose: () => void;
}

export function AttendanceDetailModal({
  session,
  attendees,
  canUnlock,
  onRequestCorrection,
  onClose,
}: AttendanceDetailModalProps) {
  return (
    <Modal
      open={Boolean(session)}
      title={session ? session.tituloServicio : ''}
      subtitle={
        session ? `Acta resguardada · ${formatServiceDateSpanish(session.fecha)}` : ''
      }
      onClose={onClose}
      size="lg"
    >
      {session && (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3 bg-slate-50 border border-slate-200 rounded-md p-3 text-center">
            <div>
              <p className="text-[11px] text-slate-500">Total presentes</p>
              <p className="text-xl font-semibold font-mono text-slate-900 tabular-nums">
                {session.totalPresentes}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Miembros</p>
              <p className="text-xl font-semibold font-mono text-slate-900 tabular-nums">
                {session.totalMiembros}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Visitantes</p>
              <p className="text-xl font-semibold font-mono text-blue-900 tabular-nums">
                {session.totalVisitantes}
              </p>
            </div>
          </div>

          <div className="text-xs text-slate-600 space-y-1">
            <p>
              <span className="font-medium text-slate-800">Guardado por:</span>{' '}
              {session.guardadoPor}
              {session.updatedAt ? ` (${formatSavedTimestamp(session.updatedAt)})` : ''}
            </p>
            {session.edicionesCount > 0 && (
              <p className="text-amber-800">
                Este registro cuenta con {session.edicionesCount}{' '}
                {session.edicionesCount === 1
                  ? 'corrección registrada'
                  : 'correcciones registradas'}
                .
              </p>
            )}
            {session.observaciones && (
              <p>
                <span className="font-medium text-slate-800">Observaciones:</span>{' '}
                {session.observaciones}
              </p>
            )}
          </div>

          <div className="border border-slate-200 rounded-md overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-700">
              Asistentes registrados ({attendees.length})
            </div>
            <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
              {attendees.map((rec) => (
                <div
                  key={rec.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 truncate">{rec.nombreAsistente}</p>
                    {rec.observaciones && (
                      <p className="text-xs text-slate-500 truncate">{rec.observaciones}</p>
                    )}
                  </div>
                  <span
                    className={`text-xs font-medium shrink-0 ${
                      rec.tipoAsistente === 'Miembro' ? 'text-slate-600' : 'text-amber-700'
                    }`}
                  >
                    {rec.tipoAsistente}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-2.5 pt-2 border-t border-slate-200">
            {canUnlock ? (
              <button
                type="button"
                onClick={() => onRequestCorrection(session)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md"
              >
                <Unlock className="w-3.5 h-3.5" />
                Corregir este registro
              </button>
            ) : (
              <span className="text-xs text-slate-500">
                Solo Pastor o Secretaría pueden corregir un acta resguardada.
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
