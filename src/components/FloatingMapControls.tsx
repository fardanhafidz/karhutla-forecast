import { useState } from 'react'
import { Compass, Layers, Minus, Plus } from 'lucide-react'
import type { MapMode, Overlays } from './ForecastMap'

const OVERLAY_LABELS: [keyof Overlays, string][] = [
  ['core', 'Zona Inti 1 km'],
  ['hotspots', 'Titik Hotspot Input'],
  ['provinces', 'Batas Provinsi'],
  ['peat', 'Area Gambut (≥40%)'],
]

interface Props {
  mode: MapMode
  onMode: (m: MapMode) => void
  overlays: Overlays
  onOverlays: (o: Overlays) => void
  onResetFocus: () => void
  onZoomIn: () => void
  onZoomOut: () => void
}

export default function FloatingMapControls({
  mode,
  onMode,
  overlays,
  onOverlays,
  onResetFocus,
  onZoomIn,
  onZoomOut,
}: Props) {
  const [open, setOpen] = useState(false)

  return (
    <div className="pointer-events-auto relative z-20 flex flex-col items-end">
      {/* Vertical Capsule */}
      <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-[0_8px_30px_rgb(0,0,0,0.06)]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="Pengaturan layer peta"
          title="Pengaturan layer peta"
          className={`grid h-9 w-9 place-items-center transition-colors ${
            open ? 'bg-[#F0FDF4] text-[#16A34A]' : 'text-slate-700 hover:bg-[#F8FAFC]'
          }`}
        >
          <Layers className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onResetFocus}
          aria-label="Reset fokus Kalimantan"
          title="Reset fokus Kalimantan"
          className="grid h-9 w-9 place-items-center text-slate-700 transition-colors hover:bg-[#F8FAFC]"
        >
          <Compass className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          aria-label="Perbesar peta"
          title="Perbesar (+)"
          className="grid h-9 w-9 place-items-center text-slate-700 transition-colors hover:bg-[#F8FAFC]"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          aria-label="Perkecil peta"
          title="Perkecil (-)"
          className="grid h-9 w-9 place-items-center text-slate-700 transition-colors hover:bg-[#F8FAFC]"
        >
          <Minus className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {/* Layer Switcher Popover */}
      {open && (
        <div
          role="dialog"
          aria-label="Opsi layer peta"
          className="absolute right-11 top-0 w-64 rounded-xl border border-slate-200 bg-white p-3.5 shadow-xl"
        >
          <div className="text-xs font-semibold text-slate-900">Mode Visualisasi</div>
          <div role="radiogroup" aria-label="Mode visualisasi peta" className="mt-2 grid grid-cols-1 gap-1.5">
            {([
              ['smooth', 'Sebaran Mulus (Default)', 'Heatmap organik terpotong garis pantai'],
              ['grid', 'Grid Analisis 32 km', 'Sel diskrit asli model prediksi'],
            ] as [MapMode, string, string][]).map(([k, label, desc]) => {
              const active = mode === k
              return (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onMode(k)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-[#16A34A]/40 bg-[#F0FDF4] text-[#15803D]'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-[#F8FAFC]'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-medium">{label}</span>
                    <span className="block text-[10px] opacity-75">{desc}</span>
                  </span>
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${active ? 'bg-[#16A34A]' : 'bg-slate-200'}`}
                    aria-hidden
                  />
                </button>
              )
            })}
          </div>

          <div className="my-3 border-t border-slate-100" />

          <div className="text-xs font-semibold text-slate-900">Overlay Peta</div>
          <fieldset className="mt-2 space-y-2">
            <legend className="sr-only">Overlay peta</legend>
            {OVERLAY_LABELS.map(([k, label]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={overlays[k]}
                  onChange={(e) => onOverlays({ ...overlays, [k]: e.target.checked })}
                  className="h-3.5 w-3.5 rounded border-slate-300 accent-[#16A34A]"
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
        </div>
      )}
    </div>
  )
}
