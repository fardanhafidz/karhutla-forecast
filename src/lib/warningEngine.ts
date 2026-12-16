import type { PeriodBundle, RegionSummary, WarningLevel } from '../types/forecast'
import { LEVELS, formatSignedDelta, resolveConfidence } from './format'

export type DynamicsKind = 'melonjak' | 'meningkat' | 'stabil' | 'menurun' | 'mereda'
export type DynamicsScale = 'regional' | 'province' | 'kabupaten'

export interface DynamicsInfo {
  kind: DynamicsKind
  label: string
  shortLabel: string
  delta: number
  relPct: number
  priority: number
  badgeClass: string
  textClass: string
  arrow: string
}

export interface RegionalAlert {
  level: WarningLevel
  levelTitle: string
  dynamics: DynamicsInfo
  headline: string
  subline: string
  actionText: string
  localNotice: string | null
  confidenceNote: string | null
  topProvinces: string[]
}

const SHORT_PROV: Record<string, string> = {
  'Kalimantan Barat': 'Kalbar',
  'Kalimantan Tengah': 'Kalteng',
  'Kalimantan Selatan': 'Kalsel',
  'Kalimantan Timur': 'Kaltim',
  'Kalimantan Utara': 'Kaltara',
}

const SCALE_THRESHOLDS: Record<DynamicsScale, { minDelta: number; minRel: number }> = {
  regional: { minDelta: 3.0, minRel: 0.12 },
  province: { minDelta: 1.5, minRel: 0.12 },
  kabupaten: { minDelta: 0.6, minRel: 0.15 },
}

/**
 * Evaluasi dinamika tren antar-periode dengan deadzone anti-noise,
 * deteksi eskalasi cepat (onset), serta persistensi kenaikan 2 periode beruntun.
 */
export function evaluateDynamics(sparkline: number[], scale: DynamicsScale): DynamicsInfo {
  const { minDelta, minRel } = SCALE_THRESHOLDS[scale]
  const n = sparkline.length
  const now = n >= 1 ? sparkline[n - 1] : 0
  const prev = n >= 2 ? sparkline[n - 2] : now
  const prev2 = n >= 3 ? sparkline[n - 3] : prev

  const delta = now - prev
  const rel = delta / Math.max(prev, 1.0)
  const relPct = Math.round(rel * 100)

  const twoStepRising =
    n >= 3 &&
    now > prev &&
    prev > prev2 &&
    now - prev2 >= minDelta &&
    (now - prev2) / Math.max(prev2, 1.0) >= minRel

  if (delta >= 2 * minDelta && (rel >= 0.45 || (scale === 'regional' && delta >= 25))) {
    return {
      kind: 'melonjak',
      label: 'Eskalasi Cepat',
      shortLabel: `Eskalasi +${relPct}%`,
      delta,
      relPct,
      priority: 4,
      badgeClass: 'bg-rose-600 text-white',
      textClass: 'text-[#DC2626] font-semibold',
      arrow: '⚡',
    }
  }

  if ((delta >= minDelta && rel >= minRel) || twoStepRising) {
    return {
      kind: 'meningkat',
      label: 'Meningkat',
      shortLabel: `Naik ${formatSignedDelta(delta, scale === 'regional' ? 0 : 1)} sel`,
      delta,
      relPct,
      priority: 3,
      badgeClass: 'bg-orange-600/15 text-orange-800',
      textClass: 'text-[#EA580C]',
      arrow: '↑',
    }
  }

  if (delta <= -2 * minDelta && rel <= -0.35) {
    return {
      kind: 'mereda',
      label: 'Mereda Signifikan',
      shortLabel: `Mereda ${relPct}%`,
      delta,
      relPct,
      priority: 0,
      badgeClass: 'bg-emerald-600/15 text-emerald-800',
      textClass: 'text-[#15803D]',
      arrow: '↓↓',
    }
  }

  if (delta <= -minDelta && rel <= -minRel) {
    return {
      kind: 'menurun',
      label: 'Menurun',
      shortLabel: `Turun ${formatSignedDelta(delta, scale === 'regional' ? 0 : 1)} sel`,
      delta,
      relPct,
      priority: 1,
      badgeClass: 'bg-emerald-600/15 text-emerald-700',
      textClass: 'text-[#16A34A]',
      arrow: '↓',
    }
  }

  return {
    kind: 'stabil',
    label: 'Stabil',
    shortLabel: 'Stabil',
    delta,
    relPct,
    priority: 2,
    badgeClass: 'bg-slate-900/10 text-slate-700',
    textClass: 'text-slate-600',
    arrow: '→',
  }
}

function joinListID(items: string[]): string {
  if (items.length === 0) return ''
  if (items.length === 1) return items[0]
  if (items.length === 2) return `${items[0]} & ${items[1]}`
  return `${items.slice(0, -1).join(', ')} & ${items[items.length - 1]}`
}

function shortKab(name: string): string {
  return name.replace(/^Kab\.\s+/, '')
}

/**
 * Hitung status peringatan regional Kalimantan yang realistis (multi-skala)
 * agar tidak over-triggering di sepi api namun cepat menangkap onset kemarau.
 */
export function evaluateRegionalAlert(bundle: PeriodBundle): RegionalAlert {
  const { cells, regions } = bundle

  let currSum = 0
  let nAwas = 0
  let nSiaga = 0
  for (const c of cells.cells) {
    currSum += c.p
    if (c.level === 'awas') nAwas++
    else if (c.level === 'siaga') nSiaga++
  }
  const nKritis = nAwas + nSiaga

  // Agregasi sparkline 5 periode se-Kalimantan dari ringkasan provinsi
  const regionalSparkline = [0, 1, 2, 3, 4].map((idx) =>
    regions.reduce((acc, r) => acc + (r.sparkline[idx] ?? r.expected_cells), 0),
  )
  const dynamics = evaluateDynamics(regionalSparkline, 'regional')

  const nProvAwas = regions.filter((r) => r.level === 'awas').length
  const nProvSiaga = regions.filter((r) => r.level === 'siaga').length
  const nProvWaspada = regions.filter((r) => r.level === 'waspada').length

  let level: WarningLevel = 'rendah'
  if (nProvAwas >= 2 || nAwas >= 15 || nKritis >= 40) {
    level = 'awas'
  } else if (nProvAwas >= 1 || nProvSiaga >= 2 || nKritis >= 10) {
    level = 'siaga'
  } else if (nKritis >= 1 || currSum >= 12 || nProvWaspada >= 2) {
    level = 'waspada'
  }

  const levelTitleMap: Record<WarningLevel, string> = {
    awas: 'Awas Regional',
    siaga: 'Siaga Regional',
    waspada: 'Waspada Regional',
    rendah: 'Kondisi Terkendali',
  }

  const rankedProvs: RegionSummary[] = [...regions].sort(
    (a, b) =>
      LEVELS[b.level].rank - LEVELS[a.level].rank ||
      b.n_awas + b.n_siaga - (a.n_awas + a.n_siaga) ||
      b.expected_cells - a.expected_cells,
  )

  const criticalProvs = rankedProvs.filter((r) => r.level === 'awas' || r.level === 'siaga')
  const focusProvs = (
    criticalProvs.length > 0
      ? criticalProvs
      : rankedProvs.filter((r) => r.level !== 'rendah' || r.expected_cells >= 2.0)
  ).slice(0, level === 'awas' ? 4 : 2)

  const topProvShorts = focusProvs.map((r) => SHORT_PROV[r.name] ?? r.name)
  const leadProv = rankedProvs[0]
  const leadKids = [...(leadProv?.children ?? [])]
    .filter((k) => k.level !== 'rendah')
    .sort((a, b) => LEVELS[b.level].rank - LEVELS[a.level].rank || b.expected_cells - a.expected_cells)
    .slice(0, 2)
    .map((k) => shortKab(k.name))

  let headline = 'Aktivitas hotspot minim di seluruh Kalimantan'
  let subline = `Perkiraan ${Math.round(currSum)} sel terdampak`
  let localNotice: string | null = null

  if (level === 'awas') {
    const provList = joinListID(topProvShorts) || 'Kalimantan'
    headline =
      dynamics.kind === 'melonjak'
        ? `Eskalasi Awas meluas di ${provList}`
        : `Status Awas di ${provList}`
    subline = `${nAwas} sel Awas & ${nSiaga} Siaga aktif`
  } else if (level === 'siaga') {
    const provList = joinListID(topProvShorts) || 'Kalimantan'
    headline =
      dynamics.kind === 'melonjak'
        ? `Eskalasi cepat di ${provList}`
        : `Fokus Siaga di ${provList}`
    subline = `${nKritis} sel kritis (${nAwas} Awas, ${nSiaga} Siaga)`
    if (nAwas > 0 && nProvAwas === 0 && leadProv) {
      localNotice = `${nAwas} sel Awas lokal terdeteksi di ${SHORT_PROV[leadProv.name] ?? leadProv.name}`
    }
  } else if (level === 'waspada') {
    const provList = joinListID(topProvShorts)
    if (nKritis > 0 && leadProv) {
      const leadShort = SHORT_PROV[leadProv.name] ?? leadProv.name
      const kabPart = leadKids.length > 0 ? ` (${leadKids.join(', ')})` : ''
      headline = `Titik Siaga lokal di ${leadShort}${kabPart}`
      subline = `${nKritis} sel kritis lokal dari total ${Math.round(currSum)} perkiraan sel`
      if (nAwas > 0) {
        localNotice = `${nAwas} sel Awas lokal di ${leadShort} — pantau intensif`
      }
    } else if (provList) {
      headline =
        dynamics.kind === 'melonjak'
          ? `Peningkatan awal terpantau di ${provList}`
          : `Waspada lokal di ${provList}`
      subline = `Belum ada klaster luas (${Math.round(currSum)} perkiraan sel)`
    }
  }

  let actionText = 'Pemantauan rutin; kondisi daratan Kalimantan relatif aman.'
  if (level === 'awas') {
    actionText = 'Siaga penuh patroli darat & fokus pemadaman dini di zona inti 1 km.'
  } else if (level === 'siaga') {
    actionText =
      dynamics.kind === 'melonjak' || dynamics.kind === 'meningkat'
        ? 'Intensifkan patroli gambut & cegah rambatan ke sel tetangga.'
        : 'Siagakan regu patroli di wilayah kritis & pantau perkembangan harian.'
  } else if (level === 'waspada') {
    actionText =
      dynamics.kind === 'melonjak' || dynamics.kind === 'meningkat'
        ? 'Waspadai tren kenaikan; verifikasi hotspot lokal & siagakan posko.'
        : 'Pantau titik lokal & lakukan verifikasi hotspot harian.'
  }

  const conf = resolveConfidence(cells)
  let confidenceNote: string | null = null
  if (conf.status === 'incomplete') {
    confidenceNote = `Cakupan VIIRS ${Math.round(cells.viirs_coverage * 100)}% — tafsirkan hati-hati`
  } else if (conf.status === 'low' && level !== 'rendah') {
    confidenceNote = `Periode sepi api (${cells.n_fire_cells_input} sel input) — indikasi awal`
  }

  return {
    level,
    levelTitle: levelTitleMap[level],
    dynamics,
    headline,
    subline,
    actionText,
    localNotice,
    confidenceNote,
    topProvinces: topProvShorts,
  }
}
