import type { GridFeatureCollection, RegionSummary, CellsPayload } from '../types/forecast'
import { formatDateID, formatPeriodRange, LEVELS, NO_DATA_COLOR } from './format'

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadFile(content: string, filename: string, mime: string) {
  downloadBlob(new Blob([content], { type: mime }), filename)
}

/** Gabungkan geometri grid dengan nilai prediksi periode terpilih. */
export function buildMergedGeoJSON(grid: GridFeatureCollection, cells: CellsPayload) {
  const byId = new Map(cells.cells.map((c) => [c.cell_id, c]))
  return {
    type: 'FeatureCollection' as const,
    properties: { target_start: cells.target_start, threshold: cells.threshold, regime: cells.regime },
    features: grid.features.map((f) => {
      const c = byId.get(f.properties.cell_id)
      return {
        ...f,
        properties: {
          ...f.properties,
          p: c?.p ?? null,
          level: c?.level ?? null,
          category: c?.category ?? null,
          p_prev: c?.p_prev ?? null,
          drivers: c ? c.drivers.map((d) => `${d.name}=${d.value}`).join('; ') : null,
        },
      }
    }),
  }
}

const csvCell = (v: string | number) => {
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV ringkasan wilayah (provinsi + kabupaten) dengan BOM UTF-8 agar terbaca di Excel. */
export function buildRegionsCSV(regions: RegionSummary[], targetStart: string): string {
  const head = ['periode_target', 'tingkat', 'region_id', 'nama', 'provinsi', 'level', 'perkiraan_sel_terdampak', 'n_siaga', 'n_awas', 'tren', 'sparkline']
  const rows: (string | number)[][] = []
  for (const p of regions) {
    rows.push([targetStart, 'provinsi', p.region_id, p.name, p.name, p.level, p.expected_cells, p.n_siaga, p.n_awas, p.trend, p.sparkline.join(' ')])
    for (const k of p.children ?? []) {
      rows.push([targetStart, 'kabupaten', k.region_id, k.name, p.name, k.level, k.expected_cells, k.n_siaga, k.n_awas, k.trend, k.sparkline.join(' ')])
    }
  }
  return '\uFEFF' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')
}

/** Ekspor kanvas peta (WebGL) ke PNG dengan header, legenda & disclaimer. */
export function exportMapSnapshotPNG(
  mapCanvas: HTMLCanvasElement,
  meta: { targetStart: string; targetEnd: string; mode: 'level' | 'prob' },
): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const w = mapCanvas.width
      const h = mapCanvas.height
      const pad = Math.round(w * 0.025)
      const headH = Math.round(h * 0.12 + 28)
      const footH = Math.round(h * 0.1 + 26)
      const out = document.createElement('canvas')
      out.width = w
      out.height = h + headH + footH
      const ctx = out.getContext('2d')
      if (!ctx) throw new Error('Canvas 2D tidak tersedia')
      const fs = Math.max(13, Math.round(w / 55))
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, out.width, out.height)
      ctx.fillStyle = '#0f172a'
      ctx.font = `600 ${Math.round(fs * 1.35)}px system-ui, sans-serif`
      ctx.fillText('Potensi Hotspot Kalimantan', pad, pad + fs * 1.2)
      ctx.fillStyle = '#475569'
      ctx.font = `${fs}px system-ui, sans-serif`
      ctx.fillText(`Periode berlaku: ${formatPeriodRange(meta.targetStart, meta.targetEnd)}`, pad, pad + fs * 3)
      ctx.drawImage(mapCanvas, 0, headH)

      // legenda
      const ly = headH + h + pad
      let x = pad
      if (meta.mode === 'level') {
        for (const k of ['rendah', 'waspada', 'siaga', 'awas'] as const) {
          ctx.fillStyle = LEVELS[k].color
          ctx.fillRect(x, ly, fs * 1.4, fs * 1.4)
          ctx.fillStyle = '#0f172a'
          ctx.fillText(`${LEVELS[k].code} ${LEVELS[k].label}`, x + fs * 1.8, ly + fs * 1.1)
          x += fs * 1.8 + ctx.measureText(`${LEVELS[k].code} ${LEVELS[k].label}`).width + fs
        }
        ctx.fillStyle = NO_DATA_COLOR
        ctx.fillRect(x, ly, fs * 1.4, fs * 1.4)
        ctx.fillStyle = '#0f172a'
        ctx.fillText('Tanpa data', x + fs * 1.8, ly + fs * 1.1)
      } else {
        const gw = Math.min(w * 0.3, 260)
        const g = ctx.createLinearGradient(x, 0, x + gw, 0)
        g.addColorStop(0, '#fef9c3')
        g.addColorStop(0.5, '#f97316')
        g.addColorStop(1, '#7f1d1d')
        ctx.fillStyle = g
        ctx.fillRect(x, ly, gw, fs * 1.4)
        ctx.fillStyle = '#0f172a'
        ctx.fillText('0', x, ly + fs * 2.6)
        ctx.fillText('Probabilitas 100%', x + gw - ctx.measureText('Probabilitas 100%').width, ly + fs * 2.6)
      }
      ctx.fillStyle = '#64748b'
      ctx.font = `${Math.round(fs * 0.85)}px system-ui, sans-serif`
      ctx.fillText(
        'Prototipe riset Final Project Data Mining. Bukan sistem peringatan resmi. Untuk informasi resmi rujuk instansi berwenang.',
        pad, out.height - pad,
      )
      ctx.fillText(`Dibuat ${formatDateID(new Date().toISOString().slice(0, 10))}`, pad, out.height - pad - fs * 1.3)

      out.toBlob((blob) => {
        if (!blob) return reject(new Error('Gagal membuat PNG'))
        downloadBlob(blob, `peta-hotspot-${meta.targetStart}.png`)
        resolve()
      }, 'image/png')
    } catch (e) {
      reject(e)
    }
  })
}
