import { useEffect, useMemo, useRef, useState } from 'react'
import maplibre from 'maplibre-gl'
import type { CellForecast, CellsPayload, GridFeatureCollection, RegionsFeatureCollection } from '../types/forecast'
import { corePngUrl } from '../lib/data'
import { LEVELS } from '../lib/format'
import MapLegend from './MapLegend'
import {
  buildHotspots, coreCoordinates, createBaseMap, EMPTY_FC, levelStateColorExpr, provinceLabels,
  renderSmoothHazardCanvas, setSourceData, TRANSPARENT_PNG, whenReady,
} from '../lib/mapUtils'

export type MapMode = 'smooth' | 'grid'
export interface Overlays {
  core: boolean
  hotspots: boolean
  provinces: boolean
  peat: boolean
}

export const DEFAULT_OVERLAYS: Overlays = { core: false, hotspots: false, provinces: true, peat: false }

interface Props {
  grid: GridFeatureCollection
  regionsGeo: RegionsFeatureCollection
  cells: CellsPayload
  mode: MapMode
  overlays: Overlays
  selectedId?: string | null
  highlightProvinceId?: string | null
  hoveredProvinceId?: string | null
  highlightKabupatenId?: string | null
  onSelect?: (id: string | null) => void
  onMapReady?: (map: maplibre.Map | null) => void
  legend?: boolean
  legendPosition?: 'bottom-right' | 'bottom-left'
  fullBleed?: boolean
  fitPadding?: maplibre.PaddingOptions | number
  className?: string
}

interface Hover {
  x: number
  y: number
  id: string
  kabupaten?: string
  p?: number
  level?: string
}

function extractFontStack(style: maplibre.StyleSpecification | undefined): string[] {
  const fallback = ['Open Sans Semibold', 'Arial Unicode MS Regular']
  for (const l of style?.layers ?? []) {
    if (l.type !== 'symbol') continue
    const tf = (l.layout as Record<string, unknown> | undefined)?.['text-font']
    if (Array.isArray(tf) && tf.length > 0 && typeof tf[0] === 'string') {
      if (tf[0] === 'literal' && Array.isArray(tf[1]) && tf[1].every((x) => typeof x === 'string')) {
        return tf[1] as string[]
      }
      const ops = new Set(['step', 'match', 'case', 'interpolate', 'coalesce', 'get'])
      if (!ops.has(tf[0]) && tf.every((x) => typeof x === 'string')) {
        return tf as string[]
      }
    }
  }
  return fallback
}

export default function ForecastMap({
  grid,
  regionsGeo,
  cells,
  mode,
  overlays,
  selectedId,
  highlightProvinceId,
  hoveredProvinceId,
  highlightKabupatenId,
  onSelect,
  onMapReady,
  legend = true,
  legendPosition = 'bottom-right',
  fullBleed = false,
  fitPadding = 12,
  className = '',
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibre.Map | null>(null)
  const markersRef = useRef<maplibre.Marker[]>([])
  const hoveredIdRef = useRef<string | null>(null)
  const nativeBoundaryIdsRef = useRef<string[]>([])
  const hasWebglLabelsRef = useRef(false)
  const [ready, setReady] = useState(false)
  const [hover, setHover] = useState<Hover | null>(null)

  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const onReadyRef = useRef(onMapReady)
  onReadyRef.current = onMapReady

  const cellById = useMemo(() => new Map(cells.cells.map((c) => [c.cell_id, c])), [cells])
  const cellByIdRef = useRef<Map<string, CellForecast>>(cellById)
  cellByIdRef.current = cellById

  const smoothSurface = useMemo(() => renderSmoothHazardCanvas(grid, cells), [grid, cells])
  const hotspots = useMemo(() => buildHotspots(grid, cells), [grid, cells])
  const labelFc = useMemo<GeoJSON.FeatureCollection>(
    () => ({
      type: 'FeatureCollection',
      features: provinceLabels(regionsGeo).map((l) => ({
        type: 'Feature',
        properties: { region_id: l.region_id, name: l.name },
        geometry: { type: 'Point', coordinates: l.lngLat },
      })),
    }),
    [regionsGeo],
  )

  // --- inisialisasi peta sekali
  useEffect(() => {
    if (!containerRef.current) return
    const map = createBaseMap(containerRef.current, {
      showNavControl: !fullBleed,
      cooperativeGestures: !fullBleed,
      fitPadding,
    })
    mapRef.current = map
    let cancelled = false

    const ro = new ResizeObserver(() => {
      map.resize()
    })
    ro.observe(containerRef.current)

    whenReady(map, () => {
      if (cancelled) return

      const style = map.getStyle()
      const styleLayers = style?.layers ?? []
      const waterLayerId =
        styleLayers.find((l) => l.type === 'fill' && l.id === 'water')?.id ??
        styleLayers.find((l) => l.type === 'fill' && /water|ocean/i.test(l.id) && !/shadow/i.test(l.id))?.id

      // Upgrade batas administrasi OSM bawaan CARTO menjadi double-line (white casing + dark slate stroke)
      // Terlihat sampai zoom out jauh (zoom 2.5+)
      const boundaryLayers = styleLayers.filter((l) => {
        if (l.type !== 'line') return false
        const sl = 'source-layer' in l ? (l as { 'source-layer'?: string })['source-layer'] : ''
        return /boundar|admin/i.test(l.id) || /boundar|admin/i.test(sl ?? '')
      })

      const trackedBoundaryIds: string[] = []
      for (const orig of boundaryLayers) {
        try {
          const origTyped = orig as maplibre.LineLayerSpecification & { 'source-layer'?: string }
          const casingId = `${orig.id}-casing`
          if (!map.getLayer(casingId) && origTyped.source) {
            const casingLayer: maplibre.AddLayerObject = {
              id: casingId,
              type: 'line',
              source: origTyped.source,
              ...(origTyped['source-layer'] ? { 'source-layer': origTyped['source-layer'] } : {}),
              ...(origTyped.filter ? { filter: origTyped.filter } : {}),
              layout: { 'line-cap': 'round', 'line-join': 'round' },
              paint: {
                'line-color': '#ffffff',
                'line-width': 2.8,
                'line-opacity': ['interpolate', ['linear'], ['zoom'], 1.8, 0, 2.5, 0.75],
              },
            }
            map.addLayer(casingLayer, orig.id)
            map.setLayerZoomRange(casingId, 1.8, 24)
            trackedBoundaryIds.push(casingId)
          }

          const isCountry = /country|admin_?0|disputed/i.test(orig.id)
          map.setLayerZoomRange(orig.id, 1.8, 24)
          map.setLayoutProperty(orig.id, 'line-cap', 'round')
          map.setLayoutProperty(orig.id, 'line-join', 'round')
          map.setPaintProperty(orig.id, 'line-color', isCountry ? '#1e293b' : '#334155')
          map.setPaintProperty(orig.id, 'line-width', isCountry ? 1.5 : 1.3)
          map.setPaintProperty(orig.id, 'line-opacity', ['interpolate', ['linear'], ['zoom'], 1.8, 0, 2.5, 0.85])
          map.setPaintProperty(orig.id, 'line-dasharray', isCountry ? [4, 2] : [2, 1.5])
          trackedBoundaryIds.push(orig.id)
        } catch {
          /* abaikan bila layer tidak mendukung properti garis tertentu */
        }
      }
      nativeBoundaryIdsRef.current = trackedBoundaryIds

      map.addSource('grid', { type: 'geojson', data: EMPTY_FC, promoteId: 'cell_id' })
      map.addSource('hazard-surface', {
        type: 'image',
        url: TRANSPARENT_PNG,
        coordinates: [[108.5, 4.5], [119.2, 4.5], [119.2, -4.3], [108.5, -4.3]],
      })
      map.addSource('hotspots', { type: 'geojson', data: EMPTY_FC })
      map.addSource('prov-labels', { type: 'geojson', data: EMPTY_FC })
      map.addSource('core', {
        type: 'image',
        url: TRANSPARENT_PNG,
        coordinates: [[108.5, 4.5], [119.2, 4.5], [119.2, -4.3], [108.5, -4.3]],
      })

      // 1. Permukaan risiko kontinu bicubic tepat di bawah layer water basemap
      map.addLayer(
        {
          id: 'hazard-surface',
          type: 'raster',
          source: 'hazard-surface',
          paint: {
            'raster-opacity': 0.88,
            'raster-resampling': 'linear',
            'raster-fade-duration': 250,
          },
        },
        waterLayerId,
      )

      map.addLayer(
        {
          id: 'core',
          type: 'raster',
          source: 'core',
          layout: { visibility: 'none' },
          paint: {
            'raster-opacity': 0.72,
            'raster-resampling': 'linear',
            'raster-fade-duration': 0,
          },
        },
        waterLayerId,
      )

      // 2. Mode inspeksi Grid Analisis 32 km (default tersembunyi)
      map.addLayer(
        {
          id: 'grid-fill',
          type: 'fill',
          source: 'grid',
          layout: { visibility: 'none' },
          paint: { 'fill-color': levelStateColorExpr(), 'fill-opacity': 0.82 },
        },
        waterLayerId,
      )
      map.setPaintProperty('grid-fill', 'fill-color-transition', { duration: 320, delay: 0 })

      map.addLayer(
        {
          id: 'grid-line',
          type: 'line',
          source: 'grid',
          layout: { visibility: 'none' },
          paint: { 'line-color': '#ffffff', 'line-width': 0.6, 'line-opacity': 0.4 },
        },
        waterLayerId,
      )

      // 3. Overlay & lapisan interaksi di atas basemap
      map.addLayer({
        id: 'peat-line',
        type: 'line',
        source: 'grid',
        filter: ['>=', ['get', 'peat_pct'], 0.4],
        layout: { visibility: 'none' },
        paint: { 'line-color': '#7c2d12', 'line-width': 1.6, 'line-dasharray': [2, 1.2] },
      })

      map.addLayer({
        id: 'kab-highlight',
        type: 'line',
        source: 'grid',
        filter: ['==', ['get', 'kabupaten_id'], ''],
        paint: { 'line-color': '#16A34A', 'line-width': 2 },
      })

      map.addLayer({
        id: 'hotspots',
        type: 'circle',
        source: 'hotspots',
        layout: { visibility: 'none' },
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 2.5, 8, 5],
          'circle-color': '#DC2626',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.2,
        },
      })

      // 4. Lapisan Interaksi Tak Terlihat (Invisible Hit-Target Grid)
      map.addLayer({
        id: 'grid-hit',
        type: 'fill',
        source: 'grid',
        paint: { 'fill-color': '#000000', 'fill-opacity': 0.001 },
      })

      map.addLayer({
        id: 'grid-hover-line',
        type: 'line',
        source: 'grid',
        paint: {
          'line-color': '#0f172a',
          'line-width': 1.5,
          'line-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.6, 0],
        },
      })

      map.addLayer({
        id: 'selected-line',
        type: 'line',
        source: 'grid',
        filter: ['==', ['get', 'cell_id'], ''],
        paint: { 'line-color': '#0F172A', 'line-width': 2.2 },
      })

      // 5. Label nama provinsi langsung di WebGL (ikut zoom secara instan tanpa delay DOM Marker)
      const hasGlyphs = Boolean(style?.glyphs)
      hasWebglLabelsRef.current = hasGlyphs
      if (hasGlyphs) {
        const fontStack = extractFontStack(style)
        map.addLayer({
          id: 'prov-labels-symbol',
          type: 'symbol',
          source: 'prov-labels',
          layout: {
            'text-field': ['get', 'name'],
            'text-font': fontStack,
            'text-size': ['interpolate', ['linear'], ['zoom'], 4, 10.5, 6, 12.5, 8, 14],
            'text-letter-spacing': 0.03,
            'text-allow-overlap': true,
            'text-ignore-placement': true,
          },
          paint: {
            'text-color': '#1E293B',
            'text-halo-color': 'rgba(255, 255, 255, 0.94)',
            'text-halo-width': 2,
            'text-halo-blur': 0.5,
            'text-opacity': ['interpolate', ['linear'], ['zoom'], 2.2, 0, 3.0, 1],
          },
        })
      }

      map.on('click', 'grid-hit', (e) => {
        const id = e.features?.[0]?.properties?.cell_id as string | undefined
        onSelectRef.current?.(id ?? null)
      })
      map.on('click', (e) => {
        const hit = map.queryRenderedFeatures(e.point, { layers: ['grid-hit'] })
        if (!hit.length) onSelectRef.current?.(null)
      })
      map.on('mousemove', 'grid-hit', (e) => {
        map.getCanvas().style.cursor = 'pointer'
        const pr = e.features?.[0]?.properties
        if (!pr) return
        const id = pr.cell_id as string
        if (hoveredIdRef.current && hoveredIdRef.current !== id) {
          map.setFeatureState({ source: 'grid', id: hoveredIdRef.current }, { hover: false })
        }
        hoveredIdRef.current = id
        map.setFeatureState({ source: 'grid', id }, { hover: true })

        const cf = cellByIdRef.current.get(id)
        setHover({
          x: e.point.x,
          y: e.point.y,
          id,
          kabupaten: pr.kabupaten as string | undefined,
          p: cf?.p,
          level: cf?.level,
        })
      })
      map.on('mouseleave', 'grid-hit', () => {
        map.getCanvas().style.cursor = ''
        if (hoveredIdRef.current) {
          map.setFeatureState({ source: 'grid', id: hoveredIdRef.current }, { hover: false })
          hoveredIdRef.current = null
        }
        setHover(null)
      })

      setReady(true)
      onReadyRef.current?.(map)
    })

    return () => {
      cancelled = true
      ro.disconnect()
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
      onReadyRef.current?.(null)
      map.remove()
      mapRef.current = null
      setReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- data statis grid & label provinsi WebGL
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    setSourceData(map, 'grid', grid as unknown as GeoJSON.FeatureCollection)
  }, [ready, grid])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    setSourceData(map, 'prov-labels', labelFc)
  }, [ready, labelFc])

  // --- perbarui permukaan kontinu, feature-state grid, & hotspots tiap ganti periode
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const surfSrc = map.getSource('hazard-surface') as maplibre.ImageSource | undefined
    surfSrc?.updateImage({ url: smoothSurface.url, coordinates: smoothSurface.coordinates })
    setSourceData(map, 'hotspots', hotspots)
    for (const f of grid.features) {
      const id = f.properties.cell_id
      const cf = cellById.get(id)
      map.setFeatureState(
        { source: 'grid', id },
        cf ? { p: cf.p, level: cf.level, hasP: true } : { p: 0, level: 'none', hasP: false },
      )
    }
  }, [ready, grid, cellById, smoothSurface, hotspots])

  // --- mode tampilan (Sebaran Mulus vs Grid Analisis 32 km)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const isSmooth = mode === 'smooth'
    map.setLayoutProperty('hazard-surface', 'visibility', isSmooth ? 'visible' : 'none')
    map.setLayoutProperty('grid-fill', 'visibility', isSmooth ? 'none' : 'visible')
    map.setLayoutProperty('grid-line', 'visibility', isSmooth ? 'none' : 'visible')
  }, [ready, mode])

  // --- overlay (mengendalikan visibility layer batas administrasi & label provinsi)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const vis = (b: boolean) => (b ? 'visible' : 'none')
    map.setLayoutProperty('core', 'visibility', vis(overlays.core))
    map.setLayoutProperty('hotspots', 'visibility', vis(overlays.hotspots))
    map.setLayoutProperty('peat-line', 'visibility', vis(overlays.peat))
    if (hasWebglLabelsRef.current && map.getLayer('prov-labels-symbol')) {
      map.setLayoutProperty('prov-labels-symbol', 'visibility', vis(overlays.provinces))
    }
    for (const id of nativeBoundaryIdsRef.current) {
      try {
        map.setLayoutProperty(id, 'visibility', vis(overlays.provinces))
      } catch {
        /* abaikan bila layer tidak ada */
      }
    }
  }, [ready, overlays])

  // --- gambar zona inti 1 km per periode
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const src = map.getSource('core') as maplibre.ImageSource | undefined
    src?.updateImage({ url: corePngUrl(cells.target_start), coordinates: coreCoordinates(cells.core_bounds) })
  }, [ready, cells])

  // --- sorotan batas & label provinsi saat hover/pilih
  const activeProvinceId = hoveredProvinceId ?? highlightProvinceId

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    for (const id of nativeBoundaryIdsRef.current) {
      if (id.endsWith('-casing')) continue
      try {
        map.setPaintProperty(
          id,
          'line-opacity',
          ['interpolate', ['linear'], ['zoom'], 1.8, 0, 2.5, activeProvinceId ? 1 : 0.85],
        )
        if (!/country|admin_?0|disputed/i.test(id)) {
          map.setPaintProperty(id, 'line-color', activeProvinceId ? '#0f172a' : '#334155')
        }
      } catch {
        /* abaikan */
      }
    }

    if (hasWebglLabelsRef.current && map.getLayer('prov-labels-symbol')) {
      map.setPaintProperty('prov-labels-symbol', 'text-color', [
        'case',
        ['==', ['get', 'region_id'], activeProvinceId ?? ''],
        '#15803D',
        '#1E293B',
      ])
    }
  }, [ready, activeProvinceId])

  // --- Fallback HTML Marker HANYA bila offline (tanpa glyphs)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    if (hasWebglLabelsRef.current || !overlays.provinces) return
    for (const l of provinceLabels(regionsGeo)) {
      const isFocused = activeProvinceId === l.region_id
      const el = document.createElement('div')
      el.className = isFocused
        ? 'pointer-events-none select-none whitespace-nowrap flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-[#15803D] shadow-sm ring-1 ring-slate-900/15'
        : 'pointer-events-none select-none whitespace-nowrap text-[11px] font-semibold tracking-wide text-[#1E293B]'
      if (!isFocused) {
        el.style.textShadow =
          '0 0 4px rgba(255,255,255,0.92), 0 0 4px rgba(255,255,255,0.92), 1px 1px 0 rgba(255,255,255,0.92), -1px -1px 0 rgba(255,255,255,0.92), 1px -1px 0 rgba(255,255,255,0.92), -1px 1px 0 rgba(255,255,255,0.92)'
      }
      el.textContent = l.name
      markersRef.current.push(new maplibre.Marker({ element: el }).setLngLat(l.lngLat).addTo(map))
    }
  }, [ready, overlays.provinces, regionsGeo, activeProvinceId])

  // --- sel terpilih & highlight kabupaten
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    map.setFilter('selected-line', ['==', ['get', 'cell_id'], selectedId ?? ''])
  }, [ready, selectedId])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    map.setFilter('kab-highlight', ['==', ['get', 'kabupaten_id'], highlightKabupatenId ?? ''])
  }, [ready, highlightKabupatenId])

  const hoverMeta = hover?.level ? LEVELS[hover.level as keyof typeof LEVELS] : undefined
  const mapWidth = containerRef.current?.clientWidth ?? 9999
  const flipTooltipLeft = hover ? hover.x > mapWidth - 220 : false

  return (
    <div
      className={`relative overflow-hidden bg-[#BAE6FD] ${
        fullBleed ? '' : 'rounded-2xl border border-slate-200'
      } ${className}`}
    >
      <div ref={containerRef} className="absolute inset-0" role="application" aria-label="Peta grid potensi hotspot Kalimantan" />
      {!ready && (
        <div className="absolute inset-0 grid place-items-center bg-[#F8FAFC]/80 text-sm text-slate-500">Memuat peta…</div>
      )}
      {hover && (
        <div
          className="pointer-events-none absolute z-20 flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900/90 px-2.5 py-1.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-sm tabular-nums"
          style={{
            left: flipTooltipLeft ? hover.x - 12 : hover.x + 14,
            top: hover.y + 14,
            transform: flipTooltipLeft ? 'translateX(-100%)' : undefined,
          }}
        >
          {hoverMeta && (
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: hoverMeta.color }} aria-hidden />
          )}
          <span>
            {hover.kabupaten ?? `Sel ${hover.id}`}
            {hover.p !== undefined && hoverMeta ? ` • ${hoverMeta.label} (${Math.round(hover.p * 100)}%)` : ''}
          </span>
        </div>
      )}
      {legend && <MapLegend mode={mode} overlays={overlays} threshold={cells.threshold} position={legendPosition} />}
    </div>
  )
}
