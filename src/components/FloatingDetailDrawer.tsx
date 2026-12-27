import { useEffect, useMemo, useState } from 'react'
import {
  ChevronLeft,
  CloudRain,
  Download,
  Droplets,
  FileJson,
  FileSpreadsheet,
  Flame,
  History,
  Layers,
  MapPin,
  Sun,
  Wind,
} from 'lucide-react'
import type {
  BulletinPayload,
  CellForecast,
  CellsPayload,
  GridCellProperties,
  GridFeatureCollection,
  PeriodItem,
  RegionSummary,
} from '../types/forecast'
import { CATEGORY_META, formatDateID, formatSignedDelta, LEVELS, pct } from '../lib/format'
import { buildMergedGeoJSON, buildRegionsCSV, downloadFile } from '../lib/export'
import LevelBadge from './LevelBadge'
import CellHistoryChart, { HistoryLegend } from './CellHistoryChart'

export type DetailTarget =
  | { kind: 'province'; region: RegionSummary }
  | { kind: 'cell'; cell: CellForecast; info?: GridCellProperties }

interface Props {
  target: DetailTarget
  grid: GridFeatureCollection
  cells: CellsPayload
  regions: RegionSummary[]
  bulletin: BulletinPayload
  period: PeriodItem
  activeKabupatenId?: string | null
  onSelectKabupaten?: (kabId: string) => void
  onClose: () => void
  isMobileSheet?: boolean
}

const DRIVER_HELP: Record<string, string> = {
  'Hari api VIIRS (16h)': 'Jumlah hari terdeteksi hotspot selama jendela input',
  'Piksel api VIIRS': 'Jumlah piksel hotspot aktif di dalam sel 32 km',
  'Sel tetangga berapi': 'Jumlah sel tetangga yang mengalami api aktif',
  'Jarak api terdekat (km)': 'Jarak ke hotspot terdekat pada periode input',
  'Drought Code (FWI)': 'Indeks kekeringan bahan bakar dalam (semakin tinggi = semakin kering)',
  'Hari kering beruntun': 'Jumlah hari berturut-turut tanpa hujan berarti',
  'Anomali hujan 96h (z)': 'Z-score curah hujan 96 hari vs normal (negatif = lebih kering)',
  'Fraksi lahan gambut': 'Proporsi tutupan lahan gambut di dalam sel',
  'Anomali suhu LST (z)': 'Z-score suhu permukaan daratan (positif = lebih panas)',
  'Anomali kelengasan tanah (z)': 'Z-score kelembapan tanah ERA5-Land (negatif = lebih kering)',
  'Histori api tahunan (%)': 'Frekuensi historis hotspot tahunan pada sel ini',
}

function DriverIcon({ name }: { name: string }) {
  const cls = 'h-3.5 w-3.5 text-slate-500'
  if (/viirs|api|tetangga|jarak/i.test(name)) return <Flame className={cls} aria-hidden />
  if (/hujan|rain/i.test(name)) return <CloudRain className={cls} aria-hidden />
  if (/kelengasan|kelembapan|soil/i.test(name)) return <Droplets className={cls} aria-hidden />
  if (/suhu|lst|kering|drought/i.test(name)) return <Sun className={cls} aria-hidden />
  if (/gambut|peat/i.test(name)) return <Layers className={cls} aria-hidden />
  if (/histori|clim/i.test(name)) return <History className={cls} aria-hidden />
  return <Wind className={cls} aria-hidden />
}

function ProgressBarRow({ label, pctValue, color }: { label: string; pctValue: number; color: string }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pctValue)))
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-slate-600">{label}</span>
        <span className="font-semibold text-slate-900 tabular-nums">{clamped}%</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden>
        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${clamped}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

function ProvinceSparkBars({ values }: { values: number[] }) {
  const W = 310
  const H = 108
  const top = 18
  const bottom = 20
  const left = 28
  const plotH = H - top - bottom
  const maxVal = Math.max(1, ...values)
  const n = values.length
  const slot = (W - left - 6) / Math.max(1, n)
  const bw = Math.min(28, slot * 0.56)
  const labels = ['P−4', 'P−3', 'P−2', 'Lalu', 'Ini']
  const y = (v: number) => top + plotH * (1 - v / maxVal)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Riwayat perkiraan sel terdampak 5 periode">
      {[0, maxVal / 2, maxVal].map((tick, idx) => (
        <g key={idx}>
          <line x1={left} x2={W - 4} y1={y(tick)} y2={y(tick)} stroke="#F1F5F9" strokeWidth={1} />
          <text x={left - 4} y={y(tick) + 3} textAnchor="end" fontSize={8.5} fill="#94A3B8" className="tabular-nums">
            {tick.toFixed(0)}
          </text>
        </g>
      ))}
      {values.map((v, i) => {
        const cx = left + slot * i + slot / 2
        const last = i === n - 1
        return (
          <g key={i}>
            <rect
              x={cx - bw / 2}
              y={y(v)}
              width={bw}
              height={Math.max(2, plotH * (v / maxVal))}
              rx={3}
              fill={last ? '#16A34A' : '#94A3B8'}
              opacity={last ? 1 : 0.4}
            />
            <text x={cx} y={y(v) - 4} textAnchor="middle" fontSize={9} fontWeight={600} fill="#334155" className="tabular-nums">
              {v.toFixed(1)}
            </text>
            <text x={cx} y={H - 5} textAnchor="middle" fontSize={8.5} fill="#64748B">
              {labels[i] ?? ''}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

export default function FloatingDetailDrawer({
  target,
  grid,
  cells,
  regions,
  bulletin,
  period,
  activeKabupatenId,
  onSelectKabupaten,
  onClose,
  isMobileSheet = false,
}: Props) {
  const [dlOpen, setDlOpen] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const provinceStats = useMemo(() => {
    if (target.kind !== 'province') return null
    const reg = target.region
    const cellById = new Map(cells.cells.map((c) => [c.cell_id, c]))
    const provFeats = grid.features.filter((f) => f.properties.province_id === reg.region_id)

    let maxP = 0
    let peatSum = 0
    const landCounts = new Map<string, number>()
    const driverTotals = new Map<string, { score: number; sum: number; count: number }>()

    for (const f of provFeats) {
      peatSum += f.properties.peat_pct
      const lc = f.properties.land_cover
      landCounts.set(lc, (landCounts.get(lc) ?? 0) + 1)

      const cf = cellById.get(f.properties.cell_id)
      if (cf) {
        if (cf.p > maxP) maxP = cf.p
        if (cf.p >= 0.15) {
          cf.drivers.slice(0, 3).forEach((d, idx) => {
            const cur = driverTotals.get(d.name) ?? { score: 0, sum: 0, count: 0 }
            cur.score += 3 - idx
            cur.sum += d.value
            cur.count += 1
            driverTotals.set(d.name, cur)
          })
        }
      }
    }

    const avgPeat = provFeats.length ? peatSum / provFeats.length : 0
    const topLand = [...landCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Campuran'
    const landLabel = avgPeat >= 0.25 ? `Gambut & ${topLand.split(' ')[0]}` : topLand

    const topDrivers = [...driverTotals.entries()]
      .sort((a, b) => b[1].score - a[1].score)
      .slice(0, 3)
      .map(([name, stat]) => ({
        name,
        value: Number((stat.sum / Math.max(1, stat.count)).toFixed(1)),
      }))

    const spark = reg.sparkline
    const delta = spark.length >= 2 ? spark[spark.length - 1] - spark[spark.length - 2] : 0
    const sortedKids = [...(reg.children ?? [])].sort(
      (a, b) => LEVELS[b.level].rank - LEVELS[a.level].rank || b.expected_cells - a.expected_cells,
    )

    return { maxP, avgPeat, landLabel, topDrivers, delta, sortedKids }
  }, [target, grid, cells])

  const dlGeo = () => {
    downloadFile(
      JSON.stringify(buildMergedGeoJSON(grid, cells)),
      `prediksi-grid-${period.target_start}.geojson`,
      'application/geo+json',
    )
    setDlOpen(false)
  }

  const dlCsv = () => {
    downloadFile(
      buildRegionsCSV(regions, period.target_start),
      `ringkasan-wilayah-${period.target_start}.csv`,
      'text/csv;charset=utf-8',
    )
    setDlOpen(false)
  }

  const containerCls = isMobileSheet
    ? 'animate-fade-in flex flex-col bg-white'
    : 'animate-drawer-in pointer-events-auto flex max-h-[calc(100vh-32px)] w-[340px] xl:w-[360px] flex-col rounded-2xl border border-slate-200/70 bg-white/95 shadow-[0_12px_32px_rgba(15,23,42,0.08)] backdrop-blur-md'

  const headerTitle =
    target.kind === 'province' ? target.region.name : `Sel ${target.cell.cell_id}`
  const headerSub =
    target.kind === 'province'
      ? `${target.region.children?.length ?? 0} kabupaten/kota`
      : target.info
        ? `${target.info.kabupaten}, ${target.info.province}`
        : 'Detail grid 32×32 km'

  const activeLevel = target.kind === 'province' ? target.region.level : target.cell.level
  const levelMeta = LEVELS[activeLevel]

  return (
    <aside aria-label={`Detail ${headerTitle}`} className={containerCls}>
      {/* Sticky Header */}
      <div className="relative flex shrink-0 items-start justify-between gap-2 border-b border-slate-100 px-4 py-3.5">
        <div className="flex min-w-0 items-start gap-2">
          <button
            type="button"
            onClick={onClose}
            aria-label="Kembali"
            className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 truncate text-base font-semibold text-slate-900">
              {target.kind === 'cell' && <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-600" aria-hidden />}
              <span className="truncate">{headerTitle}</span>
            </h2>
            <p className="truncate text-xs text-slate-500">{headerSub}</p>
          </div>
        </div>

        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setDlOpen((v) => !v)}
            aria-expanded={dlOpen}
            aria-label="Unduh data periode ini"
            title="Unduh GeoJSON / CSV"
            className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
          </button>
          {dlOpen && (
            <div className="animate-fade-in absolute right-0 top-8 z-30 w-48 rounded-xl border border-slate-200/80 bg-white p-1.5 shadow-xl">
              <button
                type="button"
                onClick={dlGeo}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 transition-colors hover:bg-slate-50"
              >
                <FileJson className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                Unduh GeoJSON (.geojson)
              </button>
              <button
                type="button"
                onClick={dlCsv}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-slate-700 transition-colors hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" aria-hidden />
                Unduh CSV Wilayah (.csv)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className={isMobileSheet ? 'space-y-4 px-4 py-4' : 'panel-scroll flex-1 space-y-4 overflow-y-auto px-4 py-4'}>
        {/* Status & Narrative */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <LevelBadge level={activeLevel} variant="pill" />
            <span className="text-[11px] text-slate-400 tabular-nums">
              Terbit {formatDateID(bulletin.issued_at)}
            </span>
          </div>

          {target.kind === 'province' && provinceStats ? (
            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              Status <strong className="font-semibold text-slate-900">{levelMeta.label}</strong> dengan perkiraan{' '}
              <span className="font-medium text-slate-900 tabular-nums">{target.region.expected_cells.toFixed(1)} sel</span>{' '}
              terdampak. Konsentrasi risiko tertinggi berada di{' '}
              {provinceStats.sortedKids
                .slice(0, 2)
                .map((k) => k.name)
                .join(' dan ')}.
            </p>
          ) : target.kind === 'cell' ? (
            <p className="mt-2.5 text-xs leading-relaxed text-slate-600">
              Probabilitas hotspot{' '}
              <strong className="font-semibold text-slate-900 tabular-nums">{pct(target.cell.p, 1)}</strong> (status{' '}
              <strong className="font-semibold text-slate-900">{levelMeta.label}</strong>).{' '}
              {CATEGORY_META[target.cell.category].desc}
            </p>
          ) : null}
        </div>

        {/* 2x2 Micro-Cards (Flat, No Borders) */}
        {target.kind === 'province' && provinceStats ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Perkiraan Sel</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                {target.region.expected_cells.toFixed(1)} sel
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Zona Kritis</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                {target.region.n_awas} Awas, {target.region.n_siaga} Siaga
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Tren Periode</div>
              <div
                className={`mt-0.5 text-sm font-semibold tabular-nums ${
                  target.region.trend === 'naik'
                    ? 'text-[#DC2626]'
                    : target.region.trend === 'turun'
                      ? 'text-[#16A34A]'
                      : 'text-slate-800'
                }`}
              >
                {target.region.trend === 'naik' ? 'Naik' : target.region.trend === 'turun' ? 'Turun' : 'Tetap'} (
                {formatSignedDelta(provinceStats.delta, 1)})
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Dominasi Lahan</div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900" title={provinceStats.landLabel}>
                {provinceStats.landLabel}
              </div>
            </div>
          </div>
        ) : target.kind === 'cell' ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Probabilitas</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                {pct(target.cell.p, 1)}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Lahan Gambut</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                {target.info ? pct(target.info.peat_pct, 0) : '–'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Situasi Api</div>
              <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                {CATEGORY_META[target.cell.category].label}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50/80 p-3">
              <div className="text-[11px] text-slate-400">Periode Lalu</div>
              <div className="mt-0.5 text-base font-semibold text-slate-900 tabular-nums">
                {pct(target.cell.p_prev, 1)}
              </div>
            </div>
          </div>
        ) : null}

        {/* Progress Bars Indikator Risiko */}
        <section className="space-y-2.5 border-t border-slate-100 pt-3">
          <h3 className="text-xs font-semibold text-slate-900">Indikator Risiko</h3>
          {target.kind === 'province' && provinceStats ? (
            <>
              <ProgressBarRow
                label="Probabilitas Puncak Wilayah"
                pctValue={provinceStats.maxP * 100}
                color={levelMeta.color}
              />
              <ProgressBarRow
                label="Rata-rata Lahan Gambut"
                pctValue={provinceStats.avgPeat * 100}
                color="#EA580C"
              />
              <ProgressBarRow
                label="Cakupan Data Satelit VIIRS"
                pctValue={cells.viirs_coverage * 100}
                color="#16A34A"
              />
            </>
          ) : target.kind === 'cell' ? (
            <>
              <ProgressBarRow
                label="Probabilitas Hotspot"
                pctValue={target.cell.p * 100}
                color={levelMeta.color}
              />
              <ProgressBarRow
                label="Proporsi Lahan Gambut"
                pctValue={(target.info?.peat_pct ?? 0) * 100}
                color="#EA580C"
              />
              <ProgressBarRow
                label="Cakupan Data Satelit VIIRS"
                pctValue={cells.viirs_coverage * 100}
                color="#16A34A"
              />
            </>
          ) : null}
        </section>

        {/* Top 3 SHAP Drivers */}
        <section className="border-t border-slate-100 pt-3">
          <h3 className="mb-2 text-xs font-semibold text-slate-900">Faktor Pendorong Utama</h3>
          <ul className="space-y-1.5">
            {(target.kind === 'cell' ? target.cell.drivers.slice(0, 3) : provinceStats?.topDrivers ?? []).map(
              (d, i) => (
                <li
                  key={d.name}
                  className="flex items-start justify-between gap-2 rounded-xl bg-slate-50/80 px-3 py-2"
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-white">
                      <DriverIcon name={d.name} />
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-800">{d.name}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        Nilai: <span className="font-semibold text-slate-700">{d.value}</span>
                        {DRIVER_HELP[d.name] ? ` · ${DRIVER_HELP[d.name]}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-400 tabular-nums">
                    #{i + 1}
                  </span>
                </li>
              ),
            )}
          </ul>
        </section>

        {/* Mini Grafik Riwayat 5 Periode */}
        <section className="border-t border-slate-100 pt-3">
          <h3 className="mb-1.5 text-xs font-semibold text-slate-900">
            {target.kind === 'cell' ? 'Riwayat Prediksi vs Aktual (5 Periode)' : 'Riwayat Perkiraan Sel (5 Periode)'}
          </h3>
          {target.kind === 'cell' ? (
            <>
              <CellHistoryChart
                history={target.cell.history}
                observed={target.cell.observed_history}
                threshold={cells.threshold}
                labels={['P−4', 'P−3', 'P−2', 'Lalu', 'Ini']}
              />
              <HistoryLegend />
            </>
          ) : (
            <ProvinceSparkBars values={target.region.sparkline} />
          )}
        </section>

        {/* Daftar Kabupaten (klik untuk fokus di peta) */}
        {target.kind === 'province' && provinceStats && provinceStats.sortedKids.length > 0 && (
          <section className="border-t border-slate-100 pt-3">
            <h3 className="mb-2 text-xs font-semibold text-slate-900">Rincian Kabupaten</h3>
            <ul className="divide-y divide-slate-100/80">
              {provinceStats.sortedKids.map((k) => {
                const active = activeKabupatenId === k.region_id
                return (
                  <li key={k.region_id}>
                    <button
                      type="button"
                      onClick={() => onSelectKabupaten?.(k.region_id)}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-xs transition-colors ${
                        active ? 'bg-emerald-50/80 text-emerald-800' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: LEVELS[k.level].color }}
                          aria-hidden
                        />
                        <span className="truncate font-medium text-slate-800">{k.name}</span>
                      </span>
                      <span className="shrink-0 text-slate-500 tabular-nums">
                        {k.expected_cells.toFixed(1)} sel
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </aside>
  )
}
