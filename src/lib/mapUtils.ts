import maplibre from 'maplibre-gl'
import type {
  CellsPayload, GridFeatureCollection, RegionsFeatureCollection,
} from '../types/forecast'
import { LEVELS, NO_DATA_COLOR } from './format'

export const STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json'
export const KALIMANTAN_BOUNDS: [[number, number], [number, number]] = [[108.5, -4.5], [119.2, 4.5]]

const FALLBACK_STYLE: maplibre.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#BAE6FD' } }],
}

export const TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

export const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] }

export interface BaseMapOptions {
  showNavControl?: boolean
  cooperativeGestures?: boolean
  fitPadding?: maplibre.PaddingOptions | number
}

export function createBaseMap(container: HTMLElement, options: BaseMapOptions = {}): maplibre.Map {
  const { showNavControl = true, cooperativeGestures = true, fitPadding = 12 } = options
  const map = new maplibre.Map({
    container,
    style: STYLE_URL,
    bounds: KALIMANTAN_BOUNDS,
    fitBoundsOptions: { padding: fitPadding },
    attributionControl: { compact: true },
    preserveDrawingBuffer: true,
    cooperativeGestures,
    dragRotate: false,
    pitchWithRotate: false,
    locale: {
      'CooperativeGesturesHandler.WindowsHelpText': 'Gunakan Ctrl + scroll untuk memperbesar peta',
      'CooperativeGesturesHandler.MacHelpText': 'Gunakan ⌘ + scroll untuk memperbesar peta',
      'CooperativeGesturesHandler.MobileHelpText': 'Gunakan dua jari untuk menggeser peta',
    },
  })
  if (showNavControl) {
    map.addControl(new maplibre.NavigationControl({ showCompass: false }), 'top-right')
  }
  map.touchZoomRotate.disableRotation()
  return map
}

/**
 * Sesuaikan basemap CARTO Positron:
 * - Laut (#BAE6FD) dengan fill-opacity 0.999 agar masuk translucent pass dan memotong heatmap tepat di garis pantai.
 * - Daratan bersih (#F8FAFC).
 * - Pertahankan dan pertegas garis batas administrasi OSM bawaan CARTO.
 * - Sembunyikan label kota/tempat bawaan agar tidak bertabrakan dengan label provinsi.
 */
export function applyLightCartography(map: maplibre.Map) {
  const layers = map.getStyle()?.layers ?? []
  for (const layer of layers) {
    try {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', '#F8FAFC')
      } else if (layer.type === 'fill') {
        if (/water|ocean|sea|lake|river/i.test(layer.id)) {
          map.setPaintProperty(layer.id, 'fill-color', '#BAE6FD')
          map.setPaintProperty(layer.id, 'fill-opacity', 0.999)
        } else if (/land|earth|park|forest|wood/i.test(layer.id)) {
          map.setPaintProperty(layer.id, 'fill-color', '#F8FAFC')
        }
      } else if (layer.type === 'symbol') {
        if (/place|city|town|village|state|country|label|continent|watername|ocean/i.test(layer.id)) {
          map.setLayoutProperty(layer.id, 'visibility', 'none')
        }
      }
    } catch {
      /* abaikan layer yang propertinya tidak didukung */
    }
  }
}

/** Panggil cb saat style siap. Jika basemap gagal dimuat (offline), jatuh ke latar polos agar peta tetap berfungsi. */
export function whenReady(map: maplibre.Map, cb: () => void) {
  let done = false
  let fallback = false
  const fire = () => {
    if (done) return
    done = true
    applyLightCartography(map)
    cb()
  }
  map.once('load', fire)
  map.on('error', () => {
    if (done || fallback || map.isStyleLoaded()) return
    fallback = true
    map.once('styledata', fire)
    map.setStyle(FALLBACK_STYLE)
  })
}

// ---------------------------------------------------------------- warna
export const PROB_STOPS: [number, string][] = [
  [0, '#ffffcc'], [0.2, '#fed976'], [0.4, '#fd8d3c'], [0.6, '#e31a1c'], [0.8, '#bd0026'], [1, '#800026'],
]

export const levelColorExpr = (prop = 'level'): maplibre.ExpressionSpecification => [
  'match', ['get', prop],
  'rendah', LEVELS.rendah.color,
  'waspada', LEVELS.waspada.color,
  'siaga', LEVELS.siaga.color,
  'awas', LEVELS.awas.color,
  NO_DATA_COLOR,
]

export const probColorExpr = (prop = 'p'): maplibre.ExpressionSpecification => [
  'case', ['has', prop],
  ['interpolate', ['linear'], ['get', prop], ...PROB_STOPS.flat()],
  NO_DATA_COLOR,
] as unknown as maplibre.ExpressionSpecification

/** Ekspresi warna berbasis feature-state untuk mode Grid Analisis 32 km. */
export const levelStateColorExpr = (): maplibre.ExpressionSpecification => [
  'match', ['feature-state', 'level'],
  'rendah', LEVELS.rendah.color,
  'waspada', LEVELS.waspada.color,
  'siaga', LEVELS.siaga.color,
  'awas', LEVELS.awas.color,
  NO_DATA_COLOR,
]

export const probGradientCss = `linear-gradient(to right, ${PROB_STOPS.map(([v, c]) => `${c} ${v * 100}%`).join(', ')})`

export const SMOOTH_LEGEND_CSS =
  'linear-gradient(to right, rgba(34,197,94,0.35) 0%, #eab308 33%, #f97316 66%, #dc2626 100%)'

// ---------------------------------------------------------------- pola (ramah buta warna - untuk ekspor PNG)
export type PatternKind = 'dots' | 'stripes' | 'cross'

export function patternCss(kind: PatternKind | 'none'): string {
  const ink = 'rgba(15,23,42,0.45)'
  if (kind === 'dots') return `radial-gradient(${ink} 1.2px, transparent 1.6px) 0 0 / 5px 5px`
  if (kind === 'stripes') return `repeating-linear-gradient(135deg, ${ink} 0 1.5px, transparent 1.5px 4px)`
  if (kind === 'cross')
    return `repeating-linear-gradient(135deg, ${ink} 0 1.5px, transparent 1.5px 4px), repeating-linear-gradient(45deg, ${ink} 0 1.5px, transparent 1.5px 4px)`
  return 'none'
}

// ---------------------------------------------------------------- geometri & heatmap
export function ringCentroid(coords: number[][][]): [number, number] {
  const ring = coords[0]
  let x = 0
  let y = 0
  const n = ring.length - 1
  for (let i = 0; i < n; i++) { x += ring[i][0]; y += ring[i][1] }
  return [x / n, y / n]
}

const COLOR_STOPS: [number, number, number, number, number][] = [
  [0.0, 34, 197, 94, 0.06],
  [0.08, 34, 197, 94, 0.24],
  [0.18, 234, 179, 8, 0.54],
  [0.42, 249, 115, 22, 0.74],
  [0.57, 220, 38, 38, 0.86],
  [0.85, 153, 27, 27, 0.92],
  [1.0, 127, 29, 29, 0.95],
]

function sampleColorRamp(p: number): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, p))
  for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
    const a = COLOR_STOPS[i]
    const b = COLOR_STOPS[i + 1]
    if (t <= b[0]) {
      const f = (t - a[0]) / Math.max(1e-6, b[0] - a[0])
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
        a[4] + (b[4] - a[4]) * f,
      ]
    }
  }
  const last = COLOR_STOPS[COLOR_STOPS.length - 1]
  return [last[1], last[2], last[3], last[4]]
}

function cubicCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t
  const t3 = t2 * t
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  )
}

export interface SmoothSurfaceImage {
  url: string
  coordinates: [[number, number], [number, number], [number, number], [number, number]]
}

/**
 * Render permukaan probabilitas risiko kontinu (interpolasi bicubic Catmull-Rom 2D)
 * pada kanvas 360x330 agar wilayah berisiko menyatu mulus tanpa bintik-bintik saat di-zoom.
 */
export function renderSmoothHazardCanvas(
  grid: GridFeatureCollection,
  cells: CellsPayload | null,
): SmoothSurfaceImage {
  const fallbackCoords: [[number, number], [number, number], [number, number], [number, number]] = [
    [108.5, 4.5],
    [119.2, 4.5],
    [119.2, -4.3],
    [108.5, -4.3],
  ]
  if (!grid.features.length || !cells) {
    return { url: TRANSPARENT_PNG, coordinates: fallbackCoords }
  }

  let minRow = Infinity
  let maxRow = -Infinity
  let minCol = Infinity
  let maxCol = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  let minLat = Infinity
  let maxLat = -Infinity

  for (const f of grid.features) {
    const { row, col } = f.properties
    if (row < minRow) minRow = row
    if (row > maxRow) maxRow = row
    if (col < minCol) minCol = col
    if (col > maxCol) maxCol = col
    for (const [lon, lat] of f.geometry.coordinates[0]) {
      if (lon < minLon) minLon = lon
      if (lon > maxLon) maxLon = lon
      if (lat < minLat) minLat = lat
      if (lat > maxLat) maxLat = lat
    }
  }

  const rawRows = maxRow - minRow + 1
  const rawCols = maxCol - minCol + 1
  const dLon = (maxLon - minLon) / Math.max(1, rawCols)
  const dLat = (maxLat - minLat) / Math.max(1, rawRows)

  const pad = 2
  const rows = rawRows + pad * 2
  const cols = rawCols + pad * 2
  const west = minLon - pad * dLon
  const east = maxLon + pad * dLon
  const north = maxLat + pad * dLat
  const south = minLat - pad * dLat
  const coords: [[number, number], [number, number], [number, number], [number, number]] = [
    [west, north],
    [east, north],
    [east, south],
    [west, south],
  ]

  const val = new Float32Array(rows * cols)
  const valid = new Uint8Array(rows * cols)
  const coverage = new Float32Array(rows * cols)
  const byId = new Map(cells.cells.map((c) => [c.cell_id, c]))

  for (const f of grid.features) {
    const r = f.properties.row - minRow + pad
    const c = f.properties.col - minCol + pad
    const idx = r * cols + c
    const cf = byId.get(f.properties.cell_id)
    val[idx] = cf ? cf.p : 0
    valid[idx] = 1
    coverage[idx] = 1
  }

  // Ekstrapolasi 2 ring keluar garis pantai / perbatasan agar warna tidak memudar sebelum menyentuh laut
  for (let pass = 0; pass < 2; pass++) {
    const nextVal = new Float32Array(val)
    const nextValid = new Uint8Array(valid)
    const nextCov = new Float32Array(coverage)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const idx = r * cols + c
        if (valid[idx]) continue
        let sum = 0
        let cnt = 0
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue
            const nr = r + dr
            const nc = c + dc
            if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue
            const nIdx = nr * cols + nc
            if (valid[nIdx]) {
              sum += val[nIdx]
              cnt++
            }
          }
        }
        if (cnt > 0) {
          nextVal[idx] = sum / cnt
          nextValid[idx] = 1
          nextCov[idx] = pass === 0 ? 0.92 : 0.35
        }
      }
    }
    val.set(nextVal)
    valid.set(nextValid)
    coverage.set(nextCov)
  }

  // Penghalusan spasial ringan 3x3 (0.5 pusat + 0.5 tetangga) untuk menyatukan blok bertetangga
  const smoothVal = new Float32Array(val)
  for (let r = 1; r < rows - 1; r++) {
    for (let c = 1; c < cols - 1; c++) {
      const idx = r * cols + c
      if (!valid[idx]) continue
      let sum = 0
      let wSum = 0
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const w = dr === 0 && dc === 0 ? 4 : Math.abs(dr) + Math.abs(dc) === 1 ? 1 : 0.5
          const nIdx = (r + dr) * cols + (c + dc)
          if (valid[nIdx]) {
            sum += val[nIdx] * w
            wSum += w
          }
        }
      }
      if (wSum > 0) smoothVal[idx] = sum / wSum
    }
  }

  const W = 360
  const H = 330
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return { url: TRANSPARENT_PNG, coordinates: coords }

  const img = ctx.createImageData(W, H)
  const data = img.data

  const getVal = (r: number, c: number) => {
    const rr = Math.max(0, Math.min(rows - 1, r))
    const cc = Math.max(0, Math.min(cols - 1, c))
    return smoothVal[rr * cols + cc]
  }
  const getCov = (r: number, c: number) => {
    const rr = Math.max(0, Math.min(rows - 1, r))
    const cc = Math.max(0, Math.min(cols - 1, c))
    return coverage[rr * cols + cc]
  }

  for (let py = 0; py < H; py++) {
    // Pusat sel (r, c) berada di r + 0.5, c + 0.5
    const gy = ((py + 0.5) / H) * rows - 0.5
    const r0 = Math.floor(gy)
    const ty = gy - r0

    for (let px = 0; px < W; px++) {
      const gx = ((px + 0.5) / W) * cols - 0.5
      const c0 = Math.floor(gx)
      const tx = gx - c0

      // Bilinear coverage
      const covTop = getCov(r0, c0) * (1 - tx) + getCov(r0, c0 + 1) * tx
      const covBot = getCov(r0 + 1, c0) * (1 - tx) + getCov(r0 + 1, c0 + 1) * tx
      const cov = covTop * (1 - ty) + covBot * ty

      const off = (py * W + px) * 4
      if (cov <= 0.01) {
        data[off + 3] = 0
        continue
      }

      // Bicubic Catmull-Rom 2D untuk nilai probabilitas
      const rowInterp0 = cubicCatmullRom(getVal(r0 - 1, c0 - 1), getVal(r0 - 1, c0), getVal(r0 - 1, c0 + 1), getVal(r0 - 1, c0 + 2), tx)
      const rowInterp1 = cubicCatmullRom(getVal(r0, c0 - 1), getVal(r0, c0), getVal(r0, c0 + 1), getVal(r0, c0 + 2), tx)
      const rowInterp2 = cubicCatmullRom(getVal(r0 + 1, c0 - 1), getVal(r0 + 1, c0), getVal(r0 + 1, c0 + 1), getVal(r0 + 1, c0 + 2), tx)
      const rowInterp3 = cubicCatmullRom(getVal(r0 + 2, c0 - 1), getVal(r0 + 2, c0), getVal(r0 + 2, c0 + 1), getVal(r0 + 2, c0 + 2), tx)
      const pInterp = Math.max(0, Math.min(1, cubicCatmullRom(rowInterp0, rowInterp1, rowInterp2, rowInterp3, ty)))

      const [rCol, gCol, bCol, aCol] = sampleColorRamp(pInterp)
      data[off] = Math.round(rCol)
      data[off + 1] = Math.round(gCol)
      data[off + 2] = Math.round(bCol)
      data[off + 3] = Math.round(aCol * cov * 255)
    }
  }

  ctx.putImageData(img, 0, 0)
  return { url: canvas.toDataURL('image/png'), coordinates: coords }
}

export function buildHotspots(grid: GridFeatureCollection, cells: CellsPayload | null): GeoJSON.FeatureCollection {
  const byId = new Map((cells?.cells ?? []).map((c) => [c.cell_id, c]))
  const features: GeoJSON.Feature[] = []
  for (const f of grid.features) {
    const c = byId.get(f.properties.cell_id)
    if (c?.category === 'lanjutan') {
      features.push({
        type: 'Feature',
        properties: { cell_id: c.cell_id },
        geometry: { type: 'Point', coordinates: ringCentroid(f.geometry.coordinates) },
      })
    }
  }
  return { type: 'FeatureCollection', features }
}

export function provinceLabels(regions: RegionsFeatureCollection) {
  return regions.features.map((f) => ({
    region_id: f.properties.region_id,
    name: f.properties.name,
    lngLat: ringCentroid(f.geometry.coordinates),
  }))
}

export function setSourceData(map: maplibre.Map, id: string, data: GeoJSON.FeatureCollection) {
  const src = map.getSource(id) as maplibre.GeoJSONSource | undefined
  src?.setData(data)
}

export function coreCoordinates(c: [number, number][]): [[number, number], [number, number], [number, number], [number, number]] {
  return [c[0], c[1], c[2], c[3]]
}

export function provinceBounds(
  regions: RegionsFeatureCollection,
  regionId: string,
): [[number, number], [number, number]] | null {
  const feat = regions.features.find((f) => f.properties.region_id === regionId)
  if (!feat) return null
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  for (const ring of feat.geometry.coordinates) {
    for (const [lon, lat] of ring) {
      if (lon < minLon) minLon = lon
      if (lat < minLat) minLat = lat
      if (lon > maxLon) maxLon = lon
      if (lat > maxLat) maxLat = lat
    }
  }
  if (!Number.isFinite(minLon)) return null
  return [[minLon, minLat], [maxLon, maxLat]]
}

export function kabupatenBounds(
  grid: GridFeatureCollection,
  kabupatenId: string,
): [[number, number], [number, number]] | null {
  let minLon = Infinity
  let minLat = Infinity
  let maxLon = -Infinity
  let maxLat = -Infinity
  let found = false
  for (const f of grid.features) {
    if (f.properties.kabupaten_id !== kabupatenId) continue
    found = true
    for (const ring of f.geometry.coordinates) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon
        if (lat < minLat) minLat = lat
        if (lon > maxLon) maxLon = lon
        if (lat > maxLat) maxLat = lat
      }
    }
  }
  return found ? [[minLon, minLat], [maxLon, maxLat]] : null
}

export function boundsCenter(b: [[number, number], [number, number]]): [number, number] {
  return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2]
}

export function cellCenter(grid: GridFeatureCollection, cellId: string): [number, number] | null {
  const feat = grid.features.find((f) => f.properties.cell_id === cellId)
  return feat ? ringCentroid(feat.geometry.coordinates) : null
}
