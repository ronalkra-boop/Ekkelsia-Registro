import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Calendar, Users } from 'lucide-react';
import type { AttendanceRecord, AttendanceSession, Member } from '../../types/church';
import {
  buildAttendanceAnalyticsReport,
  type PeriodAttendancePoint,
  type ReportGranularity,
  type StatsServiceFilter,
} from '../../utils/attendanceAnalytics';

interface AttendanceStatsTabProps {
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  members: Member[];
  onGoToTakeAttendance: () => void;
}

type PopulationKey = 'mujeres' | 'hombres' | 'jovenes' | 'ninos' | 'visitantes';

interface PopulationMeta {
  key: PopulationKey;
  label: string;
  shortLabel: string;
  hint: string;
  color: string;
  bgClass: string;
  textClass: string;
  borderClass: string;
}

const POPULATIONS: PopulationMeta[] = [
  {
    key: 'mujeres',
    label: 'Mujeres',
    shortLabel: 'Mujeres',
    hint: 'Adultas (> 25 años)',
    color: '#be185d', // rose-700
    bgClass: 'bg-rose-50',
    textClass: 'text-rose-800',
    borderClass: 'border-rose-200',
  },
  {
    key: 'hombres',
    label: 'Hombres',
    shortLabel: 'Hombres',
    hint: 'Adultos (> 25 años)',
    color: '#1e3a8a', // blue-900
    bgClass: 'bg-blue-50',
    textClass: 'text-blue-900',
    borderClass: 'border-blue-200',
  },
  {
    key: 'jovenes',
    label: 'Jóvenes',
    shortLabel: 'Jóvenes',
    hint: '18 a 25 años',
    color: '#6d28d9', // violet-700
    bgClass: 'bg-violet-50',
    textClass: 'text-violet-800',
    borderClass: 'border-violet-200',
  },
  {
    key: 'ninos',
    label: 'Niños',
    shortLabel: 'Niños',
    hint: '0 a 17 años',
    color: '#d97706', // amber-600
    bgClass: 'bg-amber-50',
    textClass: 'text-amber-800',
    borderClass: 'border-amber-200',
  },
  {
    key: 'visitantes',
    label: 'Visitantes',
    shortLabel: 'Visitantes',
    hint: 'Invitados y 1ª vez',
    color: '#047857', // emerald-700
    bgClass: 'bg-emerald-50',
    textClass: 'text-emerald-800',
    borderClass: 'border-emerald-200',
  },
];

const SERVICE_FILTERS: { id: StatsServiceFilter; label: string }[] = [
  { id: 'todos', label: 'Todos los cultos' },
  { id: 'svc_escuela_dominical', label: 'Escuela Dominical' },
  { id: 'svc_culto_oracion', label: 'Culto de Oración' },
  { id: 'especiales', label: 'Eventos especiales' },
];

const GRANULARITY_OPTIONS: { id: ReportGranularity; label: string }[] = [
  { id: 'semanal', label: 'Semanal' },
  { id: 'mensual', label: 'Mensual' },
  { id: 'anual', label: 'Anual' },
];

function pct(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 100);
}

export function AttendanceStatsTab({
  sessions,
  records,
  members,
  onGoToTakeAttendance,
}: AttendanceStatsTabProps) {
  const currentYear = String(new Date().getFullYear());
  const [granularity, setGranularity] = useState<ReportGranularity>('mensual');
  const [serviceFilter, setServiceFilter] = useState<StatsServiceFilter>('todos');
  const [selectedYear, setSelectedYear] = useState<string>(currentYear);
  const [focusedPopulation, setFocusedPopulation] = useState<PopulationKey | 'todas'>('todas');
  const [selectedPeriodKey, setSelectedPeriodKey] = useState<string | null>(null);

  const report = useMemo(
    () =>
      buildAttendanceAnalyticsReport({
        sessions,
        records,
        members,
        granularity,
        serviceFilter,
        selectedYear,
      }),
    [sessions, records, members, granularity, serviceFilter, selectedYear]
  );

  // Default selected period to the most recent period that has data
  useEffect(() => {
    const withData = report.series.filter((p) => p.sessionsCount > 0);
    if (withData.length > 0) {
      setSelectedPeriodKey(withData[withData.length - 1].periodKey);
    } else {
      setSelectedPeriodKey(report.series[0]?.periodKey ?? null);
    }
  }, [report.granularity, report.year, serviceFilter, report.sessionsCount]);

  const activePoint: PeriodAttendancePoint | null = useMemo(() => {
    if (!selectedPeriodKey) return null;
    return report.series.find((p) => p.periodKey === selectedPeriodKey) ?? null;
  }, [report.series, selectedPeriodKey]);

  const visiblePopulations = useMemo(
    () =>
      focusedPopulation === 'todas'
        ? POPULATIONS
        : POPULATIONS.filter((p) => p.key === focusedPopulation),
    [focusedPopulation]
  );

  const chartSeries = useMemo(() => {
    if (granularity === 'semanal' && report.series.length > 12) {
      return report.series.slice(-12);
    }
    return report.series;
  }, [granularity, report.series]);

  const maxChartValue = useMemo(() => {
    let max = 0;
    for (const point of chartSeries) {
      const value =
        focusedPopulation === 'todas'
          ? point.mujeres + point.hombres + point.jovenes + point.ninos + point.visitantes
          : point[focusedPopulation];
      if (value > max) max = value;
    }
    return Math.max(max, 4);
  }, [chartSeries, focusedPopulation]);

  // Donut chart segments
  const donutSegments = useMemo(() => {
    const totalPop =
      report.totals.mujeres +
      report.totals.hombres +
      report.totals.jovenes +
      report.totals.ninos +
      report.totals.visitantes;

    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    let accumulated = 0;

    return POPULATIONS.map((pop) => {
      const value = report.totals[pop.key];
      const fraction = totalPop > 0 ? value / totalPop : 0;
      const length = fraction * circumference;
      const offset = -accumulated;
      accumulated += length;
      return {
        ...pop,
        value,
        percent: pct(value, totalPop),
        dashArray: `${length} ${circumference}`,
        dashOffset: offset,
      };
    });
  }, [report.totals]);

  const tableRows = useMemo(
    () => [...report.series].filter((p) => p.sessionsCount > 0).reverse(),
    [report.series]
  );

  return (
    <div className="space-y-5" data-testid="attendance-stats-view">
      {/* Controles de período y culto */}
      <section className="bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Estadísticas e informes por población
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Comportamiento semanal, mensual y anual calculado desde actas de asistencia guardadas.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md"
              role="group"
              aria-label="Periodicidad del informe"
            >
              {GRANULARITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setGranularity(opt.id)}
                  aria-pressed={granularity === opt.id}
                  className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                    granularity === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {granularity !== 'anual' && (
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <span className="sr-only">Año</span>
                <select
                  aria-label="Seleccionar año"
                  value={report.year}
                  onChange={(e) => setSelectedYear(e.target.value)}
                  className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md text-slate-800"
                >
                  {report.availableYears.map((yr) => (
                    <option key={yr} value={yr}>
                      {yr}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100"
          role="group"
          aria-label="Filtrar estadísticas por tipo de culto"
        >
          {SERVICE_FILTERS.map((flt) => (
            <button
              key={flt.id}
              type="button"
              onClick={() => setServiceFilter(flt.id)}
              aria-pressed={serviceFilter === flt.id}
              className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors ${
                serviceFilter === flt.id
                  ? 'bg-blue-900 text-white border-blue-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {flt.label}
            </button>
          ))}
        </div>
      </section>

      {report.sessionsCount === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 sm:p-10 text-center space-y-3">
          <BarChart3 className="w-8 h-8 text-slate-300 mx-auto" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-slate-900">
              No hay actas guardadas para este filtro
              {granularity !== 'anual' ? ` en ${report.year}` : ''}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Cuando registres y guardes la asistencia de un culto en «Tomar asistencia», los gráficos semanales, mensuales y anuales por población se actualizarán automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoToTakeAttendance}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-900 hover:bg-blue-800 rounded-md"
          >
            Ir a tomar asistencia
          </button>
        </div>
      ) : (
        <>
          {/* Resumen general + tarjetas por población */}
          <section aria-label="Resumen por población" className="space-y-3">
            <div className="bg-blue-950 text-white rounded-lg p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-xs text-blue-200 font-medium">
                  {granularity === 'anual'
                    ? 'Consolidado histórico anual'
                    : `Consolidado ${granularity === 'semanal' ? 'semanal' : 'mensual'} · ${report.year}`}
                </p>
                <div className="flex items-baseline gap-3 mt-1">
                  <span className="text-2xl sm:text-3xl font-semibold font-mono tabular-nums">
                    {report.totals.total}
                  </span>
                  <span className="text-xs text-blue-200">
                    asistencias en {report.sessionsCount}{' '}
                    {report.sessionsCount === 1 ? 'culto guardado' : 'cultos guardados'}
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-5 text-xs border-t border-blue-800/70 pt-2.5 sm:border-t-0 sm:pt-0">
                <div>
                  <span className="text-blue-200 block">Promedio / culto</span>
                  <span className="text-lg font-semibold font-mono tabular-nums">
                    {report.averages.total}
                  </span>
                </div>
                <div>
                  <span className="text-blue-200 block">Total Femenino</span>
                  <span className="text-lg font-semibold font-mono tabular-nums">
                    {report.totals.totalFemenino}
                  </span>
                </div>
                <div>
                  <span className="text-blue-200 block">Total Masculino</span>
                  <span className="text-lg font-semibold font-mono tabular-nums">
                    {report.totals.totalMasculino}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              {POPULATIONS.map((pop) => {
                const count = report.totals[pop.key];
                const avg = report.averages[pop.key];
                const share = pct(count, report.totals.total);
                const isFocused = focusedPopulation === pop.key;
                return (
                  <button
                    key={pop.key}
                    type="button"
                    onClick={() =>
                      setFocusedPopulation((prev) => (prev === pop.key ? 'todas' : pop.key))
                    }
                    aria-pressed={isFocused}
                    className={`text-left bg-white border rounded-lg p-3.5 transition-all ${
                      isFocused
                        ? `${pop.borderClass} ring-2 ring-blue-900/15`
                        : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: pop.color }}
                        />
                        {pop.label}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {share}%
                      </span>
                    </div>
                    <p className="mt-2 text-2xl font-semibold font-mono text-slate-900 tabular-nums">
                      {count}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                      Prom: {avg}/culto · {pop.hint}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Gráficos principales: Evolución temporal + Distribución */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Gráfico de barras apiladas */}
            <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Comportamiento {granularity === 'semanal' ? 'semanal' : granularity === 'mensual' ? 'mensual' : 'anual'} de asistencia
                  </h3>
                  <p className="text-xs text-slate-500">
                    Toca una barra para ver el detalle exacto por población.
                    {granularity === 'semanal' && report.series.length > 12
                      ? ' Mostrando las últimas 12 semanas.'
                      : ''}
                  </p>
                </div>
                {focusedPopulation !== 'todas' && (
                  <button
                    type="button"
                    onClick={() => setFocusedPopulation('todas')}
                    className="self-start text-xs font-medium text-blue-800 hover:text-blue-900"
                  >
                    Ver todas las poblaciones
                  </button>
                )}
              </div>

              {/* Leyenda interactiva */}
              <div className="flex flex-wrap items-center gap-2">
                {POPULATIONS.map((pop) => {
                  const active = focusedPopulation === 'todas' || focusedPopulation === pop.key;
                  return (
                    <button
                      key={pop.key}
                      type="button"
                      onClick={() =>
                        setFocusedPopulation((prev) => (prev === pop.key ? 'todas' : pop.key))
                      }
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium border transition-opacity ${
                        active
                          ? 'bg-slate-50 border-slate-200 text-slate-800'
                          : 'bg-white border-slate-100 text-slate-400 opacity-60'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: pop.color }}
                      />
                      {pop.shortLabel}
                    </button>
                  );
                })}
              </div>

              {/* SVG Chart */}
              <div className="overflow-x-auto pb-1">
                <div className="min-w-[320px]">
                  <svg
                    viewBox={`0 0 ${Math.max(chartSeries.length * 46 + 44, 340)} 210`}
                    className="w-full h-52 select-none"
                    role="img"
                    aria-label="Gráfico de comportamiento de asistencia por población"
                  >
                    {/* Líneas guía horizontales */}
                    {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y = 170 - ratio * 145;
                      const tickVal = Math.round(maxChartValue * ratio);
                      return (
                        <g key={ratio}>
                          <line
                            x1={34}
                            y1={y}
                            x2={Math.max(chartSeries.length * 46 + 34, 330)}
                            y2={y}
                            stroke="#e2e8f0"
                            strokeDasharray={ratio === 0 ? undefined : '3 3'}
                          />
                          <text
                            x={28}
                            y={y + 3}
                            textAnchor="end"
                            fontSize="9"
                            fill="#64748b"
                            fontFamily="monospace"
                          >
                            {tickVal}
                          </text>
                        </g>
                      );
                    })}

                    {/* Barras apiladas */}
                    {chartSeries.map((point, idx) => {
                      const barWidth = 26;
                      const x = 44 + idx * 46;
                      const isSelected = activePoint?.periodKey === point.periodKey;
                      let currentY = 170;

                      const totalVisible = visiblePopulations.reduce(
                        (sum, pop) => sum + point[pop.key],
                        0
                      );

                      return (
                        <g
                          key={point.periodKey}
                          onClick={() => setSelectedPeriodKey(point.periodKey)}
                          className="cursor-pointer"
                        >
                          {isSelected && (
                            <rect
                              x={x - 5}
                              y={14}
                              width={barWidth + 10}
                              height={162}
                              rx={4}
                              fill="#eff6ff"
                              stroke="#bfdbfe"
                            />
                          )}

                          {visiblePopulations.map((pop) => {
                            const val = point[pop.key];
                            if (val <= 0) return null;
                            const segH = (val / maxChartValue) * 145;
                            currentY -= segH;
                            return (
                              <rect
                                key={pop.key}
                                x={x}
                                y={currentY}
                                width={barWidth}
                                height={Math.max(segH, 1.5)}
                                fill={pop.color}
                                rx={1.5}
                              />
                            );
                          })}

                          {totalVisible > 0 && (
                            <text
                              x={x + barWidth / 2}
                              y={Math.max(currentY - 4, 12)}
                              textAnchor="middle"
                              fontSize="9"
                              fontWeight="600"
                              fill="#0f172a"
                              fontFamily="monospace"
                            >
                              {totalVisible}
                            </text>
                          )}

                          <text
                            x={x + barWidth / 2}
                            y={188}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight={isSelected ? '700' : '500'}
                            fill={isSelected ? '#1e3a8a' : '#475569'}
                          >
                            {point.shortLabel}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </div>

              {/* Detalle del período seleccionado */}
              {activePoint && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">{activePoint.label}</span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {activePoint.total} asistencias · {activePoint.sessionsCount}{' '}
                      {activePoint.sessionsCount === 1 ? 'culto' : 'cultos'} (prom.{' '}
                      {activePoint.averagePerSession})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {POPULATIONS.map((pop) => (
                      <div
                        key={pop.key}
                        className="bg-white border border-slate-200 rounded px-2.5 py-1.5 flex items-center justify-between"
                      >
                        <span className="text-slate-600 flex items-center gap-1.5">
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: pop.color }}
                          />
                          {pop.shortLabel}
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {activePoint[pop.key]}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Gráfico de anillo: Distribución por población */}
            <section className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-4 sm:p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-900" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Distribución por población
                  </h3>
                  <p className="text-xs text-slate-500">Proporción acumulada del período</p>
                </div>
              </div>

              <div className="flex items-center justify-center py-1">
                <div className="relative w-36 h-36">
                  <svg viewBox="0 0 140 140" className="w-full h-full -rotate-90">
                    <circle
                      cx="70"
                      cy="70"
                      r="52"
                      fill="none"
                      stroke="#f1f5f9"
                      strokeWidth="18"
                    />
                    {donutSegments.map(
                      (seg) =>
                        seg.value > 0 && (
                          <circle
                            key={seg.key}
                            cx="70"
                            cy="70"
                            r="52"
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="18"
                            strokeDasharray={seg.dashArray}
                            strokeDashoffset={seg.dashOffset}
                          />
                        )
                    )}
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                    <span className="text-xl font-semibold font-mono text-slate-900 tabular-nums">
                      {report.totals.total}
                    </span>
                    <span className="text-[11px] text-slate-500">Asistentes</span>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                {donutSegments.map((seg) => (
                  <div key={seg.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: seg.color }}
                        />
                        {seg.label}
                      </span>
                      <span className="font-mono text-slate-900 tabular-nums">
                        {seg.value} <span className="text-slate-500">({seg.percent}%)</span>
                      </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${seg.percent}%`,
                          backgroundColor: seg.color,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Tabla / tarjetas de reporte detallado */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Detalle del reporte{' '}
                {granularity === 'semanal'
                  ? 'semanal'
                  : granularity === 'mensual'
                    ? 'mensual'
                    : 'anual'}
              </h3>
              <span className="text-xs text-slate-500 tabular-nums">
                {tableRows.length} {tableRows.length === 1 ? 'período' : 'períodos'} con registro
              </span>
            </div>

            {/* Tarjetas móviles */}
            <div className="md:hidden divide-y divide-slate-200">
              {tableRows.map((row) => (
                <article key={row.periodKey} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{row.label}</span>
                    <span className="text-xs font-mono font-semibold text-blue-900 tabular-nums">
                      {row.total} total ({row.sessionsCount}{' '}
                      {row.sessionsCount === 1 ? 'culto' : 'cultos'})
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px] text-slate-600 tabular-nums">
                    <span>Mujeres: {row.mujeres}</span>
                    <span>Hombres: {row.hombres}</span>
                    <span>Jóvenes: {row.jovenes}</span>
                    <span>Niños: {row.ninos}</span>
                    <span>Visitantes: {row.visitantes}</span>
                    <span>Prom: {row.averagePerSession}</span>
                  </div>
                </article>
              ))}
            </div>

            {/* Tabla escritorio */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <th className="py-2.5 px-5 font-medium">Período</th>
                    <th className="py-2.5 px-3 font-medium text-right">Cultos</th>
                    <th className="py-2.5 px-3 font-medium text-right">Mujeres</th>
                    <th className="py-2.5 px-3 font-medium text-right">Hombres</th>
                    <th className="py-2.5 px-3 font-medium text-right">Jóvenes</th>
                    <th className="py-2.5 px-3 font-medium text-right">Niños</th>
                    <th className="py-2.5 px-3 font-medium text-right">Visitantes</th>
                    <th className="py-2.5 px-5 font-medium text-right">Total (Prom.)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {tableRows.map((row) => (
                    <tr key={row.periodKey} className="hover:bg-slate-50/75">
                      <td className="py-2.5 px-5 font-medium text-slate-900">{row.label}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600">
                        {row.sessionsCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-rose-800">
                        {row.mujeres}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-blue-900">
                        {row.hombres}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-violet-800">
                        {row.jovenes}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-700">
                        {row.ninos}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-800">
                        {row.visitantes}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono font-semibold text-slate-900">
                        {row.total}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          ({row.averagePerSession})
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}