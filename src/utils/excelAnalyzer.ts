import type {
  AttendanceRecord,
  ChurchEvent,
  CustomSheet,
  DiscipuladoEstado,
  DocumentType,
  EventStatus,
  EventType,
  ExcelColumnInference,
  ExcelImportTarget,
  ExcelSheetAnalysis,
  ExcelWorkbookAnalysis,
  Family,
  Gender,
  InferredColumnType,
  MaritalStatus,
  Member,
  MembershipStatus,
  Ministry,
  MinistryCategory,
  ProcedenciaType,
} from '../types/church';
import { decodeTextBuffer, parseCsvToMatrix } from './csvParser';
import { getTodayLocalIso, toLocalIsoDate } from './dateUtils';
import { calculateAgeFromDate, clipString, FIELD_LIMITS, generateSafeId } from './validation';
import { resolveAttendanceEventTitle } from './weeklyServices';

const MAX_CUSTOM_SHEET_ROWS = 2000;

function normalizeKey(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function inferColumnType(values: string[]): InferredColumnType {
  const nonEmpty = values
    .map((v) => v.trim())
    .filter((v) => v.length > 0 && !/^#(VALUE|REF|N\/A|DIV\/0|NAME)!$/i.test(v))
    .slice(0, 40);
  if (nonEmpty.length === 0) return 'texto';

  const emailMatches = nonEmpty.filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)).length;
  if (emailMatches / nonEmpty.length >= 0.6) return 'email';

  const boolMatches = nonEmpty.filter((v) =>
    /^(si|sí|no|true|false|1|0|presente|ausente|activo|inactivo|proceso)$/i.test(v)
  ).length;
  if (boolMatches / nonEmpty.length >= 0.7) return 'booleano';

  const dateMatches = nonEmpty.filter((v) =>
    /^(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})$/.test(v)
  ).length;
  if (dateMatches / nonEmpty.length >= 0.6) return 'fecha';

  const phoneMatches = nonEmpty.filter(
    (v) => /^[+\d][\d\s\-()]{6,18}$/.test(v) && !/^\d{4}-\d{2}-\d{2}$/.test(v)
  ).length;
  if (phoneMatches / nonEmpty.length >= 0.6 && nonEmpty.some((v) => v.length >= 7)) {
    const pureNumbers = nonEmpty.filter((v) => /^\d+([.,]\d+)?$/.test(v) && Number(v) < 100000).length;
    if (pureNumbers / nonEmpty.length < 0.8) return 'telefono';
  }

  const numberMatches = nonEmpty.filter((v) => /^-?\d+([.,]\d+)?$/.test(v)).length;
  if (numberMatches / nonEmpty.length >= 0.7) return 'numero';

  return 'texto';
}

function suggestFieldName(header: string): string {
  const n = normalizeKey(header);
  if (n === 'n' || n === 'no' || /(codigo|nro miembro|id miembro)/.test(n)) return 'codigoMiembro';
  if (/nombres? y apellidos?/.test(n) || /^(nombre|nombres|primer nombre)$/.test(n) || /nombre completo|miembro|persona/.test(n)) {
    if (n.includes('miembro activo')) return 'estadoMembresia';
    return 'nombres';
  }
  if (/(apellido|apellidos)/.test(n)) return 'apellidos';
  if (/tipo id|tipo doc/.test(n)) return 'tipoDocumento';
  if (/(dni|cedula|rut|documento|identidad|identificacion|idenficacion|\bci\b)/.test(n)) return 'documentoIdentidad';
  if (/(nacimiento|cumpleanos|fecha nac|f de nac)/.test(n)) return 'fechaNacimiento';
  if (n === 'edad') return 'edadCalculada';
  if (/(genero|sexo)/.test(n)) return 'genero';
  if (/(estado civil|civil)/.test(n)) return 'estadoCivil';
  if (/(telefono|celular|movil|whatsapp|fono)/.test(n)) return 'telefono';
  if (/(correo|email|e mail|mail)/.test(n)) return 'email';
  if (/(barrio|sector|colonia|urbanizacion)/.test(n)) return 'barrio';
  if (/(direccion|domicilio|calle)/.test(n)) return 'direccion';
  if (/(profesion|ocupacion|oficio)/.test(n)) return 'profesionOcupacion';
  if (/iglesia.*procedencia/.test(n)) return 'iglesiaProcedencia';
  if (/lugar.*procedencia/.test(n)) return 'lugarProcedencia';
  if (/procedencia/.test(n)) return 'procedenciaTipo';
  if (/discipulado/.test(n)) return 'discipuladoEstado';
  if (/cargo|rol ministerial/.test(n)) return 'cargo';
  if (/(familia|hogar|apellido familia)/.test(n)) return 'familia';
  if (/(miembro activo|estado membresia|membresia|condicion)/.test(n)) return 'estadoMembresia';
  if (/(bautizado|bautismo)/.test(n)) return n.includes('fecha') ? 'fechaBautismo' : 'bautizado';
  if (/(autorizacion.*datos|tratamiento.*datos|consentimiento)/.test(n)) return 'autorizacionDatos';
  if (/(acudiente.*nombre|nombre.*acudiente)/.test(n)) return 'autorizacionAcudienteNombre';
  if (/(acudiente.*doc|doc.*acudiente)/.test(n)) return 'autorizacionAcudienteDocumento';
  if (/(ministerio|grupo|celula|departamento)/.test(n)) return 'ministerio';
  if (/(evento|culto|servicio|actividad|reunion)/.test(n)) return 'evento';
  if (/(presente|asistio|asistencia)/.test(n)) return 'presente';
  if (/(fecha)/.test(n)) return 'fecha';
  if (/(hora inicio|inicio)/.test(n)) return 'horaInicio';
  if (/(ubicacion|lugar|salon)/.test(n)) return 'ubicacion';
  if (/(lider|responsable|encargado|pastor)/.test(n)) return 'responsable';
  if (/(nota|observacion|comentario)/.test(n)) return 'notas';
  return normalizeKey(header).replace(/\s+/g, '_');
}

function detectTargetTable(sheetName: string, headers: string[]): { target: ExcelImportTarget; confidence: string } {
  const s = normalizeKey(sheetName);
  const joined = headers.map(normalizeKey).join(' | ');

  if (/(asistencia|control|lista|registro culto)/.test(s) || (/(evento|culto)/.test(joined) && /(presente|asistente|asistio)/.test(joined))) {
    return { target: 'asistencias', confidence: 'Alta coincidencia (Asistencia)' };
  }
  if (/(evento|culto|calendario|actividad|agenda)/.test(s) || (/(titulo|culto)/.test(joined) && /(hora|ubicacion|capacidad)/.test(joined))) {
    return { target: 'eventos', confidence: 'Alta coincidencia (Cultos y Eventos)' };
  }
  if (/(ministerio|grupo|celula|equipo|departamento)/.test(s) || (/(lider|dia reunion|horario)/.test(joined) && /(categoria|ministerio)/.test(joined))) {
    return { target: 'ministerios', confidence: 'Alta coincidencia (Ministerios)' };
  }
  if (/(familia|hogar|hogares)/.test(s) || /(apellido familia|jefe hogar|telefono hogar)/.test(joined)) {
    return { target: 'familias', confidence: 'Alta coincidencia (Familias)' };
  }
  if (
    /(miembro|membresia|registro|directorio|feligres|persona|bautismo|visitante|base de datos)/.test(s) ||
    /(nombres|apellidos|documento|dni|cedula|identificacion|idenficacion|bautizado|discipulado|miembro activo)/.test(joined)
  ) {
    return { target: 'miembros', confidence: 'Alta coincidencia (Miembros)' };
  }
  return { target: 'personalizada', confidence: 'Hoja auxiliar (Planilla personalizada)' };
}

function formatExcelDate(val: Date): string {
  if (val.getUTCHours() === 0 && val.getUTCMinutes() === 0) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (val.getHours() === 0 && val.getMinutes() === 0) {
    return toLocalIsoDate(val);
  }
  const safe = new Date(val.getTime() + 12 * 3600 * 1000);
  const y = safe.getUTCFullYear();
  const m = String(safe.getUTCMonth() + 1).padStart(2, '0');
  const d = String(safe.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function cellToString(val: unknown): string {
  if (val == null) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return formatExcelDate(val);
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result != null) {
      return cellToString(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return (obj.richText as { text?: string }[])
        .map((chunk) => chunk.text ?? '')
        .join('')
        .trim();
    }
    if ('error' in obj && typeof obj.error === 'string') {
      return obj.error;
    }
  }
  return String(val).trim();
}

function isZipXlsxBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

function isLegacyOle2XlsBuffer(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;
}

function buildSheetAnalysisFromMatrix(sheetName: string, rawMatrix: unknown[][]): ExcelSheetAnalysis | null {
  const nonEmptyRows = rawMatrix.filter(
    (row) => Array.isArray(row) && row.some((cell) => cellToString(cell) !== '')
  );
  if (nonEmptyRows.length === 0) return null;

  const headerRowIndex = nonEmptyRows.findIndex(
    (row) => row.filter((cell) => cellToString(cell) !== '').length >= 3
  );
  const effectiveHeaderIdx = headerRowIndex >= 0 ? headerRowIndex : 0;
  const rawHeaderRow = nonEmptyRows[effectiveHeaderIdx];
  const rawDataRows = nonEmptyRows.slice(effectiveHeaderIdx + 1);

  const maxCols = Math.max(rawHeaderRow.length, ...rawDataRows.map((r) => r.length));
  const activeColIndices: number[] = [];
  for (let c = 0; c < maxCols; c += 1) {
    const hasHeader = cellToString(rawHeaderRow[c]) !== '';
    const hasData = rawDataRows.some((r) => cellToString(r[c]) !== '');
    if (hasHeader || hasData) {
      activeColIndices.push(c);
    }
    if (activeColIndices.length >= FIELD_LIMITS.maxCustomColumns) break;
  }

  const usedHeaderNames = new Set<string>();
  const headers = activeColIndices.map((colIdx, pos) => {
    const base = cellToString(rawHeaderRow[colIdx]) || `Columna_${pos + 1}`;
    let unique = base;
    let suffix = 2;
    while (usedHeaderNames.has(unique)) {
      unique = `${base}_${suffix}`;
      suffix += 1;
    }
    usedHeaderNames.add(unique);
    return unique;
  });

  const dataRows = rawDataRows
    .map((row) => {
      const record: Record<string, string> = {};
      activeColIndices.forEach((colIdx, pos) => {
        record[headers[pos]] = cellToString(row[colIdx]);
      });
      return record;
    })
    .filter((rec) => Object.values(rec).some((v) => v.length > 0));

  const columns: ExcelColumnInference[] = headers.map((header) => {
    const colValues = dataRows.map((r) => r[header] ?? '');
    const nonEmptyValues = colValues.filter((v) => v.length > 0);
    return {
      header,
      inferredType: inferColumnType(colValues),
      nonEmptyCount: nonEmptyValues.length,
      sampleValue: nonEmptyValues[0] ?? '—',
      suggestedField: suggestFieldName(header),
    };
  });

  const detection = detectTargetTable(sheetName, headers);

  return {
    sheetName,
    rowCount: dataRows.length,
    columns,
    suggestedTarget: detection.target,
    confidenceLabel: detection.confidence,
    previewRows: dataRows.slice(0, 5),
    allRows: dataRows,
  };
}

export function analyzeCsvBuffer(buffer: ArrayBuffer, fileName: string): ExcelWorkbookAnalysis {
  const bytes = new Uint8Array(buffer);
  const text = decodeTextBuffer(bytes);
  const matrix = parseCsvToMatrix(text);
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Hoja1';
  const sheet = buildSheetAnalysisFromMatrix(baseName.slice(0, 80), matrix);
  const sheets = sheet ? [sheet] : [];
  return {
    fileName,
    analyzedAt: new Date().toISOString(),
    sheets,
    totalRows: sheet?.rowCount ?? 0,
  };
}

async function loadExcelJS(): Promise<typeof import('exceljs')> {
  const mod = await import('exceljs');
  const candidate = mod as unknown as {
    Workbook?: typeof import('exceljs').Workbook;
    default?: typeof import('exceljs');
  };
  if (typeof candidate.Workbook === 'function') return mod;
  if (candidate.default && typeof candidate.default.Workbook === 'function') {
    return candidate.default;
  }
  return mod;
}

export async function analyzeWorkbookBuffer(buffer: ArrayBuffer, fileName: string): Promise<ExcelWorkbookAnalysis> {
  const bytes = new Uint8Array(buffer);

  if (isLegacyOle2XlsBuffer(bytes)) {
    throw new Error(
      'El formato antiguo .xls (Excel 97-2003) no es compatible por seguridad. Guárdalo en Excel como .xlsx o .csv y vuelve a subirlo.'
    );
  }

  if (!isZipXlsxBuffer(bytes)) {
    return analyzeCsvBuffer(buffer, fileName);
  }

  const ExcelJS = await loadExcelJS();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheets: ExcelSheetAnalysis[] = [];
  let totalRows = 0;

  workbook.eachSheet((worksheet) => {
    const rawMatrix: unknown[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const vals = Array.isArray(row.values) ? row.values.slice(1) : [];
      rawMatrix.push(vals);
    });
    const parsed = buildSheetAnalysisFromMatrix(worksheet.name, rawMatrix);
    if (parsed) {
      totalRows += parsed.rowCount;
      sheets.push(parsed);
    }
  });

  return {
    fileName,
    analyzedAt: new Date().toISOString(),
    sheets,
    totalRows,
  };
}

function pickField(row: Record<string, string>, patterns: RegExp[]): string {
  for (const [key, value] of Object.entries(row)) {
    const nk = normalizeKey(key);
    if (patterns.some((p) => p.test(nk)) && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

function parseBool(value: string): boolean {
  return /^(si|sí|true|1|x|presente|activo|yes)$/i.test(value.trim());
}

function parseNumber(value: string): number {
  const cleaned = value.replace(/[^0-9.,-]/g, '').replace(',', '.');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeDate(value: string, preferMDY = false): { iso: string; partialHint: string } {
  const trimmed = value.trim();
  if (!trimmed || /^#(VALUE|REF|N\/A|DIV\/0|NAME)!$/i.test(trimmed)) {
    return { iso: '', partialHint: '' };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const year = Number(trimmed.slice(0, 4));
    if (year >= 1905 && year <= 2100) return { iso: trimmed, partialHint: '' };
    return { iso: '', partialHint: '' };
  }
  const slash = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (slash) {
    const p1 = Number(slash[1]);
    const p2 = Number(slash[2]);
    let y = Number(slash[3]);
    if (slash[3].length === 2) {
      y = y > 30 ? 1900 + y : 2000 + y;
    }
    let m: number;
    let d: number;
    if (p1 > 12 && p2 <= 12) {
      d = p1;
      m = p2;
    } else if (p2 > 12 && p1 <= 12) {
      m = p1;
      d = p2;
    } else if (preferMDY) {
      m = p1;
      d = p2;
    } else {
      d = p1;
      m = p2;
    }
    if (y >= 1905 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        iso: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        partialHint: '',
      };
    }
  }
  return { iso: '', partialHint: trimmed };
}

function splitSpanishFullName(fullName: string): { nombres: string; apellidos: string } {
  const cleaned = fullName.replace(/\s+/g, ' ').trim();
  const parts = cleaned.split(' ');
  if (parts.length <= 1) {
    return { nombres: cleaned || 'Sin nombre', apellidos: 'Sin apellido' };
  }
  if (parts.length === 2) {
    return { nombres: parts[0], apellidos: parts[1] };
  }
  const lower = parts.map((p) => p.toLowerCase());
  const particleIdx = lower.findIndex((p, i) => i >= 1 && (p === 'de' || p === 'del'));
  if (particleIdx >= 2) {
    return {
      nombres: parts.slice(0, particleIdx - 1).join(' '),
      apellidos: parts.slice(particleIdx - 1).join(' '),
    };
  }
  if (parts.length === 3) {
    return { nombres: parts[0], apellidos: parts.slice(1).join(' ') };
  }
  const splitPoint = parts.length - 2;
  return {
    nombres: parts.slice(0, splitPoint).join(' '),
    apellidos: parts.slice(splitPoint).join(' '),
  };
}

function normalizeDocumentType(raw: string): DocumentType {
  const n = normalizeKey(raw).replace(/\s+/g, '');
  if (!n) return 'Otro';
  if (n === 'cc' || n === 'cedula') return 'CC';
  if (n === 'ti' || n === 'tarjetadeidentidad') return 'TI';
  if (n.includes('ext') || n === 'ce' || n === 'ppt' || n === 'pep') return 'D.EXT';
  if (n === 'rc') return 'RC';
  if (n.startsWith('pas')) return 'PAS';
  return 'Otro';
}

function normalizeProcedencia(raw: string): ProcedenciaType {
  const n = normalizeKey(raw);
  if (!n) return 'No especificado';
  if (n.includes('local')) return 'Local';
  if (/(tran|trns|tras|transm)/.test(n)) return 'Transferido';
  return 'No especificado';
}

function normalizeDiscipulado(raw: string): DiscipuladoEstado {
  const n = normalizeKey(raw);
  if (/^(si|yes|1|true)$/.test(n)) return 'SI';
  if (n.includes('proceso') || n.includes('curso')) return 'En Proceso';
  return 'NO';
}

function normalizeMaritalStatus(raw: string): MaritalStatus {
  const n = normalizeKey(raw);
  if (!n) return 'No especificado';
  if (n.startsWith('solter')) return 'Soltero/a';
  if (n.startsWith('casad')) return 'Casado/a';
  if (n.startsWith('union')) return 'Unión Libre';
  if (n.startsWith('viud')) return 'Viudo/a';
  if (n.startsWith('divorc')) return 'Divorciado/a';
  if (n.startsWith('separad')) return 'Separado/a';
  return 'No especificado';
}

function inferMinistryIdFromCargo(cargo: string, existingMinistries: Ministry[]): string {
  const c = normalizeKey(cargo);
  if (!c || c === 'ninguno' || c === 'ninguna') return '';

  const matchers: { pattern: RegExp; keywords: string[] }[] = [
    { pattern: /alabanza|music|pianist/, keywords: ['alabanza', 'musica'] },
    { pattern: /damas/, keywords: ['damas'] },
    { pattern: /caballeros/, keywords: ['caballeros'] },
    { pattern: /discipulado|maestr/, keywords: ['discipulado', 'ensenanza'] },
    { pattern: /accion social/, keywords: ['accion social'] },
    { pattern: /misiones/, keywords: ['misiones'] },
    { pattern: /infantil|ninos/, keywords: ['infantil', 'ninos'] },
    { pattern: /intersec|interces/, keywords: ['intercesion'] },
    { pattern: /secretar|estadist|fiscal|tesorer/, keywords: ['secretaria', 'estadistica', 'administracion'] },
    { pattern: /diacon/, keywords: ['diaconado'] },
    { pattern: /pastor/, keywords: ['discipulado', 'alabanza', 'administracion'] },
  ];

  for (const m of matchers) {
    if (m.pattern.test(c)) {
      const found = existingMinistries.find((min) => {
        const mn = normalizeKey(`${min.nombre} ${min.categoria}`);
        return m.keywords.some((kw) => mn.includes(kw));
      });
      if (found) return found.id;
    }
  }
  return '';
}

function normalizeDocNumber(doc: string): string {
  return doc.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

export function memberDuplicateKey(m: {
  documentoIdentidad?: string;
  nombres: string;
  apellidos: string;
  fechaNacimiento?: string;
}): string {
  const docClean = normalizeDocNumber(m.documentoIdentidad || '');
  if (docClean.length >= 5) return `doc:${docClean}`;
  const nameKey = normalizeKey(`${m.nombres} ${m.apellidos}`);
  return `name:${nameKey}|dob:${(m.fechaNacimiento || '').trim()}`;
}

export function isDuplicateMember(
  candidate: Pick<Member, 'documentoIdentidad' | 'nombres' | 'apellidos' | 'fechaNacimiento' | 'codigoMiembro'>,
  existing: Member[]
): boolean {
  const candDoc = normalizeDocNumber(candidate.documentoIdentidad || '');
  const candName = normalizeKey(`${candidate.nombres} ${candidate.apellidos}`);
  const candDob = (candidate.fechaNacimiento || '').trim();
  const candCode = normalizeKey(candidate.codigoMiembro || '');

  return existing.some((ex) => {
    const exDoc = normalizeDocNumber(ex.documentoIdentidad || '');
    if (candDoc.length >= 5 && exDoc.length >= 5 && candDoc === exDoc) return true;
    const exName = normalizeKey(`${ex.nombres} ${ex.apellidos}`);
    if (candName && exName && candName === exName) {
      if (!candDob || !ex.fechaNacimiento || candDob === ex.fechaNacimiento) return true;
    }
    if (candCode && normalizeKey(ex.codigoMiembro || '') === candCode && candName === exName) {
      return true;
    }
    return false;
  });
}

export function countSheetDuplicates(params: {
  sheet: ExcelSheetAnalysis;
  target: ExcelImportTarget;
  existingFamilies: Family[];
  existingMinistries: Ministry[];
  existingMembers: Member[];
  existingEvents: ChurchEvent[];
  fileName: string;
}): number {
  const mapped = mapExcelRowsToEntities({
    ...params,
    ownerUid: 'dup_check',
    skipDuplicates: true,
  });
  return mapped.skippedDuplicates;
}

export interface MapExcelResult {
  families: Family[];
  ministries: Ministry[];
  members: Member[];
  events: ChurchEvent[];
  attendances: AttendanceRecord[];
  customSheet: CustomSheet | null;
  skippedDuplicates: number;
  truncatedCustomRows: number;
}

export function mapExcelRowsToEntities(params: {
  sheet: ExcelSheetAnalysis;
  target: ExcelImportTarget;
  ownerUid: string;
  existingFamilies: Family[];
  existingMinistries: Ministry[];
  existingMembers: Member[];
  existingEvents: ChurchEvent[];
  fileName: string;
  skipDuplicates?: boolean;
}): MapExcelResult {
  const {
    sheet,
    target,
    ownerUid,
    existingFamilies,
    existingMinistries,
    existingMembers,
    existingEvents,
    fileName,
    skipDuplicates = true,
  } = params;

  const today = getTodayLocalIso();
  let skippedDuplicates = 0;

  if (target === 'familias') {
    const seen = new Set(existingFamilies.map((f) => normalizeKey(f.apellidoFamilia)));
    const families: Family[] = [];
    for (const row of sheet.allRows) {
      const apellido = pickField(row, [/apellido/, /familia/, /hogar/, /nombre/]);
      if (!apellido) continue;
      const key = normalizeKey(apellido);
      if (skipDuplicates && key && seen.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      if (key) seen.add(key);
      families.push({
        id: generateSafeId('fam'),
        ownerUid,
        apellidoFamilia: clipString(apellido, FIELD_LIMITS.nombreCorto),
        jefeHogarNombre: clipString(pickField(row, [/jefe/, /cabeza/, /responsable/, /referente/]), FIELD_LIMITS.nombrePersona),
        direccion: clipString(pickField(row, [/direccion/, /domicilio/]), FIELD_LIMITS.direccion),
        ciudad: clipString(pickField(row, [/ciudad/, /barrio/, /distrito/, /zona/]), FIELD_LIMITS.ciudad),
        telefonoHogar: clipString(pickField(row, [/telefono/, /celular/, /fono/]), FIELD_LIMITS.telefono),
        notas: clipString(pickField(row, [/nota/, /observacion/]), FIELD_LIMITS.notas),
      });
    }
    return { families, ministries: [], members: [], events: [], attendances: [], customSheet: null, skippedDuplicates, truncatedCustomRows: 0 };
  }

  if (target === 'ministerios') {
    const validCategories: MinistryCategory[] = [
      'Alabanza', 'Enseñanza', 'Jóvenes', 'Niños', 'Diaconado', 'Damas',
      'Caballeros', 'Intercesión', 'Acción Social', 'Misiones', 'Administración', 'Células',
    ];
    const seen = new Set(existingMinistries.map((m) => normalizeKey(m.nombre)));
    const ministries: Ministry[] = [];
    for (const row of sheet.allRows) {
      const nombre = pickField(row, [/nombre/, /ministerio/, /grupo/, /departamento/]);
      if (!nombre) continue;
      const key = normalizeKey(nombre);
      if (skipDuplicates && key && seen.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      if (key) seen.add(key);
      const rawCat = pickField(row, [/categoria/, /area/, /tipo/]);
      const matchedCat = validCategories.find((c) => normalizeKey(c) === normalizeKey(rawCat)) ?? 'Administración';
      const rawActive = pickField(row, [/activo/, /estado/]);
      ministries.push({
        id: generateSafeId('min'),
        ownerUid,
        nombre: clipString(nombre, FIELD_LIMITS.nombreCorto),
        categoria: matchedCat,
        descripcion: clipString(pickField(row, [/descripcion/, /detalle/, /proposito/]), FIELD_LIMITS.descripcionMinisterio),
        liderNombre: clipString(pickField(row, [/lider/, /encargado/, /coordinador/, /responsable/]), FIELD_LIMITS.nombrePersona),
        diaReunion: clipString(pickField(row, [/dia/, /frecuencia/]), FIELD_LIMITS.horario),
        horario: clipString(pickField(row, [/hora/, /horario/]), FIELD_LIMITS.horario),
        ubicacion: clipString(pickField(row, [/ubicacion/, /lugar/, /salon/]), FIELD_LIMITS.nombrePersona),
        activo: rawActive ? !/inactivo|no|false|0/i.test(rawActive) : true,
      });
    }
    return { families: [], ministries, members: [], events: [], attendances: [], customSheet: null, skippedDuplicates, truncatedCustomRows: 0 };
  }

  if (target === 'miembros') {
    const validStatuses: MembershipStatus[] = [
      'Activo', 'Visitante', 'Nuevo Creyente', 'En Discipulado', 'Trasladado', 'Inactivo',
    ];
    const validGenders: Gender[] = ['Masculino', 'Femenino', 'Otro', 'No especificado'];

    const rawBirthDates = sheet.allRows
      .map((r) => pickField(r, [/nacimiento/, /cumple/, /f de nac/]))
      .filter(Boolean);
    const preferMDY = rawBirthDates.some((d) => {
      const m = d.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
      return Boolean(m && Number(m[1]) <= 12 && Number(m[2]) > 12);
    });

    const pool: Member[] = [...existingMembers];
    const members: Member[] = [];

    for (let idx = 0; idx < sheet.allRows.length; idx += 1) {
      const row = sheet.allRows[idx];
      const combinedName = pickField(row, [/nombres? y apellidos?/, /nombre completo/]);
      let nombres = combinedName ? '' : pickField(row, [/^nombres?$/, /primer nombre/, /^miembro$/, /persona/]);
      let apellidos = combinedName ? '' : pickField(row, [/^apellidos?$/]);

      if (combinedName) {
        const split = splitSpanishFullName(combinedName);
        nombres = split.nombres;
        apellidos = split.apellidos;
      } else {
        if (!nombres && !apellidos) continue;
        if (nombres && !apellidos && nombres.includes(' ')) {
          const split = splitSpanishFullName(nombres);
          nombres = split.nombres;
          apellidos = split.apellidos;
        }
        if (!apellidos) apellidos = 'Sin apellido';
        if (!nombres) nombres = 'Sin nombre';
      }

      const birthRes = normalizeDate(pickField(row, [/nacimiento/, /cumple/, /f de nac/]), preferMDY);
      const documentoIdentidad = clipString(
        pickField(row, [
          /numero.*documento/,
          /nro.*documento/,
          /num.*documento/,
          /identificacion/,
          /idenficacion/,
          /identidad/,
          /dni/,
          /cedula/,
          /rut/,
          /^(?!.*tipo).*documento/,
        ]),
        FIELD_LIMITS.documentoIdentidad
      );
      const rawSeq = pickField(row, [/^n$/, /^no$/, /codigo/, /nro/, /id miembro/]);
      const codigoMiembro = clipString(
        rawSeq
          ? /^\d+$/.test(rawSeq)
            ? `IBM-${rawSeq.padStart(3, '0')}`
            : rawSeq
          : `IBM-${String(existingMembers.length + members.length + 1).padStart(3, '0')}`,
        FIELD_LIMITS.codigoMiembro
      );

      const clippedNombres = clipString(nombres, FIELD_LIMITS.nombres);
      const clippedApellidos = clipString(apellidos, FIELD_LIMITS.apellidos);

      if (
        skipDuplicates &&
        isDuplicateMember(
          {
            documentoIdentidad,
            nombres: clippedNombres,
            apellidos: clippedApellidos,
            fechaNacimiento: birthRes.iso,
            codigoMiembro,
          },
          pool
        )
      ) {
        skippedDuplicates += 1;
        continue;
      }

      const direccion = clipString(pickField(row, [/direccion/, /domicilio/]), FIELD_LIMITS.direccion);
      const barrio = clipString(pickField(row, [/barrio/, /sector/, /urbanizacion/]), FIELD_LIMITS.barrio);
      const cargo = clipString(pickField(row, [/^cargo$/, /cargo ministerial/]), FIELD_LIMITS.cargo);
      const profesionOcupacion = clipString(pickField(row, [/profesion/, /ocupacion/, /oficio/]), FIELD_LIMITS.profesionOcupacion);
      const procedenciaTipo = normalizeProcedencia(pickField(row, [/^procedencia/, /local.*trans/]));
      const iglesiaProcedencia = clipString(pickField(row, [/iglesia.*procedencia/]), FIELD_LIMITS.iglesiaProcedencia);
      const lugarProcedencia = clipString(pickField(row, [/lugar.*procedencia/]), FIELD_LIMITS.lugarProcedencia);
      const discipuladoEstado = normalizeDiscipulado(pickField(row, [/discipulado/]));
      const tipoDocumento = normalizeDocumentType(pickField(row, [/tipo id/, /tipo doc/]));

      const famText = pickField(row, [/familia/, /hogar/]);
      const matchedFamily = famText
        ? existingFamilies.find((f) => normalizeKey(f.apellidoFamilia).includes(normalizeKey(famText)))
        : direccion
          ? existingFamilies.find((f) => f.direccion && normalizeKey(f.direccion) === normalizeKey(direccion))
          : undefined;

      const minText = pickField(row, [/ministerio/, /grupo/, /celula/]);
      const matchedMin = minText
        ? existingMinistries.find((m) => normalizeKey(m.nombre).includes(normalizeKey(minText)))
        : undefined;
      const ministerioId = matchedMin?.id || inferMinistryIdFromCargo(cargo, existingMinistries);

      const rawActiveCol = pickField(row, [/miembro activo/]);
      const rawStatusCol = pickField(row, [/estado membresia/, /membresia/, /condicion/]);
      let estadoMembresia: MembershipStatus = 'Activo';
      if (rawStatusCol) {
        estadoMembresia = validStatuses.find((s) => normalizeKey(s) === normalizeKey(rawStatusCol)) ?? 'Activo';
      } else if (rawActiveCol) {
        if (parseBool(rawActiveCol)) estadoMembresia = 'Activo';
        else if (discipuladoEstado === 'En Proceso') estadoMembresia = 'En Discipulado';
        else estadoMembresia = 'Inactivo';
      } else if (discipuladoEstado === 'En Proceso') {
        estadoMembresia = 'En Discipulado';
      }

      const rawGender = pickField(row, [/genero/, /sexo/]);
      const rawCivil = pickField(row, [/estado civil/, /civil/]);
      let genero: Gender =
        validGenders.find((g) => rawGender && normalizeKey(g).startsWith(normalizeKey(rawGender).slice(0, 3))) ??
        (/^m/i.test(rawGender) ? 'Masculino' : /^f/i.test(rawGender) ? 'Femenino' : 'No especificado');
      if (genero === 'No especificado' && rawCivil) {
        const nc = normalizeKey(rawCivil);
        if (/(soltera|casada|viuda|divorciada|separada)$/.test(nc)) genero = 'Femenino';
        else if (/(soltero|casado|viudo|divorciado|separado)$/.test(nc)) genero = 'Masculino';
      }

      const estadoCivil = normalizeMaritalStatus(rawCivil);
      const bautizadoVal = pickField(row, [/bautizado/]);
      const fechaBautismoRes = normalizeDate(pickField(row, [/fecha bautismo/]), preferMDY);
      const bautizado = bautizadoVal ? parseBool(bautizadoVal) : Boolean(fechaBautismoRes.iso);

      const rawNotes = pickField(row, [/nota/, /observacion/, /comentario/]);
      const extraNote = birthRes.partialHint ? `Cumpleaños parcial en planilla: ${birthRes.partialHint}` : '';
      const notasPastorales = clipString([rawNotes, extraNote].filter(Boolean).join(' · '), FIELD_LIMITS.notasPastorales);

      const rawConsent = pickField(row, [/autorizacion.*datos/, /tratamiento.*datos/, /consentimiento/]);
      const autorizacionDatos = rawConsent ? parseBool(rawConsent) : false;

      const memberObj: Member = {
        id: generateSafeId('mem'),
        ownerUid,
        codigoMiembro,
        nombres: clippedNombres,
        apellidos: clippedApellidos,
        tipoDocumento,
        documentoIdentidad,
        fechaNacimiento: birthRes.iso,
        genero,
        estadoCivil,
        telefono: clipString(pickField(row, [/telefono/, /celular/, /movil/, /whatsapp/]), FIELD_LIMITS.telefono),
        email: clipString(pickField(row, [/correo/, /email/, /mail/]), FIELD_LIMITS.email),
        direccion,
        barrio,
        profesionOcupacion,
        procedenciaTipo,
        iglesiaProcedencia,
        lugarProcedencia,
        discipuladoEstado,
        cargo,
        familiaId: matchedFamily?.id ?? '',
        rolFamiliar: clipString(pickField(row, [/rol familiar/, /parentesco/]), FIELD_LIMITS.rolFamiliar),
        estadoMembresia,
        bautizado,
        fechaBautismo: bautizado ? fechaBautismoRes.iso : '',
        fechaIngreso: normalizeDate(pickField(row, [/ingreso/, /registro/]), preferMDY).iso || today,
        ministerioId,
        notasPastorales,
        autorizacionDatos,
        fechaAutorizacionDatos: autorizacionDatos ? today : '',
        autorizacionAcudienteNombre: autorizacionDatos
          ? clipString(pickField(row, [/acudiente.*nombre/, /nombre.*acudiente/]), FIELD_LIMITS.acudienteNombre)
          : '',
        autorizacionAcudienteDocumento: autorizacionDatos
          ? clipString(pickField(row, [/acudiente.*doc/, /doc.*acudiente/]), FIELD_LIMITS.acudienteDocumento)
          : '',
      };

      members.push(memberObj);
      pool.push(memberObj);
    }

    return { families: [], ministries: [], members, events: [], attendances: [], customSheet: null, skippedDuplicates, truncatedCustomRows: 0 };
  }

  if (target === 'eventos') {
    const validTypes: EventType[] = [
      'Culto Dominical', 'Estudio Bíblico', 'Oración', 'Jóvenes', 'Conferencia', 'Bautismo', 'Reunión Administrativa', 'Especial',
    ];
    const validStatuses: EventStatus[] = ['Programado', 'En Curso', 'Finalizado', 'Cancelado'];
    const seen = new Set(existingEvents.map((e) => `${normalizeKey(e.titulo)}|${e.fecha}`));
    const events: ChurchEvent[] = [];

    for (const row of sheet.allRows) {
      const titulo = pickField(row, [/titulo/, /evento/, /culto/, /nombre/, /actividad/]);
      if (!titulo) continue;
      const fecha = normalizeDate(pickField(row, [/fecha/])).iso || today;
      const key = `${normalizeKey(titulo)}|${fecha}`;
      if (skipDuplicates && seen.has(key)) {
        skippedDuplicates += 1;
        continue;
      }
      seen.add(key);

      const rawType = pickField(row, [/tipo/, /categoria/]);
      const tipo = validTypes.find((t) => normalizeKey(t) === normalizeKey(rawType)) ?? 'Especial';
      const rawStatus = pickField(row, [/estado/]);
      const estado = validStatuses.find((s) => normalizeKey(s) === normalizeKey(rawStatus)) ?? 'Programado';
      const minText = pickField(row, [/ministerio/, /grupo/]);
      const matchedMin = minText
        ? existingMinistries.find((m) => normalizeKey(m.nombre).includes(normalizeKey(minText)))
        : undefined;

      events.push({
        id: generateSafeId('evt'),
        ownerUid,
        titulo: clipString(titulo, FIELD_LIMITS.tituloEvento),
        tipo,
        fecha,
        horaInicio: clipString(pickField(row, [/hora inicio/, /inicio/, /hora/]) || '10:00', FIELD_LIMITS.fecha),
        horaFin: clipString(pickField(row, [/hora fin/, /fin/]) || '12:00', FIELD_LIMITS.fecha),
        ubicacion: clipString(pickField(row, [/ubicacion/, /lugar/, /salon/]) || 'Templo Principal', FIELD_LIMITS.ubicacion),
        responsableNombre: clipString(pickField(row, [/responsable/, /lider/, /pastor/, /predicador/]), FIELD_LIMITS.nombrePersona),
        ministerioId: matchedMin?.id ?? '',
        estado,
        capacidadEsperada: Math.max(0, Math.min(FIELD_LIMITS.maxCapacidad, Math.round(parseNumber(pickField(row, [/capacidad/, /aforo/, /esperado/]) || '120')))),
        descripcion: clipString(pickField(row, [/descripcion/, /nota/, /detalle/]), FIELD_LIMITS.descripcion),
      });
    }
    return { families: [], ministries: [], members: [], events, attendances: [], customSheet: null, skippedDuplicates, truncatedCustomRows: 0 };
  }

  if (target === 'asistencias') {
    const fallbackEvent = existingEvents[0];
    const attendances: AttendanceRecord[] = sheet.allRows
      .map((row) => {
        const nombreAsistente = pickField(row, [/asistente/, /miembro/, /nombre/, /persona/]);
        if (!nombreAsistente) return null;
        const eventText = pickField(row, [/evento/, /culto/, /servicio/, /actividad/]);
        const matchedEvent =
          (eventText && existingEvents.find((e) => normalizeKey(e.titulo).includes(normalizeKey(eventText)))) ||
          fallbackEvent;
        if (!matchedEvent) return null;

        const matchedMember = existingMembers.find((m) =>
          normalizeKey(`${m.nombres} ${m.apellidos}`).includes(normalizeKey(nombreAsistente))
        );
        const rawPresente = pickField(row, [/presente/, /asistio/, /asistencia/]);
        const rawTipo = pickField(row, [/tipo/]);
        const tipoAsistente = /primera/i.test(rawTipo)
          ? 'Primera Vez'
          : /visitante/i.test(rawTipo) || !matchedMember
            ? 'Visitante'
            : 'Miembro';

        return {
          id: generateSafeId('ast'),
          ownerUid,
          eventoId: matchedEvent.id,
          miembroId: matchedMember?.id ?? '',
          nombreAsistente: clipString(nombreAsistente, FIELD_LIMITS.nombreAsistente),
          fecha: normalizeDate(pickField(row, [/fecha/])).iso || matchedEvent.fecha || today,
          tipoAsistente,
          presente: rawPresente ? parseBool(rawPresente) : true,
          observaciones: clipString(pickField(row, [/observacion/, /nota/]), FIELD_LIMITS.notasCortas),
        };
      })
      .filter((x): x is AttendanceRecord => x !== null);
    return { families: [], ministries: [], members: [], events: [], attendances, customSheet: null, skippedDuplicates: 0, truncatedCustomRows: 0 };
  }

  const sheetId = generateSafeId('sht');
  const columnas = sheet.columns.map((c) => clipString(c.header, 80)).slice(0, FIELD_LIMITS.maxCustomColumns);
  const limitedRows = sheet.allRows.slice(0, MAX_CUSTOM_SHEET_ROWS);
  const truncatedCustomRows = Math.max(0, sheet.allRows.length - limitedRows.length);

  const rows = limitedRows.map((row, idx) => ({
    id: generateSafeId('row'),
    ownerUid,
    sheetId,
    rowIndex: idx + 1,
    values: Object.fromEntries(columnas.map((col) => [col, clipString(row[col] ?? '', 300)])),
  }));

  const customSheet: CustomSheet = {
    id: sheetId,
    ownerUid,
    nombreHoja: clipString(sheet.sheetName, FIELD_LIMITS.nombreCorto),
    archivoOrigen: clipString(fileName, 180),
    columnas: columnas.length > 0 ? columnas : ['Columna_1'],
    totalFilas: rows.length,
    rows,
  };

  return {
    families: [],
    ministries: [],
    members: [],
    events: [],
    attendances: [],
    customSheet,
    skippedDuplicates: 0,
    truncatedCustomRows,
  };
}

function appendJsonSheet(
  workbook: import('exceljs').Workbook,
  sheetName: string,
  records: Record<string, unknown>[]
): void {
  const safeName = sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Planilla';
  const ws = workbook.addWorksheet(safeName);
  if (records.length === 0) return;

  const headers = Array.from(
    records.reduce((set, row) => {
      for (const k of Object.keys(row)) set.add(k);
      return set;
    }, new Set<string>())
  );
  ws.addRow(headers);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true };
  for (const rec of records) {
    ws.addRow(headers.map((h) => rec[h] ?? ''));
  }
}

export async function generateChurchTemplateWorkbookBuffer(): Promise<ArrayBuffer> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ekklesia Registro';

  appendJsonSheet(wb, 'Miembros', [
    {
      'N°': '1',
      'NOMBRES Y APELLIDOS': 'Andrés Felipe Mendoza Rojas',
      'TIPO ID.': 'CC',
      IDENTIFICACIÓN: '1000000001',
      'F. DE NAC.': '1988-05-14',
      GÉNERO: 'Masculino',
      DIRECCIÓN: 'Calle 10 # 15-20',
      BARRIO: 'Centro',
      'N° CELULAR': '3000000001',
      'PROFESIÓN U OCUPACIÓN': 'Docente',
      'PROCEDENCIA Local/Trans': 'Local',
      'IGLESIA DE PROCEDENCIA': 'IBM Casa de Dios',
      'LUGAR DE PROCEDENCIA': 'Valledupar',
      'DISCIPULADO SI/NO': 'SI',
      CARGO: 'Diácono',
      'BAUTIZADO SI/NO': 'SI',
      'ESTADO CIVIL': 'Casado',
      'MIEMBRO ACTIVO?': 'SI',
      'Autorización Datos': 'SI',
      Familia: 'Mendoza Torres',
    },
    {
      'N°': '2',
      'NOMBRES Y APELLIDOS': 'Laura Camila Torres Pineda',
      'TIPO ID.': 'CC',
      IDENTIFICACIÓN: '1000000002',
      'F. DE NAC.': '1991-09-22',
      GÉNERO: 'Femenino',
      DIRECCIÓN: 'Calle 10 # 15-20',
      BARRIO: 'Centro',
      'N° CELULAR': '3000000002',
      'PROFESIÓN U OCUPACIÓN': 'Contadora',
      'PROCEDENCIA Local/Trans': 'Transferido',
      'IGLESIA DE PROCEDENCIA': 'Iglesia Ejemplo',
      'LUGAR DE PROCEDENCIA': 'Valledupar',
      'DISCIPULADO SI/NO': 'En Proceso',
      CARGO: 'Alabanza',
      'BAUTIZADO SI/NO': 'SI',
      'ESTADO CIVIL': 'Casada',
      'MIEMBRO ACTIVO?': 'SI',
      'Autorización Datos': 'SI',
      Familia: 'Mendoza Torres',
    },
  ]);

  appendJsonSheet(wb, 'Familias', [
    {
      'Apellido Familia': 'Mendoza Torres',
      'Jefe de Hogar': 'Andrés Felipe Mendoza Rojas',
      Dirección: 'Calle 10 # 15-20',
      Ciudad: 'Centro — Valledupar',
      'Teléfono Hogar': '3000000001',
      Notas: 'Ejemplo de núcleo familiar ficticio',
    },
    {
      'Apellido Familia': 'Salazar Díaz',
      'Jefe de Hogar': 'Carlos Eduardo Salazar',
      Dirección: 'Carrera 20 # 8-45',
      Ciudad: 'Norte — Valledupar',
      'Teléfono Hogar': '3000000003',
      Notas: 'Ejemplo de hogar en seguimiento',
    },
  ]);

  appendJsonSheet(wb, 'Ministerios', [
    {
      Nombre: 'Alabanza y Música',
      Categoría: 'Alabanza',
      Líder: 'Laura Camila Torres Pineda',
      'Día Reunión': 'Jueves',
      Horario: '19:00 - 20:30',
      Ubicación: 'Templo Principal',
      Activo: 'Sí',
    },
    {
      Nombre: 'Diaconado',
      Categoría: 'Diaconado',
      Líder: 'Andrés Felipe Mendoza Rojas',
      'Día Reunión': 'Sábado',
      Horario: '17:00 - 18:30',
      Ubicación: 'Templo Principal',
      Activo: 'Sí',
    },
  ]);

  appendJsonSheet(wb, 'Eventos', [
    {
      Título: 'Conferencia Anual de Familias (Ejemplo)',
      Tipo: 'Conferencia',
      Fecha: getTodayLocalIso(),
      'Hora Inicio': '18:30',
      'Hora Fin': '20:30',
      Ubicación: 'Templo Principal',
      Responsable: 'Pastor Principal',
      Estado: 'Programado',
      Capacidad: 150,
    },
  ]);

  const raw = await wb.xlsx.writeBuffer();
  return raw instanceof ArrayBuffer ? raw : new Uint8Array(raw).slice().buffer;
}

export function downloadExcelBuffer(buffer: ArrayBuffer, fileName: string): void {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function exportDatabaseToExcelBuffer(data: {
  members: Member[];
  families: Family[];
  ministries: Ministry[];
  events: ChurchEvent[];
  attendances: AttendanceRecord[];
  customSheets: CustomSheet[];
}): Promise<ArrayBuffer> {
  const ExcelJS = await loadExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Ekklesia Registro';

  const familyNameById = new Map(data.families.map((f) => [f.id, f.apellidoFamilia]));
  const ministryNameById = new Map(data.ministries.map((m) => [m.id, m.nombre]));
  const eventTitleById = new Map(data.events.map((e) => [e.id, e.titulo]));

  appendJsonSheet(
    wb,
    'Miembros',
    data.members.map((m) => ({
      Código: m.codigoMiembro,
      'NOMBRES Y APELLIDOS': `${m.nombres} ${m.apellidos}`.trim(),
      Nombres: m.nombres,
      Apellidos: m.apellidos,
      'TIPO ID.': m.tipoDocumento,
      IDENTIFICACIÓN: m.documentoIdentidad,
      'F. DE NAC.': m.fechaNacimiento,
      EDAD: calculateAgeFromDate(m.fechaNacimiento) ?? '',
      GÉNERO: m.genero,
      DIRECCIÓN: m.direccion,
      BARRIO: m.barrio,
      'N° CELULAR': m.telefono,
      Email: m.email,
      'PROFESIÓN U OCUPACIÓN': m.profesionOcupacion,
      'PROCEDENCIA Local/Trans': m.procedenciaTipo,
      'IGLESIA DE PROCEDENCIA': m.iglesiaProcedencia,
      'LUGAR DE PROCEDENCIA': m.lugarProcedencia,
      'DISCIPULADO SI/NO': m.discipuladoEstado,
      CARGO: m.cargo,
      'BAUTIZADO SI/NO': m.bautizado ? 'SI' : 'NO',
      'ESTADO CIVIL': m.estadoCivil,
      'MIEMBRO ACTIVO?': m.estadoMembresia === 'Activo' ? 'SI' : 'NO',
      'Estado Membresía': m.estadoMembresia,
      Familia: familyNameById.get(m.familiaId) ?? '',
      Ministerio: ministryNameById.get(m.ministerioId) ?? '',
      'Autorización Datos': m.autorizacionDatos ? 'SI' : 'NO',
      'Fecha Autorización': m.fechaAutorizacionDatos ?? '',
      'Acudiente Nombre': m.autorizacionAcudienteNombre ?? '',
      'Acudiente Documento': m.autorizacionAcudienteDocumento ?? '',
      'Notas Pastorales': m.notasPastorales,
    }))
  );

  appendJsonSheet(
    wb,
    'Familias',
    data.families.map((f) => ({
      'Apellido Familia': f.apellidoFamilia,
      'Jefe de Hogar': f.jefeHogarNombre,
      Dirección: f.direccion,
      'Barrio / Ciudad': f.ciudad,
      'Teléfono Hogar': f.telefonoHogar,
      Notas: f.notas,
    }))
  );

  appendJsonSheet(
    wb,
    'Ministerios',
    data.ministries.map((m) => ({
      Nombre: m.nombre,
      Categoría: m.categoria,
      Líder: m.liderNombre,
      'Día Reunión': m.diaReunion,
      Horario: m.horario,
      Ubicación: m.ubicacion,
      Activo: m.activo ? 'Sí' : 'No',
      Descripción: m.descripcion,
    }))
  );

  appendJsonSheet(
    wb,
    'Eventos',
    data.events.map((e) => ({
      Título: e.titulo,
      Tipo: e.tipo,
      Fecha: e.fecha,
      'Hora Inicio': e.horaInicio,
      'Hora Fin': e.horaFin,
      Ubicación: e.ubicacion,
      Responsable: e.responsableNombre,
      Ministerio: ministryNameById.get(e.ministerioId) ?? '',
      Estado: e.estado,
      'Capacidad Esperada': e.capacidadEsperada,
      Descripción: e.descripcion,
    }))
  );

  appendJsonSheet(
    wb,
    'Asistencias',
    data.attendances.map((a) => ({
      Evento: eventTitleById.get(a.eventoId) ?? resolveAttendanceEventTitle(a.eventoId, data.events),
      Fecha: a.fecha,
      Asistente: a.nombreAsistente,
      Tipo: a.tipoAsistente,
      Presente: a.presente ? 'Sí' : 'No',
      Observaciones: a.observaciones,
    }))
  );

  for (const sheet of data.customSheets) {
    appendJsonSheet(
      wb,
      sheet.nombreHoja,
      sheet.rows.map((r) => r.values)
    );
  }

  const raw = await wb.xlsx.writeBuffer();
  return raw instanceof ArrayBuffer ? raw : new Uint8Array(raw).slice().buffer;
}
