export type WarningLevel = 'rendah' | 'waspada' | 'siaga' | 'awas'
export type CellCategory = 'lanjutan' | 'rambatan' | 'baru'
export type TrendDirection = 'naik' | 'turun' | 'tetap'
export type PeriodStatus = 'verified' | 'pending'
export type ConfidenceKey = 'tinggi' | 'rendah' | 'tidak_lengkap'
export type Outcome = 'TP' | 'FP' | 'FN' | 'TN'

export interface PeriodItem {
  target_start: string
  target_end: string
  input_start: string
  input_end: string
  issued_at: string
  status: PeriodStatus
  model_version: string
}

export interface CellDriver {
  name: string
  value: number
}

export interface CellForecast {
  cell_id: string
  p: number
  level: WarningLevel
  category: CellCategory
  drivers: CellDriver[]
  p_prev: number
  history: number[]
  observed_history: (number | null)[]
}

export interface CellsPayload {
  target_start: string
  threshold: number
  regime: string
  n_fire_cells_input: number
  viirs_coverage: number
  core_bounds: [number, number][]
  cells: CellForecast[]
}

export interface RegionSummary {
  region_id: string
  name: string
  level: WarningLevel
  expected_cells: number
  n_siaga: number
  n_awas: number
  trend: TrendDirection
  sparkline: number[]
  children?: RegionSummary[]
}

export interface BulletinPayload {
  headline_level: WarningLevel
  title: string
  valid_from: string
  valid_to: string
  issued_at: string
  confidence: ConfidenceKey | string
  text: string
  by_level: Partial<Record<'awas' | 'siaga' | 'waspada', string[]>>
}

export interface VerificationCell {
  cell_id: string
  observed: number
  outcome: Outcome
}

export interface VerificationPayload {
  f1: number
  precision: number
  recall: number
  persist_f1: number
  per_level_hit_rate: Record<WarningLevel, number>
  cells: VerificationCell[]
}

export interface GridCellProperties {
  cell_id: string
  row: number
  col: number
  province_id: string
  province: string
  kabupaten_id: string
  kabupaten: string
  peat_pct: number
  land_cover: string
}

export interface GridFeature {
  type: 'Feature'
  properties: GridCellProperties
  geometry: { type: 'Polygon'; coordinates: number[][][] }
}

export interface GridFeatureCollection {
  type: 'FeatureCollection'
  features: GridFeature[]
}

export interface RegionsFeatureCollection {
  type: 'FeatureCollection'
  features: {
    type: 'Feature'
    properties: { region_id: string; name: string }
    geometry: { type: 'Polygon'; coordinates: number[][][] }
  }[]
}

export interface PeriodBundle {
  cells: CellsPayload
  regions: RegionSummary[]
  bulletin: BulletinPayload
  verification: VerificationPayload | null
}

export interface PipelineNextWindow {
  input_start: string
  input_end: string
  target_start: string
  target_end: string
}

export interface PipelineStatusPayload {
  checked_at: string
  cron: string
  repo: string
  workflow_file: string
  branch: string
  model_version: string
  latest_period: PeriodItem
  next_window: PipelineNextWindow
  pending_periods: string[]
  verified_count: number
  total_periods: number
  gee_availability: Record<string, string>
  latest_input_sources: Record<string, string>
  last_run_summary: {
    exported_periods: string[]
    verified_periods: string[]
  }
}
