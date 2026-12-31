import React, { useMemo, useState } from 'react';
import { CalendarClock, CheckSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { useChurchStore } from '../context/ChurchStoreContext';
import type { ChurchEvent, EventStatus, EventType } from '../types/church';
import { validateEventInput } from '../utils/validation';
import {
  FIXED_WEEKLY_SERVICES,
  formatServiceDateSpanish,
  getMostRecentWeekdayDate,
} from '../utils/weeklyServices';
import { getTodayLocalIso } from '../utils/dateUtils';
import { Modal } from './Modal';
import { ConfirmModal } from './ConfirmModal';

interface EventsViewProps {
  onOpenAttendanceForEvent: (eventId: string) => void;
}

const EVENT_TYPES: EventType[] = [
  'Especial',
  'Bautismo',
  'Conferencia',
  'Estudio Bíblico',
  'Jóvenes',
  'Reunión Administrativa',
  'Culto Dominical',
  'Oración',
];

const EVENT_STATUS_CLASS: Record<EventStatus, string> = {
  Programado: 'text-blue-800 font-medium',
  'En Curso': 'text-emerald-700 font-medium',
  Finalizado: 'text-slate-600 font-medium',
  Cancelado: 'text-rose-700 font-medium',
};

function createEmptyEvent(): Omit<ChurchEvent, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'> {
  return {
    titulo: '',
    tipo: 'Especial',
    fecha: getTodayLocalIso(),
    horaInicio: '18:30',
    horaFin: '20:30',
    ubicacion: 'Templo IBM Casa de Dios',
    responsableNombre: '',
    ministerioId: '',
    estado: 'Programado',
    capacidadEsperada: 120,
    descripcion: '',
  };
}

export function EventsView({ onOpenAttendanceForEvent }: EventsViewProps) {
  const { events, ministries, attendances, attendanceSessions, capabilities, saveEvent, deleteEvent } =
    useChurchStore();
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(createEmptyEvent);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [eventToDelete, setEventToDelete] = useState<ChurchEvent | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canEdit = capabilities.canEditEvents;

  const ministryMap = useMemo(() => new Map(ministries.map((m) => [m.id, m.nombre])), [ministries]);
  const sortedEvents = useMemo(() => [...events].sort((a, b) => b.fecha.localeCompare(a.fecha)), [events]);

  const fixedServiceStats = useMemo(() => {
    const map = new Map<
      string,
      { latestDate: string; latestPresent: number; sessionsCount: number; isLocked: boolean }
    >();
    for (const svc of FIXED_WEEKLY_SERVICES) {
      const savedForService = attendanceSessions
        .filter((s) => s.eventoId === svc.id)
        .sort((a, b) => b.fecha.localeCompare(a.fecha));

      if (savedForService.length > 0) {
        map.set(svc.id, {
          latestDate: savedForService[0].fecha,
          latestPresent: savedForService[0].totalPresentes,
          sessionsCount: savedForService.length,
          isLocked: true,
        });
        continue;
      }

      const records = attendances.filter((a) => a.eventoId === svc.id && a.presente);
      const datesSet = new Set(records.map((a) => a.fecha));
      const sortedDates = Array.from(datesSet).sort((a, b) => b.localeCompare(a));
      const latestDate = sortedDates[0] ?? getMostRecentWeekdayDate(svc.diaSemana);
      const latestPresent = sortedDates[0]
        ? records.filter((a) => a.fecha === sortedDates[0]).length
        : 0;
      map.set(svc.id, {
        latestDate,
        latestPresent,
        sessionsCount: sortedDates.length,
        isLocked: false,
      });
    }
    return map;
  }, [attendances, attendanceSessions]);

  const openCreate = () => {
    if (!canEdit) return;
    setEditingId(null);
    setForm(createEmptyEvent());
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (evt: ChurchEvent) => {
    if (!canEdit) return;
    setEditingId(evt.id);
    const { id: _id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = evt;
    setForm(rest);
    setErrors({});
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit) return;
    const errs = validateEventInput(form);
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      return;
    }
    await saveEvent(form, editingId ?? undefined);
    setModalOpen(false);
  };

  const handleConfirmDelete = async () => {
    if (!eventToDelete) return;
    setDeleting(true);
    try {
      await deleteEvent(eventToDelete.id);
      setEventToDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Sección 1: Cultos semanales fijos (sin necesidad de programar ni fechar) */}
      <section aria-label="Cultos semanales fijos" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Cultos semanales fijos</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Servicios permanentes de la iglesia. No necesitan programarse ni fecharse cada semana.
            </p>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            {FIXED_WEEKLY_SERVICES.length} servicios activos
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {FIXED_WEEKLY_SERVICES.map((svc) => {
            const stat = fixedServiceStats.get(svc.id);
            return (
              <div
                key={svc.id}
                className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-blue-900">
                        {svc.frecuenciaLabel} · {svc.horaLabel}
                      </p>
                      <h3 className="text-base font-semibold text-slate-900 mt-0.5">{svc.titulo}</h3>
                    </div>
                    <CalendarClock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{svc.descripcion}</p>
                  <p className="text-xs text-slate-500">
                    <span>{svc.ubicacion}</span>
                    <span className="mx-1.5 text-slate-300" aria-hidden="true">·</span>
                    <span>Horario fijo semanal</span>
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div className="text-xs text-slate-600 tabular-nums">
                    {stat && stat.sessionsCount > 0 ? (
                      <>
                        <span className="font-semibold text-slate-900 font-mono">{stat.latestPresent}</span>{' '}
                        presentes · {formatServiceDateSpanish(stat.latestDate)}
                        {stat.isLocked ? ' · Resguardada' : ''}
                      </>
                    ) : (
                      <span className="text-slate-500">Sin registros aún · Listo para tomar asistencia</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenAttendanceForEvent(svc.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    Tomar asistencia
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Sección 2: Eventos programados aparte (con fecha específica) */}
      <section aria-label="Eventos programados" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Eventos programados (especiales)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Actividades extraordinarias, ceremonias de bautismo, encuentros o conferencias con fecha específica.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              Programar Evento
            </button>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {sortedEvents.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-sm text-slate-600">No hay eventos especiales programados actualmente.</p>
              <p className="text-xs text-slate-500">
                Los cultos semanales fijos están disponibles arriba sin necesidad de programarlos.
              </p>
            </div>
          ) : (
            <>
              {/* Tarjetas móviles */}
              <div className="md:hidden divide-y divide-slate-200">
                {sortedEvents.map((evt) => {
                  const presentes = attendances.filter((a) => a.eventoId === evt.id && a.presente).length;
                  return (
                    <article key={evt.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {evt.fecha} · {evt.horaInicio}–{evt.horaFin}
                          </p>
                          <h3 className="text-sm font-semibold text-slate-900 mt-0.5">{evt.titulo}</h3>
                          <p className="text-xs text-slate-500">
                            {evt.tipo} · {evt.ubicacion}
                          </p>
                        </div>
                        <span className={`text-xs whitespace-nowrap shrink-0 ${EVENT_STATUS_CLASS[evt.estado]}`}>
                          {evt.estado}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-xs font-mono text-slate-600 tabular-nums">
                          {presentes} / {evt.capacidadEsperada} presentes
                        </span>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenAttendanceForEvent(evt.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 bg-blue-50 hover:bg-blue-100 rounded"
                          >
                            <CheckSquare className="w-3.5 h-3.5" />
                            Lista
                          </button>
                          {canEdit && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEdit(evt)}
                                aria-label={`Editar ${evt.titulo}`}
                                className="p-1.5 text-slate-500 hover:text-slate-900 bg-slate-100 rounded"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEventToDelete(evt)}
                                aria-label={`Eliminar ${evt.titulo}`}
                                className="p-1.5 text-slate-500 hover:text-rose-700 bg-slate-100 rounded"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Tabla escritorio */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                      <th className="py-2.5 px-4 font-medium">Fecha y hora</th>
                      <th className="py-2.5 px-4 font-medium">Evento especial</th>
                      <th className="py-2.5 px-4 font-medium">Responsable y ministerio</th>
                      <th className="py-2.5 px-4 font-medium">Estado</th>
                      <th className="py-2.5 px-4 font-medium text-right">Asistencia</th>
                      <th className="py-2.5 px-4 font-medium text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sortedEvents.map((evt) => {
                      const presentes = attendances.filter((a) => a.eventoId === evt.id && a.presente).length;
                      return (
                        <tr key={evt.id} className="hover:bg-slate-50/75">
                          <td className="py-3 px-4 font-mono text-xs text-slate-700 whitespace-nowrap tabular-nums">
                            <div>{evt.fecha}</div>
                            <div className="text-slate-500">
                              {evt.horaInicio}–{evt.horaFin}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">{evt.titulo}</div>
                            <div className="text-xs text-slate-500">
                              {evt.tipo} · {evt.ubicacion}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700">
                            <div>{evt.responsableNombre || 'Sin asignar'}</div>
                            <div className="text-slate-500">
                              {ministryMap.get(evt.ministerioId) || 'Congregación general'}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs whitespace-nowrap">
                            <span className={EVENT_STATUS_CLASS[evt.estado]}>{evt.estado}</span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-xs whitespace-nowrap tabular-nums">
                            <span className="font-semibold text-slate-900">{presentes}</span>
                            <span className="text-slate-400"> / {evt.capacidadEsperada}</span>
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenAttendanceForEvent(evt.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-900 hover:bg-blue-50 rounded transition-colors"
                              >
                                <CheckSquare className="w-3.5 h-3.5" />
                                Lista
                              </button>
                              {canEdit && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEdit(evt)}
                                    aria-label={`Editar ${evt.titulo}`}
                                    className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded"
                                  >
                                    <Pencil className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEventToDelete(evt)}
                                    aria-label={`Eliminar ${evt.titulo}`}
                                    className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </section>

      <Modal
        open={modalOpen}
        title={editingId ? 'Editar evento programado' : 'Programar evento especial'}
        subtitle="Solo para actividades con fecha específica; los cultos semanales fijos no requieren crearse aquí."
        onClose={() => setModalOpen(false)}
        size="lg"
      >
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-2">
              <label htmlFor="ev-titulo" className="block text-xs font-medium text-slate-700 mb-1">
                Título del evento *
              </label>
              <input
                id="ev-titulo"
                type="text"
                value={form.titulo}
                onChange={(e) => setForm({ ...form, titulo: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {errors.titulo && <p className="mt-1 text-xs text-rose-700">{errors.titulo}</p>}
            </div>

            <div>
              <label htmlFor="ev-tipo" className="block text-xs font-medium text-slate-700 mb-1">
                Tipo
              </label>
              <select
                id="ev-tipo"
                value={form.tipo}
                onChange={(e) => setForm({ ...form, tipo: e.target.value as EventType })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label htmlFor="ev-fecha" className="block text-xs font-medium text-slate-700 mb-1">
                Fecha *
              </label>
              <input
                id="ev-fecha"
                type="date"
                value={form.fecha}
                onChange={(e) => setForm({ ...form, fecha: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
              {errors.fecha && <p className="mt-1 text-xs text-rose-700">{errors.fecha}</p>}
            </div>
            <div>
              <label htmlFor="ev-hi" className="block text-xs font-medium text-slate-700 mb-1">
                Hora inicio
              </label>
              <input
                id="ev-hi"
                type="time"
                value={form.horaInicio}
                onChange={(e) => setForm({ ...form, horaInicio: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="ev-hf" className="block text-xs font-medium text-slate-700 mb-1">
                Hora fin
              </label>
              <input
                id="ev-hf"
                type="time"
                value={form.horaFin}
                onChange={(e) => setForm({ ...form, horaFin: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="ev-cap" className="block text-xs font-medium text-slate-700 mb-1">
                Aforo esperado
              </label>
              <input
                id="ev-cap"
                type="number"
                min={0}
                value={form.capacidadEsperada}
                onChange={(e) => setForm({ ...form, capacidadEsperada: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="ev-ubic" className="block text-xs font-medium text-slate-700 mb-1">
                Ubicación
              </label>
              <input
                id="ev-ubic"
                type="text"
                value={form.ubicacion}
                onChange={(e) => setForm({ ...form, ubicacion: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="ev-resp" className="block text-xs font-medium text-slate-700 mb-1">
                Responsable / Predicador
              </label>
              <input
                id="ev-resp"
                type="text"
                value={form.responsableNombre}
                onChange={(e) => setForm({ ...form, responsableNombre: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label htmlFor="ev-min" className="block text-xs font-medium text-slate-700 mb-1">
                Ministerio organizador (FK)
              </label>
              <select
                id="ev-min"
                value={form.ministerioId}
                onChange={(e) => setForm({ ...form, ministerioId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Congregación general</option>
                {ministries.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.nombre}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label htmlFor="ev-estado" className="block text-xs font-medium text-slate-700 mb-1">
                Estado
              </label>
              <select
                id="ev-estado"
                value={form.estado}
                onChange={(e) => setForm({ ...form, estado: e.target.value as EventStatus })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="Programado">Programado</option>
                <option value="En Curso">En Curso</option>
                <option value="Finalizado">Finalizado</option>
                <option value="Cancelado">Cancelado</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="ev-desc" className="block text-xs font-medium text-slate-700 mb-1">
                Descripción
              </label>
              <input
                id="ev-desc"
                type="text"
                value={form.descripcion}
                onChange={(e) => setForm({ ...form, descripcion: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md"
            >
              {editingId ? 'Guardar cambios' : 'Programar evento'}
            </button>
          </div>
        </form>
      </Modal>
      <ConfirmModal
        open={Boolean(eventToDelete)}
        title="Eliminar evento programado"
        description={
          eventToDelete
            ? `¿Seguro que deseas eliminar el evento "${eventToDelete.titulo}" (${eventToDelete.fecha})?`
            : ''
        }
        confirmLabel="Sí, eliminar evento"
        loading={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onClose={() => setEventToDelete(null)}
      />
    </div>
  );
}
