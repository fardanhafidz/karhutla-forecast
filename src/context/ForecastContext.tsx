import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  GridFeatureCollection, PeriodBundle, PeriodItem, RegionsFeatureCollection,
} from '../types/forecast'
import { loadBundle, loadGrid, loadPeriods, loadRegionsGeo } from '../lib/data'

export interface MapFocusTarget {
  provinceId: string
  kabupatenId: string
  kabupatenName: string
}

interface ForecastState {
  loading: boolean
  error: string | null
  periods: PeriodItem[]
  grid: GridFeatureCollection | null
  regionsGeo: RegionsFeatureCollection | null
  activeId: string | null
  setActiveId: (id: string) => void
  period: PeriodItem | null
  bundle: PeriodBundle | null
  bundleLoading: boolean
  focusTarget: MapFocusTarget | null
  setFocusTarget: (t: MapFocusTarget | null) => void
}

const Ctx = createContext<ForecastState | null>(null)

export function ForecastProvider({ children }: { children: ReactNode }) {
  const [periods, setPeriods] = useState<PeriodItem[]>([])
  const [grid, setGrid] = useState<GridFeatureCollection | null>(null)
  const [regionsGeo, setRegionsGeo] = useState<RegionsFeatureCollection | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [bundle, setBundle] = useState<PeriodBundle | null>(null)
  const [loading, setLoading] = useState(true)
  const [bundleLoading, setBundleLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [focusTarget, setFocusTarget] = useState<MapFocusTarget | null>(null)

  useEffect(() => {
    Promise.all([loadPeriods(), loadGrid(), loadRegionsGeo()])
      .then(([p, g, r]) => {
        const sorted = [...p].sort((a, b) => a.target_start.localeCompare(b.target_start))
        setPeriods(sorted)
        setGrid(g)
        setRegionsGeo(r)
        setActiveId(sorted[sorted.length - 1]?.target_start ?? null)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [])

  const period = useMemo(() => periods.find((p) => p.target_start === activeId) ?? null, [periods, activeId])

  useEffect(() => {
    if (!period) return
    let cancelled = false
    setBundleLoading(true)
    loadBundle(period)
      .then((b) => { if (!cancelled) { setBundle(b); setError(null) } })
      .catch((e: Error) => { if (!cancelled) setError(e.message) })
      .finally(() => { if (!cancelled) setBundleLoading(false) })
    return () => { cancelled = true }
  }, [period])

  const value: ForecastState = {
    loading, error, periods, grid, regionsGeo, activeId, setActiveId, period,
    // Pertahankan bundle terakhir selama periode baru dimuat agar peta & panel tidak berkedip saat scrubbing
    bundle,
    bundleLoading,
    focusTarget,
    setFocusTarget,
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useForecast(): ForecastState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useForecast harus dipakai di dalam ForecastProvider')
  return v
}
