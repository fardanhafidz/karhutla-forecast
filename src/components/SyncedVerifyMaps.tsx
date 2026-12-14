import { useEffect, useMemo, useRef, useState } from 'react'
import maplibre from 'maplibre-gl'
import { RotateCcw } from 'lucide-react'
import type { CellsPayload, GridFeatureCollection, VerificationPayload } from '../types/forecast'
import { OUTCOME_META } from '../lib/format'
import {
  createBaseMap, EMPTY_FC, KALIMANTAN_BOUNDS, probColorExpr, probGradientCss, setSourceData, whenReady,
} from '../lib/mapUtils'

interface Props {
  grid: GridFeatureCollection
  cells: CellsPayload
  verification: VerificationPayload
}

const GT_COLOR = '#DC2626'
const GT_NONE = '#E2E8F0'

const PANELS = [
  { key: 'gt', title: 'Aktual MODIS (Ground Truth)' },
  { key: 'pred', title: 'Skor Prediksi (0–1)' },
  { key: 'eval', title: 'Evaluasi TP / FP / FN / TN' },
] as const

function fillColor(key: (typeof PANELS)[number]['key']): maplibre.ExpressionSpecification {
  if (key === 'gt') return ['case', ['==', ['get', 'observed'], 1], GT_COLOR, GT_NONE]
  if (key === 'pred') return probColorExpr('p')
  return [
    'match', ['get', 'outcome'],
    'TP', OUTCOME_META.TP.color, 'FP', OUTCOME_META.FP.color, 'FN', OUTCOME_META.FN.color, OUTCOME_META.TN.color,
  ]
}

export default function SyncedVerifyMaps({ grid, cells, verification }: Props) {
  const containers = useRef<(HTMLDivElement | null)[]>([null, null, null])
  const maps = useRef<maplibre.Map[]>([])
  const [ready, setReady] = useState(false)

  const data = useMemo(() => {
    const pById = new Map(cells.cells.map((c) => [c.cell_id, c.p]))
    const vById = new Map(verification.cells.map((c) => [c.cell_id, c]))
    return {
      type: 'FeatureCollection',
      features: grid.features.map((f) => {
        const v = vById.get(f.properties.cell_id)
        const p = pById.get(f.properties.cell_id)
        return {
          type: 'Feature',
          geometry: f.geometry,
          properties: { cell_id: f.properties.cell_id, p, observed: v?.observed, outcome: v?.outcome },
        }
      }),
    } as GeoJSON.FeatureCollection
  }, [grid, cells, verification])

  useEffect(() => {
    let cancelled = false
    let syncing = false
    let readyCount = 0
    const created: maplibre.Map[] = []

    PANELS.forEach((panel, i) => {
      const el = containers.current[i]
      if (!el) return
      const map = createBaseMap(el)
      created.push(map)
      whenReady(map, () => {
        if (cancelled) return
        map.addSource('v', { type: 'geojson', data: EMPTY_FC })
        map.addLayer({ id: 'v-fill', type: 'fill', source: 'v', paint: { 'fill-color': fillColor(panel.key), 'fill-opacity': 0.82 } })
        map.addLayer({ id: 'v-line', type: 'line', source: 'v', paint: { 'line-color': '#ffffff', 'line-width': 0.5, 'line-opacity': 0.65 } })
        readyCount++
        if (readyCount === PANELS.length) setReady(true)
      })
      map.on('move', () => {
        if (syncing) return
        syncing = true
        const cam = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() }
        created.forEach((other) => { if (other !== map) other.jumpTo(cam) })
        syncing = false
      })
    })
    maps.current = created

    return () => {
      cancelled = true
      created.forEach((m) => m.remove())
      maps.current = []
      setReady(false)
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    maps.current.forEach((m) => setSourceData(m, 'v', data))
  }, [ready, data])

  const reset = () => {
    maps.current[0]?.fitBounds(KALIMANTAN_BOUNDS, { padding: 12 })
  }

  return (
    <section aria-label="Peta verifikasi tersinkronisasi" className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">Geser atau zoom salah satu peta; dua panel lainnya mengikuti secara sinkron.</p>
        <button
          type="button"
          onClick={reset}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-[#16A34A]/40 hover:bg-[#F0FDF4] hover:text-[#15803D]"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden />
          Reset kamera
        </button>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {PANELS.map((panel, i) => (
          <figure key={panel.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <figcaption className="border-b border-slate-100 px-3.5 py-2.5 text-xs font-semibold text-slate-900">{panel.title}</figcaption>
            <div className="relative h-[300px] bg-[#BAE6FD]/40 sm:h-[340px]">
              <div ref={(el) => { containers.current[i] = el }} className="absolute inset-0" role="application" aria-label={panel.title} />
            </div>
            <div className="border-t border-slate-100 px-3.5 py-2.5 text-[11px] text-slate-600">
              {panel.key === 'gt' && (
                <ul className="flex flex-wrap gap-x-4 gap-y-1">
                  <li className="flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-3.5 rounded-sm" style={{ backgroundColor: GT_COLOR }} />
                    Hotspot aktual
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-3.5 rounded-sm ring-1 ring-slate-300" style={{ backgroundColor: GT_NONE }} />
                    Tidak ada
                  </li>
                </ul>
              )}
              {panel.key === 'pred' && (
                <div className="max-w-[220px]">
                  <div className="h-2 rounded-full ring-1 ring-black/10" style={{ background: probGradientCss }} />
                  <div className="mt-1 flex justify-between tabular-nums text-slate-400"><span>0%</span><span>100%</span></div>
                </div>
              )}
              {panel.key === 'eval' && (
                <ul className="flex flex-wrap gap-x-3 gap-y-1">
                  {(Object.keys(OUTCOME_META) as (keyof typeof OUTCOME_META)[]).map((k) => (
                    <li key={k} className="flex items-center gap-1.5">
                      <span className="inline-block h-2.5 w-3.5 rounded-sm ring-1 ring-black/10" style={{ backgroundColor: OUTCOME_META[k].color }} />
                      <span className="font-semibold text-slate-800">{OUTCOME_META[k].label}</span>
                      <span className="text-slate-500">{OUTCOME_META[k].desc.replace(/ \(.*\)/, '')}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </figure>
        ))}
      </div>
    </section>
  )
}
