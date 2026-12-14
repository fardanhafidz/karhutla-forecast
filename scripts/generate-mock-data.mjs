// Generator data mock realistis untuk prototipe "Peringatan Dini Potensi Hotspot Kalimantan".
// Mandiri (hanya Node bawaan). Deterministik (PRNG ber-seed).
// Jalankan: node scripts/generate-mock-data.mjs
//
// Output: public/data/{periods.json, grid.geojson, regions.geojson, forecast/<target_start>/*}
// Ganti seluruh isi public/data/ dengan keluaran pipeline Python asli bila sudah tersedia.

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.resolve(__dirname, '../public/data')

// ------------------------------------------------------------------ util
function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
function gauss(rng) {
  let u = 0
  let v = 0
  while (u === 0) u = rng()
  while (v === 0) v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x))
const round = (x, d = 2) => Math.round(x * 10 ** d) / 10 ** d
const writeJSON = (file, data, pretty = true) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, pretty ? 2 : 0))
}

// ------------------------------------------------------------------ geometri
// Poligon provinsi disederhanakan (lon, lat). Batas antar provinsi berbagi titik yang sama.
const P = {
  // pantai barat Kalbar dari Tanjung Datu ke selatan sampai batas Kalteng
  westCoast: [
    [109.64, 2.08], [109.3, 1.7], [109.1, 1.4], [108.9, 1.0], [108.95, 0.5], [109.05, 0.0],
    [109.1, -0.5], [109.5, -0.9], [109.75, -1.3], [109.98, -1.85], [110.2, -2.3], [110.4, -2.8], [110.8, -3.05],
  ],
  // batas Kalbar - Sarawak
  kalbarNorth: [
    [109.64, 2.08], [110.0, 1.75], [110.5, 1.45], [111.0, 1.35], [111.7, 1.3], [112.3, 1.45],
    [113.0, 1.3], [113.8, 1.45], [114.6, 1.4],
  ],
  kalbarKaltim: [[114.6, 1.4], [114.2, 0.5], [113.8, -0.2]],
  kalbarKalteng: [[113.8, -0.2], [113.2, -0.5], [112.5, -0.6], [112.1, -1.1], [111.7, -1.5], [111.1, -2.4], [110.8, -3.05]],
  // pantai selatan Kalteng
  kaltengCoast: [
    [110.8, -3.05], [111.2, -3.1], [111.8, -3.2], [112.3, -3.3], [113.0, -3.3], [113.9, -3.35], [114.4, -3.45], [114.55, -3.45],
  ],
  kaltengKalsel: [[114.55, -3.45], [114.75, -3.3], [115.1, -2.9], [115.4, -2.4], [115.6, -1.9]],
  kaltengKaltim: [[115.6, -1.9], [115.2, -1.4], [114.6, -0.9], [113.8, -0.2]],
  // pantai Kalsel
  kalselCoast: [
    [114.55, -3.45], [114.45, -3.75], [114.65, -4.2], [115.0, -4.05], [115.5, -3.75], [115.98, -3.45], [116.1, -3.0], [116.2, -2.7], [116.3, -2.45],
  ],
  kalselKaltim: [[116.3, -2.45], [116.0, -2.2], [115.6, -1.9]],
  // pantai timur Kaltim
  kaltimCoast: [
    [116.3, -2.45], [116.4, -2.0], [116.7, -1.5], [116.85, -1.2], [117.1, -0.8], [117.5, -0.55], [117.45, -0.1], [117.55, 0.15],
    [117.6, 0.55], [117.9, 0.65], [118.2, 0.95], [118.98, 1.03], [118.6, 1.5], [118.25, 2.0], [118.1, 2.45],
  ],
  kaltimKaltara: [[118.1, 2.45], [117.4, 2.4], [116.6, 2.2], [115.9, 2.0], [115.5, 2.1]],
  kaltimSarawak: [[115.5, 2.1], [115.0, 1.7], [114.6, 1.4]],
  // Kaltara
  kaltaraCoast: [[118.1, 2.45], [117.95, 2.9], [117.85, 3.3], [117.75, 3.8], [117.7, 4.25]],
  kaltaraNorth: [[117.7, 4.25], [117.0, 4.3], [116.1, 4.2], [115.7, 3.7], [115.5, 3.1], [115.6, 2.7], [115.5, 2.1]],
}
const rev = (a) => [...a].reverse()
const join = (...parts) => {
  const out = []
  for (const part of parts) for (const pt of part) {
    const last = out[out.length - 1]
    if (!last || last[0] !== pt[0] || last[1] !== pt[1]) out.push(pt)
  }
  return out
}

const PROVINCES = [
  {
    id: '61', name: 'Kalimantan Barat', short: 'Kalbar',
    ring: join(P.kalbarNorth, P.kalbarKaltim, P.kalbarKalteng, rev(P.westCoast)),
  },
  {
    id: '62', name: 'Kalimantan Tengah', short: 'Kalteng',
    ring: join(P.kaltengCoast, P.kaltengKalsel, P.kaltengKaltim, rev(P.kalbarKalteng)),
  },
  {
    id: '63', name: 'Kalimantan Selatan', short: 'Kalsel',
    ring: join(P.kalselCoast, P.kalselKaltim, rev(P.kaltengKalsel)),
  },
  {
    id: '64', name: 'Kalimantan Timur', short: 'Kaltim',
    ring: join(P.kaltimCoast, P.kaltimKaltara, P.kaltimSarawak, P.kalbarKaltim.slice(1), rev(P.kaltengKaltim), rev(P.kalselKaltim).slice(1)),
  },
  {
    id: '65', name: 'Kalimantan Utara', short: 'Kaltara',
    ring: join(P.kaltaraCoast, P.kaltaraNorth, rev(P.kaltimKaltara)),
  },
]
function closeRing(r) {
  const f = r[0]
  const l = r[r.length - 1]
  return f[0] === l[0] && f[1] === l[1] ? r : [...r, f]
}
function pointInRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// Kabupaten: centroid perkiraan (cell menempel ke centroid terdekat di dalam provinsinya).
const KABS = {
  '61': [
    ['6101', 'Kab. Sambas', 109.4, 1.45], ['6102', 'Kab. Bengkayang', 109.7, 0.95], ['6103', 'Kab. Landak', 109.9, 0.35],
    ['6104', 'Kab. Mempawah', 109.15, 0.3], ['6105', 'Kab. Sanggau', 110.6, 0.5], ['6106', 'Kab. Ketapang', 110.5, -1.7],
    ['6107', 'Kab. Sintang', 112.2, 0.3], ['6108', 'Kab. Kapuas Hulu', 113.2, 1.0], ['6109', 'Kab. Sekadau', 110.95, -0.1],
    ['6110', 'Kab. Melawi', 111.7, -0.7], ['6111', 'Kab. Kayong Utara', 109.9, -1.1], ['6112', 'Kab. Kubu Raya', 109.55, -0.5],
  ],
  '62': [
    ['6201', 'Kab. Kotawaringin Barat', 111.7, -2.5], ['6202', 'Kab. Kotawaringin Timur', 113.0, -2.3], ['6203', 'Kab. Kapuas', 114.3, -3.0],
    ['6204', 'Kab. Barito Selatan', 114.8, -1.9], ['6205', 'Kab. Barito Utara', 114.4, -1.2], ['6206', 'Kab. Sukamara', 111.2, -2.8],
    ['6207', 'Kab. Lamandau', 111.3, -1.7], ['6208', 'Kab. Seruyan', 112.2, -2.4], ['6209', 'Kab. Katingan', 112.8, -1.4],
    ['6210', 'Kab. Gunung Mas', 113.6, -1.7], ['6211', 'Kab. Pulang Pisau', 114.0, -2.5], ['6212', 'Kab. Barito Timur', 115.2, -2.1],
    ['6213', 'Kab. Murung Raya', 113.6, -0.8],
  ],
  '63': [
    ['6301', 'Kab. Tanah Laut', 114.85, -3.8], ['6302', 'Kab. Kotabaru', 116.0, -2.9], ['6303', 'Kab. Banjar', 115.0, -3.3],
    ['6304', 'Kab. Barito Kuala', 114.6, -3.0], ['6305', 'Kab. Tapin', 115.1, -2.9], ['6306', 'Kab. Hulu Sungai Selatan', 115.3, -2.7],
    ['6307', 'Kab. Hulu Sungai Tengah', 115.45, -2.55], ['6308', 'Kab. Hulu Sungai Utara', 115.15, -2.4], ['6309', 'Kab. Tabalong', 115.4, -1.95],
    ['6310', 'Kab. Tanah Bumbu', 115.7, -3.4], ['6311', 'Kab. Balangan', 115.55, -2.25],
  ],
  '64': [
    ['6401', 'Kab. Paser', 116.1, -1.8], ['6402', 'Kab. Kutai Barat', 115.6, -0.4], ['6403', 'Kab. Kutai Kartanegara', 116.8, -0.5],
    ['6404', 'Kab. Kutai Timur', 117.4, 0.9], ['6405', 'Kab. Berau', 117.3, 1.9], ['6409', 'Kab. Penajam Paser Utara', 116.6, -1.2],
    ['6411', 'Kab. Mahakam Ulu', 114.9, 0.9],
  ],
  '65': [
    ['6501', 'Kab. Malinau', 116.0, 2.9], ['6502', 'Kab. Bulungan', 117.3, 2.85], ['6503', 'Kab. Nunukan', 116.6, 4.0],
    ['6504', 'Kab. Tana Tidung', 117.0, 3.45],
  ],
}

// Grid 33 baris x 36 kolom
const BOUNDS = { west: 108.5, east: 119.2, north: 4.5, south: -4.3 }
const NROW = 33
const NCOL = 36
const DLON = (BOUNDS.east - BOUNDS.west) / NCOL
const DLAT = (BOUNDS.north - BOUNDS.south) / NROW
const CORE_BOUNDS = [[108.5, 4.5], [119.2, 4.5], [119.2, -4.3], [108.5, -4.3]]
const cellId = (r, c) => `r${String(r).padStart(2, '0')}c${String(c).padStart(2, '0')}`

// ------------------------------------------------------------------ gambut & tutupan lahan
const PEAT_BLOBS = [
  [113.7, -2.6, 0.95, 1.1], [114.3, -2.9, 0.9, 0.7], [112.4, -2.7, 0.75, 0.7], [110.3, -1.9, 0.85, 0.6],
  [109.6, -0.6, 0.8, 0.5], [114.65, -3.15, 0.6, 0.4], [116.8, -0.45, 0.4, 0.45], [109.4, 1.4, 0.4, 0.4],
  [117.6, 3.0, 0.3, 0.4], [111.5, -2.5, 0.5, 0.4],
]
const rngStatic = mulberry32(20260428)
function peatAt(lon, lat) {
  let s = 0
  for (const [bx, by, w, sg] of PEAT_BLOBS) s += w * Math.exp(-((lon - bx) ** 2 + (lat - by) ** 2) / (2 * sg * sg))
  s += (rngStatic() - 0.5) * 0.12
  const v = Math.min(0.92, s)
  return v < 0.04 ? 0 : round(v, 2)
}
function landCoverAt(lon, lat, peat) {
  const r = rngStatic()
  const highland = Math.hypot(lon - 114.6, lat - 1.2) < 1.1 || Math.hypot(lon - 112.8, lat - 0.2) < 0.7
  if (peat >= 0.55) return r < 0.62 ? 'Hutan Lahan Gambut' : 'Semak Belukar Gambut'
  if (peat >= 0.2) return r < 0.5 ? 'Semak Belukar Gambut' : r < 0.75 ? 'Perkebunan / Lahan Terbuka' : 'Hutan Sekunder'
  if (highland) return r < 0.8 ? 'Hutan Primer' : 'Hutan Sekunder'
  if (r < 0.3) return 'Hutan Sekunder'
  if (r < 0.55) return 'Perkebunan / Lahan Terbuka'
  if (r < 0.75) return 'Pertanian Lahan Kering'
  return 'Hutan Primer'
}

// ------------------------------------------------------------------ bangun grid
const cells = [] // sel daratan
const cellMap = new Map()
for (let r = 0; r < NROW; r++) {
  for (let c = 0; c < NCOL; c++) {
    const lon0 = BOUNDS.west + c * DLON
    const lat1 = BOUNDS.north - r * DLAT
    const cx = lon0 + DLON / 2
    const cy = lat1 - DLAT / 2
    let prov = null
    for (const p of PROVINCES) if (pointInRing(cx, cy, closeRing(p.ring))) { prov = p; break }
    if (!prov) continue
    let best = null
    let bd = Infinity
    for (const k of KABS[prov.id]) {
      const d = (k[2] - cx) ** 2 + (k[3] - cy) ** 2
      if (d < bd) { bd = d; best = k }
    }
    const peat = peatAt(cx, cy)
    const cell = {
      id: cellId(r, c), r, c, lon0, lat1, cx, cy, prov, kab: best, peat,
      land_cover: landCoverAt(cx, cy, peat),
    }
    cells.push(cell)
    cellMap.set(cell.id, cell)
  }
}
if (cells.length < 250 || cells.length > 800) {
  console.error(`Jumlah sel daratan tidak wajar: ${cells.length}`)
  process.exit(1)
}
const neighbors = (cell) => {
  const out = []
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    if (!dr && !dc) continue
    const n = cellMap.get(cellId(cell.r + dr, cell.c + dc))
    if (n) out.push(n)
  }
  return out
}

// ------------------------------------------------------------------ tulis grid & regions geojson
const r5 = (x) => Math.round(x * 1e5) / 1e5
writeJSON(
  path.join(OUT, 'grid.geojson'),
  {
    type: 'FeatureCollection',
    features: cells.map((c) => ({
      type: 'Feature',
      properties: {
        cell_id: c.id, row: c.r, col: c.c,
        province_id: c.prov.id, province: c.prov.name,
        kabupaten_id: c.kab[0], kabupaten: c.kab[1],
        peat_pct: c.peat, land_cover: c.land_cover,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [r5(c.lon0), r5(c.lat1)], [r5(c.lon0 + DLON), r5(c.lat1)],
          [r5(c.lon0 + DLON), r5(c.lat1 - DLAT)], [r5(c.lon0), r5(c.lat1 - DLAT)], [r5(c.lon0), r5(c.lat1)],
        ]],
      },
    })),
  },
  false,
)
writeJSON(path.join(OUT, 'regions.geojson'), {
  type: 'FeatureCollection',
  features: PROVINCES.map((p) => ({
    type: 'Feature',
    properties: { region_id: p.id, name: p.name },
    geometry: { type: 'Polygon', coordinates: [closeRing(p.ring)] },
  })),
})

// ------------------------------------------------------------------ periode
const PERIODS = [
  {
    target_start: '2026-04-23', target_end: '2026-05-08', input_start: '2026-04-07', input_end: '2026-04-22',
    issued_at: '2026-04-27', status: 'verified', model_version: 'v10-full',
    regime: 'sepi', n_fire: 16, coverage: 0.94, act: 0.8, skill: 0.3, noise: 0.11, trendMul: 1.12, seed: 111,
    clusters: [[110.3, -1.9, 0.6, 0.45], [114.2, -2.9, 0.55, 0.5], [109.4, 1.4, 0.4, 0.35], [117.3, 2.85, 0.35, 0.35]],
  },
  {
    target_start: '2026-06-26', target_end: '2026-07-11', input_start: '2026-06-10', input_end: '2026-06-25',
    issued_at: '2026-07-01', status: 'verified', model_version: 'v10-full',
    regime: 'transisi', n_fire: 42, coverage: 0.72, act: 0.8, skill: 0.3, noise: 0.12, trendMul: 0.9, seed: 202,
    clusters: [
      [110.2, -1.9, 0.8, 0.6], [114.1, -2.9, 0.85, 0.65], [112.6, -2.5, 0.6, 0.6], [114.9, -3.3, 0.5, 0.35],
      [116.8, -0.6, 0.45, 0.4], [109.6, -0.5, 0.4, 0.4],
    ],
  },
  {
    target_start: '2026-07-12', target_end: '2026-07-27', input_start: '2026-06-26', input_end: '2026-07-11',
    issued_at: '2026-07-16', status: 'verified', model_version: 'v10-full',
    regime: 'aktif', n_fire: 68, coverage: 0.94, act: 0.95, skill: 0.36, noise: 0.12, trendMul: 0.85, seed: 303,
    clusters: [
      [114.1, -2.9, 0.95, 0.7], [112.6, -2.5, 0.8, 0.7], [110.2, -1.9, 0.85, 0.6], [109.6, -0.5, 0.5, 0.4],
      [114.9, -3.3, 0.6, 0.4], [116.8, -0.6, 0.55, 0.5], [117.3, 2.85, 0.3, 0.35],
    ],
  },
  {
    target_start: '2026-07-28', target_end: '2026-08-12', input_start: '2026-07-12', input_end: '2026-07-27',
    issued_at: '2026-08-02', status: 'pending', model_version: 'v10-full',
    regime: 'aktif', n_fire: 89, coverage: 0.92, act: 1.0, skill: 0.36, noise: 0.12, trendMul: 0.78, seed: 404,
    clusters: [
      [114.1, -2.9, 1.0, 0.75], [112.6, -2.5, 0.85, 0.7], [110.2, -1.9, 0.9, 0.65], [109.6, -0.5, 0.5, 0.4],
      [114.9, -3.3, 0.7, 0.4], [116.8, -0.6, 0.65, 0.5], [117.3, 2.85, 0.4, 0.4], [112.3, 0.1, 0.3, 0.5], [117.6, 0.9, 0.35, 0.4],
    ],
  },
]
const THRESHOLD = 0.35
const levelOf = (p) => (p < 0.1 ? 'rendah' : p < THRESHOLD ? 'waspada' : p < 0.6 ? 'siaga' : 'awas')
const RANK = { rendah: 0, waspada: 1, siaga: 2, awas: 3 }

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const dparts = (s) => s.split('-').map(Number)
const fmtDate = (s) => { const [y, m, d] = dparts(s); return `${d} ${MONTHS[m - 1]} ${y}` }
function fmtRange(a, b) {
  const [ya, ma, da] = dparts(a)
  const [yb, mb, db] = dparts(b)
  if (ya === yb && ma === mb) return `${da} \u2013 ${db} ${MONTHS[mb - 1]} ${yb}`
  if (ya === yb) return `${da} ${MONTHS[ma - 1]} \u2013 ${db} ${MONTHS[mb - 1]} ${yb}`
  return `${fmtDate(a)} \u2013 ${fmtDate(b)}`
}

// ------------------------------------------------------------------ PNG encoder (RGBA, tanpa dependensi)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()
function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePNG(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h)
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

function makeCorePNG(rows, rng) {
  const W = 360
  const H = 330
  const pxLon = (BOUNDS.east - BOUNDS.west) / W
  const pxLat = (BOUNDS.north - BOUNDS.south) / H
  const alpha = new Float32Array(W * H)
  const color = new Uint8Array(W * H * 3)
  for (const row of rows) {
    if (RANK[row.level] < 2) continue
    const nSpots = row.level === 'awas' ? 5 : 3
    const col = row.level === 'awas' ? [220, 38, 38] : [234, 88, 12]
    for (let s = 0; s < nSpots; s++) {
      const sx = (row.cell.lon0 + (0.15 + 0.7 * rng()) * DLON - BOUNDS.west) / pxLon
      const sy = (BOUNDS.north - (row.cell.lat1 - (0.15 + 0.7 * rng()) * DLAT)) / pxLat
      const rad = 1.4 + rng() * 1.6
      const strength = clamp(0.55 + row.p * 0.45, 0, 1)
      for (let y = Math.floor(sy - 6); y <= Math.ceil(sy + 6); y++) {
        for (let x = Math.floor(sx - 6); x <= Math.ceil(sx + 6); x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue
          const a = strength * Math.exp(-((x - sx) ** 2 + (y - sy) ** 2) / (2 * rad * rad))
          const i = y * W + x
          if (a > alpha[i]) {
            alpha[i] = a
            color[i * 3] = col[0]
            color[i * 3 + 1] = col[1]
            color[i * 3 + 2] = col[2]
          }
        }
      }
    }
  }
  const rgba = Buffer.alloc(W * H * 4)
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = color[i * 3]
    rgba[i * 4 + 1] = color[i * 3 + 1]
    rgba[i * 4 + 2] = color[i * 3 + 2]
    rgba[i * 4 + 3] = Math.round(clamp(alpha[i], 0, 1) * 220)
  }
  return encodePNG(W, H, rgba)
}

// ------------------------------------------------------------------ generator per periode
const sigmoid = (x) => 1 / (1 + Math.exp(-x))
const f1of = (tp, fp, fn) => (2 * tp + fp + fn === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn))
const hrOf = (arr) => (arr.length ? arr.filter((x) => x).length / arr.length : 0)

function intensityField(cfg, rng) {
  // intensitas laten target (0..1) dari klaster + modulasi gambut + derau
  const I = new Map()
  for (const c of cells) {
    let v = 0
    for (const [bx, by, w, sg] of cfg.clusters) v = Math.max(v, w * Math.exp(-((c.cx - bx) ** 2 + (c.cy - by) ** 2) / (2 * sg * sg)))
    v *= 0.55 + 0.7 * c.peat
    v += 0.03 * rng()
    I.set(c.id, clamp(v * cfg.act, 0, 1))
  }
  return I
}

const summary = []
const periodsOut = []
for (const cfg of PERIODS) {
  const rng = mulberry32(cfg.seed * 7919)
  const Itgt = intensityField(cfg, rng)

  // api periode input: N sel teratas berdasar intensitas input (terkait target + derau)
  const scored = cells.map((c) => ({ c, s: Itgt.get(c.id) * (0.4 + 1.2 * rng()) + 0.05 * rng() }))
  scored.sort((a, b) => b.s - a.s)
  const fireIn = new Set(scored.slice(0, cfg.n_fire).map((x) => x.c.id))

  // kategori situasi
  const rows = cells.map((c) => {
    let category = 'baru'
    if (fireIn.has(c.id)) category = 'lanjutan'
    else if (neighbors(c).some((n) => fireIn.has(n.id))) category = 'rambatan'
    const nFireNb = neighbors(c).filter((n) => fireIn.has(n.id)).length
    return { cell: c, category, nFireNb }
  })

  // kejadian aktual (laten; hanya ditulis untuk periode terverifikasi)
  for (const row of rows) {
    const I = Itgt.get(row.cell.id)
    const boost = row.category === 'lanjutan' ? 1.1 : row.category === 'rambatan' ? 1.0 : 0.7
    const q = clamp(I * boost, 0.01, 0.95)
    row.q = q
    row.observed = rng() < q ? 1 : 0
  }

  // probabilitas model
  for (const row of rows) {
    const obsInfo = row.category === 'baru' ? 0.35 : 1 // api baru sulit diprediksi
    const sk = cfg.skill * obsInfo
    const target = row.observed ? 0.82 : 0.06
    const raw = (1 - sk) * row.q + sk * target + gauss(rng) * cfg.noise
    row.p = round(clamp(raw, 0.01, 0.97), 2)
    row.level = levelOf(row.p)
  }

  // fitur / pendorong
  for (const row of rows) {
    const c = row.cell
    const I = Itgt.get(c.id)
    const viirsDays = row.category === 'lanjutan' ? Math.round(clamp(2 + I * 11 + gauss(rng) * 1.5, 1, 16)) : row.category === 'rambatan' ? Math.round(rng() < 0.4 ? 1 : 0) : 0
    const rainZ = round(clamp(-0.4 - I * 2.2 + gauss(rng) * 0.4, -3, 1.2), 1)
    const dryRun = Math.round(clamp(3 + I * 28 + gauss(rng) * 4, 0, 45))
    const soilZ = round(clamp(-0.3 - I * 1.8 + gauss(rng) * 0.4, -3, 1), 1)
    const feats = [
      { name: 'VIIRS fire days', value: viirsDays, score: (viirsDays / 12) * 1.1 + (row.category === 'lanjutan' ? 0.25 : 0) },
      { name: 'Rain 96d z-score', value: rainZ, score: -rainZ / 2.2 },
      { name: 'Lahan gambut', value: round(c.peat, 2), score: c.peat * 1.05 },
      { name: 'Sel tetangga berapi', value: row.nFireNb, score: row.nFireNb / 6 },
      { name: 'Hari kering beruntun', value: dryRun, score: dryRun / 40 },
      { name: 'Soil moisture z-score', value: soilZ, score: -soilZ / 2.4 },
    ]
    for (const f of feats) f.score += rng() * 0.12
    feats.sort((a, b) => b.score - a.score)
    row.drivers = feats.slice(0, 3).map(({ name, value }) => ({ name, value }))
  }

  // riwayat 5 periode
  for (const row of rows) {
    const h = [row.p]
    let cur = row.p
    for (let k = 0; k < 4; k++) {
      cur = clamp(cur * cfg.trendMul * (0.8 + 0.4 * rng()) + gauss(rng) * 0.03, 0.01, 0.97)
      h.unshift(round(cur, 2))
    }
    row.history = h
    row.p_prev = h[3]
    const obsH = h.slice(0, 4).map((x) => (rng() < x ? 1 : 0))
    row.observed_history = [...obsH, cfg.status === 'verified' ? row.observed : null]
  }

  // cells.json
  const cellsJson = {
    target_start: cfg.target_start,
    threshold: THRESHOLD,
    regime: cfg.regime,
    n_fire_cells_input: cfg.n_fire,
    viirs_coverage: cfg.coverage,
    core_bounds: CORE_BOUNDS,
    cells: rows.map((r) => ({
      cell_id: r.cell.id, p: r.p, level: r.level, category: r.category, drivers: r.drivers,
      p_prev: r.p_prev, history: r.history, observed_history: r.observed_history,
    })),
  }
  const dir = path.join(OUT, 'forecast', cfg.target_start)
  writeJSON(path.join(dir, 'cells.json'), cellsJson, false)

  // regions.json
  const agg = (rs) => {
    const sp = Array(5).fill(0)
    let nSiaga = 0
    let nAwas = 0
    let nWaspada = 0
    for (const r of rs) {
      r.history.forEach((v, i) => { sp[i] += v })
      if (r.level === 'siaga') nSiaga++
      else if (r.level === 'awas') nAwas++
      else if (r.level === 'waspada') nWaspada++
    }
    const now = sp[4]
    const prev = sp[3]
    const ratio = prev > 0 ? now / prev : 1
    return {
      sparkline: sp.map((v) => round(v, 1)), expected_cells: round(now, 1), n_siaga: nSiaga, n_awas: nAwas, nWaspada,
      trend: ratio > 1.05 ? 'naik' : ratio < 0.95 ? 'turun' : 'tetap', prevSum: prev, now,
    }
  }
  const kabLevel = (a) => (a.n_awas >= 1 ? 'awas' : a.n_siaga >= 1 ? 'siaga' : a.nWaspada >= 1 ? 'waspada' : 'rendah')
  const provLevel = (a) => (a.n_awas >= 3 ? 'awas' : a.n_awas + a.n_siaga >= 2 ? 'siaga' : a.n_awas + a.n_siaga + a.nWaspada >= 1 ? 'waspada' : 'rendah')
  const regionsFull = PROVINCES.map((p) => {
    const rs = rows.filter((r) => r.cell.prov.id === p.id)
    const a = agg(rs)
    const children = KABS[p.id]
      .map((k) => {
        const krs = rs.filter((r) => r.cell.kab[0] === k[0])
        if (!krs.length) return null
        const ka = agg(krs)
        return { a: ka, node: {
          region_id: k[0], name: k[1], level: kabLevel(ka), expected_cells: ka.expected_cells, n_siaga: ka.n_siaga, n_awas: ka.n_awas,
          trend: ka.trend, sparkline: ka.sparkline,
        } }
      })
      .filter(Boolean)
      .sort((x, y) => y.node.expected_cells - x.node.expected_cells)
    return {
      p, a, level: provLevel(a), children,
    }
  })
  const regionsJson = regionsFull.map((rf) => ({
    region_id: rf.p.id, name: rf.p.name, level: rf.level, expected_cells: rf.a.expected_cells, n_siaga: rf.a.n_siaga, n_awas: rf.a.n_awas,
    trend: rf.a.trend, sparkline: rf.a.sparkline, children: rf.children.map((c) => c.node),
  }))
  writeJSON(path.join(dir, 'regions.json'), regionsJson)

  // bulletin.json
  const allLevels = [...regionsFull.map((r) => r.level), ...regionsFull.flatMap((r) => r.children.map((c) => c.node.level))]
  const headline = allLevels.reduce((m, l) => (RANK[l] > RANK[m] ? l : m), 'rendah')
  const confidence = cfg.coverage < 0.8 ? 'tidak_lengkap' : cfg.n_fire < 30 ? 'rendah' : 'tinggi'
  const listFor = (lvl, cap) =>
    regionsFull
      .map((rf) => {
        const names = rf.children.filter((c) => c.node.level === lvl).map((c) => c.node.name).slice(0, cap)
        return names.length ? { short: rf.p.short, names } : null
      })
      .filter(Boolean)
  const byLevel = {}
  const textLine = {}
  for (const [lvl, cap] of [['awas', 4], ['siaga', 4], ['waspada', 3]]) {
    const L = listFor(lvl, cap)
    byLevel[lvl] = L.map((x) => `${x.short}: ${x.names.join(', ')}`)
    textLine[lvl] = L.length
      ? L.map((x) => `${x.short} (${x.names.map((n, i) => (i === 0 ? n : n.replace(/^Kab\. /, ''))).join(', ')})`).join(', ')
      : '-'
  }
  const totalNow = regionsFull.reduce((s, r) => s + r.a.now, 0)
  const totalPrev = regionsFull.reduce((s, r) => s + r.a.prevSum, 0)
  const tr = totalNow / totalPrev > 1.05 ? 'naik' : totalNow / totalPrev < 0.95 ? 'turun' : 'tetap'
  const confText =
    confidence === 'tinggi' ? 'TINGGI (musim api aktif).'
      : confidence === 'rendah' ? 'RENDAH (sedikit sel api periode input; potensi api baru sulit diprediksi).'
        : 'DATA TIDAK LENGKAP (cakupan VIIRS periode input kurang dari 16 hari; interpretasikan dengan hati-hati).'
  const text = [
    'PERINGATAN DINI POTENSI HOTSPOT',
    `Berlaku: ${fmtRange(cfg.target_start, cfg.target_end)} | Diterbitkan: ${fmtDate(cfg.issued_at)}`,
    '',
    `AWAS   : ${textLine.awas}`,
    `SIAGA  : ${textLine.siaga}`,
    `WASPADA: ${textLine.waspada}`,
    '',
    `Perkiraan sel terdampak (32 km): ${Math.round(totalNow)} (periode lalu ${Math.round(totalPrev)}, ${tr}).`,
    'Faktor dominan: aktivitas api VIIRS di sekitar, kekeringan (curah hujan 96 hari di bawah normal), lahan gambut.',
    `Keyakinan: ${confText}`,
  ].join('\n')
  writeJSON(path.join(dir, 'bulletin.json'), {
    headline_level: headline,
    title: 'Peringatan Dini Potensi Hotspot',
    valid_from: cfg.target_start,
    valid_to: cfg.target_end,
    issued_at: cfg.issued_at,
    confidence,
    text,
    by_level: byLevel,
  })

  // core_1km.png
  fs.writeFileSync(path.join(dir, 'core_1km.png'), makeCorePNG(rows, mulberry32(cfg.seed + 5)))

  // verification.json
  let verifLog = ''
  if (cfg.status === 'verified') {
    let tp = 0, fp = 0, fn = 0, tn = 0, ptp = 0, pfp = 0, pfn = 0
    const byLevelObs = { rendah: [], waspada: [], siaga: [], awas: [] }
    const vcells = rows.map((r) => {
      const pred = r.p >= THRESHOLD ? 1 : 0
      const outcome = pred && r.observed ? 'TP' : pred ? 'FP' : r.observed ? 'FN' : 'TN'
      if (outcome === 'TP') tp++
      else if (outcome === 'FP') fp++
      else if (outcome === 'FN') fn++
      else tn++
      const pp = r.category === 'lanjutan' ? 1 : 0
      if (pp && r.observed) ptp++
      else if (pp) pfp++
      else if (r.observed) pfn++
      byLevelObs[r.level].push(r.observed)
      return { cell_id: r.cell.id, observed: r.observed, outcome }
    })
    const precision = tp + fp ? tp / (tp + fp) : 0
    const recall = tp + fn ? tp / (tp + fn) : 0
    const hit = Object.fromEntries(Object.entries(byLevelObs).map(([k, v]) => [k, round(hrOf(v), 2)]))
    const verification = {
      f1: round(f1of(tp, fp, fn), 2), precision: round(precision, 2), recall: round(recall, 2),
      persist_f1: round(f1of(ptp, pfp, pfn), 2), per_level_hit_rate: hit, cells: vcells,
    }
    writeJSON(path.join(dir, 'verification.json'), verification, false)
    const mono = hit.rendah < hit.waspada && hit.waspada < hit.siaga && hit.siaga < hit.awas
    verifLog = `F1=${verification.f1} P=${verification.precision} R=${verification.recall} persist=${verification.persist_f1} hit=${JSON.stringify(hit)} monoton=${mono}`
    if (!mono) { console.error(`PERINGATAN: hit rate tidak monoton pada ${cfg.target_start}`); process.exitCode = 1 }
  }

  const cnt = { rendah: 0, waspada: 0, siaga: 0, awas: 0 }
  rows.forEach((r) => cnt[r.level]++)
  summary.push(`${cfg.target_start} [${cfg.status}/${cfg.regime}] levels=${JSON.stringify(cnt)} sum_p=${round(totalNow, 1)} headline=${headline} conf=${confidence} ${verifLog}`)

  periodsOut.push({
    target_start: cfg.target_start, target_end: cfg.target_end, input_start: cfg.input_start, input_end: cfg.input_end,
    issued_at: cfg.issued_at, status: cfg.status, model_version: cfg.model_version,
  })
}
writeJSON(path.join(OUT, 'periods.json'), periodsOut)

console.log(`Sel daratan: ${cells.length} (grid ${NROW}x${NCOL})`)
summary.forEach((s) => console.log(s))
console.log(`Selesai. Output: ${OUT}`)



