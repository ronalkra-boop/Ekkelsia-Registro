import React, { useState } from 'react';
import { MailPlus, ShieldCheck, Trash2, UserCheck, UserX, Users } from 'lucide-react';
import { useChurchStore } from '../context/ChurchStoreContext';
import type { StaffInvite, StaffProfile, StaffRole } from '../types/church';
import { ALL_ROLE_OPTIONS } from '../utils/permissions';
import { ConfirmModal } from './ConfirmModal';

export function TeamAccessView() {
  const {
    user,
    isCloudMode,
    activeRole,
    capabilities,
    setPreviewRole,
    signInWithGoogle,
    signOutUser,
    staffList,
    invitesList,
    inviteStaffMember,
    revokeStaffInvite,
    updateStaffMember,
    removeStaffMember,
  } = useChurchStore();

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<StaffRole>('lider');
  const [inviteError, setInviteError] = useState('');
  const [inviting, setInviting] = useState(false);

  const [inviteToRevoke, setInviteToRevoke] = useState<StaffInvite | null>(null);
  const [staffToRemove, setStaffToRemove] = useState<StaffProfile | null>(null);
  const [processing, setProcessing] = useState(false);

  const canManage = capabilities.canManageStaff;

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    const email = inviteEmail.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      setInviteError('Ingresa un correo electrónico válido.');
      return;
    }
    setInviteError('');
    setInviting(true);
    try {
      await inviteStaffMember({
        email,
        displayName: inviteName.trim() || email.split('@')[0],
        role: inviteRole,
      });
      setInviteEmail('');
      setInviteName('');
      setInviteRole('lider');
    } catch (err) {
      setInviteError(err instanceof Error ? err.message : 'No se pudo enviar la invitación.');
    } finally {
      setInviting(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!inviteToRevoke) return;
    setProcessing(true);
    try {
      await revokeStaffInvite(inviteToRevoke.id);
      setInviteToRevoke(null);
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirmRemoveStaff = async () => {
    if (!staffToRemove) return;
    setProcessing(true);
    try {
      await removeStaffMember(staffToRemove.uid);
      setStaffToRemove(null);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Cloud Auth Card */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-slate-900">
            <ShieldCheck className="w-5 h-5 text-blue-900" />
            <h2 className="text-base font-semibold">
              {isCloudMode
                ? 'Base compartida de IBM Casa de Dios conectada'
                : 'Conectar equipo a la base en la nube'}
            </h2>
          </div>
          <p className="text-sm text-slate-600 max-w-2xl">
            {isCloudMode
              ? `Sesión iniciada como ${user?.email}. Todo el equipo autorizado trabaja sobre la misma base de datos con acceso controlado por invitación y rol.`
              : 'Los cambios locales se guardan en este dispositivo. Inicia sesión con Google para colaborar con el pastor, la secretaría y el equipo de liderazgo autorizado.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isCloudMode ? (
            <button
              type="button"
              onClick={() => void signOutUser()}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              Cerrar sesión
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md whitespace-nowrap"
            >
              Iniciar sesión con Google
            </button>
          )}
        </div>
      </section>

      {/* Invitaciones por correo */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <MailPlus className="w-4 h-4 text-blue-900" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Invitaciones de acceso ({invitesList.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Solo los correos invitados previamente pueden entrar y operar en la base compartida.
            </p>
          </div>
        </div>

        {canManage ? (
          <form
            onSubmit={(e) => void handleInviteSubmit(e)}
            className="p-5 bg-slate-50/70 border-b border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            noValidate
          >
            <div className="sm:col-span-4">
              <label htmlFor="invite-email" className="block text-xs font-medium text-slate-700 mb-1">
                Correo de Google *
              </label>
              <input
                id="invite-email"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="ejemplo@gmail.com"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="invite-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nombre / referencia
              </label>
              <input
                id="invite-name"
                type="text"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Ej. Secretaría"
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div className="sm:col-span-3">
              <label htmlFor="invite-role" className="block text-xs font-medium text-slate-700 mb-1">
                Rol asignado
              </label>
              <select
                id="invite-role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as StaffRole)}
                className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md"
              >
                {ALL_ROLE_OPTIONS.map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <button
                type="submit"
                disabled={inviting}
                className="w-full px-3 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md disabled:opacity-60 whitespace-nowrap"
              >
                {inviting ? 'Guardando...' : 'Autorizar'}
              </button>
            </div>
            {inviteError && (
              <p className="sm:col-span-12 text-xs text-rose-700" role="alert">
                {inviteError}
              </p>
            )}
          </form>
        ) : (
          <div className="px-6 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            Solo el rol <strong>Pastor / Administrador</strong> puede autorizar correos, cambiar roles o suspender usuarios.
          </div>
        )}

        {invitesList.length === 0 ? (
          <p className="px-6 py-5 text-xs text-slate-500">
            No hay invitaciones pendientes registradas.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <th className="py-2.5 px-5 font-medium">Correo autorizado</th>
                  <th className="py-2.5 px-4 font-medium">Referencia</th>
                  <th className="py-2.5 px-4 font-medium">Rol</th>
                  {canManage && <th className="py-2.5 px-5 font-medium text-right">Acciones</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invitesList.map((inv) => (
                  <tr key={inv.id}>
                    <td className="py-3 px-5 text-xs font-mono text-slate-900">{inv.email}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">{inv.displayName}</td>
                    <td className="py-3 px-4 text-xs text-slate-700 capitalize">{inv.role}</td>
                    {canManage && (
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => setInviteToRevoke(inv)}
                          aria-label={`Revocar invitación de ${inv.email}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-700 hover:bg-rose-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Revocar
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Role Matrix */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Matriz de roles administrativos</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Los permisos se aplican tanto en las pantallas como en las reglas de seguridad de la base de datos.
            </p>
          </div>
          {!isCloudMode && (
            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="preview-role-select" className="text-slate-600 whitespace-nowrap">
                Rol de vista previa:
              </label>
              <select
                id="preview-role-select"
                value={activeRole}
                onChange={(e) => setPreviewRole(e.target.value as StaffRole)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                {ALL_ROLE_OPTIONS.map((r) => (
                  <option key={r.role} value={r.role}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {ALL_ROLE_OPTIONS.map((item) => (
            <div
              key={item.role}
              className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="sm:w-56 shrink-0">
                <span className="text-sm font-medium text-slate-900">{item.label}</span>
                {activeRole === item.role && (
                  <span className="ml-2 text-xs font-medium text-blue-900">· Activo</span>
                )}
              </div>
              <p className="text-xs text-slate-600 flex-1">{item.description}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Staff Directory */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center gap-2">
          <Users className="w-4 h-4 text-slate-500" />
          <h3 className="text-sm font-semibold text-slate-900">
            Personal registrado ({staffList.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <th className="py-2.5 px-5 font-medium">Nombre</th>
                <th className="py-2.5 px-4 font-medium">Correo</th>
                <th className="py-2.5 px-4 font-medium">Rol asignado</th>
                <th className="py-2.5 px-4 font-medium">Estado</th>
                {canManage && <th className="py-2.5 px-5 font-medium text-right">Acciones</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {staffList.map((person) => {
                const isSelf = Boolean(user && person.uid === user.uid);
                return (
                  <tr key={person.uid}>
                    <td className="py-3 px-5 font-medium text-slate-900">
                      {person.displayName}
                      {isSelf && <span className="ml-1.5 text-xs text-slate-400">(Tú)</span>}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 font-mono">{person.email}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {canManage && !isSelf ? (
                        <select
                          aria-label={`Rol de ${person.displayName}`}
                          value={person.role}
                          onChange={(e) =>
                            void updateStaffMember(person.uid, {
                              role: e.target.value as StaffRole,
                            })
                          }
                          className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                        >
                          {ALL_ROLE_OPTIONS.map((r) => (
                            <option key={r.role} value={r.role}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="capitalize">{person.role}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <span
                        className={
                          person.active
                            ? 'text-emerald-700 font-medium'
                            : 'text-rose-700 font-medium'
                        }
                      >
                        {person.active ? 'Habilitado' : 'Suspendido'}
                      </span>
                    </td>
                    {canManage && (
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {!isSelf && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                void updateStaffMember(person.uid, { active: !person.active })
                              }
                              aria-label={
                                person.active
                                  ? `Suspender a ${person.displayName}`
                                  : `Reactivar a ${person.displayName}`
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-700 hover:bg-slate-100 rounded"
                            >
                              {person.active ? (
                                <>
                                  <UserX className="w-3.5 h-3.5 text-amber-700" />
                                  Suspender
                                </>
                              ) : (
                                <>
                                  <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                                  Reactivar
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setStaffToRemove(person)}
                              aria-label={`Quitar a ${person.displayName}`}
                              className="p-1.5 text-slate-500 hover:text-rose-700 hover:bg-rose-50 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmModal
        open={Boolean(inviteToRevoke)}
        title="Revocar invitación"
        description={
          inviteToRevoke
            ? `¿Deseas revocar el acceso pendiente para ${inviteToRevoke.email}?`
            : ''
        }
        confirmLabel="Sí, revocar"
        loading={processing}
        onConfirm={() => void handleConfirmRevoke()}
        onClose={() => setInviteToRevoke(null)}
      />

      <ConfirmModal
        open={Boolean(staffToRemove)}
        title="Quitar miembro del equipo"
        description={
          staffToRemove
            ? `¿Seguro que deseas retirar a ${staffToRemove.displayName} (${staffToRemove.email})? Perderá el acceso inmediato a la base de la iglesia.`
            : ''
        }
        confirmLabel="Sí, retirar acceso"
        loading={processing}
        onConfirm={() => void handleConfirmRemoveStaff()}
        onClose={() => setStaffToRemove(null)}
      />
    </div>
  );
}
