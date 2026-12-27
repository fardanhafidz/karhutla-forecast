import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Flame,
  Info,
  Map as MapIcon,
  Table2,
  X,
} from 'lucide-react'
import { Link, ROUTES, useRouter } from '../lib/router'
import { useForecast } from '../context/ForecastContext'
import { resolveConfidence } from '../lib/format'
import {
  fetchWorkflowRuns,
  formatCountdown,
  getNextCronRuns,
  runDisplayStatus,
  type PhaseStatus,
} from '../lib/pipelineMonitor'

export const DISCLAIMER = 'Sistem riset peringatan dini • Bukan peringatan resmi.'

const ROUTE_ICONS = {
  '/': MapIcon,
  '/wilayah': Table2,
  '/verifikasi': CheckCircle2,
  '/pipeline': Activity,
  '/tentang': BookOpen,
} as const

function PipelineMiniCard() {
  const [lastStatus, setLastStatus] = useState<PhaseStatus | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    fetchWorkflowRuns(false).then((res) => {
      if (cancelled || !res.runs.length) return
      setLastStatus(runDisplayStatus(res.runs[0]))
    })
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  const nextLabel = useMemo(() => {
    const next = getNextCronRuns(new Date(nowMs), 1)[0]
    return next ? formatCountdown(next.getTime() - nowMs).compact : '–'
  }, [nowMs])

  const dotCls =
    lastStatus === 'passed'
      ? 'bg-[#16A34A]'
      : lastStatus === 'failed'
        ? 'bg-[#DC2626]'
        : lastStatus === 'running'
          ? 'bg-sky-500 animate-pulse'
          : 'bg-slate-400'

  const label =
    lastStatus === 'passed'
      ? 'Pipeline Aktif'
      : lastStatus === 'failed'
        ? 'Run Terakhir Gagal'
        : lastStatus === 'running'
          ? 'Sedang Berjalan'
          : 'Jadwal Pipeline'

  return (
    <Link
      to="/pipeline"
      className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2 text-left transition-colors hover:border-emerald-200 hover:bg-[#F0FDF4]/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
          <span className={`h-2 w-2 shrink-0 rounded-full ${dotCls}`} aria-hidden />
          <span className="truncate">{label}</span>
        </div>
        <div className="mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
          Run berikut {nextLabel}
        </div>
      </div>
      <Activity className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden />
    </Link>
  )
}

function ConfidenceCard() {
  const { bundle } = useForecast()
  const cells = bundle?.cells

  if (!cells) {
    return (
      <div className="rounded-xl bg-slate-50 p-3.5">
        <div className="text-xs font-semibold text-slate-600">Status Keyakinan</div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-400">Memuat data periode…</p>
      </div>
    )
  }

  const conf = resolveConfidence(cells)

  if (conf.status === 'incomplete') {
    return (
      <div className="rounded-xl bg-slate-50 p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <span className="h-2 w-2 shrink-0 rounded-full bg-slate-500" aria-hidden />
          Data Tidak Lengkap
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">{conf.detail}</p>
      </div>
    )
  }

  if (conf.status === 'high') {
    return (
      <div className="rounded-xl bg-[#F0FDF4] p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-[#16A34A]" aria-hidden />
          Keyakinan: Tinggi
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
          Musim api aktif (≥30 sel input). F1 uji ≈ 0,80.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-xl bg-[#FFFBEB] p-3.5">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#B45309]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#D97706]" aria-hidden />
        Keyakinan: Rendah
      </div>
      <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
        Periode sepi api. Api baru sulit diprediksi, perlakukan sebagai indikasi.
      </p>
    </div>
  )
}

export default function Layout({ children }: { children: ReactNode }) {
  const { path } = useRouter()
  const { bundle } = useForecast()
  const [infoOpen, setInfoOpen] = useState(false)

  const conf = bundle?.cells ? resolveConfidence(bundle.cells) : null
  const isMapPage = path === '/'

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#F8FAFC] text-[#0F172A] md:flex-row">
      {/* Desktop Left Sidebar */}
      <aside className="hidden w-[220px] shrink-0 flex-col justify-between border-r border-slate-200 bg-white p-4 md:flex">
        <div>
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-xl px-1 py-1 text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#DCFCE7] text-[#16A34A]">
              <Flame className="h-4.5 w-4.5" aria-hidden />
            </span>
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-sm font-semibold text-slate-900">Pantau Hotspot</span>
              <span className="block truncate text-[11px] font-normal text-slate-400">Kalimantan Early Warning</span>
            </span>
          </Link>

          <nav aria-label="Navigasi utama" className="mt-6">
            <ul className="space-y-1">
              {ROUTES.map((r) => {
                const Icon = ROUTE_ICONS[r.path]
                const active = path === r.path
                return (
                  <li key={r.path}>
                    <Link
                      to={r.path}
                      aria-current={active ? 'page' : undefined}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm transition-all duration-200 ease-out focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30 ${
                        active
                          ? 'bg-emerald-50/80 font-medium text-emerald-700'
                          : 'font-normal text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-colors duration-200 ${active ? 'text-emerald-600' : 'text-slate-400'}`}
                        aria-hidden
                      />
                      <span className="truncate">{r.label}</span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          </nav>
        </div>

        <div className="pt-4">
          <PipelineMiniCard />
          <ConfidenceCard />
          <p className="mt-3 px-0.5 text-[11px] leading-tight text-slate-400">{DISCLAIMER}</p>
        </div>
      </aside>

      {/* Mobile Compact Header + Horizontal Nav Strip */}
      <header className="shrink-0 border-b border-slate-200 bg-white md:hidden">
        <div className="flex h-12 items-center justify-between px-3.5">
          <Link to="/" className="flex items-center gap-2 text-slate-900 focus:outline-none">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-[#DCFCE7] text-[#16A34A]">
              <Flame className="h-3.5 w-3.5" aria-hidden />
            </span>
            <span className="leading-tight">
              <span className="block text-sm font-semibold text-slate-900">Pantau Hotspot</span>
              <span className="block text-[10px] text-slate-400">Kalimantan Early Warning</span>
            </span>
          </Link>

          <button
            type="button"
            onClick={() => setInfoOpen((v) => !v)}
            aria-expanded={infoOpen}
            aria-label="Info keyakinan prediksi"
            className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700"
          >
            {conf && (
              <span
                className="h-2 w-2 rounded-full"
                style={{
                  backgroundColor:
                    conf.status === 'high' ? '#16A34A' : conf.status === 'low' ? '#D97706' : '#64748B',
                }}
              />
            )}
            <span>{conf ? (conf.status === 'high' ? 'Keyakinan Tinggi' : conf.status === 'low' ? 'Keyakinan Rendah' : 'Data Terbatas') : 'Info'}</span>
            {infoOpen ? <X className="h-3.5 w-3.5 text-slate-400" /> : <Info className="h-3.5 w-3.5 text-slate-400" />}
          </button>
        </div>

        {infoOpen && (
          <div className="animate-fade-in border-t border-slate-100 bg-slate-50/70 px-3.5 py-3">
            <PipelineMiniCard />
            <ConfidenceCard />
            <p className="mt-2 text-[11px] leading-tight text-slate-400">{DISCLAIMER}</p>
          </div>
        )}

        <nav aria-label="Navigasi utama (mobile)" className="border-t border-slate-100 px-3 py-1.5">
          <ul className="panel-scroll flex items-center gap-1 overflow-x-auto">
            {ROUTES.map((r) => {
              const Icon = ROUTE_ICONS[r.path]
              const active = path === r.path
              return (
                <li key={r.path} className="shrink-0">
                  <Link
                    to={r.path}
                    aria-current={active ? 'page' : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap transition-all duration-200 focus:outline-none ${
                      active
                        ? 'bg-emerald-50/80 font-medium text-emerald-700'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Icon className={`h-3.5 w-3.5 ${active ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden />
                    {r.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>
      </header>

      {/* Main Content Viewport */}
      {isMapPage ? (
        <main className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</main>
      ) : (
        <main className="panel-scroll min-h-0 min-w-0 flex-1 overflow-y-auto bg-[#F8FAFC]">
          <div className="animate-fade-in mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
          <footer className="mx-auto w-full max-w-6xl border-t border-slate-200/80 px-4 py-4 text-xs text-slate-400 sm:px-6 lg:px-8">
            <p>{DISCLAIMER} Sumber: NASA FIRMS, CHIRPS, ERA5-Land, Hansen GFC, JRC GHSL, NOAA, CARTO.</p>
          </footer>
        </main>
      )}
    </div>
  )
}
