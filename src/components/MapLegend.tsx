import { SMOOTH_LEGEND_CSS } from '../lib/mapUtils'
import type { MapMode, Overlays } from './ForecastMap'

interface Props {
  mode: MapMode
  overlays: Overlays
  threshold?: number
  position?: 'bottom-right' | 'bottom-left'
  inline?: boolean
}

export default function MapLegend({
  overlays,
  position = 'bottom-right',
  inline = false,
}: Props) {
  const posCls = inline
    ? ''
    : `absolute z-10 ${position === 'bottom-right' ? 'bottom-3 right-3 sm:bottom-4 sm:right-4' : 'bottom-3 left-3 sm:bottom-4 sm:left-4'}`

  return (
    <div
      aria-label="Legenda peta"
      className={`pointer-events-auto flex h-[52px] shrink-0 items-center gap-3 whitespace-nowrap rounded-2xl border border-slate-200/80 bg-white/95 px-4 text-[11px] text-slate-600 shadow-[0_8px_24px_rgba(15,23,42,0.08)] backdrop-blur-md ${posCls}`}
    >
      <div className="flex items-center gap-2">
        <span className="font-medium text-emerald-700">Rendah</span>
        <span
          className="inline-block h-2 w-16 rounded-full ring-1 ring-black/5"
          style={{ background: SMOOTH_LEGEND_CSS }}
          aria-hidden
        />
        <span className="font-medium text-rose-700">Awas</span>
      </div>

      <span className="h-4 w-px bg-slate-200" aria-hidden />

      <span
        className={`inline-flex items-center gap-1.5 transition-opacity ${
          overlays.provinces ? 'text-slate-700 opacity-100' : 'text-slate-400 opacity-60'
        }`}
      >
        <span
          className="inline-block w-3.5 border-t-[1.5px] border-dashed border-slate-700"
          aria-hidden
        />
        Batas Prov.
      </span>
    </div>
  )
}
