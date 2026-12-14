import { Fragment, useMemo, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, ArrowUpRight, ChevronDown, ChevronRight, Download, Search } from 'lucide-react'
import type { RegionSummary, TrendDirection, WarningLevel } from '../types/forecast'
import { useForecast } from '../context/ForecastContext'
import { useRouter } from '../lib/router'
import { formatDateShort, formatPeriodRange, LEVELS, LEVEL_ORDER } from '../lib/format'
import { buildRegionsCSV, downloadFile } from '../lib/export'
import LevelBadge from '../components/LevelBadge'
import Sparkline from '../components/Sparkline'
import { ErrorBlock, LoadingBlock } from '../components/StateBlocks'

const TREND: Record<TrendDirection, { label: string; Icon: typeof ArrowUp; cls: string; sparkColor: string }> = {
  naik: { label: 'Naik', Icon: ArrowUp, cls: 'text-[#DC2626]', sparkColor: '#DC2626' },
  turun: { label: 'Turun', Icon: ArrowDown, cls: 'text-[#16A34A]', sparkColor: '#16A34A' },
  tetap: { label: 'Tetap', Icon: ArrowRight, cls: 'text-slate-500', sparkColor: '#64748B' },
}

type SortKey = 'risk' | 'cells' | 'name'

function TrendCell({ t }: { t: TrendDirection }) {
  const { label, Icon, cls } = TREND[t]
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${cls}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {label}
    </span>
  )
}

const riskScore = (r: RegionSummary) => LEVELS[r.level].rank * 1e6 + r.n_awas * 1e4 + r.n_siaga * 1e2 + r.expected_cells

export default function RegionsPage() {
  const { loading, error, periods, activeId, setActiveId, period, bundle, setFocusTarget } = useForecast()
  const { navigate } = useRouter()
  const [filter, setFilter] = useState<WarningLevel | 'all'>('all')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<SortKey>('risk')
  const [open, setOpen] = useState<Set<string>>(new Set())

  const rows = useMemo(() => {
    if (!bundle) return []
    const q = search.trim().toLowerCase()
    const cmp = (a: RegionSummary, b: RegionSummary) =>
      sort === 'name'
        ? a.name.localeCompare(b.name)
        : sort === 'cells'
          ? b.expected_cells - a.expected_cells
          : riskScore(b) - riskScore(a)

    return [...bundle.regions]
      .map((p) => {
        const kids = [...(p.children ?? [])]
          .filter((c) => (filter === 'all' || c.level === filter) && (!q || c.name.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)))
          .sort(cmp)
        return { p, kids }
      })
      .filter(({ p, kids }) => {
        const levelOk = filter === 'all' || p.level === filter || kids.length > 0
        const queryOk = !q || p.name.toLowerCase().includes(q) || kids.length > 0
        return levelOk && queryOk
      })
      .sort((a, b) => cmp(a.p, b.p))
  }, [bundle, filter, search, sort])

  if (error && !bundle) return <ErrorBlock message={error} />
  if (loading || !period) return <LoadingBlock />

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const exportCsv = () => {
    if (!bundle) return
    downloadFile(
      buildRegionsCSV(bundle.regions, period.target_start),
      `ringkasan-wilayah-${period.target_start}.csv`,
      'text/csv;charset=utf-8',
    )
  }

  const jumpToMap = (prov: RegionSummary, kab: RegionSummary) => {
    setFocusTarget({
      provinceId: prov.region_id,
      kabupatenId: kab.region_id,
      kabupatenName: kab.name,
    })
    navigate('/')
  }

  return (
    <div>
      <div className="mb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Ringkasan Wilayah</h1>
        <p className="mt-0.5 text-sm text-slate-500 tabular-nums">
          Komparasi 5 provinsi Kalimantan dan kabupaten/kota · {formatPeriodRange(period.target_start, period.target_end)}
        </p>
      </div>

      {/* Single-Row Toolbar (Tanpa Kotak Wrapper Ber-Border) */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari provinsi atau kabupaten..."
              aria-label="Cari provinsi atau kabupaten"
              className="h-9 w-full rounded-lg border border-slate-200/80 bg-white pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 transition-colors focus:border-emerald-500/50 focus:outline-none focus:ring-1 focus:ring-emerald-500/30"
            />
          </div>

          <div
            className="inline-flex flex-wrap items-center gap-0.5 rounded-lg bg-slate-100/80 p-1 text-xs"
            role="group"
            aria-label="Filter tingkat peringatan"
          >
            <button
              type="button"
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
              className={`rounded-md px-2.5 py-1 font-medium transition-all duration-150 ${
                filter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Semua
            </button>
            {LEVEL_ORDER.map((k) => {
              const m = LEVELS[k]
              const active = filter === k
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(active ? 'all' : k)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition-all duration-150 ${
                    active ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.color }} aria-hidden />
                  {m.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Pilih periode 16 harian"
            value={activeId ?? ''}
            onChange={(e) => setActiveId(e.target.value)}
            className="h-9 rounded-lg border border-slate-200/80 bg-white px-2.5 text-xs font-medium text-slate-700 tabular-nums transition-colors hover:border-slate-300 focus:border-emerald-500/50 focus:outline-none"
          >
            {periods.map((p) => (
              <option key={p.target_start} value={p.target_start}>
                {formatDateShort(p.target_start)} – {formatDateShort(p.target_end)} {p.target_end.slice(0, 4)}
              </option>
            ))}
          </select>

          <select
            aria-label="Urutkan wilayah"
            value={sort}
            onChange={(e) => setSort(e.target.value as SortKey)}
            className="h-9 rounded-lg border border-slate-200/80 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 focus:border-emerald-500/50 focus:outline-none"
          >
            <option value="risk">Risiko Tertinggi</option>
            <option value="cells">Perkiraan Terdampak</option>
            <option value="name">Nama Wilayah</option>
          </select>

          <button
            type="button"
            onClick={exportCsv}
            disabled={!bundle}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden />
            Ekspor CSV
          </button>
        </div>
      </div>

      {!bundle ? (
        <LoadingBlock text="Memuat periode…" />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-[0_4px_20px_rgba(15,23,42,0.03)]">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-3">Wilayah</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3 text-right" title="Jumlah probabilitas seluruh sel (Σ p)">
                  <span>Perkiraan Terdampak</span>
                  <span className="block text-[10px] font-normal text-slate-400">sel 32 km</span>
                </th>
                <th className="px-3 py-3 text-right">Sel Siaga</th>
                <th className="px-3 py-3 text-right">Sel Awas</th>
                <th className="px-3 py-3">Tren</th>
                <th className="px-4 py-3">5 Periode</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    Tidak ada wilayah yang sesuai dengan filter saat ini.
                  </td>
                </tr>
              )}
              {rows.map(({ p, kids }) => {
                const isOpen = open.has(p.region_id) || search.trim().length > 0
                return (
                  <Fragment key={p.region_id}>
                    <tr className="bg-white transition-colors duration-150 hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggle(p.region_id)}
                          aria-expanded={isOpen}
                          className="flex items-center gap-2 font-semibold text-slate-900"
                        >
                          {isOpen ? (
                            <ChevronDown className="h-4 w-4 text-slate-400 transition-transform" aria-hidden />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-400 transition-transform" aria-hidden />
                          )}
                          <span>{p.name}</span>
                          <span className="text-xs font-normal text-slate-400 tabular-nums">({kids.length})</span>
                        </button>
                      </td>
                      <td className="px-3 py-3"><LevelBadge level={p.level} /></td>
                      <td className="px-3 py-3 text-right font-semibold text-slate-900 tabular-nums">{p.expected_cells.toFixed(1)}</td>
                      <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{p.n_siaga}</td>
                      <td className="px-3 py-3 text-right text-slate-700 tabular-nums">{p.n_awas}</td>
                      <td className="px-3 py-3"><TrendCell t={p.trend} /></td>
                      <td className="px-4 py-3">
                        <Sparkline values={p.sparkline} color={TREND[p.trend].sparkColor} />
                      </td>
                    </tr>
                    {isOpen &&
                      kids.map((k) => (
                        <tr key={k.region_id} className="bg-slate-50/70 transition-colors duration-150 hover:bg-slate-100/70">
                          <td className="py-2.5 pl-10 pr-4 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-slate-700">{k.name}</span>
                              <button
                                type="button"
                                onClick={() => jumpToMap(p, k)}
                                title={`Lihat ${k.name} di Peta Prediksi`}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-50 hover:text-emerald-800"
                              >
                                <span>Peta</span>
                                <ArrowUpRight className="h-3 w-3" aria-hidden />
                              </button>
                            </div>
                          </td>
                          <td className="px-3 py-2.5"><LevelBadge level={k.level} /></td>
                          <td className="px-3 py-2.5 text-right text-xs font-medium text-slate-800 tabular-nums">{k.expected_cells.toFixed(1)}</td>
                          <td className="px-3 py-2.5 text-right text-xs text-slate-600 tabular-nums">{k.n_siaga}</td>
                          <td className="px-3 py-2.5 text-right text-xs text-slate-600 tabular-nums">{k.n_awas}</td>
                          <td className="px-3 py-2.5"><TrendCell t={k.trend} /></td>
                          <td className="px-4 py-2.5">
                            <Sparkline values={k.sparkline} color={TREND[k.trend].sparkColor} height={22} width={80} />
                          </td>
                        </tr>
                      ))}
                    {isOpen && kids.length === 0 && (
                      <tr className="bg-slate-50/70">
                        <td colSpan={7} className="py-2.5 pl-10 text-xs text-slate-400">
                          Tidak ada kabupaten pada filter ini.
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-slate-400">
        Klik provinsi untuk melihat rincian kabupaten/kota, lalu klik <strong className="font-medium text-slate-600">Peta ↗</strong> untuk menyorotnya langsung di Peta Prediksi.
      </p>
    </div>
  )
}
