import type { StaffRole } from '../types/church';

export interface RoleCapabilities {
  role: StaffRole;
  label: string;
  description: string;
  canViewRegistry: boolean;
  canEditMembers: boolean;
  canDeleteMembers: boolean;
  canEditFamilies: boolean;
  canEditMinistries: boolean;
  canEditEvents: boolean;
  canTakeAttendance: boolean;
  canUnlockAttendance: boolean;
  canImportExcel: boolean;
  canExportExcel: boolean;
  canManageStaff: boolean;
  canViewPastoralNotes: boolean;
}

const ROLE_CAPABILITIES: Record<StaffRole, RoleCapabilities> = {
  pastor: {
    role: 'pastor',
    label: 'Pastor / Administrador',
    description:
      'Acceso completo a miembros, notas pastorales, familias, ministerios, eventos, asistencia, importación Excel y gestión de usuarios e invitaciones.',
    canViewRegistry: true,
    canEditMembers: true,
    canDeleteMembers: true,
    canEditFamilies: true,
    canEditMinistries: true,
    canEditEvents: true,
    canTakeAttendance: true,
    canUnlockAttendance: true,
    canImportExcel: true,
    canExportExcel: true,
    canManageStaff: true,
    canViewPastoralNotes: true,
  },
  secretaria: {
    role: 'secretaria',
    label: 'Secretaría General',
    description:
      'Alta, edición y archivo de miembros, familias, ministerios, eventos, asistencia e importación/exportación de Excel.',
    canViewRegistry: true,
    canEditMembers: true,
    canDeleteMembers: true,
    canEditFamilies: true,
    canEditMinistries: true,
    canEditEvents: true,
    canTakeAttendance: true,
    canUnlockAttendance: true,
    canImportExcel: true,
    canExportExcel: true,
    canManageStaff: false,
    canViewPastoralNotes: false,
  },
  lider: {
    role: 'lider',
    label: 'Líder de Ministerio',
    description:
      'Consulta del directorio y toma de lista de asistencia. No puede modificar fichas de miembros ni eliminar registros.',
    canViewRegistry: true,
    canEditMembers: false,
    canDeleteMembers: false,
    canEditFamilies: false,
    canEditMinistries: false,
    canEditEvents: false,
    canTakeAttendance: true,
    canUnlockAttendance: false,
    canImportExcel: false,
    canExportExcel: true,
    canManageStaff: false,
    canViewPastoralNotes: false,
  },
  consulta: {
    role: 'consulta',
    label: 'Consulta (Solo lectura)',
    description:
      'Visualización de reportes, directorio y agenda de eventos sin permisos de creación, edición ni eliminación.',
    canViewRegistry: true,
    canEditMembers: false,
    canDeleteMembers: false,
    canEditFamilies: false,
    canEditMinistries: false,
    canEditEvents: false,
    canTakeAttendance: false,
    canUnlockAttendance: false,
    canImportExcel: false,
    canExportExcel: true,
    canManageStaff: false,
    canViewPastoralNotes: false,
  },
};

export function getRoleCapabilities(role: StaffRole): RoleCapabilities {
  return ROLE_CAPABILITIES[role] ?? ROLE_CAPABILITIES.consulta;
}

export const ALL_ROLE_OPTIONS: RoleCapabilities[] = [
  ROLE_CAPABILITIES.pastor,
  ROLE_CAPABILITIES.secretaria,
  ROLE_CAPABILITIES.lider,
  ROLE_CAPABILITIES.consulta,
];

export const CHURCH_ID = 'ibm_casa_de_dios';

/**
 * Normalizes an email address to use as the Firestore document ID in /invites/{inviteEmail}.
 * Firestore rules match it directly against request.auth.token.email.lower().
 */
export function makeInviteIdFromEmail(email: string): string {
  return email.trim().toLowerCase().slice(0, 180);
}

export function normalizeStaffEmail(email: string): string {
  return email.trim().toLowerCase();
}
