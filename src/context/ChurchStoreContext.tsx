import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
  toFriendlyFirestoreMessage,
} from '../lib/firebase';
import {
  SEED_ATTENDANCES,
  SEED_ATTENDANCE_SESSIONS,
  SEED_EVENTS,
  SEED_FAMILIES,
  SEED_MEMBERS,
  SEED_MINISTRIES,
  SEED_STAFF,
} from '../data/seedData';
import type {
  AttendanceRecord,
  AttendanceSession,
  ChurchEvent,
  CustomSheet,
  CustomSheetRow,
  Family,
  Member,
  Ministry,
  StaffInvite,
  StaffProfile,
  StaffRole,
} from '../types/church';
import { clipString, generateSafeId, sanitizeMemberPayload } from '../utils/validation';
import {
  makeAttendanceSessionId,
  reconcileAttendanceSessionDraft,
  summarizeAttendanceDraft,
  type DraftVisitor,
} from '../utils/attendanceSessions';
import {
  getRoleCapabilities,
  makeInviteIdFromEmail,
  normalizeStaffEmail,
  type RoleCapabilities,
} from '../utils/permissions';

const BOOTSTRAPPED_ADMIN_EMAIL = 'ronalkra@gmail.com';
const BATCH_CHUNK_SIZE = 400;

const LOCAL_KEYS = {
  families: 'ekklesia_local_families_v4_2026',
  ministries: 'ekklesia_local_ministries_v4_2026',
  members: 'ekklesia_local_members_v4_2026',
  events: 'ekklesia_local_events_v4_2026',
  attendances: 'ekklesia_local_attendances_v2',
  attendanceSessions: 'ekklesia_local_attendance_sessions_v2',
  customSheets: 'ekklesia_local_custom_sheets_v4_2026',
  invites: 'ekklesia_local_invites_v4_2026',
  staff: 'ekklesia_local_staff_v4_2026',
} as const;

// Tracks one-time recovery/completion of BASE_DE_DATOS_2026 into an empty or partially seeded cloud DB so intentional deletes never re-seed
const CLOUD_RECOVERY_FLAG_KEY = 'ekklesia_base2026_cloud_complete_v2';
const FK_SAFE_MEMBER_BATCH_SIZE = 5; // Max 5 * 2 FK exists() calls = 10 <= 20 Firestore batch limit
const FK_SAFE_ATTENDANCE_BATCH_SIZE = 8; // Max 8 member + 1 event exists() calls <= 20 Firestore batch limit

const LEGACY_DEMO_KEYS = [
  'ekklesia_local_families_v3',
  'ekklesia_local_ministries_v3',
  'ekklesia_local_members_v3',
  'ekklesia_local_events_v3',
  'ekklesia_local_custom_sheets_v3',
  'ekklesia_local_invites_v3',
  'ekklesia_local_staff_v3',
] as const;

function purgeLegacyDemoStorage(): void {
  try {
    if (typeof window === 'undefined') return;
    for (const key of LEGACY_DEMO_KEYS) {
      window.localStorage.removeItem(key);
    }
    const rawAtt = window.localStorage.getItem(LOCAL_KEYS.attendances);
    if (rawAtt) {
      const parsed = JSON.parse(rawAtt) as AttendanceRecord[];
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (a) =>
            !String(a.miembroId || '').startsWith('mem_demo_') &&
            a.eventoId !== 'evt_bautismos_demo' &&
            a.ownerUid !== 'demo_church_owner'
        );
        if (cleaned.length !== parsed.length) {
          window.localStorage.setItem(LOCAL_KEYS.attendances, JSON.stringify(cleaned));
        }
      }
    }
    const rawSess = window.localStorage.getItem(LOCAL_KEYS.attendanceSessions);
    if (rawSess) {
      const parsed = JSON.parse(rawSess) as AttendanceSession[];
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(
          (s) =>
            s.eventoId !== 'evt_bautismos_demo' &&
            s.ownerUid !== 'demo_church_owner'
        );
        if (cleaned.length !== parsed.length) {
          window.localStorage.setItem(LOCAL_KEYS.attendanceSessions, JSON.stringify(cleaned));
        }
      }
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

export type AccessStatus = 'local' | 'checking' | 'approved' | 'pending' | 'suspended';

function loadLocalArray<T>(key: string, fallback: T[]): T[] {
  try {
    if (typeof window === 'undefined') return fallback;
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function saveLocalArray(key: string, value: unknown): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors in restricted browser environments
  }
}

function chunkArray<T>(items: T[], size = BATCH_CHUNK_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function tsToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return typeof val === 'string' ? val : new Date().toISOString();
}

interface BatchWriteOp {
  kind: 'set' | 'update' | 'delete';
  ref: ReturnType<typeof doc>;
  data?: Record<string, unknown>;
}

async function commitBatchOps(ops: BatchWriteOp[], chunkSize = BATCH_CHUNK_SIZE): Promise<void> {
  for (const chunk of chunkArray(ops, chunkSize)) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      if (op.kind === 'set' && op.data) {
        batch.set(op.ref, op.data);
      } else if (op.kind === 'update' && op.data) {
        batch.update(op.ref, op.data);
      } else if (op.kind === 'delete') {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

interface ChurchStoreContextValue {
  user: User | null;
  authReady: boolean;
  isCloudMode: boolean;
  accessStatus: AccessStatus;
  syncingCloud: boolean;
  activeRole: StaffRole;
  capabilities: RoleCapabilities;
  setPreviewRole: (role: StaffRole) => void;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;

  families: Family[];
  ministries: Ministry[];
  members: Member[];
  events: ChurchEvent[];
  attendances: AttendanceRecord[];
  attendanceSessions: AttendanceSession[];
  customSheets: CustomSheet[];
  staffList: StaffProfile[];
  invitesList: StaffInvite[];

  saveFamily: (data: Omit<Family, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<Family>;
  deleteFamily: (id: string) => Promise<void>;

  saveMinistry: (data: Omit<Ministry, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<Ministry>;
  deleteMinistry: (id: string) => Promise<void>;

  saveMember: (data: Omit<Member, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<Member>;
  archiveMember: (id: string) => Promise<void>;
  deleteMember: (id: string) => Promise<void>;

  saveEvent: (data: Omit<ChurchEvent, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<ChurchEvent>;
  deleteEvent: (id: string) => Promise<void>;

  saveAttendance: (data: Omit<AttendanceRecord, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => Promise<AttendanceRecord>;
  toggleMemberAttendance: (eventoId: string, member: Member, fecha: string) => Promise<void>;
  deleteAttendance: (id: string) => Promise<void>;
  commitAttendanceSession: (input: {
    eventoId: string;
    tituloServicio: string;
    fecha: string;
    presentMembers: Member[];
    visitors: DraftVisitor[];
    observaciones: string;
    isCorrection: boolean;
  }) => Promise<AttendanceSession>;

  importEntitiesBatch: (payload: {
    families: Family[];
    ministries: Ministry[];
    members: Member[];
    events: ChurchEvent[];
    attendances: AttendanceRecord[];
    customSheets: CustomSheet[];
  }) => Promise<number>;
  loadCustomSheetRows: (sheetId: string) => Promise<CustomSheetRow[]>;
  deleteCustomSheet: (sheetId: string) => Promise<void>;

  inviteStaffMember: (input: { email: string; displayName: string; role: StaffRole }) => Promise<void>;
  revokeStaffInvite: (inviteId: string) => Promise<void>;
  updateStaffMember: (uid: string, patch: { role?: StaffRole; active?: boolean }) => Promise<void>;
  removeStaffMember: (uid: string) => Promise<void>;

  feedbackBanner: { type: 'success' | 'error'; message: string } | null;
  clearFeedback: () => void;
}

const ChurchStoreContext = createContext<ChurchStoreContextValue | null>(null);

export function ChurchStoreProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('local');
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [previewRole, setPreviewRole] = useState<StaffRole>('pastor');
  const [cloudRole, setCloudRole] = useState<StaffRole>('consulta');
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const [families, setFamilies] = useState<Family[]>(() => loadLocalArray(LOCAL_KEYS.families, SEED_FAMILIES));
  const [ministries, setMinistries] = useState<Ministry[]>(() => loadLocalArray(LOCAL_KEYS.ministries, SEED_MINISTRIES));
  const [members, setMembers] = useState<Member[]>(() => loadLocalArray(LOCAL_KEYS.members, SEED_MEMBERS));
  const [events, setEvents] = useState<ChurchEvent[]>(() => loadLocalArray(LOCAL_KEYS.events, SEED_EVENTS));
  const [attendances, setAttendances] = useState<AttendanceRecord[]>(() =>
    loadLocalArray(LOCAL_KEYS.attendances, SEED_ATTENDANCES)
  );
  const [attendanceSessions, setAttendanceSessions] = useState<AttendanceSession[]>(() =>
    loadLocalArray(LOCAL_KEYS.attendanceSessions, SEED_ATTENDANCE_SESSIONS)
  );
  const [customSheets, setCustomSheets] = useState<CustomSheet[]>(() =>
    loadLocalArray(LOCAL_KEYS.customSheets, [])
  );
  const [staffList, setStaffList] = useState<StaffProfile[]>(() => loadLocalArray(LOCAL_KEYS.staff, SEED_STAFF));
  const [invitesList, setInvitesList] = useState<StaffInvite[]>(() => loadLocalArray(LOCAL_KEYS.invites, []));

  const isCloudMode = Boolean(user && user.emailVerified && accessStatus === 'approved');
  const activeRole: StaffRole = isCloudMode ? cloudRole : previewRole;
  const capabilities = useMemo(() => getRoleCapabilities(activeRole), [activeRole]);
  const currentOwnerUid = user?.uid ?? 'ibm_casa_de_dios_local';

  useEffect(() => {
    purgeLegacyDemoStorage();
  }, []);

  const notify = useCallback((type: 'success' | 'error', message: string) => {
    setFeedbackBanner({ type, message });
  }, []);

  const clearFeedback = useCallback(() => setFeedbackBanner(null), []);

  useEffect(() => {
    if (!feedbackBanner || feedbackBanner.type !== 'success') return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 5000);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const restoreLocalState = useCallback(() => {
    setFamilies(loadLocalArray(LOCAL_KEYS.families, SEED_FAMILIES));
    setMinistries(loadLocalArray(LOCAL_KEYS.ministries, SEED_MINISTRIES));
    setMembers(loadLocalArray(LOCAL_KEYS.members, SEED_MEMBERS));
    setEvents(loadLocalArray(LOCAL_KEYS.events, SEED_EVENTS));
    setAttendances(loadLocalArray(LOCAL_KEYS.attendances, SEED_ATTENDANCES));
    setAttendanceSessions(loadLocalArray(LOCAL_KEYS.attendanceSessions, SEED_ATTENDANCE_SESSIONS));
    setCustomSheets(loadLocalArray(LOCAL_KEYS.customSheets, []));
    setStaffList(loadLocalArray(LOCAL_KEYS.staff, SEED_STAFF));
    setInvitesList(loadLocalArray(LOCAL_KEYS.invites, []));
  }, []);

  // Auth + invite-only staff onboarding
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        setAccessStatus('local');
        restoreLocalState();
        return;
      }

      if (!nextUser.emailVerified) {
        setAccessStatus('pending');
        notify('error', 'Tu cuenta de Google debe tener el correo verificado para acceder.');
        return;
      }

      setAccessStatus('checking');
      const normalizedEmail = normalizeStaffEmail(nextUser.email || '');
      const isBootAdmin = normalizedEmail === BOOTSTRAPPED_ADMIN_EMAIL;
      const staffRef = doc(db, 'staff', nextUser.uid);

      try {
        const snap = await getDoc(staffRef);
        if (snap.exists()) {
          const data = snap.data() as StaffProfile;
          if (!isBootAdmin && !data.active) {
            setCloudRole(data.role);
            setAccessStatus('suspended');
            return;
          }
          setCloudRole(isBootAdmin ? 'pastor' : data.role);
          setAccessStatus('approved');
          return;
        }

        if (isBootAdmin) {
          await setDoc(staffRef, {
            uid: nextUser.uid,
            displayName: (nextUser.displayName || normalizedEmail || 'Pastor Principal').slice(0, 120),
            email: normalizedEmail.slice(0, 180),
            role: 'pastor',
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setCloudRole('pastor');
          setAccessStatus('approved');
          return;
        }

        // Check if this Google email has an active invitation created by Pastor/Admin
        const inviteId = makeInviteIdFromEmail(normalizedEmail);
        const inviteRef = doc(db, 'invites', inviteId);
        const inviteSnap = await getDoc(inviteRef);
        if (inviteSnap.exists()) {
          const inviteData = inviteSnap.data() as Omit<StaffInvite, 'id'>;
          await setDoc(staffRef, {
            uid: nextUser.uid,
            displayName: (inviteData.displayName || nextUser.displayName || normalizedEmail).slice(0, 120),
            email: normalizedEmail.slice(0, 180),
            role: inviteData.role,
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          // Clean up consumed invite
          try {
            await deleteDoc(inviteRef);
          } catch {
            // Non-blocking cleanup
          }
          setCloudRole(inviteData.role);
          setAccessStatus('approved');
          notify('success', `Bienvenido. Acceso habilitado con rol: ${getRoleCapabilities(inviteData.role).label}.`);
        } else {
          setAccessStatus('pending');
        }
      } catch (err) {
        console.error('Staff verification notice:', err);
        setAccessStatus('pending');
        notify('error', toFriendlyFirestoreMessage(err, 'No se pudo verificar tu acceso a la congregación.'));
      }
    });
    return () => unsubscribe();
  }, [notify, restoreLocalState]);

  // Shared-church real-time listeners (only when approved!)
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || accessStatus !== 'approved') return;

    setSyncingCloud(true);
    const uid = user.uid;
    const unsubs: Unsubscribe[] = [];

    const handleListenerError = (op: OperationType, path: string) => (err: unknown) => {
      console.error(`Firestore listener error on ${path}:`, err);
      setSyncingCloud(false);
      notify('error', toFriendlyFirestoreMessage(err, `Error sincronizando ${path}.`));
    };

    unsubs.push(
      onSnapshot(
        collection(db, 'families'),
        (snap) => {
          setFamilies(
            snap.docs.map((d) => ({
              ...(d.data() as Omit<Family, 'id'>),
              id: d.id,
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }))
          );
          setSyncingCloud(false);
        },
        handleListenerError(OperationType.LIST, 'families')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'ministries'),
        (snap) => {
          setMinistries(
            snap.docs.map((d) => ({
              ...(d.data() as Omit<Ministry, 'id'>),
              id: d.id,
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }))
          );
        },
        handleListenerError(OperationType.LIST, 'ministries')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'members'),
        (snap) => {
          setMembers(
            snap.docs.map((d) => {
              const raw = d.data() as Partial<Omit<Member, 'id'>>;
              return {
                ownerUid: raw.ownerUid ?? uid,
                codigoMiembro: raw.codigoMiembro ?? '',
                nombres: raw.nombres ?? '',
                apellidos: raw.apellidos ?? '',
                tipoDocumento: raw.tipoDocumento ?? 'CC',
                documentoIdentidad: raw.documentoIdentidad ?? '',
                fechaNacimiento: raw.fechaNacimiento ?? '',
                genero: raw.genero ?? 'No especificado',
                estadoCivil: raw.estadoCivil ?? 'No especificado',
                telefono: raw.telefono ?? '',
                email: raw.email ?? '',
                direccion: raw.direccion ?? '',
                barrio: raw.barrio ?? '',
                profesionOcupacion: raw.profesionOcupacion ?? '',
                procedenciaTipo: raw.procedenciaTipo ?? 'No especificado',
                iglesiaProcedencia: raw.iglesiaProcedencia ?? '',
                lugarProcedencia: raw.lugarProcedencia ?? '',
                discipuladoEstado: raw.discipuladoEstado ?? 'NO',
                cargo: raw.cargo ?? '',
                familiaId: raw.familiaId ?? '',
                rolFamiliar: raw.rolFamiliar ?? '',
                estadoMembresia: raw.estadoMembresia ?? 'Activo',
                bautizado: Boolean(raw.bautizado),
                fechaBautismo: raw.fechaBautismo ?? '',
                fechaIngreso: raw.fechaIngreso ?? '',
                ministerioId: raw.ministerioId ?? '',
                notasPastorales: raw.notasPastorales ?? '',
                autorizacionDatos: Boolean(raw.autorizacionDatos),
                fechaAutorizacionDatos: raw.fechaAutorizacionDatos ?? '',
                autorizacionAcudienteNombre: raw.autorizacionAcudienteNombre ?? '',
                autorizacionAcudienteDocumento: raw.autorizacionAcudienteDocumento ?? '',
                id: d.id,
                createdAt: tsToIso(d.data().createdAt),
                updatedAt: tsToIso(d.data().updatedAt),
              };
            })
          );
        },
        handleListenerError(OperationType.LIST, 'members')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'events'),
        (snap) => {
          setEvents(
            snap.docs.map((d) => ({
              ...(d.data() as Omit<ChurchEvent, 'id'>),
              id: d.id,
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }))
          );
        },
        handleListenerError(OperationType.LIST, 'events')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'attendances'),
        (snap) => {
          setAttendances(
            snap.docs.map((d) => ({
              ...(d.data() as Omit<AttendanceRecord, 'id'>),
              id: d.id,
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }))
          );
        },
        handleListenerError(OperationType.LIST, 'attendances')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'attendanceSessions'),
        (snap) => {
          setAttendanceSessions(
            snap.docs.map((d) => ({
              ...(d.data() as Omit<AttendanceSession, 'id'>),
              id: d.id,
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }))
          );
        },
        handleListenerError(OperationType.LIST, 'attendanceSessions')
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'customSheets'),
        (snap) => {
          setCustomSheets((prev) => {
            const existingRowsById = new Map(prev.map((s) => [s.id, s.rows]));
            return snap.docs.map((d) => ({
              id: d.id,
              ownerUid: String(d.data().ownerUid || uid),
              nombreHoja: String(d.data().nombreHoja || d.id),
              archivoOrigen: String(d.data().archivoOrigen || ''),
              columnas: Array.isArray(d.data().columnas) ? (d.data().columnas as string[]) : [],
              totalFilas: Number(d.data().totalFilas || 0),
              rows: existingRowsById.get(d.id) ?? [],
              createdAt: tsToIso(d.data().createdAt),
              updatedAt: tsToIso(d.data().updatedAt),
            }));
          });
        },
        handleListenerError(OperationType.LIST, 'customSheets')
      )
    );

    // Only pastor/admin can list full staff & pending invites
    if (cloudRole === 'pastor') {
      unsubs.push(
        onSnapshot(
          collection(db, 'staff'),
          (snap) => {
            setStaffList(
              snap.docs.map((d) => ({
                ...(d.data() as StaffProfile),
                uid: d.id,
                createdAt: tsToIso(d.data().createdAt),
                updatedAt: tsToIso(d.data().updatedAt),
              }))
            );
          },
          handleListenerError(OperationType.LIST, 'staff')
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'invites'),
          (snap) => {
            setInvitesList(
              snap.docs.map((d) => ({
                ...(d.data() as Omit<StaffInvite, 'id'>),
                id: d.id,
                createdAt: tsToIso(d.data().createdAt),
                updatedAt: tsToIso(d.data().updatedAt),
              }))
            );
          },
          handleListenerError(OperationType.LIST, 'invites')
        )
      );
    } else {
      setStaffList([
        {
          uid: user.uid,
          displayName: user.displayName || user.email || 'Usuario',
          email: user.email || '',
          role: cloudRole,
          active: true,
        },
      ]);
      setInvitesList([]);
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [accessStatus, authReady, cloudRole, notify, user]);

  const signInWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (error) {
      notify(
        'error',
        error instanceof Error ? `No se pudo iniciar sesión: ${error.message}` : 'Error al iniciar sesión.'
      );
    }
  }, [notify]);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
    setAccessStatus('local');
    restoreLocalState();
    notify('success', 'Sesión cerrada. Regresaste al espacio local con la Base de Datos 2026.');
  }, [notify, restoreLocalState]);

  const assertPermission = useCallback(
    (allowed: boolean, message: string): boolean => {
      if (!allowed) {
        notify('error', message);
        return false;
      }
      return true;
    },
    [notify]
  );

  const saveFamily = useCallback(
    async (data: Omit<Family, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
      if (!assertPermission(capabilities.canEditFamilies, 'Tu rol actual no tiene permiso para editar familias.')) {
        throw new Error('Permiso denegado');
      }
      const id = existingId || generateSafeId('fam');
      const record: Family = { ...data, id, ownerUid: currentOwnerUid };

      if (!isCloudMode) {
        setFamilies((prev) => {
          const next = existingId ? prev.map((f) => (f.id === id ? record : f)) : [record, ...prev];
          saveLocalArray(LOCAL_KEYS.families, next);
          return next;
        });
        notify('success', existingId ? 'Familia actualizada.' : 'Familia registrada correctamente.');
        return record;
      }

      const ref = doc(db, 'families', id);
      try {
        if (existingId) {
          await updateDoc(ref, {
            apellidoFamilia: data.apellidoFamilia,
            direccion: data.direccion,
            ciudad: data.ciudad,
            telefonoHogar: data.telefonoHogar,
            jefeHogarNombre: data.jefeHogarNombre,
            notas: data.notas,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...data,
            ownerUid: currentOwnerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        notify('success', existingId ? 'Familia actualizada en la nube.' : 'Familia registrada en tiempo real.');
        return record;
      } catch (err) {
        const msg = toFriendlyFirestoreMessage(err);
        notify('error', msg);
        handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `families/${id}`);
      }
    },
    [assertPermission, capabilities.canEditFamilies, currentOwnerUid, isCloudMode, notify]
  );

  const deleteFamily = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canEditFamilies, 'Tu rol actual no tiene permiso para eliminar familias.')) return;
      if (!isCloudMode) {
        setFamilies((prev) => {
          const next = prev.filter((f) => f.id !== id);
          saveLocalArray(LOCAL_KEYS.families, next);
          return next;
        });
        setMembers((prev) => {
          const next = prev.map((m) => (m.familiaId === id ? { ...m, familiaId: '' } : m));
          saveLocalArray(LOCAL_KEYS.members, next);
          return next;
        });
        notify('success', 'Familia eliminada.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'families', id));
        notify('success', 'Familia eliminada de la base de datos.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `families/${id}`);
      }
    },
    [assertPermission, capabilities.canEditFamilies, isCloudMode, notify]
  );

  const saveMinistry = useCallback(
    async (data: Omit<Ministry, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
      if (!assertPermission(capabilities.canEditMinistries, 'Tu rol actual no tiene permiso para editar ministerios.')) {
        throw new Error('Permiso denegado');
      }
      const id = existingId || generateSafeId('min');
      const record: Ministry = { ...data, id, ownerUid: currentOwnerUid };

      if (!isCloudMode) {
        setMinistries((prev) => {
          const next = existingId ? prev.map((m) => (m.id === id ? record : m)) : [record, ...prev];
          saveLocalArray(LOCAL_KEYS.ministries, next);
          return next;
        });
        notify('success', existingId ? 'Ministerio actualizado.' : 'Ministerio creado.');
        return record;
      }

      const ref = doc(db, 'ministries', id);
      try {
        if (existingId) {
          await updateDoc(ref, {
            nombre: data.nombre,
            categoria: data.categoria,
            descripcion: data.descripcion,
            liderNombre: data.liderNombre,
            diaReunion: data.diaReunion,
            horario: data.horario,
            ubicacion: data.ubicacion,
            activo: data.activo,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...data,
            ownerUid: currentOwnerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        notify('success', existingId ? 'Ministerio actualizado.' : 'Ministerio registrado.');
        return record;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `ministries/${id}`);
      }
    },
    [assertPermission, capabilities.canEditMinistries, currentOwnerUid, isCloudMode, notify]
  );

  const deleteMinistry = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canEditMinistries, 'Tu rol actual no tiene permiso para eliminar ministerios.')) return;
      if (!isCloudMode) {
        setMinistries((prev) => {
          const next = prev.filter((m) => m.id !== id);
          saveLocalArray(LOCAL_KEYS.ministries, next);
          return next;
        });
        setMembers((prev) => {
          const next = prev.map((m) => (m.ministerioId === id ? { ...m, ministerioId: '' } : m));
          saveLocalArray(LOCAL_KEYS.members, next);
          return next;
        });
        notify('success', 'Ministerio eliminado.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'ministries', id));
        notify('success', 'Ministerio eliminado.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `ministries/${id}`);
      }
    },
    [assertPermission, capabilities.canEditMinistries, isCloudMode, notify]
  );

  const saveMember = useCallback(
    async (data: Omit<Member, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
      if (!assertPermission(capabilities.canEditMembers, 'Tu rol actual no tiene permiso para editar miembros.')) {
        throw new Error('Permiso denegado');
      }
      const id = existingId || generateSafeId('mem');
      const sanitized = sanitizeMemberPayload({ ...data, ownerUid: currentOwnerUid });
      const record: Member = { ...sanitized, id };

      if (!isCloudMode) {
        setMembers((prev) => {
          const next = existingId ? prev.map((m) => (m.id === id ? record : m)) : [record, ...prev];
          saveLocalArray(LOCAL_KEYS.members, next);
          return next;
        });
        notify('success', existingId ? 'Ficha de miembro actualizada.' : 'Nuevo miembro registrado.');
        return record;
      }

      const ref = doc(db, 'members', id);
      try {
        if (existingId) {
          const { ownerUid: _ignoreOwner, ...updatable } = sanitized;
          await updateDoc(ref, {
            ...updatable,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...sanitized,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        notify('success', existingId ? 'Miembro actualizado en tiempo real.' : 'Miembro registrado en tiempo real.');
        return record;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `members/${id}`);
      }
    },
    [assertPermission, capabilities.canEditMembers, currentOwnerUid, isCloudMode, notify]
  );

  const archiveMember = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canEditMembers, 'Tu rol actual no tiene permiso para archivar miembros.')) return;
      const existing = members.find((m) => m.id === id);
      if (!existing) return;
      const { id: _id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = existing;
      await saveMember({ ...rest, estadoMembresia: 'Inactivo' }, id);
      notify('success', 'Miembro archivado como Inactivo (se conserva su historial).');
    },
    [assertPermission, capabilities.canEditMembers, members, notify, saveMember]
  );

  const deleteMember = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canDeleteMembers, 'Tu rol actual no tiene permiso para eliminar miembros.')) return;
      if (!isCloudMode) {
        setMembers((prev) => {
          const next = prev.filter((m) => m.id !== id);
          saveLocalArray(LOCAL_KEYS.members, next);
          return next;
        });
        notify('success', 'Miembro eliminado del registro.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'members', id));
        notify('success', 'Miembro eliminado del registro.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `members/${id}`);
      }
    },
    [assertPermission, capabilities.canDeleteMembers, isCloudMode, notify]
  );

  const saveEvent = useCallback(
    async (data: Omit<ChurchEvent, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
      if (!assertPermission(capabilities.canEditEvents, 'Tu rol actual no tiene permiso para editar eventos.')) {
        throw new Error('Permiso denegado');
      }
      const id = existingId || generateSafeId('evt');
      const record: ChurchEvent = { ...data, id, ownerUid: currentOwnerUid };

      if (!isCloudMode) {
        setEvents((prev) => {
          const next = existingId ? prev.map((e) => (e.id === id ? record : e)) : [record, ...prev];
          saveLocalArray(LOCAL_KEYS.events, next);
          return next;
        });
        notify('success', existingId ? 'Evento actualizado.' : 'Culto / evento programado.');
        return record;
      }

      const ref = doc(db, 'events', id);
      try {
        if (existingId) {
          await updateDoc(ref, {
            titulo: data.titulo,
            tipo: data.tipo,
            fecha: data.fecha,
            horaInicio: data.horaInicio,
            horaFin: data.horaFin,
            ubicacion: data.ubicacion,
            responsableNombre: data.responsableNombre,
            ministerioId: data.ministerioId,
            estado: data.estado,
            capacidadEsperada: data.capacidadEsperada,
            descripcion: data.descripcion,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...data,
            ownerUid: currentOwnerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        notify('success', existingId ? 'Evento actualizado.' : 'Evento creado en la nube.');
        return record;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `events/${id}`);
      }
    },
    [assertPermission, capabilities.canEditEvents, currentOwnerUid, isCloudMode, notify]
  );

  const deleteEvent = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canEditEvents, 'Tu rol actual no tiene permiso para eliminar eventos.')) return;
      if (!isCloudMode) {
        setEvents((prev) => {
          const next = prev.filter((e) => e.id !== id);
          saveLocalArray(LOCAL_KEYS.events, next);
          return next;
        });
        setAttendances((prev) => {
          const next = prev.filter((a) => a.eventoId !== id);
          saveLocalArray(LOCAL_KEYS.attendances, next);
          return next;
        });
        notify('success', 'Evento eliminado.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'events', id));
        notify('success', 'Evento eliminado.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `events/${id}`);
      }
    },
    [assertPermission, capabilities.canEditEvents, isCloudMode, notify]
  );

  const saveAttendance = useCallback(
    async (data: Omit<AttendanceRecord, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>, existingId?: string) => {
      const allowed = existingId ? capabilities.canUnlockAttendance : capabilities.canTakeAttendance;
      if (!assertPermission(allowed, 'Tu rol actual no tiene permiso para modificar esta asistencia.')) {
        throw new Error('Permiso denegado');
      }
      const id = existingId || generateSafeId('ast');
      const record: AttendanceRecord = { ...data, id, ownerUid: currentOwnerUid };

      if (!isCloudMode) {
        setAttendances((prev) => {
          const next = existingId ? prev.map((a) => (a.id === id ? record : a)) : [record, ...prev];
          saveLocalArray(LOCAL_KEYS.attendances, next);
          return next;
        });
        return record;
      }

      const ref = doc(db, 'attendances', id);
      try {
        if (existingId) {
          await updateDoc(ref, {
            miembroId: data.miembroId,
            nombreAsistente: data.nombreAsistente,
            fecha: data.fecha,
            tipoAsistente: data.tipoAsistente,
            presente: data.presente,
            observaciones: data.observaciones,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(ref, {
            ...data,
            ownerUid: currentOwnerUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        return record;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, `attendances/${id}`);
      }
    },
    [assertPermission, capabilities.canTakeAttendance, capabilities.canUnlockAttendance, currentOwnerUid, isCloudMode, notify]
  );

  const toggleMemberAttendance = useCallback(
    async (eventoId: string, member: Member, fecha: string) => {
      const existing = attendances.find(
        (a) => a.eventoId === eventoId && a.miembroId === member.id && a.fecha === fecha
      );
      if (existing) {
        await saveAttendance(
          {
            eventoId: existing.eventoId,
            miembroId: existing.miembroId,
            nombreAsistente: existing.nombreAsistente,
            fecha: existing.fecha,
            tipoAsistente: existing.tipoAsistente,
            presente: !existing.presente,
            observaciones: existing.observaciones,
          },
          existing.id
        );
      } else {
        await saveAttendance({
          eventoId,
          miembroId: member.id,
          nombreAsistente: `${member.nombres} ${member.apellidos}`,
          fecha,
          tipoAsistente: member.estadoMembresia === 'Visitante' ? 'Visitante' : 'Miembro',
          presente: true,
          observaciones: '',
        });
      }
    },
    [attendances, saveAttendance]
  );

  const deleteAttendance = useCallback(
    async (id: string) => {
      if (!assertPermission(capabilities.canUnlockAttendance, 'Solo Pastor o Secretaría pueden eliminar asistencias guardadas.')) return;
      if (!isCloudMode) {
        setAttendances((prev) => {
          const next = prev.filter((a) => a.id !== id);
          saveLocalArray(LOCAL_KEYS.attendances, next);
          return next;
        });
        notify('success', 'Registro de asistencia eliminado.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'attendances', id));
        notify('success', 'Registro de asistencia eliminado.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `attendances/${id}`);
      }
    },
    [assertPermission, capabilities.canUnlockAttendance, isCloudMode, notify]
  );

  const commitAttendanceSession = useCallback(
    async (input: {
      eventoId: string;
      tituloServicio: string;
      fecha: string;
      presentMembers: Member[];
      visitors: DraftVisitor[];
      observaciones: string;
      isCorrection: boolean;
    }): Promise<AttendanceSession> => {
      const allowed = input.isCorrection ? capabilities.canUnlockAttendance : capabilities.canTakeAttendance;
      if (!assertPermission(allowed, input.isCorrection
        ? 'Solo Pastor o Secretaría pueden corregir un acta ya guardada.'
        : 'Tu rol actual no tiene permiso para guardar asistencia.')) {
        throw new Error('Permiso denegado');
      }

      const sessionId = makeAttendanceSessionId(input.eventoId, input.fecha);
      const existingSession = attendanceSessions.find((s) => s.id === sessionId);
      const summary = summarizeAttendanceDraft(input.presentMembers, input.visitors);
      const { recordsToUpsert, recordIdsToDelete } = reconcileAttendanceSessionDraft({
        eventoId: input.eventoId,
        fecha: input.fecha,
        ownerUid: currentOwnerUid,
        existingRecords: attendances,
        presentMembers: input.presentMembers,
        visitors: input.visitors,
      });

      const guardadoPor = clipString(
        user?.displayName || user?.email || `${capabilities.label} (Modo local)`,
        140
      );
      const nowIso = new Date().toISOString();
      const edicionesCount = existingSession
        ? existingSession.edicionesCount + (input.isCorrection ? 1 : 0)
        : 0;

      const sessionDoc: AttendanceSession = {
        id: sessionId,
        ownerUid: existingSession?.ownerUid ?? currentOwnerUid,
        eventoId: input.eventoId,
        tituloServicio: clipString(input.tituloServicio, 160),
        fecha: input.fecha,
        estado: 'Guardada',
        totalPresentes: summary.totalPresentes,
        totalMiembros: summary.totalMiembros,
        totalVisitantes: summary.totalVisitantes,
        guardadoPor,
        observaciones: clipString(input.observaciones, 500),
        edicionesCount,
        createdAt: existingSession?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      if (!isCloudMode) {
        const deleteSet = new Set(recordIdsToDelete);
        const upsertIds = new Set(recordsToUpsert.map((r) => r.id));
        const nextAttendances = [
          ...recordsToUpsert,
          ...attendances.filter((a) => !deleteSet.has(a.id) && !upsertIds.has(a.id)),
        ];
        const nextSessions = existingSession
          ? attendanceSessions.map((s) => (s.id === sessionId ? sessionDoc : s))
          : [sessionDoc, ...attendanceSessions];

        setAttendances(nextAttendances);
        setAttendanceSessions(nextSessions);
        saveLocalArray(LOCAL_KEYS.attendances, nextAttendances);
        saveLocalArray(LOCAL_KEYS.attendanceSessions, nextSessions);

        notify(
          'success',
          input.isCorrection
            ? `Corrección guardada y resguardada para ${input.tituloServicio} (${summary.totalPresentes} presentes).`
            : `Asistencia de ${input.tituloServicio} guardada y resguardada (${summary.totalPresentes} presentes).`
        );
        return sessionDoc;
      }

      try {
        const existingRecordIds = new Set(attendances.map((a) => a.id));
        const ops: BatchWriteOp[] = [];

        for (const idToDelete of recordIdsToDelete) {
          ops.push({ kind: 'delete', ref: doc(db, 'attendances', idToDelete) });
        }

        for (const rec of recordsToUpsert) {
          const ref = doc(db, 'attendances', rec.id);
          if (existingRecordIds.has(rec.id)) {
            ops.push({
              kind: 'update',
              ref,
              data: {
                miembroId: rec.miembroId,
                nombreAsistente: rec.nombreAsistente,
                fecha: rec.fecha,
                tipoAsistente: rec.tipoAsistente,
                presente: rec.presente,
                observaciones: rec.observaciones,
                updatedAt: serverTimestamp(),
              },
            });
          } else {
            ops.push({
              kind: 'set',
              ref,
              data: {
                ownerUid: currentOwnerUid,
                eventoId: rec.eventoId,
                miembroId: rec.miembroId,
                nombreAsistente: rec.nombreAsistente,
                fecha: rec.fecha,
                tipoAsistente: rec.tipoAsistente,
                presente: rec.presente,
                observaciones: rec.observaciones,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            });
          }
        }

        const sessionRef = doc(db, 'attendanceSessions', sessionId);
        if (existingSession) {
          ops.push({
            kind: 'update',
            ref: sessionRef,
            data: {
              tituloServicio: sessionDoc.tituloServicio,
              estado: sessionDoc.estado,
              totalPresentes: sessionDoc.totalPresentes,
              totalMiembros: sessionDoc.totalMiembros,
              totalVisitantes: sessionDoc.totalVisitantes,
              guardadoPor: sessionDoc.guardadoPor,
              observaciones: sessionDoc.observaciones,
              edicionesCount: sessionDoc.edicionesCount,
              updatedAt: serverTimestamp(),
            },
          });
        } else {
          ops.push({
            kind: 'set',
            ref: sessionRef,
            data: {
              ownerUid: currentOwnerUid,
              eventoId: sessionDoc.eventoId,
              tituloServicio: sessionDoc.tituloServicio,
              fecha: sessionDoc.fecha,
              estado: sessionDoc.estado,
              totalPresentes: sessionDoc.totalPresentes,
              totalMiembros: sessionDoc.totalMiembros,
              totalVisitantes: sessionDoc.totalVisitantes,
              guardadoPor: sessionDoc.guardadoPor,
              observaciones: sessionDoc.observaciones,
              edicionesCount: sessionDoc.edicionesCount,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          });
        }

        await commitBatchOps(ops, FK_SAFE_ATTENDANCE_BATCH_SIZE);

        notify(
          'success',
          input.isCorrection
            ? `Corrección sincronizada y resguardada en la nube (${summary.totalPresentes} presentes).`
            : `Asistencia de ${input.tituloServicio} guardada y resguardada en la nube (${summary.totalPresentes} presentes).`
        );
        return sessionDoc;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err, 'No se pudo guardar el acta de asistencia.'));
        handleFirestoreError(
          err,
          existingSession ? OperationType.UPDATE : OperationType.CREATE,
          `attendanceSessions/${sessionId}`
        );
      }
    },
    [
      assertPermission,
      attendanceSessions,
      attendances,
      capabilities.canTakeAttendance,
      capabilities.canUnlockAttendance,
      capabilities.label,
      currentOwnerUid,
      isCloudMode,
      notify,
      user,
    ]
  );

  const importEntitiesBatch = useCallback(
    async (payload: {
      families: Family[];
      ministries: Ministry[];
      members: Member[];
      events: ChurchEvent[];
      attendances: AttendanceRecord[];
      customSheets: CustomSheet[];
    }) => {
      if (!assertPermission(capabilities.canImportExcel, 'Tu rol actual no tiene permiso para importar planillas.')) {
        throw new Error('Permiso denegado');
      }

      const totalImported =
        payload.families.length +
        payload.ministries.length +
        payload.members.length +
        payload.events.length +
        payload.attendances.length +
        payload.customSheets.reduce((sum, s) => sum + s.rows.length, 0);

      if (!isCloudMode) {
        if (payload.families.length) {
          setFamilies((prev) => {
            const next = [...payload.families, ...prev];
            saveLocalArray(LOCAL_KEYS.families, next);
            return next;
          });
        }
        if (payload.ministries.length) {
          setMinistries((prev) => {
            const next = [...payload.ministries, ...prev];
            saveLocalArray(LOCAL_KEYS.ministries, next);
            return next;
          });
        }
        if (payload.members.length) {
          setMembers((prev) => {
            const next = [...payload.members, ...prev];
            saveLocalArray(LOCAL_KEYS.members, next);
            return next;
          });
        }
        if (payload.events.length) {
          setEvents((prev) => {
            const next = [...payload.events, ...prev];
            saveLocalArray(LOCAL_KEYS.events, next);
            return next;
          });
        }
        if (payload.attendances.length) {
          setAttendances((prev) => {
            const next = [...payload.attendances, ...prev];
            saveLocalArray(LOCAL_KEYS.attendances, next);
            return next;
          });
        }
        if (payload.customSheets.length) {
          setCustomSheets((prev) => {
            const next = [...payload.customSheets, ...prev];
            saveLocalArray(LOCAL_KEYS.customSheets, next);
            return next;
          });
        }
        notify('success', `Importación completada: ${totalImported} registros incorporados y guardados en este dispositivo.`);
        return totalImported;
      }

      // Commit in dependency order using chunked writeBatches so relational exists() checks pass cleanly
      // Check existing IDs in Firestore so retrying or re-importing uses update (without createdAt/ownerUid) instead of failing allow-update rules
      try {
        const fetchExistingIds = async (colName: string, hasItems: boolean): Promise<Set<string>> => {
          if (!hasItems) return new Set<string>();
          const snap = await getDocs(collection(db, colName));
          return new Set(snap.docs.map((d) => d.id));
        };

        const [
          existingFamIds,
          existingMinIds,
          existingSheetIds,
          existingMemIds,
          existingEvtIds,
          existingAstIds,
        ] = await Promise.all([
          fetchExistingIds('families', payload.families.length > 0),
          fetchExistingIds('ministries', payload.ministries.length > 0),
          fetchExistingIds('customSheets', payload.customSheets.length > 0),
          fetchExistingIds('members', payload.members.length > 0),
          fetchExistingIds('events', payload.events.length > 0),
          fetchExistingIds('attendances', payload.attendances.length > 0),
        ]);

        const parentOps: BatchWriteOp[] = [];
        for (const fam of payload.families) {
          const { id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = fam;
          const ref = doc(db, 'families', id);
          if (existingFamIds.has(id)) {
            parentOps.push({
              kind: 'update',
              ref,
              data: { ...rest, updatedAt: serverTimestamp() },
            });
          } else {
            parentOps.push({
              kind: 'set',
              ref,
              data: { ...rest, ownerUid: currentOwnerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            });
          }
        }
        for (const min of payload.ministries) {
          const { id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = min;
          const ref = doc(db, 'ministries', id);
          if (existingMinIds.has(id)) {
            parentOps.push({
              kind: 'update',
              ref,
              data: { ...rest, updatedAt: serverTimestamp() },
            });
          } else {
            parentOps.push({
              kind: 'set',
              ref,
              data: { ...rest, ownerUid: currentOwnerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            });
          }
        }
        for (const sheet of payload.customSheets) {
          const ref = doc(db, 'customSheets', sheet.id);
          if (existingSheetIds.has(sheet.id)) {
            parentOps.push({
              kind: 'update',
              ref,
              data: {
                nombreHoja: sheet.nombreHoja,
                archivoOrigen: sheet.archivoOrigen,
                columnas: sheet.columnas,
                totalFilas: sheet.rows.length,
                updatedAt: serverTimestamp(),
              },
            });
          } else {
            parentOps.push({
              kind: 'set',
              ref,
              data: {
                ownerUid: currentOwnerUid,
                nombreHoja: sheet.nombreHoja,
                archivoOrigen: sheet.archivoOrigen,
                columnas: sheet.columnas,
                totalFilas: sheet.rows.length,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            });
          }
        }
        if (parentOps.length > 0) await commitBatchOps(parentOps, 100);

        const childOps: BatchWriteOp[] = [];
        for (const mem of payload.members) {
          const { id, createdAt: _c, updatedAt: _u, ...rest } = mem;
          const sanitized = sanitizeMemberPayload({ ...rest, ownerUid: currentOwnerUid });
          const ref = doc(db, 'members', id);
          if (existingMemIds.has(id)) {
            const { ownerUid: _ignoreOwner, ...updatable } = sanitized;
            childOps.push({
              kind: 'update',
              ref,
              data: {
                ...updatable,
                updatedAt: serverTimestamp(),
              },
            });
          } else {
            childOps.push({
              kind: 'set',
              ref,
              data: {
                ...sanitized,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              },
            });
          }
        }
        for (const evt of payload.events) {
          const { id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = evt;
          const ref = doc(db, 'events', id);
          if (existingEvtIds.has(id)) {
            childOps.push({
              kind: 'update',
              ref,
              data: { ...rest, updatedAt: serverTimestamp() },
            });
          } else {
            childOps.push({
              kind: 'set',
              ref,
              data: { ...rest, ownerUid: currentOwnerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            });
          }
        }
        if (childOps.length > 0) await commitBatchOps(childOps, FK_SAFE_MEMBER_BATCH_SIZE);

        const leafOps: BatchWriteOp[] = [];
        for (const ast of payload.attendances) {
          const { id, ownerUid: _o, eventoId, createdAt: _c, updatedAt: _u, ...rest } = ast;
          const ref = doc(db, 'attendances', id);
          if (existingAstIds.has(id)) {
            leafOps.push({
              kind: 'update',
              ref,
              data: { ...rest, updatedAt: serverTimestamp() },
            });
          } else {
            leafOps.push({
              kind: 'set',
              ref,
              data: { ...rest, eventoId, ownerUid: currentOwnerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            });
          }
        }
        // Upload ALL rows of each custom sheet in chunked batches (no 100-row cap!)
        for (const sheet of payload.customSheets) {
          const existingRowIds = existingSheetIds.has(sheet.id)
            ? new Set((await getDocs(collection(db, 'customSheets', sheet.id, 'rows'))).docs.map((d) => d.id))
            : new Set<string>();
          for (const row of sheet.rows) {
            const ref = doc(db, 'customSheets', sheet.id, 'rows', row.id);
            if (existingRowIds.has(row.id)) {
              leafOps.push({
                kind: 'update',
                ref,
                data: {
                  rowIndex: row.rowIndex,
                  values: row.values,
                  updatedAt: serverTimestamp(),
                },
              });
            } else {
              leafOps.push({
                kind: 'set',
                ref,
                data: {
                  ownerUid: currentOwnerUid,
                  sheetId: sheet.id,
                  rowIndex: row.rowIndex,
                  values: row.values,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                },
              });
            }
          }
        }
        if (leafOps.length > 0) await commitBatchOps(leafOps, FK_SAFE_ATTENDANCE_BATCH_SIZE);

        notify('success', `Importación en la nube completada: ${totalImported} registros sincronizados.`);
        return totalImported;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err, 'La importación en la nube falló antes de completarse.'));
        handleFirestoreError(err, OperationType.WRITE, 'excel_import_batch');
      }
    },
    [assertPermission, capabilities.canImportExcel, currentOwnerUid, isCloudMode, notify]
  );

  const loadCustomSheetRows = useCallback(
    async (sheetId: string): Promise<CustomSheetRow[]> => {
      if (!isCloudMode) {
        return customSheets.find((s) => s.id === sheetId)?.rows ?? [];
      }
      try {
        const rowsQuery = query(
          collection(db, 'customSheets', sheetId, 'rows'),
          orderBy('rowIndex', 'asc')
        );
        const snap = await getDocs(rowsQuery);
        const loaded: CustomSheetRow[] = snap.docs.map((d) => ({
          id: d.id,
          ownerUid: String(d.data().ownerUid || ''),
          sheetId: String(d.data().sheetId || sheetId),
          rowIndex: Number(d.data().rowIndex || 0),
          values: (d.data().values as Record<string, string>) || {},
          createdAt: tsToIso(d.data().createdAt),
          updatedAt: tsToIso(d.data().updatedAt),
        }));
        setCustomSheets((prev) =>
          prev.map((s) => (s.id === sheetId ? { ...s, rows: loaded } : s))
        );
        return loaded;
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err, 'No se pudieron cargar las filas de esta planilla.'));
        return [];
      }
    },
    [customSheets, isCloudMode, notify]
  );

  const deleteCustomSheet = useCallback(
    async (sheetId: string) => {
      if (!assertPermission(capabilities.canImportExcel, 'Tu rol actual no tiene permiso para eliminar planillas.')) return;
      if (!isCloudMode) {
        setCustomSheets((prev) => {
          const next = prev.filter((s) => s.id !== sheetId);
          saveLocalArray(LOCAL_KEYS.customSheets, next);
          return next;
        });
        notify('success', 'Planilla personalizada eliminada.');
        return;
      }
      try {
        const rowsSnap = await getDocs(collection(db, 'customSheets', sheetId, 'rows'));
        const ops: BatchWriteOp[] = rowsSnap.docs.map((d) => ({ kind: 'delete', ref: d.ref }));
        ops.push({ kind: 'delete', ref: doc(db, 'customSheets', sheetId) });
        await commitBatchOps(ops);
        notify('success', 'Planilla personalizada y sus filas eliminadas.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `customSheets/${sheetId}`);
      }
    },
    [assertPermission, capabilities.canImportExcel, isCloudMode, notify]
  );

  const inviteStaffMember = useCallback(
    async (input: { email: string; displayName: string; role: StaffRole }) => {
      if (!assertPermission(capabilities.canManageStaff, 'Solo el Pastor / Administrador puede invitar personal.')) return;
      const email = normalizeStaffEmail(input.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        notify('error', 'Ingresa un correo electrónico válido para enviar la invitación.');
        return;
      }
      const inviteId = makeInviteIdFromEmail(email);
      const displayName = clipString(input.displayName, 120);
      const invitedBy = clipString(user?.displayName || user?.email || 'Pastor', 140);

      if (!isCloudMode) {
        const invite: StaffInvite = {
          id: inviteId,
          email,
          displayName,
          role: input.role,
          invitedBy,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        setInvitesList((prev) => {
          const next = [invite, ...prev.filter((i) => i.id !== inviteId)];
          saveLocalArray(LOCAL_KEYS.invites, next);
          return next;
        });
        notify('success', `Invitación local creada para ${email} (${getRoleCapabilities(input.role).label}).`);
        return;
      }

      try {
        await setDoc(doc(db, 'invites', inviteId), {
          email,
          displayName,
          role: input.role,
          invitedBy,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        notify('success', `Invitación habilitada para ${email}. Cuando inicie sesión con Google entrará con su rol asignado.`);
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err, 'No se pudo crear la invitación.'));
        handleFirestoreError(err, OperationType.CREATE, `invites/${inviteId}`);
      }
    },
    [assertPermission, capabilities.canManageStaff, isCloudMode, notify, user]
  );

  const revokeStaffInvite = useCallback(
    async (inviteId: string) => {
      if (!assertPermission(capabilities.canManageStaff, 'Solo el Pastor / Administrador puede revocar invitaciones.')) return;
      if (!isCloudMode) {
        setInvitesList((prev) => {
          const next = prev.filter((i) => i.id !== inviteId);
          saveLocalArray(LOCAL_KEYS.invites, next);
          return next;
        });
        notify('success', 'Invitación revocada.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'invites', inviteId));
        notify('success', 'Invitación revocada.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `invites/${inviteId}`);
      }
    },
    [assertPermission, capabilities.canManageStaff, isCloudMode, notify]
  );

  const updateStaffMember = useCallback(
    async (uid: string, patch: { role?: StaffRole; active?: boolean }) => {
      if (!assertPermission(capabilities.canManageStaff, 'Solo el Pastor / Administrador puede cambiar roles.')) return;
      const target = staffList.find((s) => s.uid === uid);
      if (!target) return;
      if (target.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL && patch.active === false) {
        notify('error', 'No se puede suspender la cuenta administradora principal.');
        return;
      }

      const nextRole = patch.role ?? target.role;
      const nextActive = patch.active ?? target.active;

      if (!isCloudMode) {
        setStaffList((prev) => {
          const next = prev.map((s) => (s.uid === uid ? { ...s, role: nextRole, active: nextActive } : s));
          saveLocalArray(LOCAL_KEYS.staff, next);
          return next;
        });
        notify('success', 'Permisos del usuario actualizados.');
        return;
      }

      try {
        await updateDoc(doc(db, 'staff', uid), {
          role: nextRole,
          active: nextActive,
          updatedAt: serverTimestamp(),
        });
        notify('success', 'Permisos actualizados en la nube.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.UPDATE, `staff/${uid}`);
      }
    },
    [assertPermission, capabilities.canManageStaff, isCloudMode, notify, staffList]
  );

  const removeStaffMember = useCallback(
    async (uid: string) => {
      if (!assertPermission(capabilities.canManageStaff, 'Solo el Pastor / Administrador puede quitar acceso.')) return;
      const target = staffList.find((s) => s.uid === uid);
      if (target?.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL || uid === user?.uid) {
        notify('error', 'No puedes eliminar tu propio acceso ni el del administrador principal.');
        return;
      }
      if (!isCloudMode) {
        setStaffList((prev) => {
          const next = prev.filter((s) => s.uid !== uid);
          saveLocalArray(LOCAL_KEYS.staff, next);
          return next;
        });
        notify('success', 'Usuario eliminado del equipo.');
        return;
      }
      try {
        await deleteDoc(doc(db, 'staff', uid));
        notify('success', 'Acceso del usuario eliminado.');
      } catch (err) {
        notify('error', toFriendlyFirestoreMessage(err));
        handleFirestoreError(err, OperationType.DELETE, `staff/${uid}`);
      }
    },
    [assertPermission, capabilities.canManageStaff, isCloudMode, notify, staffList, user?.uid]
  );

  // Automatic one-time recovery of BASE_DE_DATOS_2026 into an empty cloud database (Pastor only, never overwrites existing docs)
  const autoRecoveryAttemptedRef = useRef(false);
  useEffect(() => {
    if (!isCloudMode || cloudRole !== 'pastor' || !user) return;
    if (autoRecoveryAttemptedRef.current) return;
    try {
      if (typeof window !== 'undefined' && window.localStorage.getItem(CLOUD_RECOVERY_FLAG_KEY) === 'true') {
        autoRecoveryAttemptedRef.current = true;
        return;
      }
    } catch {
      // Proceed even if storage is unavailable
    }
    autoRecoveryAttemptedRef.current = true;

    let isMounted = true;
    const recoverBase2026IfEmpty = async () => {
      try {
        const [famSnap, minSnap, memSnap] = await Promise.all([
          getDocs(collection(db, 'families')),
          getDocs(collection(db, 'ministries')),
          getDocs(collection(db, 'members')),
        ]);

        const existingMemIds = new Set(memSnap.docs.map((d) => d.id));
        const isPartialBase2026Seed =
          !memSnap.empty &&
          memSnap.size < SEED_MEMBERS.length &&
          memSnap.docs.every((d) => d.id.startsWith('mem_2026_'));

        // If cloud DB already has complete data or custom non-seed records, mark done and leave user data untouched
        if (!memSnap.empty && !isPartialBase2026Seed) {
          try {
            window.localStorage.setItem(CLOUD_RECOVERY_FLAG_KEY, 'true');
          } catch {
            // Ignore storage errors
          }
          return;
        }

        const existingFamIds = new Set(famSnap.docs.map((d) => d.id));
        const existingMinIds = new Set(minSnap.docs.map((d) => d.id));
        const ownerUid = user.uid;

        const parentOps: BatchWriteOp[] = [];
        for (const fam of SEED_FAMILIES) {
          if (existingFamIds.has(fam.id)) continue;
          const { id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = fam;
          parentOps.push({
            kind: 'set',
            ref: doc(db, 'families', id),
            data: { ...rest, ownerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
          });
        }
        for (const min of SEED_MINISTRIES) {
          if (existingMinIds.has(min.id)) continue;
          const { id, ownerUid: _o, createdAt: _c, updatedAt: _u, ...rest } = min;
          parentOps.push({
            kind: 'set',
            ref: doc(db, 'ministries', id),
            data: { ...rest, ownerUid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
          });
        }
        if (parentOps.length > 0) {
          await commitBatchOps(parentOps, 100);
        }

        const missingMembers = SEED_MEMBERS.filter((m) => !existingMemIds.has(m.id));
        if (missingMembers.length > 0) {
          const memberOps: BatchWriteOp[] = [];
          for (const mem of missingMembers) {
            const { id, createdAt: _c, updatedAt: _u, ...rest } = mem;
            const sanitized = sanitizeMemberPayload({ ...rest, ownerUid });
            memberOps.push({
              kind: 'set',
              ref: doc(db, 'members', id),
              data: { ...sanitized, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
            });
          }
          await commitBatchOps(memberOps, FK_SAFE_MEMBER_BATCH_SIZE);
        }

        try {
          window.localStorage.setItem(CLOUD_RECOVERY_FLAG_KEY, 'true');
        } catch {
          // Ignore storage errors
        }
        if (isMounted && (parentOps.length > 0 || missingMembers.length > 0)) {
          notify(
            'success',
            isPartialBase2026Seed
              ? `Base de Datos 2026 completada en la nube: se sincronizaron ${missingMembers.length} miembros faltantes (${SEED_MEMBERS.length} en total).`
              : 'Base de Datos 2026 recuperada y sincronizada en la nube (60 miembros, 13 familias y 8 ministerios).'
          );
        }
      } catch (err) {
        console.error('BASE_DE_DATOS_2026 auto-recovery error:', err);
        if (isMounted) {
          notify('error', toFriendlyFirestoreMessage(err, 'No se pudo recuperar automáticamente la Base 2026 en la nube.'));
        }
      }
    };

    void recoverBase2026IfEmpty();
    return () => {
      isMounted = false;
    };
  }, [cloudRole, isCloudMode, notify, user]);

  const value = useMemo<ChurchStoreContextValue>(
    () => ({
      user,
      authReady,
      isCloudMode,
      accessStatus,
      syncingCloud,
      activeRole,
      capabilities,
      setPreviewRole,
      signInWithGoogle,
      signOutUser,
      families,
      ministries,
      members,
      events,
      attendances,
      attendanceSessions,
      customSheets,
      staffList,
      invitesList,
      saveFamily,
      deleteFamily,
      saveMinistry,
      deleteMinistry,
      saveMember,
      archiveMember,
      deleteMember,
      saveEvent,
      deleteEvent,
      saveAttendance,
      toggleMemberAttendance,
      deleteAttendance,
      commitAttendanceSession,
      importEntitiesBatch,
      loadCustomSheetRows,
      deleteCustomSheet,
      inviteStaffMember,
      revokeStaffInvite,
      updateStaffMember,
      removeStaffMember,
      feedbackBanner,
      clearFeedback,
    }),
    [
      user,
      authReady,
      isCloudMode,
      accessStatus,
      syncingCloud,
      activeRole,
      capabilities,
      signInWithGoogle,
      signOutUser,
      families,
      ministries,
      members,
      events,
      attendances,
      attendanceSessions,
      customSheets,
      staffList,
      invitesList,
      saveFamily,
      deleteFamily,
      saveMinistry,
      deleteMinistry,
      saveMember,
      archiveMember,
      deleteMember,
      saveEvent,
      deleteEvent,
      saveAttendance,
      toggleMemberAttendance,
      deleteAttendance,
      commitAttendanceSession,
      importEntitiesBatch,
      loadCustomSheetRows,
      deleteCustomSheet,
      inviteStaffMember,
      revokeStaffInvite,
      updateStaffMember,
      removeStaffMember,
      feedbackBanner,
      clearFeedback,
    ]
  );

  return <ChurchStoreContext.Provider value={value}>{children}</ChurchStoreContext.Provider>;
}

export function useChurchStore(): ChurchStoreContextValue {
  const ctx = useContext(ChurchStoreContext);
  if (!ctx) {
    throw new Error('useChurchStore must be used inside ChurchStoreProvider');
  }
  return ctx;
}
