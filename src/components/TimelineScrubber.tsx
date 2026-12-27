import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { PeriodItem } from '../types/forecast'
import { formatDateShort } from '../lib/format'

interface Props {
  periods: PeriodItem[]
  activeId: string | null
  onChange: (id: string) => void
  compact?: boolean
  className?: string
}

export default function TimelineScrubber({
  periods,
  activeId,
  onChange,
  compact = false,
  className = '',
}: Props) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const activeIdx = Math.max(
    0,
    periods.findIndex((p) => p.target_start === activeId),
  )

  // Shortcut keyboard ArrowLeft / ArrowRight
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (e.key === 'ArrowLeft' && activeIdx > 0) {
        onChange(periods[activeIdx - 1].target_start)
      } else if (e.key === 'ArrowRight' && activeIdx < periods.length - 1) {
        onChange(periods[activeIdx + 1].target_start)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeIdx, periods, onChange])

  if (!periods.length) return null

  const displayIdx = hoveredIdx ?? activeIdx
  const displayPeriod = periods[displayIdx] ?? periods[activeIdx]
  const progressPct = periods.length > 1 ? (activeIdx / (periods.length - 1)) * 100 : 100

  const step = (delta: number) => {
    const next = activeIdx + delta
    if (next >= 0 && next < periods.length) {
      onChange(periods[next].target_start)
    }
  }

  return (
    <div
      role="region"
      aria-label="Pemilih lini masa periode 16 harian"
      className={`pointer-events-auto flex items-center rounded-2xl border border-slate-200/80 bg-white/95 shadow-[0_8px_24px_rgba(15,23,42,0.08)] backdrop-blur-md ${
        compact ? 'h-11 gap-2 px-2.5' : 'h-[52px] shrink-0 gap-3 px-3.5'
      } ${className}`}
    >
      {/* Prev / Next */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={activeIdx <= 0}
          aria-label="Periode sebelumnya"
          title="Periode sebelumnya (←)"
          className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => step(1)}
          disabled={activeIdx >= periods.length - 1}
          aria-label="Periode berikutnya"
          title="Periode berikutnya (→)"
          className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <ChevronRight className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {/* Stepped Track & Nodes (adaptif: titik diskrit untuk <=8 periode, scrub bar mulus untuk >8 periode) */}
      <div
        className={`relative flex items-center ${
          compact
            ? 'min-w-[80px] flex-1'
            : periods.length > 8
              ? 'w-36 lg:w-48 shrink-0'
              : 'w-28 lg:w-32 shrink-0'
        }`}
      >
        <div className="relative h-[3px] w-full rounded-full bg-slate-200">
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-emerald-500 transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {periods.length <= 8 ? (
          <div className="absolute inset-0 flex items-center justify-between">
            {periods.map((p, idx) => {
              const isActive = idx === activeIdx
              const isPending = p.status === 'pending'
              return (
                <button
                  key={p.target_start}
                  type="button"
                  aria-label={`${formatDateShort(p.target_start)} – ${formatDateShort(p.target_end)} ${p.target_end.slice(0, 4)}`}
                  aria-current={isActive ? 'step' : undefined}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => onChange(p.target_start)}
                  className="group relative flex h-6 w-6 items-center justify-center focus:outline-none"
                >
                  <span
                    className={`block rounded-full transition-all duration-200 ${
                      isActive
                        ? 'h-3 w-3 bg-emerald-600 ring-4 ring-emerald-500/20'
                        : isPending
                          ? 'h-2.5 w-2.5 bg-emerald-300 group-hover:scale-125 group-hover:bg-emerald-500'
                          : 'h-2.5 w-2.5 bg-slate-400 group-hover:scale-125 group-hover:bg-slate-600'
                    }`}
                  />
                </button>
              )
            })}
          </div>
        ) : (
          <>
            {/* Subtle milestone ticks + active thumb */}
            <div className="pointer-events-none absolute inset-x-0 flex items-center justify-between">
              {periods.map((p, idx) => (
                <span
                  key={p.target_start}
                  className={`h-1 w-1 rounded-full ${
                    idx === activeIdx
                      ? 'opacity-0'
                      : p.status === 'pending'
                        ? 'bg-emerald-400'
                        : 'bg-slate-300'
                  }`}
                />
              ))}
            </div>
            <span
              aria-hidden
              className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-emerald-600 ring-4 ring-emerald-500/20 transition-all duration-150"
              style={{ left: `${progressPct}%` }}
            />
            <input
              type="range"
              min={0}
              max={periods.length - 1}
              step={1}
              value={activeIdx}
              aria-label="Geser periode prakiraan 16 harian"
              onChange={(e) => {
                const idx = Number(e.target.value)
                const item = periods[idx]
                if (item) onChange(item.target_start)
              }}
              className="relative z-10 h-6 w-full cursor-pointer opacity-0"
            />
          </>
        )}
      </div>

      {/* Readout Tanggal & Status (anti-terpotong) */}
      {displayPeriod && (
        <div className="shrink-0 border-l border-slate-100 pl-3 text-right leading-tight">
          <div
            className={`font-semibold text-slate-800 tabular-nums whitespace-nowrap ${
              compact ? 'text-[11px]' : 'text-xs'
            }`}
          >
            {formatDateShort(displayPeriod.target_start)} – {formatDateShort(displayPeriod.target_end)}{' '}
            {compact ? '' : displayPeriod.target_end.slice(0, 4)}
          </div>
          <div
            className={`text-[10px] font-medium whitespace-nowrap ${
              displayPeriod.status === 'pending'
                ? displayIdx === periods.length - 1
                  ? 'text-[#15803D]'
                  : 'text-[#B45309]'
                : 'text-slate-400'
            }`}
          >
            {displayPeriod.status === 'pending'
              ? displayIdx === periods.length - 1
                ? 'Terbaru'
                : 'Menunggu Verifikasi'
              : 'Terverifikasi'}
          </div>
        </div>
      )}
    </div>
  )
}
