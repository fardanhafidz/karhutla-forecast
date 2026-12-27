import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  CloudRain,
  ExternalLink,
  Flame,
  Loader2,
  MinusCircle,
  RefreshCw,
  Satellite,
  Thermometer,
  Wind,
  XCircle,
} from 'lucide-react'
import type { PipelineStatusPayload } from '../types/forecast'
import { useForecast } from '../context/ForecastContext'
import { loadPipelineStatus } from '../lib/data'
import { formatDateID, formatDateShort, formatPeriodRange } from '../lib/format'
import {
  clearPipelineCache,
  CRON_EXPR,
  fetchRunJobs,
  fetchWorkflowRuns,
  formatCountdown,
  formatDateTimeWIB,
  formatDurationSec,
  formatRelativeID,
  getNextCronRuns,
  GH_ACTIONS_URL,
  mapStepsToPhases,
  runDisplayStatus,
  runDurationSec,
  type GHWorkflowJob,
  type GHWorkflowRun,
  type PhaseStatus,
} from '../lib/pipelineMonitor'

const STATUS_META: Record<
  PhaseStatus,
  { label: string; pill: string; iconCls: string; Icon: typeof CheckCircle2 }
> = {
  passed: {
    label: 'Passed',
    pill: 'bg-[#F0FDF4] text-[#15803D] ring-emerald-600/20',
    iconCls: 'text-[#16A34A]',
    Icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    pill: 'bg-[#FEF2F2] text-[#DC2626] ring-red-600/20',
    iconCls: 'text-[#DC2626]',
    Icon: XCircle,
  },
  running: {
    label: 'Berjalan',
    pill: 'bg-sky-50 text-sky-700 ring-sky-600/20',
    iconCls: 'text-sky-600 animate-spin',
    Icon: Loader2,
  },
  queued: {
    label: 'Antre',
    pill: 'bg-[#FFFBEB] text-[#B45309] ring-amber-600/20',
    iconCls: 'text-[#D97706]',
    Icon: Clock,
  },
  skipped: {
    label: 'Skipped',
    pill: 'bg-slate-100 text-slate-600 ring-slate-500/20',
    iconCls: 'text-slate-400',
    Icon: MinusCircle,
  },
  pending: {
    label: 'Menunggu',
    pill: 'bg-slate-100 text-slate-500 ring-slate-400/20',
    iconCls: 'text-slate-400',
    Icon: Clock,
  },
}

interface DataPillar {
  id: string
  title: string
  badge: string
  tone: 'primary' | 'fallback' | 'partial'
  dateText: string
  detail: string
  Icon: typeof Wind
}

function formatSafeDate(val: string | undefined): string {
  if (!val || val === 'unavailable') return 'Belum tersedia'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return val
  return `${formatDateShort(val)} ${val.slice(0, 4)}`
}

function buildDataPillars(t: PipelineStatusPayload): DataPillar[] {
  const av = t.gee_availability
  const src = t.latest_input_sources

  // 1. Cuaca & Kelembapan Tanah
  const eraOk = Boolean(av.era5 && av.era5 !== 'unavailable')
  const weatherPillar: DataPillar = {
    id: 'weather',
    title: 'Cuaca & Kelembapan Tanah',
    badge: eraOk ? 'Utama' : 'Terbatas',
    tone: eraOk ? 'primary' : 'partial',
    dateText: `ERA5-Land s.d. ${formatSafeDate(av.era5)}`,
    detail: 'Suhu, angin, kelembapan tanah, dan indeks kekeringan FWI.',
    Icon: Wind,
  }

  // 2. Deteksi Titik Api
  const fireFallback = src.terra !== 'mod14' || src.viirs !== 'vnp14a1'
  const fireUsingAqua = src.terra === 'myd14_fallback' || src.viirs === 'myd14_fallback'
  const fireUsingFirms = src.terra === 'firms_fallback' || src.viirs === 'firms_fallback'
  const firePillar: DataPillar = fireFallback
    ? {
        id: 'fire',
        title: 'Deteksi Titik Api',
        badge: 'Sensor Cadangan',
        tone: 'fallback',
        dateText: fireUsingAqua
          ? `MODIS Aqua s.d. ${formatSafeDate(av.myd14)}`
          : fireUsingFirms
            ? `FIRMS s.d. ${formatSafeDate(av.firms)}`
            : `MODIS Terra s.d. ${formatSafeDate(av.mod14)}`,
        detail: fireUsingAqua
          ? 'VIIRS/Terra tertunda di GEE; deteksi api otomatis dialihkan ke MODIS Aqua.'
          : fireUsingFirms
            ? 'Sensor utama tertunda; deteksi api otomatis dialihkan ke NASA FIRMS.'
            : 'Sebagian sensor api tertunda; menggunakan data yang tersedia.',
        Icon: Flame,
      }
    : {
        id: 'fire',
        title: 'Deteksi Titik Api',
        badge: 'Utama',
        tone: 'primary',
        dateText: `VIIRS s.d. ${formatSafeDate(av.viirs)}`,
        detail: 'Deteksi hotspot aktif dari VIIRS 375 m dan MODIS Terra.',
        Icon: Flame,
      }

  // 3. Curah Hujan
  const rainFallback = src.rain === 'era5_fallback'
  const rainPillar: DataPillar = {
    id: 'rain',
    title: 'Curah Hujan',
    badge: rainFallback ? 'Data Cadangan' : 'Utama',
    tone: rainFallback ? 'fallback' : 'primary',
    dateText: rainFallback
      ? `ERA5-Land s.d. ${formatSafeDate(av.era5)}`
      : `CHIRPS s.d. ${formatSafeDate(av.chirps)}`,
    detail: rainFallback
      ? 'CHIRPS tertunda; curah hujan harian otomatis diisi dari ERA5-Land.'
      : 'Data curah hujan harian CHIRPS untuk anomali kekeringan 96/160 hari.',
    Icon: CloudRain,
  }

  // 4. Suhu & Vegetasi Permukaan
  const lstFallback = src.lst === 'myd11_fallback'
  const optMissing = src.ndvi === 'none' || src.et === 'none'
  const optPrimary = !lstFallback && !optMissing && src.lst === 'mod11' && src.ndvi === 'mod13'
  const optDate = lstFallback
    ? `Aqua LST s.d. ${formatSafeDate(av.myd11)}`
    : `MODIS s.d. ${formatSafeDate(av.mod11)}`
  const optPillar: DataPillar = optPrimary
    ? {
        id: 'surface',
        title: 'Suhu & Vegetasi Permukaan',
        badge: 'Utama',
        tone: 'primary',
        dateText: optDate,
        detail: 'Suhu permukaan, indeks vegetasi (NDVI), dan evapotranspirasi penuh.',
        Icon: Thermometer,
      }
    : {
        id: 'surface',
        title: 'Suhu & Vegetasi Permukaan',
        badge: 'Parsial / Imputasi',
        tone: 'partial',
        dateText: optDate,
        detail: lstFallback
          ? 'Suhu permukaan memakai MODIS Aqua; vegetasi & ET diisi dari riwayat dan normal bulanan.'
          : 'Sebagian data optik belum rilis; kekosongan diisi dari riwayat dan normal bulanan.',
        Icon: Thermometer,
      }

  return [weatherPillar, firePillar, rainPillar, optPillar]
}

const PILLAR_TONE_CLS: Record<DataPillar['tone'], string> = {
  primary: 'bg-[#F0FDF4] text-[#15803D] ring-emerald-600/20',
  fallback: 'bg-[#FFFBEB] text-[#B45309] ring-amber-600/20',
  partial: 'bg-slate-100 text-slate-600 ring-slate-500/20',
}

function StatusPill({ status, customLabel }: { status: PhaseStatus; customLabel?: string }) {
  const m = STATUS_META[status]
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset whitespace-nowrap ${m.pill}`}>
      <m.Icon className={`h-3 w-3 shrink-0 ${m.iconCls}`} aria-hidden />
      {customLabel ?? m.label}
    </span>
  )
}

function triggerLabel(event: string): string {
  if (event === 'schedule') return 'Terjadwal'
  if (event === 'workflow_dispatch') return 'Manual'
  return event
}

export default function PipelinePage() {
  const { periods } = useForecast()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [runs, setRuns] = useState<GHWorkflowRun[]>([])
  const [runsLoading, setRunsLoading] = useState(true)
  const [runsError, setRunsError] = useState<string | null>(null)
  const [rateLimited, setRateLimited] = useState(false)
  const [latestJob, setLatestJob] = useState<GHWorkflowJob | null>(null)
  const [jobsLoading, setJobsLoading] = useState(false)
  const [jobsError, setJobsError] = useState<string | null>(null)
  const [telemetry, setTelemetry] = useState<PipelineStatusPayload | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  // Live 1-second countdown ticker
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  // Load static GEE telemetry
  useEffect(() => {
    loadPipelineStatus().then(setTelemetry)
  }, [])

  const loadData = useCallback(async (force = false) => {
    if (force) setRefreshing(true)
    setRunsLoading(true)
    const res = await fetchWorkflowRuns(force)
    setRuns(res.runs)
    setRunsError(res.error)
    setRateLimited(res.rateLimited)
    setRunsLoading(false)

    const newest = res.runs[0]
    if (newest) {
      setJobsLoading(true)
      setJobsError(null)
      const jr = await fetchRunJobs(newest.id, force)
      setLatestJob(jr.jobs[0] ?? null)
      setJobsError(jr.error)
      setJobsLoading(false)
    } else {
      setLatestJob(null)
    }
    setRefreshing(false)
  }, [])

  useEffect(() => {
    loadData(false)
  }, [loadData])

  const handleRefresh = async () => {
    clearPipelineCache()
    await loadData(true)
    const fresh = await loadPipelineStatus()
    setTelemetry(fresh)
  }

  const nextRun = useMemo(() => getNextCronRuns(new Date(nowMs), 1)[0] ?? null, [nowMs])
  const countdown = useMemo(
    () => (nextRun ? formatCountdown(nextRun.getTime() - nowMs) : null),
    [nextRun, nowMs],
  )

  const latestRun = runs[0] ?? null
  const phases = useMemo(() => mapStepsToPhases(latestJob?.steps ?? []), [latestJob])
  const pillars = useMemo(() => (telemetry ? buildDataPillars(telemetry) : []), [telemetry])

  const nextWin = telemetry?.next_window
  const daysToInputEnd = useMemo(() => {
    if (!nextWin) return null
    const endMs = new Date(`${nextWin.input_end}T23:59:59Z`).getTime()
    return Math.ceil((endMs - nowMs) / 86400000)
  }, [nextWin, nowMs])

  const verifiedCount = telemetry?.verified_count ?? periods.filter((p) => p.status === 'verified').length
  const totalCount = telemetry?.total_periods ?? periods.length
  const activePeriodLabel = telemetry
    ? formatPeriodRange(telemetry.latest_period.target_start, telemetry.latest_period.target_end)
    : null

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Status Pipeline</h1>
          <p className="mt-0.5 text-sm text-slate-500">
            Pembaruan otomatis tiap 4 hari pukul 06:00 WIB · Branch <strong className="font-medium text-slate-700">prod</strong>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing || runsLoading}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />
            Refresh
          </button>
          <a
            href={GH_ACTIONS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
          >
            GitHub Actions
            <ExternalLink className="h-3.5 w-3.5" aria-hidden />
          </a>
        </div>
      </div>

      {/* Rate-limit / API Fallback Notice */}
      {runsError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-[#FFFBEB] px-4 py-3 text-xs text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden />
          <div className="min-w-0">
            <div className="font-semibold">
              {rateLimited ? 'Mode fallback statis aktif (rate limit GitHub API)' : 'Riwayat live sementara tidak tersedia'}
            </div>
            <p className="mt-0.5 text-amber-800/90">{runsError}</p>
          </div>
        </div>
      )}

      {/* Top 3 Essential KPI Cards */}
      <section aria-label="Ringkasan status pipeline" className="grid gap-3.5 sm:grid-cols-3">
        {/* Card 1: Run Terakhir */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>Run Terakhir</span>
            <Activity className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          </div>
          {runsLoading && !latestRun ? (
            <div className="mt-3 h-7 w-28 animate-pulse rounded bg-slate-100" />
          ) : latestRun ? (
            <>
              <div className="mt-2 flex items-center gap-2">
                <StatusPill status={runDisplayStatus(latestRun)} />
                <span className="text-sm font-semibold text-slate-900 tabular-nums">#{latestRun.run_number}</span>
              </div>
              <div className="mt-2 text-xs text-slate-500 tabular-nums">
                {formatDurationSec(runDurationSec(latestRun))} · {triggerLabel(latestRun.event)} · {formatRelativeID(latestRun.updated_at, nowMs)}
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-slate-400">Tidak ada data live</div>
          )}
        </div>

        {/* Card 2: Countdown Cron Berikutnya */}
        <div className="rounded-2xl border border-emerald-200/80 bg-[#F0FDF4]/60 p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-[#15803D]">
            <span>Cron Berikutnya</span>
            <CalendarClock className="h-3.5 w-3.5 text-[#16A34A]" aria-hidden />
          </div>
          <div className="mt-1.5 text-xl font-bold tracking-tight text-slate-900 tabular-nums">
            {countdown ? countdown.verbose : '–'}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 tabular-nums">
            {nextRun ? formatDateTimeWIB(nextRun) : '–'} · <code className="font-mono text-[10px]">{CRON_EXPR}</code>
          </div>
        </div>

        {/* Card 3: Prediksi Berikutnya */}
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>Prediksi Berikutnya</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-slate-400" aria-hidden />
          </div>
          {nextWin ? (
            <>
              <div className="mt-1.5 text-base font-bold tracking-tight text-slate-900 tabular-nums">
                {formatPeriodRange(nextWin.target_start, nextWin.target_end)}
              </div>
              <div className="mt-1 text-[11px] leading-snug text-slate-500 tabular-nums">
                {daysToInputEnd !== null && daysToInputEnd > 0
                  ? `Input tutup ${formatDateID(nextWin.input_end)} (${daysToInputEnd} hari lagi)`
                  : `Input tutup ${formatDateID(nextWin.input_end)} · menunggu rilis data`}
                {' · '}
                {totalCount} periode ({verifiedCount} terverifikasi)
              </div>
            </>
          ) : (
            <div className="mt-2 text-xs text-slate-400">Memuat jadwal…</div>
          )}
        </div>
      </section>

      {/* Middle 2-Column Section */}
      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left: Latest Run 5-Stage Stepper */}
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white lg:col-span-7" aria-labelledby="phases-title">
          <header className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 px-5 py-4">
            <div>
              <h2 id="phases-title" className="text-base font-semibold text-slate-900">
                Alur Proses {latestRun ? `· Run #${latestRun.run_number}` : 'Run Terakhir'}
              </h2>
              {latestRun ? (
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {triggerLabel(latestRun.event)} · {formatDateTimeWIB(latestRun.created_at)} · total{' '}
                  {formatDurationSec(runDurationSec(latestRun))}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-slate-400">Menampilkan status setiap tahap pada eksekusi terbaru.</p>
              )}
            </div>
            {latestRun && (
              <div className="flex items-center gap-2">
                <StatusPill status={runDisplayStatus(latestRun)} />
                <a
                  href={latestRun.html_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
                >
                  Log
                  <ExternalLink className="h-3 w-3" aria-hidden />
                </a>
              </div>
            )}
          </header>

          <div className="p-5">
            {jobsLoading ? (
              <div className="space-y-3">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-100" />
                ))}
              </div>
            ) : jobsError ? (
              <p className="text-xs text-slate-500">{jobsError}</p>
            ) : !latestRun ? (
              <p className="text-xs text-slate-400">Belum ada data run terbaru yang dapat ditampilkan.</p>
            ) : (
              <ol className="relative space-y-1">
                {phases.map((phase, idx) => {
                  const sm = STATUS_META[phase.status]
                  const isLast = idx === phases.length - 1
                  return (
                    <li key={phase.id} className="relative flex gap-3 pb-3.5 last:pb-0">
                      {!isLast && (
                        <span aria-hidden className="absolute left-[11px] top-6 bottom-0 w-px bg-slate-200" />
                      )}
                      <span className="relative z-10 mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white ring-1 ring-slate-200">
                        <sm.Icon className={`h-3.5 w-3.5 ${sm.iconCls}`} aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1 rounded-xl border border-slate-100 bg-[#F8FAFC]/70 px-3.5 py-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {idx + 1}. {phase.title}
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {formatDurationSec(phase.durationSec)}
                            </span>
                            <StatusPill status={phase.status} />
                          </div>
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{phase.description}</p>
                        {phase.note && (
                          <p className="mt-1 text-[10.5px] font-medium text-slate-400">{phase.note}</p>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            )}
          </div>
        </section>

        {/* Right: 4 Plain-Indonesian Data Pillars */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 lg:col-span-5" aria-labelledby="gee-title">
          <div className="flex items-center justify-between gap-2">
            <h2 id="gee-title" className="text-base font-semibold text-slate-900">Sumber Data Satelit</h2>
            <Satellite className="h-4 w-4 text-[#16A34A]" aria-hidden />
          </div>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            Data Google Earth Engine untuk periode aktif{activePeriodLabel ? ` (${activePeriodLabel})` : ''}. Jika sensor utama tertunda, sistem otomatis beralih ke cadangan.
          </p>

          {telemetry ? (
            <div className="mt-4 space-y-2.5">
              {pillars.map((pillar) => (
                <div
                  key={pillar.id}
                  className="rounded-xl border border-slate-100 bg-[#F8FAFC]/70 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white ring-1 ring-slate-200/80">
                        <pillar.Icon className="h-3.5 w-3.5 text-slate-600" aria-hidden />
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-900">{pillar.title}</div>
                        <div className="text-[11px] font-medium text-slate-600 tabular-nums">{pillar.dateText}</div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ring-1 ring-inset whitespace-nowrap ${PILLAR_TONE_CLS[pillar.tone]}`}
                    >
                      {pillar.badge}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-500">{pillar.detail}</p>
                </div>
              ))}
              <p className="pt-1 text-[10.5px] text-slate-400 tabular-nums">
                Dicek terakhir: {formatDateTimeWIB(telemetry.checked_at)}
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom: Clean Read-Only Run History Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby="hist-title">
        <header className="border-b border-slate-100 px-5 py-3.5">
          <h2 id="hist-title" className="text-base font-semibold text-slate-900">Riwayat Eksekusi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Catatan eksekusi cronjob otomatis dan pemicuan manual terbaru.
          </p>
        </header>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead className="bg-[#F8FAFC] font-medium text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Run</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Pemicu</th>
                <th className="px-3 py-2.5">Waktu (WIB)</th>
                <th className="px-3 py-2.5 text-right">Durasi</th>
                <th className="px-5 py-2.5 text-right">Log</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runsLoading && runs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                    Memuat riwayat eksekusi…
                  </td>
                </tr>
              ) : runs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-slate-400">
                    Riwayat live belum dapat dimuat saat ini.
                  </td>
                </tr>
              ) : (
                runs.map((run, idx) => (
                  <tr
                    key={run.id}
                    className={idx === 0 ? 'bg-emerald-50/40' : 'bg-white hover:bg-slate-50/70'}
                  >
                    <td className="px-5 py-3 font-semibold text-slate-900 tabular-nums">
                      <span className="inline-flex items-center gap-2">
                        #{run.run_number}
                        {idx === 0 && (
                          <span className="rounded-full bg-emerald-100/80 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                            Terbaru
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-3"><StatusPill status={runDisplayStatus(run)} /></td>
                    <td className="px-3 py-3 text-slate-600">{triggerLabel(run.event)}</td>
                    <td className="px-3 py-3 tabular-nums">
                      <div className="font-medium text-slate-800">{formatDateTimeWIB(run.created_at)}</div>
                      <div className="text-[10.5px] text-slate-400">{formatRelativeID(run.created_at, nowMs)}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-medium text-slate-700 tabular-nums">
                      {formatDurationSec(runDurationSec(run))}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <a
                        href={run.html_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:text-emerald-800"
                      >
                        Lihat
                        <ExternalLink className="h-3 w-3" aria-hidden />
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
