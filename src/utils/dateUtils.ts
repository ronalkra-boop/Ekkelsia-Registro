/**
 * Local-timezone date helpers to avoid UTC day-shift bugs
 * (e.g. in Colombia UTC-5, `toISOString().slice(0, 10)` flips to tomorrow after 7:00 p. m.).
 */

export function toLocalIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayLocalIso(referenceDate: Date = new Date()): string {
  return toLocalIsoDate(referenceDate);
}

export function isIsoDateString(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
}
