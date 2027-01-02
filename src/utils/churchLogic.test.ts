import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAgeFromDate,
  isMinorMember,
  sanitizeMemberPayload,
  validateAttendanceInput,
  validateEventInput,
  validateMemberInput,
} from './validation';
import {
  computeChurchMetrics,
  generatePostgresDDL,
  RELATIONAL_TABLES,
} from './relationalSchema';
import {
  analyzeCsvBuffer,
  analyzeWorkbookBuffer,
  countSheetDuplicates,
  exportDatabaseToExcelBuffer,
  generateChurchTemplateWorkbookBuffer,
  isDuplicateMember,
  mapExcelRowsToEntities,
} from './excelAnalyzer';
import {
  SEED_ATTENDANCES,
  SEED_EVENTS,
  SEED_FAMILIES,
  SEED_MEMBERS,
  SEED_MINISTRIES,
} from '../data/seedData';
import {
  computeMemberSegmentation,
  EMPTY_SEGMENT_FILTERS,
  filterMembersBySegments,
  isChildOrYouthMember,
} from './memberSegmentation';
import {
  FIXED_WEEKLY_SERVICES,
  getMostRecentWeekdayDate,
  getRecentServiceDates,
  isFixedWeeklyServiceId,
  resolveAttendanceEventTitle,
} from './weeklyServices';
import {
  computeSavedAttendanceStats,
  makeAttendanceSessionId,
  reconcileAttendanceSessionDraft,
  summarizeAttendanceDraft,
} from './attendanceSessions';
import { toLocalIsoDate } from './dateUtils';
import { decodeTextBuffer, detectCsvDelimiter, parseCsvToMatrix } from './csvParser';
import { getRoleCapabilities, makeInviteIdFromEmail } from './permissions';
import { buildAttendanceAnalyticsReport } from './attendanceAnalytics';

test('validateMemberInput catches empty required fields, invalid email, and minor consent guardian', () => {
  const errs = validateMemberInput({
    nombres: '',
    apellidos: '   ',
    codigoMiembro: '',
    email: 'correo-invalido',
  });
  assert.ok(errs.nombres);
  assert.ok(errs.apellidos);
  assert.ok(errs.codigoMiembro);
  assert.ok(errs.email);

  const minorErrs = validateMemberInput({
    nombres: 'Samuel',
    apellidos: 'Pérez',
    codigoMiembro: 'DEM-099',
    tipoDocumento: 'TI',
    fechaNacimiento: '2014-05-10',
    autorizacionDatos: true,
    autorizacionAcudienteNombre: '',
  });
  assert.ok(minorErrs.autorizacionAcudienteNombre);

  const minorOk = validateMemberInput({
    nombres: 'Samuel',
    apellidos: 'Pérez',
    codigoMiembro: 'DEM-099',
    tipoDocumento: 'TI',
    fechaNacimiento: '2014-05-10',
    autorizacionDatos: true,
    autorizacionAcudienteNombre: 'Elena Pérez',
    autorizacionAcudienteDocumento: '1000000999',
  });
  assert.deepEqual(minorOk, {});

  assert.equal(isMinorMember({ tipoDocumento: 'TI', fechaNacimiento: '' }), true);
  assert.equal(isMinorMember({ tipoDocumento: 'CC', fechaNacimiento: '1990-01-01' }), false);

  const ok = validateMemberInput({
    nombres: 'Laura',
    apellidos: 'Campos',
    codigoMiembro: 'DEM-098',
    email: 'laura@iglesia.org',
    bautizado: true,
    fechaNacimiento: '1990-01-01',
    fechaBautismo: '2015-06-12',
  });
  assert.deepEqual(ok, {});
});

test('dateUtils formats local calendar date without UTC rollover shift', () => {
  // 2026-11-29 22:30 local time (would be 2026-11-30 in UTC for Colombia UTC-5)
  const lateEvening = new Date(2026, 10, 29, 22, 30, 0);
  assert.equal(toLocalIsoDate(lateEvening), '2026-11-29');

  const earlyMorning = new Date(2026, 0, 5, 0, 5, 0);
  assert.equal(toLocalIsoDate(earlyMorning), '2026-01-05');
});

test('csvParser decodes UTF-8, detects delimiter, and handles quoted commas/newlines', () => {
  const sample = 'Nombres;Apellidos;Direccion\r\n"Ana; María";Gómez;"Calle 1, ""Apto 2"""\r\nJuan;Pérez;Centro';
  assert.equal(detectCsvDelimiter(sample), ';');
  const matrix = parseCsvToMatrix(sample);
  assert.equal(matrix.length, 3);
  assert.deepEqual(matrix[1], ['Ana; María', 'Gómez', 'Calle 1, "Apto 2"']);
  const bytes = new TextEncoder().encode(sample);
  assert.ok(decodeTextBuffer(bytes).includes('Gómez'));
});

test('getRoleCapabilities enforces least privilege across all 4 roles', () => {
  const pastor = getRoleCapabilities('pastor');
  assert.equal(pastor.canManageStaff, true);
  assert.equal(pastor.canViewPastoralNotes, true);
  assert.equal(pastor.canUnlockAttendance, true);

  const secretaria = getRoleCapabilities('secretaria');
  assert.equal(secretaria.canEditMembers, true);
  assert.equal(secretaria.canUnlockAttendance, true);
  assert.equal(secretaria.canManageStaff, false);
  assert.equal(secretaria.canViewPastoralNotes, false);

  const lider = getRoleCapabilities('lider');
  assert.equal(lider.canTakeAttendance, true);
  assert.equal(lider.canUnlockAttendance, false);
  assert.equal(lider.canEditMembers, false);
  assert.equal(lider.canImportExcel, false);

  const consulta = getRoleCapabilities('consulta');
  assert.equal(consulta.canTakeAttendance, false);
  assert.equal(consulta.canEditMembers, false);
  assert.equal(consulta.canExportExcel, true);

  assert.equal(makeInviteIdFromEmail('  Secretaria@Iglesia.ORG '), 'secretaria@iglesia.org');
});

test('calculateAgeFromDate computes clean ages and guards invalid Excel formulas', () => {
  const ref = new Date('2026-11-21T12:00:00Z');
  assert.equal(calculateAgeFromDate('1986-07-05', ref), 40);
  assert.equal(calculateAgeFromDate('2000-04-08', ref), 26);
  assert.equal(calculateAgeFromDate('2011-11-27', ref), 14);
  assert.equal(calculateAgeFromDate('', ref), null);
  assert.equal(calculateAgeFromDate('#VALUE!', ref), null);
  assert.equal(calculateAgeFromDate('1899-12-30', ref), null);
});

test('validateAttendanceInput requires valid event id, attendee name, and date', () => {
  const errs = validateAttendanceInput({
    eventoId: '',
    nombreAsistente: '   ',
    fecha: '',
  });
  assert.ok(errs.eventoId);
  assert.ok(errs.nombreAsistente);
  assert.ok(errs.fecha);

  const valid = validateAttendanceInput({
    eventoId: 'svc_escuela_dominical',
    nombreAsistente: 'Andrés Felipe Mendoza',
    fecha: '2026-11-22',
  });
  assert.deepEqual(valid, {});
});

test('validateEventInput validates title, date, and capacity', () => {
  const bad = validateEventInput({ titulo: '', fecha: '', capacidadEsperada: -10 });
  assert.ok(bad.titulo);
  assert.ok(bad.fecha);
  assert.ok(bad.capacidadEsperada);
});

test('computeChurchMetrics calculates relational KPIs accurately for BASE_DE_DATOS_2026 seed', () => {
  assert.equal(SEED_MEMBERS.length, 60);
  assert.equal(SEED_FAMILIES.length, 13);
  assert.equal(SEED_MINISTRIES.length, 8);
  assert.equal(SEED_ATTENDANCES.length, 0);

  const cleanMetrics = computeChurchMetrics({
    members: SEED_MEMBERS,
    families: SEED_FAMILIES,
    ministries: SEED_MINISTRIES,
    events: SEED_EVENTS,
    attendances: SEED_ATTENDANCES,
  });

  assert.equal(cleanMetrics.totalMembers, 60);
  assert.equal(cleanMetrics.totalFamilies, 13);
  assert.equal(cleanMetrics.activeMinistries, 8);
  assert.equal(cleanMetrics.discipledMembers, 47);
  assert.equal(cleanMetrics.transferredMembers, 30);
  assert.equal(cleanMetrics.membersInMinistries, 21);
  assert.equal(cleanMetrics.averageAttendance, 0);
  assert.equal(cleanMetrics.membersByMinistry.length, 8);

  const metricsWithSessions = computeChurchMetrics({
    members: SEED_MEMBERS,
    families: SEED_FAMILIES,
    ministries: SEED_MINISTRIES,
    events: SEED_EVENTS,
    attendances: [
      { id: 't1', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: SEED_MEMBERS[0].id, nombreAsistente: 'A', fecha: '2026-11-22', tipoAsistente: 'Miembro', presente: true, observaciones: '' },
      { id: 't2', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: SEED_MEMBERS[1].id, nombreAsistente: 'B', fecha: '2026-11-22', tipoAsistente: 'Miembro', presente: true, observaciones: '' },
      { id: 't3', ownerUid: 'u1', eventoId: 'svc_culto_oracion', miembroId: SEED_MEMBERS[0].id, nombreAsistente: 'A', fecha: '2026-11-26', tipoAsistente: 'Miembro', presente: true, observaciones: '' },
      { id: 't4', ownerUid: 'u1', eventoId: 'svc_culto_oracion', miembroId: '', nombreAsistente: 'Invitado', fecha: '2026-11-26', tipoAsistente: 'Primera Vez', presente: true, observaciones: '' },
    ],
  });
  assert.equal(metricsWithSessions.averageAttendance, 2);
});

test('generatePostgresDDL includes all 7 relational tables, consent columns, and excludes donaciones', () => {
  assert.equal(RELATIONAL_TABLES.length, 7);
  const ddl = generatePostgresDDL();
  for (const table of RELATIONAL_TABLES) {
    assert.ok(ddl.includes(`CREATE TABLE IF NOT EXISTS ${table.tableName}`));
  }
  assert.ok(!ddl.includes('CREATE TABLE IF NOT EXISTS donaciones'));
  assert.ok(ddl.includes('barrio VARCHAR(100)'));
  assert.ok(ddl.includes('tipo_documento VARCHAR(16)'));
  assert.ok(ddl.includes('discipulado_estado VARCHAR(16)'));
  assert.ok(ddl.includes('autorizacion_datos'));
  assert.ok(ddl.includes('REFERENCES familias(id)'));
  assert.ok(ddl.includes('REFERENCES eventos(id)'));
});

test('CSV analyzer handles synthetic spreadsheet and detects duplicate members on re-import', () => {
  const csv = [
    'NOMBRES;APELLIDOS;TIPO DOCUMENTO;NUMERO DOCUMENTO;FECHA DE NACIMIENTO;BARRIO;PROCEDENCIA;DISCIPULADO',
    `${SEED_MEMBERS[0].nombres};${SEED_MEMBERS[0].apellidos};CC;${SEED_MEMBERS[0].documentoIdentidad};${SEED_MEMBERS[0].fechaNacimiento};Nueva Holanda;Transferido;SI`,
    'Elena María;Vargas Luna;CC;1099999999;1992-04-12;Norte;Trnsferido;Proceso',
    'Pedro;Gómez;CC;;1990-01-01;Centro;Tranferido;SI',
  ].join('\n');

  const buf = new TextEncoder().encode(csv).buffer;
  const analysis = analyzeCsvBuffer(buf, 'prueba_miembros.csv');
  assert.equal(analysis.sheets.length, 1);

  const sheet = analysis.sheets[0];
  assert.equal(sheet.suggestedTarget, 'miembros');
  assert.equal(sheet.rowCount, 3);

  const dupCount = countSheetDuplicates({
    sheet,
    target: 'miembros',
    existingFamilies: SEED_FAMILIES,
    existingMinistries: SEED_MINISTRIES,
    existingMembers: SEED_MEMBERS,
    existingEvents: SEED_EVENTS,
    fileName: 'prueba_miembros.csv',
  });
  assert.equal(dupCount, 1);

  assert.equal(
    isDuplicateMember(
      {
        codigoMiembro: '',
        nombres: SEED_MEMBERS[0].nombres,
        apellidos: SEED_MEMBERS[0].apellidos,
        documentoIdentidad: SEED_MEMBERS[0].documentoIdentidad,
        fechaNacimiento: '',
      },
      SEED_MEMBERS
    ),
    true
  );

  const mapped = mapExcelRowsToEntities({
    sheet,
    target: 'miembros',
    ownerUid: 'u_test',
    existingFamilies: SEED_FAMILIES,
    existingMinistries: SEED_MINISTRIES,
    existingMembers: SEED_MEMBERS,
    existingEvents: SEED_EVENTS,
    fileName: 'prueba_miembros.csv',
    skipDuplicates: true,
  });

  assert.equal(mapped.skippedDuplicates, 1);
  assert.equal(mapped.members.length, 2);
  const elena = mapped.members.find((m) => m.documentoIdentidad === '1099999999');
  assert.ok(elena);
  assert.equal(elena.procedenciaTipo, 'Transferido');
  assert.equal(elena.discipuladoEstado, 'En Proceso');
});

test('ExcelJS template generation, analysis, and relational mapping round-trip', async () => {
  const templateBuf = await generateChurchTemplateWorkbookBuffer();
  const analysis = await analyzeWorkbookBuffer(templateBuf, 'plantilla_secretaria.xlsx');

  assert.equal(analysis.sheets.length, 4);
  const membersSheet = analysis.sheets.find((s) => s.sheetName === 'Miembros');
  const familiesSheet = analysis.sheets.find((s) => s.sheetName === 'Familias');
  const eventsSheet = analysis.sheets.find((s) => s.sheetName === 'Eventos');

  assert.ok(membersSheet);
  assert.equal(membersSheet.suggestedTarget, 'miembros');
  assert.equal(membersSheet.rowCount, 2);

  assert.ok(familiesSheet);
  assert.equal(familiesSheet.suggestedTarget, 'familias');

  assert.ok(eventsSheet);
  assert.equal(eventsSheet.suggestedTarget, 'eventos');

  const mappedFamilies = mapExcelRowsToEntities({
    sheet: familiesSheet,
    target: 'familias',
    ownerUid: 'u1',
    existingFamilies: [],
    existingMinistries: [],
    existingMembers: [],
    existingEvents: [],
    fileName: 'plantilla_secretaria.xlsx',
  });
  assert.equal(mappedFamilies.families.length, 2);

  const mappedMembers = mapExcelRowsToEntities({
    sheet: membersSheet,
    target: 'miembros',
    ownerUid: 'u1',
    existingFamilies: mappedFamilies.families,
    existingMinistries: SEED_MINISTRIES,
    existingMembers: SEED_MEMBERS,
    existingEvents: SEED_EVENTS,
    fileName: 'plantilla_secretaria.xlsx',
  });
  assert.equal(mappedMembers.members.length, 2);
  assert.equal(mappedMembers.members[0].familiaId, mappedFamilies.families[0].id);

  const exportedBuf = await exportDatabaseToExcelBuffer({
    members: SEED_MEMBERS,
    families: SEED_FAMILIES,
    ministries: SEED_MINISTRIES,
    events: SEED_EVENTS,
    attendances: [
      {
        id: 'ast_export_1',
        ownerUid: 'u1',
        eventoId: 'svc_escuela_dominical',
        miembroId: SEED_MEMBERS[0].id,
        nombreAsistente: `${SEED_MEMBERS[0].nombres} ${SEED_MEMBERS[0].apellidos}`,
        fecha: '2026-11-22',
        tipoAsistente: 'Miembro',
        presente: true,
        observaciones: '',
      },
    ],
    customSheets: [],
  });
  const exportedAnalysis = await analyzeWorkbookBuffer(exportedBuf, 'exportado.xlsx');
  assert.equal(exportedAnalysis.sheets.length, 4);
});

test('memberSegmentation computes gender, children/youth, and baptism counts accurately', () => {
  const ref = new Date('2026-11-25T12:00:00Z');
  const summary = computeMemberSegmentation(SEED_MEMBERS, EMPTY_SEGMENT_FILTERS, ref);

  assert.equal(summary.baseTotal, 60);
  assert.equal(summary.hombres + summary.mujeres, 60);
  assert.equal(summary.bautizados + summary.noBautizados, 60);
  assert.equal(summary.ninosYJovenes, summary.menoresCount + summary.jovenesCount);
  assert.equal(summary.hombres, 19);
  assert.equal(summary.mujeres, 41);
  assert.equal(summary.bautizados, 42);
  assert.equal(summary.noBautizados, 18);

  // Verify TI minor without birth date still classifies as child/youth
  const tiNoBirth = {
    ...SEED_MEMBERS[0],
    fechaNacimiento: '',
    tipoDocumento: 'TI' as const,
  };
  assert.equal(isChildOrYouthMember(tiNoBirth, ref), true);

  // Cross-filtering: Niños y jóvenes + No bautizados
  const youthFilters = { ...EMPTY_SEGMENT_FILTERS, ageGroup: 'NinosJovenes' as const };
  const youthSummary = computeMemberSegmentation(SEED_MEMBERS, youthFilters, ref);
  assert.equal(youthSummary.bautizados + youthSummary.noBautizados, summary.ninosYJovenes);
  assert.equal(youthSummary.hombres + youthSummary.mujeres, summary.ninosYJovenes);

  const unbaptizedYouth = filterMembersBySegments(
    SEED_MEMBERS,
    { gender: 'Todos', ageGroup: 'NinosJovenes', baptism: 'NoBautizados' },
    ref
  );
  assert.equal(unbaptizedYouth.length, youthSummary.noBautizados);
  for (const m of unbaptizedYouth) {
    assert.equal(m.bautizado, false);
    assert.equal(isChildOrYouthMember(m, ref), true);
  }
});

test('weeklyServices defines the two fixed weekly services and resolves recent Sunday/Thursday dates', () => {
  assert.equal(FIXED_WEEKLY_SERVICES.length, 2);
  assert.equal(FIXED_WEEKLY_SERVICES[0].id, 'svc_escuela_dominical');
  assert.equal(FIXED_WEEKLY_SERVICES[0].horaInicio, '08:00');
  assert.equal(FIXED_WEEKLY_SERVICES[0].diaSemana, 0);
  assert.equal(FIXED_WEEKLY_SERVICES[1].id, 'svc_culto_oracion');
  assert.equal(FIXED_WEEKLY_SERVICES[1].horaInicio, '18:30');
  assert.equal(FIXED_WEEKLY_SERVICES[1].diaSemana, 4);

  assert.equal(isFixedWeeklyServiceId('svc_escuela_dominical'), true);
  assert.equal(isFixedWeeklyServiceId('svc_culto_oracion'), true);
  assert.equal(isFixedWeeklyServiceId('evt_bautismos_demo'), false);

  const fri = new Date(2026, 10, 27, 12, 0, 0);
  assert.equal(getMostRecentWeekdayDate(0, fri), '2026-11-22');
  assert.equal(getMostRecentWeekdayDate(4, fri), '2026-11-26');

  const sun = new Date(2026, 10, 29, 12, 0, 0);
  assert.equal(getMostRecentWeekdayDate(0, sun), '2026-11-29');
  assert.equal(getMostRecentWeekdayDate(4, sun), '2026-11-26');

  const recentThursdays = getRecentServiceDates(4, 3, fri);
  assert.deepEqual(recentThursdays, ['2026-11-26', '2026-11-19', '2026-11-12']);

  assert.equal(resolveAttendanceEventTitle('svc_escuela_dominical', SEED_EVENTS), 'Escuela Dominical');
  assert.equal(resolveAttendanceEventTitle('svc_culto_oracion', SEED_EVENTS), 'Culto de Oración');
  assert.equal(
    resolveAttendanceEventTitle('evt_custom_1', [
      {
        id: 'evt_custom_1',
        ownerUid: 'u1',
        titulo: 'Ceremonia de Bautismos',
        tipo: 'Bautismo',
        fecha: '2026-12-06',
        horaInicio: '08:00',
        horaFin: '12:00',
        ubicacion: 'Templo Principal',
        responsableNombre: 'Pastor Principal',
        ministerioId: '',
        estado: 'Programado',
        capacidadEsperada: 120,
        descripcion: '',
      },
    ]),
    'Ceremonia de Bautismos'
  );
});

test('attendanceSessions generates safe IDs, reconciles draft edits, and computes saved averages', () => {
  const id = makeAttendanceSessionId('svc_escuela_dominical', '2026-11-29');
  assert.equal(id, 'svc_escuela_dominical__2026-11-29');
  assert.match(id, /^[a-zA-Z0-9_-]+$/);

  const summary = summarizeAttendanceDraft(
    [SEED_MEMBERS[0], SEED_MEMBERS[1]],
    [{ id: 'vis_1', nombreAsistente: 'Invitado Nuevo', tipoAsistente: 'Primera Vez', observaciones: '' }]
  );
  assert.deepEqual(summary, { totalPresentes: 3, totalMiembros: 2, totalVisitantes: 1 });

  const existing = [
    {
      id: 'ast_keep',
      ownerUid: 'u1',
      eventoId: 'svc_escuela_dominical',
      miembroId: SEED_MEMBERS[0].id,
      nombreAsistente: `${SEED_MEMBERS[0].nombres} ${SEED_MEMBERS[0].apellidos}`,
      fecha: '2026-11-29',
      tipoAsistente: 'Miembro' as const,
      presente: true,
      observaciones: '',
    },
    {
      id: 'ast_remove',
      ownerUid: 'u1',
      eventoId: 'svc_escuela_dominical',
      miembroId: SEED_MEMBERS[2].id,
      nombreAsistente: `${SEED_MEMBERS[2].nombres} ${SEED_MEMBERS[2].apellidos}`,
      fecha: '2026-11-29',
      tipoAsistente: 'Miembro' as const,
      presente: true,
      observaciones: '',
    },
  ];

  const diff = reconcileAttendanceSessionDraft({
    eventoId: 'svc_escuela_dominical',
    fecha: '2026-11-29',
    ownerUid: 'u1',
    existingRecords: existing,
    presentMembers: [SEED_MEMBERS[0], SEED_MEMBERS[1]],
    visitors: [{ id: 'vis_new', nombreAsistente: 'Carlos Invitado', tipoAsistente: 'Primera Vez', observaciones: 'Tel 300' }],
  });

  assert.deepEqual(diff.recordIdsToDelete, ['ast_remove']);
  assert.equal(diff.recordsToUpsert.length, 3);
  assert.equal(diff.recordsToUpsert[0].id, 'ast_keep');

  const stats = computeSavedAttendanceStats([
    {
      id: 'svc_escuela_dominical__2026-11-22',
      ownerUid: 'u1',
      eventoId: 'svc_escuela_dominical',
      tituloServicio: 'Escuela Dominical',
      fecha: '2026-11-22',
      estado: 'Guardada',
      totalPresentes: 20,
      totalMiembros: 18,
      totalVisitantes: 2,
      guardadoPor: 'Secretaría',
      observaciones: '',
      edicionesCount: 0,
    },
    {
      id: 'svc_escuela_dominical__2026-11-29',
      ownerUid: 'u1',
      eventoId: 'svc_escuela_dominical',
      tituloServicio: 'Escuela Dominical',
      fecha: '2026-11-29',
      estado: 'Guardada',
      totalPresentes: 30,
      totalMiembros: 27,
      totalVisitantes: 3,
      guardadoPor: 'Secretaría',
      observaciones: '',
      edicionesCount: 1,
    },
    {
      id: 'svc_culto_oracion__2026-11-26',
      ownerUid: 'u1',
      eventoId: 'svc_culto_oracion',
      tituloServicio: 'Culto de Oración',
      fecha: '2026-11-26',
      estado: 'Guardada',
      totalPresentes: 10,
      totalMiembros: 10,
      totalVisitantes: 0,
      guardadoPor: 'Pastor',
      observaciones: '',
      edicionesCount: 0,
    },
  ]);

  assert.equal(stats.totalSessions, 3);
  assert.equal(stats.averageOverall, 20);
  assert.equal(stats.escuelaDominicalCount, 2);
  assert.equal(stats.averageEscuelaDominical, 25);
  assert.equal(stats.cultoOracionCount, 1);
  assert.equal(stats.averageCultoOracion, 10);
});

test('all BASE_DE_DATOS_2026 seed records comply with Firestore schema rules and FK references', () => {
  const idRe = /^[a-zA-Z0-9_-]+$/;
  const isValidId = (id: string) => id.length >= 1 && id.length <= 128 && idRe.test(id);
  const isOptionalId = (id: string) => id.length === 0 || isValidId(id);
  const isBounded = (val: unknown, min: number, max: number) =>
    typeof val === 'string' && val.length >= min && val.length <= max;
  const assertExactKeys = (obj: Record<string, unknown>, allowed: string[], label: string) => {
    const actual = Object.keys(obj).sort();
    const expected = [...allowed].sort();
    assert.deepEqual(actual, expected, `${label} keys mismatch`);
  };

  const famIds = new Set(SEED_FAMILIES.map((f) => f.id));
  const minIds = new Set(SEED_MINISTRIES.map((m) => m.id));
  const minCats = new Set([
    'Alabanza', 'Enseñanza', 'Jóvenes', 'Niños', 'Diaconado', 'Damas',
    'Caballeros', 'Intercesión', 'Acción Social', 'Misiones', 'Administración', 'Células',
  ]);
  const docTypes = new Set(['CC', 'TI', 'D.EXT', 'RC', 'PAS', 'Otro']);
  const genders = new Set(['Masculino', 'Femenino', 'Otro', 'No especificado']);
  const maritals = new Set(['Soltero/a', 'Casado/a', 'Viudo/a', 'Divorciado/a', 'Separado/a', 'Unión Libre', 'No especificado']);
  const procs = new Set(['Local', 'Transferido', 'No especificado']);
  const discs = new Set(['SI', 'NO', 'En Proceso']);
  const states = new Set(['Activo', 'Visitante', 'Nuevo Creyente', 'En Discipulado', 'Trasladado', 'Inactivo']);

  for (const fam of SEED_FAMILIES) {
    assert.ok(isValidId(fam.id), `Invalid family id: ${fam.id}`);
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = fam;
    const data = { ...rest, ownerUid: 'uid_test_admin' };
    assertExactKeys(
      data,
      ['ownerUid', 'apellidoFamilia', 'direccion', 'ciudad', 'telefonoHogar', 'jefeHogarNombre', 'notas'],
      fam.id
    );
    assert.ok(isBounded(data.apellidoFamilia, 1, 120), `${fam.id} apellidoFamilia`);
    assert.ok(isBounded(data.direccion, 0, 240), `${fam.id} direccion`);
    assert.ok(isBounded(data.ciudad, 0, 100), `${fam.id} ciudad`);
    assert.ok(isBounded(data.telefonoHogar, 0, 40), `${fam.id} telefonoHogar`);
    assert.ok(isBounded(data.jefeHogarNombre, 0, 140), `${fam.id} jefeHogarNombre`);
    assert.ok(isBounded(data.notas, 0, 600), `${fam.id} notas`);
  }

  for (const min of SEED_MINISTRIES) {
    assert.ok(isValidId(min.id), `Invalid ministry id: ${min.id}`);
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = min;
    const data = { ...rest, ownerUid: 'uid_test_admin' };
    assertExactKeys(
      data,
      ['ownerUid', 'nombre', 'categoria', 'descripcion', 'liderNombre', 'diaReunion', 'horario', 'ubicacion', 'activo'],
      min.id
    );
    assert.ok(isBounded(data.nombre, 1, 120), `${min.id} nombre`);
    assert.ok(minCats.has(data.categoria), `${min.id} categoria`);
    assert.ok(isBounded(data.descripcion, 0, 500), `${min.id} descripcion`);
    assert.ok(isBounded(data.liderNombre, 0, 140), `${min.id} liderNombre`);
    assert.ok(isBounded(data.diaReunion, 0, 60), `${min.id} diaReunion`);
    assert.ok(isBounded(data.horario, 0, 60), `${min.id} horario`);
    assert.ok(isBounded(data.ubicacion, 0, 140), `${min.id} ubicacion`);
    assert.equal(typeof data.activo, 'boolean', `${min.id} activo`);
  }

  for (const mem of SEED_MEMBERS) {
    assert.ok(isValidId(mem.id), `Invalid member id: ${mem.id}`);
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = mem;
    const data = sanitizeMemberPayload({ ...rest, ownerUid: 'uid_test_admin' });
    assertExactKeys(
      data as unknown as Record<string, unknown>,
      [
        'ownerUid', 'codigoMiembro', 'nombres', 'apellidos', 'tipoDocumento', 'documentoIdentidad',
        'fechaNacimiento', 'genero', 'estadoCivil', 'telefono', 'email', 'direccion', 'barrio',
        'profesionOcupacion', 'procedenciaTipo', 'iglesiaProcedencia', 'lugarProcedencia',
        'discipuladoEstado', 'cargo', 'familiaId', 'rolFamiliar', 'estadoMembresia', 'bautizado',
        'fechaBautismo', 'fechaIngreso', 'ministerioId', 'notasPastorales',
        'autorizacionDatos', 'fechaAutorizacionDatos', 'autorizacionAcudienteNombre', 'autorizacionAcudienteDocumento',
      ],
      mem.id
    );
    assert.ok(isBounded(data.codigoMiembro, 1, 40), `${mem.id} codigoMiembro`);
    assert.ok(isBounded(data.nombres, 1, 120), `${mem.id} nombres`);
    // Synced with firestore.rules: apellidos allows 0..120 for real imported members like IBM-060 Malory
    assert.ok(isBounded(data.apellidos, 0, 120), `${mem.id} apellidos`);
    assert.ok(docTypes.has(data.tipoDocumento), `${mem.id} tipoDocumento`);
    assert.ok(genders.has(data.genero), `${mem.id} genero`);
    assert.ok(maritals.has(data.estadoCivil), `${mem.id} estadoCivil`);
    assert.ok(procs.has(data.procedenciaTipo), `${mem.id} procedenciaTipo`);
    assert.ok(discs.has(data.discipuladoEstado), `${mem.id} discipuladoEstado`);
    assert.ok(states.has(data.estadoMembresia), `${mem.id} estadoMembresia`);
    assert.ok(isOptionalId(data.familiaId), `${mem.id} familiaId`);
    assert.ok(isOptionalId(data.ministerioId), `${mem.id} ministerioId`);
    if (data.familiaId) assert.ok(famIds.has(data.familiaId), `${mem.id} missing family FK ${data.familiaId}`);
    if (data.ministerioId) assert.ok(minIds.has(data.ministerioId), `${mem.id} missing ministry FK ${data.ministerioId}`);
  }
});

test('buildAttendanceAnalyticsReport segments women, men, youth, children, and visitors across weekly, monthly, and annual periods', () => {
  const baseMember = {
    ownerUid: 'u1',
    tipoDocumento: 'CC' as const,
    documentoIdentidad: '123',
    estadoCivil: 'Soltero/a' as const,
    telefono: '',
    email: '',
    direccion: '',
    barrio: '',
    profesionOcupacion: '',
    procedenciaTipo: 'Local' as const,
    iglesiaProcedencia: '',
    lugarProcedencia: '',
    discipuladoEstado: 'SI' as const,
    cargo: '',
    familiaId: '',
    rolFamiliar: '',
    estadoMembresia: 'Activo' as const,
    bautizado: true,
    fechaBautismo: '',
    fechaIngreso: '2025-01-01',
    ministerioId: '',
    notasPastorales: '',
  };

  const sampleMembers = [
    { ...baseMember, id: 'm_mujer', codigoMiembro: 'M1', nombres: 'Ana', apellidos: 'Gómez', genero: 'Femenino' as const, fechaNacimiento: '1985-05-10' },
    { ...baseMember, id: 'm_hombre', codigoMiembro: 'M2', nombres: 'Luis', apellidos: 'Pérez', genero: 'Masculino' as const, fechaNacimiento: '1982-03-15' },
    { ...baseMember, id: 'm_joven', codigoMiembro: 'M3', nombres: 'Sofía', apellidos: 'Díaz', genero: 'Femenino' as const, fechaNacimiento: '2005-06-20' },
    { ...baseMember, id: 'm_nino', codigoMiembro: 'M4', nombres: 'Mateo', apellidos: 'Ruiz', tipoDocumento: 'TI' as const, genero: 'Masculino' as const, fechaNacimiento: '2015-08-01' },
  ];

  const sampleSessions = [
    {
      id: 'svc_escuela_dominical__2026-11-08',
      ownerUid: 'u1',
      eventoId: 'svc_escuela_dominical',
      tituloServicio: 'Escuela Dominical',
      fecha: '2026-11-08',
      estado: 'Guardada' as const,
      totalPresentes: 5,
      totalMiembros: 4,
      totalVisitantes: 1,
      guardadoPor: 'Pastor',
      observaciones: '',
      edicionesCount: 0,
    },
    {
      id: 'svc_culto_oracion__2026-11-12',
      ownerUid: 'u1',
      eventoId: 'svc_culto_oracion',
      tituloServicio: 'Culto de Oración',
      fecha: '2026-11-12',
      estado: 'Guardada' as const,
      totalPresentes: 2,
      totalMiembros: 2,
      totalVisitantes: 0,
      guardadoPor: 'Pastor',
      observaciones: '',
      edicionesCount: 0,
    },
  ];

  const sampleRecords = [
    { id: 'r1', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: 'm_mujer', nombreAsistente: 'Ana Gómez', fecha: '2026-11-08', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
    { id: 'r2', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: 'm_hombre', nombreAsistente: 'Luis Pérez', fecha: '2026-11-08', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
    { id: 'r3', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: 'm_joven', nombreAsistente: 'Sofía Díaz', fecha: '2026-11-08', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
    { id: 'r4', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: 'm_nino', nombreAsistente: 'Mateo Ruiz', fecha: '2026-11-08', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
    { id: 'r5', ownerUid: 'u1', eventoId: 'svc_escuela_dominical', miembroId: '', nombreAsistente: 'Carlos Invitado', fecha: '2026-11-08', tipoAsistente: 'Primera Vez' as const, presente: true, observaciones: '' },
    { id: 'r6', ownerUid: 'u1', eventoId: 'svc_culto_oracion', miembroId: 'm_mujer', nombreAsistente: 'Ana Gómez', fecha: '2026-11-12', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
    { id: 'r7', ownerUid: 'u1', eventoId: 'svc_culto_oracion', miembroId: 'm_hombre', nombreAsistente: 'Luis Pérez', fecha: '2026-11-12', tipoAsistente: 'Miembro' as const, presente: true, observaciones: '' },
  ];

  const monthly = buildAttendanceAnalyticsReport({
    sessions: sampleSessions,
    records: sampleRecords,
    members: sampleMembers,
    granularity: 'mensual',
    serviceFilter: 'todos',
    selectedYear: '2026',
  });

  assert.equal(monthly.sessionsCount, 2);
  assert.equal(monthly.series.length, 12);
  assert.deepEqual(
    {
      total: monthly.totals.total,
      mujeres: monthly.totals.mujeres,
      hombres: monthly.totals.hombres,
      jovenes: monthly.totals.jovenes,
      ninos: monthly.totals.ninos,
      visitantes: monthly.totals.visitantes,
    },
    { total: 7, mujeres: 2, hombres: 2, jovenes: 1, ninos: 1, visitantes: 1 }
  );

  const nov = monthly.series.find((p) => p.periodKey === '2026-11');
  assert.ok(nov);
  assert.equal(nov.sessionsCount, 2);
  assert.equal(nov.total, 7);

  const weekly = buildAttendanceAnalyticsReport({
    sessions: sampleSessions,
    records: sampleRecords,
    members: sampleMembers,
    granularity: 'semanal',
    serviceFilter: 'svc_escuela_dominical',
    selectedYear: '2026',
  });
  assert.equal(weekly.sessionsCount, 1);
  assert.equal(weekly.series.length, 1);
  assert.equal(weekly.totals.visitantes, 1);

  const annual = buildAttendanceAnalyticsReport({
    sessions: sampleSessions,
    records: sampleRecords,
    members: sampleMembers,
    granularity: 'anual',
    serviceFilter: 'todos',
    selectedYear: '2026',
  });
  assert.equal(annual.series.length, 1);
  assert.equal(annual.series[0].periodKey, '2026');
  assert.equal(annual.series[0].total, 7);
});