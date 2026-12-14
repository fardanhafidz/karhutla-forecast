import type { CellCategory, CellForecast, CellsPayload, Outcome, WarningLevel } from '../types/forecast'

export interface LevelMeta {
  key: WarningLevel
  label: string
  code: string
  color: string
  rank: number
  /** kelas Tailwind untuk teks berwarna */
  textClass: string
  /** kelas Tailwind untuk soft alert strip */
  stripClass: string
  /** kelas Tailwind untuk badge */
  badge: string
  /** kelas Tailwind untuk banner */
  banner: string
  /** pola SVG/CSS untuk legenda ramah buta warna */
  pattern: string
  hint: string
}

export const LEVELS: Record<WarningLevel, LevelMeta> = {
  rendah: {
    key: 'rendah', label: 'Rendah', code: 'R', color: '#16A34A', rank: 0,
    textClass: 'text-[#16A34A]',
    stripClass: 'bg-[#F0FDF4] text-[#16A34A] border-emerald-200/80',
    badge: 'bg-[#F0FDF4] text-[#15803D] ring-emerald-600/20',
    banner: 'bg-[#F0FDF4] border-emerald-200 text-[#0F172A]',
    pattern: 'none',
    hint: 'p < 8%',
  },
  waspada: {
    key: 'waspada', label: 'Waspada', code: 'W', color: '#D97706', rank: 1,
    textClass: 'text-[#D97706]',
    stripClass: 'bg-[#FFFBEB] text-[#D97706] border-amber-200/80',
    badge: 'bg-[#FFFBEB] text-[#B45309] ring-amber-600/20',
    banner: 'bg-[#FFFBEB] border-amber-200 text-[#0F172A]',
    pattern: 'dots',
    hint: '8% ≤ p < ambang',
  },
  siaga: {
    key: 'siaga', label: 'Siaga', code: 'S', color: '#EA580C', rank: 2,
    textClass: 'text-[#EA580C]',
    stripClass: 'bg-[#FFF7ED] text-[#EA580C] border-orange-200/80',
    badge: 'bg-[#FFF7ED] text-[#C2410C] ring-orange-600/20',
    banner: 'bg-[#FFF7ED] border-orange-200 text-[#0F172A]',
    pattern: 'stripes',
    hint: 'ambang ≤ p < 57%',
  },
  awas: {
    key: 'awas', label: 'Awas', code: 'A', color: '#DC2626', rank: 3,
    textClass: 'text-[#DC2626]',
    stripClass: 'bg-[#FEF2F2] text-[#DC2626] border-red-200/80',
    badge: 'bg-[#FEF2F2] text-[#DC2626] ring-red-600/20',
    banner: 'bg-[#FEF2F2] border-red-200 text-[#0F172A]',
    pattern: 'cross',
    hint: 'p ≥ 57%',
  },
}
export const LEVEL_ORDER: WarningLevel[] = ['awas', 'siaga', 'waspada', 'rendah']
export const NO_DATA_COLOR = '#94a3b8'

export const CATEGORY_META: Record<CellCategory, { label: string; desc: string; badge: string }> = {
  lanjutan: {
    label: 'Lanjutan',
    desc: 'Sudah ada api di sel ini pada periode input; api cenderung berlanjut.',
    badge: 'bg-red-50 text-red-800 ring-red-600/30',
  },
  rambatan: {
    label: 'Rambatan',
    desc: 'Api terdeteksi di sel tetangga; berpotensi merambat ke sel ini.',
    badge: 'bg-orange-50 text-orange-900 ring-orange-600/30',
  },
  baru: {
    label: 'Potensi Api Baru',
    desc: 'Tidak ada api di sekitar sel. Keyakinan rendah: api baru sulit diprediksi.',
    badge: 'bg-slate-100 text-slate-700 ring-slate-500/30',
  },
}

export const OUTCOME_META: Record<Outcome, { label: string; color: string; desc: string }> = {
  TP: { label: 'TP', color: '#2563eb', desc: 'Benar terprediksi (TP)' },
  FP: { label: 'FP', color: '#eab308', desc: 'Alarm palsu (FP)' },
  FN: { label: 'FN', color: '#dc2626', desc: 'Terlewat (FN)' },
  TN: { label: 'TN', color: '#cbd5e1', desc: 'Benar aman (TN)' },
}

/** Level dari probabilitas sesuai kalibrasi model final (rendah <0.08, waspada <ambang, siaga <0.571, awas >=0.571). */
export function levelFromP(p: number, threshold: number): WarningLevel {
  if (p < 0.08) return 'rendah'
  if (p < threshold) return 'waspada'
  if (p < 0.571) return 'siaga'
  return 'awas'
}

const MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]

function parts(s: string): [number, number, number] {
  const [y, m, d] = s.split('-').map(Number)
  return [y, m, d]
}

export function formatDateID(s: string): string {
  const [y, m, d] = parts(s)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

export function formatDateShort(s: string): string {
  const [, m, d] = parts(s)
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`
}

export function formatPeriodRange(a: string, b: string): string {
  const [ya, ma, da] = parts(a)
  const [yb, mb, db] = parts(b)
  if (ya === yb && ma === mb) return `${da} – ${db} ${MONTHS[mb - 1]} ${yb}`
  if (ya === yb) return `${da} ${MONTHS[ma - 1]} – ${db} ${MONTHS[mb - 1]} ${yb}`
  return `${formatDateID(a)} – ${formatDateID(b)}`
}

export interface ConfidenceInfo {
  status: 'high' | 'low' | 'incomplete'
  label: string
  detail: string
}

/** Indikator keyakinan: VIIRS < 16 hari → tidak lengkap; <30 sel api input → rendah; selain itu tinggi. */
export function resolveConfidence(c: Pick<CellsPayload, 'viirs_coverage' | 'n_fire_cells_input'>): ConfidenceInfo {
  const days = Math.round(c.viirs_coverage * 16)
  if (days < 16 && c.viirs_coverage < 0.8) {
    return {
      status: 'incomplete',
      label: 'Data Tidak Lengkap',
      detail: `Cakupan VIIRS periode input hanya ±${days} dari 16 hari (${Math.round(c.viirs_coverage * 100)}%). Tafsirkan dengan hati-hati.`,
    }
  }
  if (c.n_fire_cells_input < 30) {
    return {
      status: 'low',
      label: 'Keyakinan Rendah',
      detail: `Hanya ${c.n_fire_cells_input} sel berapi pada periode input (<30). Potensi api baru sulit diprediksi pada periode sepi api.`,
    }
  }
  return {
    status: 'high',
    label: 'Keyakinan Tinggi',
    detail: `${c.n_fire_cells_input} sel berapi pada periode input (≥30) dengan cakupan VIIRS ${Math.round(c.viirs_coverage * 100)}%.`,
  }
}

export const hasInputFire = (c: CellForecast) => c.category === 'lanjutan'

export const pct = (p: number, digits = 0) => `${(p * 100).toFixed(digits)}%`

export function formatSignedDelta(n: number, digits = 1): string {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(digits)}`
}

export const REGIME_LABEL: Record<string, string> = {
  aktif: 'Musim api aktif',
  transisi: 'Masa transisi',
  sepi: 'Periode sepi api',
}
