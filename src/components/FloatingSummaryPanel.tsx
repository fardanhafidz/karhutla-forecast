import { useMemo, useState } from 'react'
import { AlertTriangle, Check, ChevronDown, Copy, Search } from 'lucide-react'
import type { PeriodBundle, PeriodItem, WarningLevel } from '../types/forecast'
import { formatSignedDelta, LEVEL_ORDER, LEVELS } from '../lib/format'
import { evaluateDynamics, evaluateRegionalAlert } from '../lib/warningEngine'

interface Props {
  period: PeriodItem
  bundle: PeriodBundle | null
  bundleLoading: boolean
  search: string
  onSearch: (q: string) => void
  levelFilter: WarningLevel | 'all'
  onLevelFilter: (l: WarningLevel | 'all') => void
  expandedProvId: string | null
  onToggleProv: (id: string) => void
  selectedProvId: string | null
  onHoverProv?: (id: string | null) => void
  onOpenProvinceDetail: (id: string) => void
  isMobileSheet?: boolean
}

const CARD_TONE: Record<WarningLevel, { box: string; dot: string; title: string; divider: string }> = {
  awas: {
    box: 'border border-rose-200/80 bg-rose-50/80 text-rose-950',
    dot: 'bg-[#DC2626]',
    title: 'text-rose-800',
    divider: 'border-rose-200/70',
  },
  siaga: {
    box: 'border border-orange-200/80 bg-orange-50/80 text-orange-950',
    dot: 'bg-[#EA580C]',
    title: 'text-orange-800',
    divider: 'border-orange-200/70',
  },
  waspada: {
    box: 'border border-amber-200/80 bg-amber-50/80 text-amber-950',
    dot: 'bg-[#D97706]',
    title: 'text-amber-800',
    divider: 'border-amber-200/70',
  },
  rendah: {
    box: 'border border-emerald-200/80 bg-emerald-50/80 text-emerald-950',
    dot: 'bg-[#16A34A]',
    title: 'text-emerald-800',
    divider: 'border-emerald-200/70',
  },
}

export default function FloatingSummaryPanel({
  period,
  bundle,
  bundleLoading,
  search,
  onSearch,
  levelFilter,
  onLevelFilter,
  expandedProvId,
  onToggleProv,
  selectedProvId,
  onHoverProv,
  onOpenProvinceDetail,
  isMobileSheet = false,
}: Props) {
  const [copied, setCopied] = useState(false)

  const metrics = useMemo(() => {
    if (!bundle) {
      return {
        expectedTotal: 0,
        nAwas: 0,
        nSiaga: 0,
        nWaspada: 0,
        nRendah: 0,
        totalCells: 1,
        alert: null,
      }
    }
    let expectedTotal = 0
    let nAwas = 0
    let nSiaga = 0
    let nWaspada = 0
    let nRendah = 0
    for (const c of bundle.cells.cells) {
      expectedTotal += c.p
      if (c.level === 'awas') nAwas++
      else if (c.level === 'siaga') nSiaga++
      else if (c.level === 'waspada') nWaspada++
      else nRendah++
    }
    const totalCells = Math.max(1, bundle.cells.cells.length)
    return {
      expectedTotal,
      nAwas,
      nSiaga,
      nWaspada,
      nRendah,
      totalCells,
      alert: evaluateRegionalAlert(bundle),
    }
  }, [bundle])

  const filteredProvinces = useMemo(() => {
    if (!bundle) return []
    const q = search.trim().toLowerCase()
    return bundle.regions
      .map((prov) => {
        const kids = prov.children ?? []
        const matchedKids = q ? kids.filter((k) => k.name.toLowerCase().includes(q)) : kids
        const provMatches = !q || prov.name.toLowerCase().includes(q) || matchedKids.length > 0
        const levelMatches =
          levelFilter === 'all' ||
          prov.level === levelFilter ||
          matchedKids.some((k) => k.level === levelFilter)
        const dyn = evaluateDynamics(prov.sparkline, 'province')
        return { prov, matchedKids, dyn, show: provMatches && levelMatches }
      })
      .filter((item) => item.show)
      .sort(
        (a, b) =>
          LEVELS[b.prov.level].rank - LEVELS[a.prov.level].rank ||
          b.dyn.priority - a.dyn.priority ||
          b.prov.expected_cells - a.prov.expected_cells,
      )
  }, [bundle, search, levelFilter])

  const copyBulletin = async () => {
    if (!bundle) return
    try {
      await navigator.clipboard.writeText(bundle.bulletin.text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      /* clipboard tidak tersedia */
    }
  }

  const alert = metrics.alert
  const cardTone = CARD_TONE[alert?.level ?? 'rendah']

  const containerCls = isMobileSheet
    ? 'flex flex-col bg-white'
    : 'pointer-events-auto flex max-h-[calc(100vh-32px)] w-[320px] flex-col rounded-2xl border border-slate-200/70 bg-white/95 shadow-[0_12px_32px_rgba(15,23,42,0.08)] backdrop-blur-md transition-all duration-200'

  return (
    <section aria-label="Kondisi Hotspot Kalimantan" className={containerCls}>
      {/* 1. Top Bar Ringkas (Judul + Status Badge Periode) */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-4">
        <h1 className="text-base font-semibold tracking-tight text-slate-900">Potensi Hotspot</h1>

        {period.status === 'pending' ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" aria-hidden />
            Periode Terbaru
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">
            <Check className="h-3 w-3 text-slate-500" aria-hidden />
            Terverifikasi
          </span>
        )}
      </div>

      {/* Scrollable Body */}
      <div className={isMobileSheet ? 'space-y-3 px-4 pb-5' : 'panel-scroll flex-1 space-y-3 overflow-y-auto px-4 pb-4'}>
        {/* 2. Balanced KPI + Horizontal Stacked Distribution Bar */}
        {bundle ? (
          <div className="flex items-center gap-3 border-y border-slate-100 py-3">
            <div className="w-[86px] shrink-0">
              <div className="text-[28px] font-bold leading-none tracking-tight text-slate-900 tabular-nums">
                {Math.round(metrics.expectedTotal)}
              </div>
              <div className="mt-1.5 text-[10.5px] leading-tight text-slate-400">
                Perkiraan sel terdampak
              </div>
            </div>

            <div className="min-w-0 flex-1 border-l border-slate-100 pl-3">
              <div
                className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100"
                role="img"
                aria-label={`Distribusi risiko: ${metrics.nAwas} Awas, ${metrics.nSiaga} Siaga, ${metrics.nWaspada} Waspada, ${metrics.nRendah} Rendah`}
              >
                <div
                  className="h-full bg-[#DC2626] transition-all duration-300"
                  style={{ width: `${(metrics.nAwas / metrics.totalCells) * 100}%` }}
                />
                <div
                  className="h-full bg-[#EA580C] transition-all duration-300"
                  style={{ width: `${(metrics.nSiaga / metrics.totalCells) * 100}%` }}
                />
                <div
                  className="h-full bg-[#D97706] transition-all duration-300"
                  style={{ width: `${(metrics.nWaspada / metrics.totalCells) * 100}%` }}
                />
                <div
                  className="h-full bg-[#16A34A] transition-all duration-300"
                  style={{ width: `${(metrics.nRendah / metrics.totalCells) * 100}%` }}
                />
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1.5 text-[10.5px] leading-none tabular-nums">
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#DC2626]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#DC2626]" aria-hidden />
                  <strong className="font-semibold">{metrics.nAwas}</strong>
                  <span className="opacity-90">Awas</span>
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#EA580C]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#EA580C]" aria-hidden />
                  <strong className="font-semibold">{metrics.nSiaga}</strong>
                  <span className="opacity-90">Siaga</span>
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#D97706]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D97706]" aria-hidden />
                  <strong className="font-semibold">{metrics.nWaspada}</strong>
                  <span className="opacity-90">Waspada</span>
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-[#16A34A]">
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#16A34A]" aria-hidden />
                  <strong className="font-semibold">{metrics.nRendah}</strong>
                  <span className="opacity-90">Rendah</span>
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 border-y border-slate-100 py-3">
            <div className="h-12 w-[86px] shrink-0 animate-pulse rounded bg-slate-100" />
            <div className="h-12 flex-1 animate-pulse rounded bg-slate-100" />
          </div>
        )}

        {/* 3. Smart Operational Alert Card */}
        {bundle && alert && (
          <div className={`space-y-2 rounded-xl px-3 py-2.5 text-xs ${cardTone.box}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className={`h-2 w-2 shrink-0 rounded-full ${cardTone.dot}`} aria-hidden />
                <span className={`truncate text-[11.5px] font-bold tracking-tight ${cardTone.title}`}>
                  {alert.levelTitle}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <span
                  className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${alert.dynamics.badgeClass}`}
                >
                  <span>{alert.dynamics.arrow}</span>
                  <span>{alert.dynamics.shortLabel}</span>
                </span>
                <button
                  type="button"
                  onClick={copyBulletin}
                  title="Salin ringkasan buletin"
                  aria-label="Salin teks buletin"
                  className="rounded-md p-1 opacity-70 transition-opacity hover:bg-black/5 hover:opacity-100"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>

            <div className="space-y-0.5">
              <p className="font-semibold leading-snug text-slate-900">{alert.headline}</p>
              <p className="text-[11px] leading-snug text-slate-600">{alert.subline}</p>
              {alert.localNotice && (
                <p className="mt-1 inline-flex items-center gap-1 rounded-md bg-rose-600/10 px-1.5 py-0.5 text-[10.5px] font-medium text-rose-800">
                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
                  <span>{alert.localNotice}</span>
                </p>
              )}
            </div>

            <div className={`border-t pt-1.5 text-[10.5px] leading-snug text-slate-700 ${cardTone.divider}`}>
              <span className="font-semibold text-slate-900">Aksi: </span>
              {alert.actionText}
              {alert.confidenceNote && (
                <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-slate-600">
                  <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" aria-hidden />
                  <span>{alert.confidenceNote}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. Compact Search + Segmented Status Filter (1 Baris Horizontal) */}
        <div className="space-y-2 pt-0.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" aria-hidden />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Cari provinsi atau kabupaten..."
              aria-label="Cari provinsi atau kabupaten"
              className="h-8 w-full rounded-lg border-0 bg-slate-50/80 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 transition-colors focus:bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500/40"
            />
            {bundleLoading && (
              <span className="ml-2 shrink-0 text-[10px] text-slate-400">Memuat…</span>
            )}
          </div>

          <div
            className="flex items-center justify-between gap-1 border-b border-slate-100 pb-1.5 text-[11px]"
            role="group"
            aria-label="Filter tingkat peringatan"
          >
            <button
              type="button"
              aria-pressed={levelFilter === 'all'}
              onClick={() => onLevelFilter('all')}
              className={`whitespace-nowrap rounded-md px-1.5 py-0.5 transition-colors ${
                levelFilter === 'all'
                  ? 'bg-emerald-50 font-medium text-emerald-700'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              Semua
            </button>
            {LEVEL_ORDER.map((lvl) => {
              const m = LEVELS[lvl]
              const active = levelFilter === lvl
              return (
                <button
                  key={lvl}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onLevelFilter(active ? 'all' : lvl)}
                  className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 transition-colors ${
                    active
                      ? 'bg-slate-900 font-medium text-white'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: m.color }} aria-hidden />
                  <span>{m.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* 5. Smooth Accordion Daftar Provinsi */}
        <div className="divide-y divide-slate-100/80" onMouseLeave={() => onHoverProv?.(null)}>
          {filteredProvinces.length === 0 ? (
            <div className="py-6 text-center text-xs text-slate-400">
              Tidak ada wilayah yang sesuai filter.
            </div>
          ) : (
            filteredProvinces.map(({ prov, matchedKids, dyn }) => {
              const meta = LEVELS[prov.level]
              const isExpanded = expandedProvId === prov.region_id
              const isSelected = selectedProvId === prov.region_id
              const showMicroDyn = dyn.kind === 'melonjak' || dyn.kind === 'meningkat' || dyn.kind === 'mereda'
              const priorityKids = (prov.children ?? [])
                .filter((k) => k.level !== 'rendah')
                .sort((a, b) => LEVELS[b.level].rank - LEVELS[a.level].rank || b.expected_cells - a.expected_cells)
                .slice(0, 2)

              const deltaStr =
                dyn.kind === 'stabil'
                  ? `${dyn.arrow} ${dyn.label}`
                  : `${dyn.arrow} ${dyn.label} (${formatSignedDelta(dyn.delta, 1)} sel${
                      Math.abs(dyn.relPct) >= 15 && dyn.kind !== 'meningkat' && dyn.kind !== 'menurun'
                        ? ` / ${dyn.relPct > 0 ? '+' : ''}${dyn.relPct}%`
                        : ''
                    })`

              return (
                <div
                  key={prov.region_id}
                  className="py-0.5"
                  onMouseEnter={() => onHoverProv?.(prov.region_id)}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => onToggleProv(prov.region_id)}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-2.5 text-left transition-colors duration-150 ${
                      isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: meta.color }}
                        aria-hidden
                      />
                      <span className="truncate text-xs font-medium text-slate-800">{prov.name}</span>
                      {showMicroDyn && (
                        <span
                          title={`${dyn.label}: ${formatSignedDelta(dyn.delta, 1)} sel`}
                          className={`shrink-0 text-[10px] font-semibold ${dyn.textClass}`}
                        >
                          {dyn.arrow}
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-xs font-semibold text-slate-600 tabular-nums">
                        {prov.expected_cells.toFixed(1)}
                      </span>
                      <ChevronDown
                        className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                        aria-hidden
                      />
                    </span>
                  </button>

                  <div
                    className={`grid transition-all duration-200 ease-out ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="space-y-1.5 px-2 pb-2.5 pt-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Sel Kritis</span>
                          <span className="font-medium text-slate-700 tabular-nums">
                            {prov.n_awas} Awas, {prov.n_siaga} Siaga
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-slate-400">Dinamika</span>
                          <span className={`text-right font-medium tabular-nums ${dyn.textClass}`}>{deltaStr}</span>
                        </div>
                        {priorityKids.length > 0 && (
                          <div className="flex items-start justify-between gap-2">
                            <span className="shrink-0 text-slate-400">Fokus Lokal</span>
                            <span className="text-right text-[11px] font-medium text-slate-700">
                              {priorityKids.map((k) => k.name.replace(/^Kab\.\s+/, '')).join(', ')}
                            </span>
                          </div>
                        )}
                        {search.trim() && matchedKids.length > 0 && (
                          <p className="text-[11px] text-slate-400">
                            Cocok: {matchedKids.slice(0, 2).map((k) => k.name).join(', ')}
                            {matchedKids.length > 2 ? ` +${matchedKids.length - 2}` : ''}
                          </p>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenProvinceDetail(prov.region_id)}
                          className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 transition-colors hover:text-emerald-700"
                        >
                          Lihat rincian kabupaten →
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </section>
  )
}
