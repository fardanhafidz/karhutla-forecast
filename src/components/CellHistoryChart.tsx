import { LEVELS, levelFromP } from '../lib/format'

interface Props {
  history: number[]
  observed: (number | null)[]
  threshold: number
  /** label tiap kolom, mis. tanggal awal periode */
  labels: string[]
}

/** Batang probabilitas per periode + baris kejadian aktual. SVG murni. */
export default function CellHistoryChart({ history, observed, threshold, labels }: Props) {
  const W = 310
  const H = 132
  const top = 30
  const bottom = 22
  const left = 26
  const plotH = H - top - bottom
  const n = history.length
  const slot = (W - left - 6) / n
  const bw = Math.min(28, slot * 0.56)
  const y = (p: number) => top + plotH * (1 - p)

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Probabilitas prediksi dan kejadian aktual per periode">
      {[0, 0.5, 1].map((t) => (
        <g key={t}>
          <line x1={left} x2={W - 4} y1={y(t)} y2={y(t)} stroke="#F1F5F9" strokeWidth={1} />
          <text x={left - 4} y={y(t) + 3} textAnchor="end" fontSize={9} fill="#94A3B8" className="tabular-nums">
            {Math.round(t * 100)}
          </text>
        </g>
      ))}
      <line x1={left} x2={W - 4} y1={y(threshold)} y2={y(threshold)} stroke="#475569" strokeWidth={1} strokeDasharray="3 3" />
      <text x={W - 4} y={y(threshold) - 3} textAnchor="end" fontSize={8.5} fill="#475569" className="tabular-nums">
        ambang {Math.round(threshold * 100)}%
      </text>
      {history.map((p, i) => {
        const cx = left + slot * i + slot / 2
        const lvl = levelFromP(p, threshold)
        const obs = observed[i]
        const last = i === n - 1
        return (
          <g key={i}>
            <rect
              x={cx - bw / 2}
              y={y(p)}
              width={bw}
              height={Math.max(2, plotH * p)}
              rx={3}
              fill={LEVELS[lvl].color}
              opacity={last ? 1 : 0.7}
              stroke={last ? '#0F172A' : 'none'}
              strokeWidth={1}
            />
            <text x={cx} y={y(p) - 4} textAnchor="middle" fontSize={9} fontWeight={600} fill="#334155" className="tabular-nums">
              {Math.round(p * 100)}
            </text>
            {/* kejadian aktual */}
            {obs === 1 && <circle cx={cx} cy={11} r={5} fill="#DC2626" />}
            {obs === 0 && <circle cx={cx} cy={11} r={4.5} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1.5} />}
            {obs === null && (
              <text x={cx} y={14} textAnchor="middle" fontSize={10} fill="#94A3B8">?</text>
            )}
            <text x={cx} y={H - 7} textAnchor="middle" fontSize={8.5} fill="#64748B">{labels[i] ?? ''}</text>
          </g>
        )
      })}
    </svg>
  )
}

export function HistoryLegend() {
  return (
    <ul className="mt-1.5 flex flex-wrap gap-x-3.5 gap-y-1 text-[11px] text-slate-500">
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-full bg-[#DC2626]" />
        Hotspot aktual
      </li>
      <li className="flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-full border border-slate-300 bg-white" />
        Tidak ada
      </li>
      <li className="flex items-center gap-1.5">
        <span className="font-medium text-slate-400">?</span>
        Belum terverifikasi
      </li>
    </ul>
  )
}
