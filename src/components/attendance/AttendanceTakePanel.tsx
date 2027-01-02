import React, { useMemo, useState } from 'react';
import { Check, Plus, RotateCcw, Save, Search, Trash2, UserPlus, Users } from 'lucide-react';
import type { AttendeeType, Member } from '../../types/church';
import type { DraftVisitor } from '../../utils/attendanceSessions';

interface AttendanceTakePanelProps {
  activeTargetTitle: string;
  canTakeAttendance: boolean;
  isUnlockedForCorrection: boolean;
  isSaving: boolean;
  totalPresentes: number;
  sessionNotes: string;
  onSessionNotesChange: (val: string) => void;
  saveError: string;
  onCommitSession: () => void;
  onCancelCorrection: () => void;
  onClearDraft: () => void;
  filteredMembers: Member[];
  draftMemberIds: Set<string>;
  onToggleMember: (id: string) => void;
  memberSearch: string;
  onMemberSearchChange: (val: string) => void;
  visitorName: string;
  onVisitorNameChange: (val: string) => void;
  visitorType: AttendeeType;
  onVisitorTypeChange: (val: AttendeeType) => void;
  visitorNotes: string;
  onVisitorNotesChange: (val: string) => void;
  visitorError: string;
  onAddVisitor: (e: React.FormEvent) => void;
  draftVisitors: DraftVisitor[];
  onRemoveVisitor: (id: string) => void;
}

export function AttendanceTakePanel({
  activeTargetTitle,
  canTakeAttendance,
  isUnlockedForCorrection,
  isSaving,
  totalPresentes,
  sessionNotes,
  onSessionNotesChange,
  saveError,
  onCommitSession,
  onCancelCorrection,
  onClearDraft,
  filteredMembers,
  draftMemberIds,
  onToggleMember,
  memberSearch,
  onMemberSearchChange,
  visitorName,
  onVisitorNameChange,
  visitorType,
  onVisitorTypeChange,
  visitorNotes,
  onVisitorNotesChange,
  visitorError,
  onAddVisitor,
  draftVisitors,
  onRemoveVisitor,
}: AttendanceTakePanelProps) {
  const [mobileSubTab, setMobileSubTab] = useState<'members' | 'visitors'>('members');
  const [memberStatusFilter, setMemberStatusFilter] = useState<'todos' | 'pendientes' | 'presentes'>('todos');

  const visibleMembers = useMemo(() => {
    if (memberStatusFilter === 'todos') return filteredMembers;
    if (memberStatusFilter === 'presentes') {
      return filteredMembers.filter((m) => draftMemberIds.has(m.id));
    }
    return filteredMembers.filter((m) => !draftMemberIds.has(m.id));
  }, [filteredMembers, memberStatusFilter, draftMemberIds]);

  if (!canTakeAttendance) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-8 text-center space-y-2">
        <p className="text-sm font-medium text-slate-900">Vista de solo lectura</p>
        <p className="text-xs text-slate-600">
          Tu rol actual (Consulta) no permite tomar ni guardar asistencia. Puedes revisar el «Historial guardado» para consultar actas y promedios.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5 pb-20 lg:pb-0">
      {/* Barra de cierre y guardado explícito */}
      <div
        className={`border rounded-lg p-3.5 sm:p-4 space-y-3 ${
          isUnlockedForCorrection
            ? 'bg-amber-50/70 border-amber-300'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 sm:gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-slate-900">
              {isUnlockedForCorrection
                ? 'Modo corrección habilitado'
                : 'Toma de asistencia en curso'}
            </p>
            <p className="hidden sm:block text-xs text-slate-600">
              {isUnlockedForCorrection
                ? 'Ajusta la lista y presiona «Guardar corrección» para volver a resguardar el acta.'
                : 'Marca quiénes asistieron y al finalizar presiona «Guardar y resguardar asistencia» para archivar el registro.'}
            </p>
          </div>

          <div className="hidden lg:flex flex-wrap items-center gap-2 shrink-0">
            {isUnlockedForCorrection ? (
              <button
                type="button"
                onClick={onCancelCorrection}
                className="px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
              >
                Cancelar corrección
              </button>
            ) : (
              totalPresentes > 0 && (
                <button
                  type="button"
                  onClick={onClearDraft}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Limpiar
                </button>
              )
            )}
            <button
              type="button"
              disabled={isSaving}
              onClick={onCommitSession}
              data-testid="save-attendance-session-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-60 rounded-md transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              {isSaving
                ? 'Guardando...'
                : isUnlockedForCorrection
                  ? 'Guardar corrección'
                  : 'Guardar y resguardar asistencia'}
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 pt-0.5">
          <label
            htmlFor="att-session-notes"
            className="text-xs font-medium text-slate-600 whitespace-nowrap"
          >
            {isUnlockedForCorrection
              ? 'Nota / motivo de corrección:'
              : 'Observaciones del culto (opcional):'}
          </label>
          <input
            id="att-session-notes"
            type="text"
            value={sessionNotes}
            onChange={(e) => onSessionNotesChange(e.target.value)}
            placeholder={
              isUnlockedForCorrection
                ? 'Ej. Se agregó a 2 hermanos que llegaron después del inicio'
                : 'Ej. Predicador invitado, lluvia fuerte, etc.'
            }
            className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
          />
        </div>

        {saveError && (
          <p className="text-xs font-medium text-rose-700" role="alert">
            {saveError}
          </p>
        )}
      </div>

      {/* Selector rápido móvil: Miembros vs Visitantes */}
      <div
        className="lg:hidden grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-lg"
        role="tablist"
        aria-label="Alternar lista de miembros o visitantes en móvil"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileSubTab === 'members'}
          onClick={() => setMobileSubTab('members')}
          className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors ${
            mobileSubTab === 'members'
              ? 'bg-white text-blue-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          Miembros ({draftMemberIds.size}/{filteredMembers.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileSubTab === 'visitors'}
          onClick={() => setMobileSubTab('visitors')}
          className={`flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-colors ${
            mobileSubTab === 'visitors'
              ? 'bg-white text-blue-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          Visitantes ({draftVisitors.length})
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        {/* Lista rápida de miembros (borrador) */}
        <section
          className={`lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden ${
            mobileSubTab === 'members' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Lista rápida de miembros</h2>
                <p className="hidden sm:block text-xs text-slate-500">
                  Marca presencia en {activeTargetTitle} (se archivará al pulsar Guardar)
                </p>
              </div>
              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <label htmlFor="att-member-search" className="sr-only">
                  Filtrar lista de miembros
                </label>
                <input
                  id="att-member-search"
                  type="search"
                  value={memberSearch}
                  onChange={(e) => onMemberSearchChange(e.target.value)}
                  placeholder="Buscar nombre o código..."
                  className="w-full pl-8 pr-2.5 py-2 sm:py-1.5 text-xs border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5" role="group" aria-label="Filtrar estado de marca">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'pendientes', label: 'Pendientes' },
                  { id: 'presentes', label: `Marcados (${draftMemberIds.size})` },
                ] as const
              ).map((flt) => (
                <button
                  key={flt.id}
                  type="button"
                  onClick={() => setMemberStatusFilter(flt.id)}
                  aria-pressed={memberStatusFilter === flt.id}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                    memberStatusFilter === flt.id
                      ? 'bg-blue-900 text-white border-blue-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {flt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 lg:max-h-[520px] lg:overflow-y-auto">
            {visibleMembers.length === 0 ? (
              <p className="p-6 text-center text-xs text-slate-500">
                No hay miembros que coincidan con el filtro actual.
              </p>
            ) : (
              visibleMembers.map((member) => {
                const isPresent = draftMemberIds.has(member.id);
                const fullName = `${member.nombres} ${member.apellidos}`;
                return (
                  <div
                    key={member.id}
                    className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/75"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{fullName}</p>
                      <p className="text-xs text-slate-500">
                        <span className="font-mono tabular-nums">{member.codigoMiembro}</span>
                        <span className="mx-1.5 text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span>{member.estadoMembresia}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleMember(member.id)}
                      aria-pressed={isPresent}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        isPresent
                          ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                          : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {isPresent && <Check className="w-3.5 h-3.5" />}
                      {isPresent ? 'Presente' : 'Marcar'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Visitantes en borrador */}
        <section
          className={`lg:col-span-5 space-y-5 ${
            mobileSubTab === 'visitors' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex items-center gap-2 mb-3">
              <UserPlus className="w-4 h-4 text-blue-900" />
              <h2 className="text-sm font-semibold text-slate-900">
                Registrar visitante / invitado
              </h2>
            </div>
            <form onSubmit={onAddVisitor} className="space-y-3" noValidate>
              <div>
                <label
                  htmlFor="vis-name"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Nombre completo del visitante *
                </label>
                <input
                  id="vis-name"
                  type="text"
                  value={visitorName}
                  onChange={(e) => onVisitorNameChange(e.target.value)}
                  placeholder="Ej. Marcos Villanueva"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
                {visitorError && <p className="mt-1 text-xs text-rose-700">{visitorError}</p>}
              </div>

              <div>
                <label
                  htmlFor="vis-type"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Tipo de asistente
                </label>
                <select
                  id="vis-type"
                  value={visitorType}
                  onChange={(e) => onVisitorTypeChange(e.target.value as AttendeeType)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="Primera Vez">Primera Vez</option>
                  <option value="Visitante">Visitante frecuente</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="vis-notes"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Teléfono u observaciones de seguimiento
                </label>
                <input
                  id="vis-notes"
                  type="text"
                  value={visitorNotes}
                  onChange={(e) => onVisitorNotesChange(e.target.value)}
                  placeholder="Ej. Invitado por familia Paredes, llamar el lunes"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>

              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar visitante a esta lista
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                Visitantes agregados en esta sesión ({draftVisitors.length})
              </h3>
            </div>
            {draftVisitors.length === 0 ? (
              <p className="p-5 text-xs text-slate-500">
                Aún no se han agregado visitantes sin ficha en esta sesión.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {draftVisitors.map((rec) => (
                  <li key={rec.id} className="px-5 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900">{rec.nombreAsistente}</p>
                      <p className="text-xs text-slate-500">
                        <span className="text-amber-700 font-medium">{rec.tipoAsistente}</span>
                        {rec.observaciones ? ` · ${rec.observaciones}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveVisitor(rec.id)}
                      aria-label={`Quitar visitante ${rec.nombreAsistente}`}
                      className="p-1 text-slate-400 hover:text-rose-700 rounded"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Barra fija móvil de guardado rápido sobre MobileBottomNav */}
      <div className="lg:hidden fixed bottom-16 inset-x-0 z-20 bg-white/95 backdrop-blur border-t border-slate-200 px-4 py-2.5 flex items-center justify-between gap-2 shadow-sm">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 tabular-nums truncate">
            {totalPresentes} {totalPresentes === 1 ? 'presente' : 'presentes'}
            {draftVisitors.length > 0 ? ` · ${draftVisitors.length} vis.` : ''}
          </p>
          <p className="text-[11px] text-slate-500 truncate">{activeTargetTitle}</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {isUnlockedForCorrection ? (
            <button
              type="button"
              onClick={onCancelCorrection}
              className="px-2.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancelar
            </button>
          ) : (
            totalPresentes > 0 && (
              <button
                type="button"
                onClick={onClearDraft}
                aria-label="Limpiar borrador"
                className="p-2 text-slate-600 bg-white border border-slate-300 rounded-md"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )
          )}
          <button
            type="button"
            disabled={isSaving}
            onClick={onCommitSession}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-800 disabled:opacity-60 rounded-md"
          >
            <Save className="w-3.5 h-3.5" />
            {isSaving ? 'Guardando...' : isUnlockedForCorrection ? 'Corregir' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}