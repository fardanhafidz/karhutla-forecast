import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type maplibre from 'maplibre-gl'
import { useForecast } from '../context/ForecastContext'
import type { WarningLevel } from '../types/forecast'
import ForecastMap, { DEFAULT_OVERLAYS, type MapMode } from '../components/ForecastMap'
import FloatingSummaryPanel from '../components/FloatingSummaryPanel'
import FloatingDetailDrawer, { type DetailTarget } from '../components/FloatingDetailDrawer'
import FloatingMapControls from '../components/FloatingMapControls'
import TimelineScrubber from '../components/TimelineScrubber'
import MapLegend from '../components/MapLegend'
import { ErrorBlock, LoadingBlock } from '../components/StateBlocks'
import {
  boundsCenter,
  cellCenter,
  kabupatenBounds,
  KALIMANTAN_BOUNDS,
  provinceBounds,
} from '../lib/mapUtils'

export default function HomePage() {
  const {
    loading,
    error,
    periods,
    grid,
    regionsGeo,
    activeId,
    setActiveId,
    period,
    bundle,
    bundleLoading,
    focusTarget,
    setFocusTarget,
  } = useForecast()

  const mapRef = useRef<maplibre.Map | null>(null)
  const [mode, setMode] = useState<MapMode>('smooth')
  const [overlays, setOverlays] = useState(DEFAULT_OVERLAYS)
  const [selectedCellId, setSelectedCellId] = useState<string | null>(null)
  const [selectedProvId, setSelectedProvId] = useState<string | null>(null)
  const [hoveredProvId, setHoveredProvId] = useState<string | null>(null)
  const [selectedKabId, setSelectedKabId] = useState<string | null>(null)
  const [expandedProvId, setExpandedProvId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [levelFilter, setLevelFilter] = useState<WarningLevel | 'all'>('all')

  const cellById = useMemo(() => new Map((bundle?.cells.cells ?? []).map((c) => [c.cell_id, c])), [bundle])
  const infoById = useMemo(
    () => new Map((grid?.features ?? []).map((f) => [f.properties.cell_id, f.properties])),
    [grid],
  )
  const regionById = useMemo(
    () => new Map((bundle?.regions ?? []).map((r) => [r.region_id, r])),
    [bundle],
  )

  // Default expand highest-risk province once bundle loads
  useEffect(() => {
    if (!bundle?.regions.length || expandedProvId) return
    const top = [...bundle.regions].sort((a, b) => b.expected_cells - a.expected_cells)[0]
    if (top) setExpandedProvId(top.region_id)
  }, [bundle, expandedProvId])

  const getMapPadding = useCallback(
    (hasDrawer: boolean) => {
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
        return { top: 24, bottom: 84, left: hasDrawer ? 710 : 350, right: 64 }
      }
      if (typeof window !== 'undefined' && window.innerWidth >= 768) {
        return { top: 24, bottom: 84, left: 340, right: 64 }
      }
      return { top: 16, bottom: 64, left: 16, right: 16 }
    },
    [],
  )

  const flyToCenter = useCallback(
    (center: [number, number], zoom: number, hasDrawer = true) => {
      mapRef.current?.flyTo({
        center,
        zoom,
        padding: getMapPadding(hasDrawer),
        duration: 900,
        essential: true,
      })
    },
    [getMapPadding],
  )

  // Handle cross-page jump from Ringkasan Wilayah ("Peta ↗")
  useEffect(() => {
    if (!focusTarget || !grid || !bundle) return
    setSelectedCellId(null)
    setSelectedProvId(focusTarget.provinceId)
    setSelectedKabId(focusTarget.kabupatenId)
    setExpandedProvId(focusTarget.provinceId)

    const kb = kabupatenBounds(grid, focusTarget.kabupatenId)
    if (kb) {
      flyToCenter(boundsCenter(kb), 7.6, true)
    }
    setFocusTarget(null)
  }, [focusTarget, grid, bundle, flyToCenter, setFocusTarget])

  const handleSelectCell = useCallback(
    (id: string | null) => {
      setSelectedCellId(id)
      if (id) {
        setSelectedProvId(null)
        setSelectedKabId(null)
        if (grid) {
          const center = cellCenter(grid, id)
          if (center) {
            const curZoom = mapRef.current?.getZoom() ?? 5.5
            flyToCenter(center, Math.max(curZoom, 7.6), true)
          }
        }
      }
    },
    [grid, flyToCenter],
  )

  const handleOpenProvinceDetail = useCallback(
    (provId: string) => {
      setSelectedCellId(null)
      setSelectedKabId(null)
      setSelectedProvId(provId)
      setExpandedProvId(provId)
      if (regionsGeo) {
        const b = provinceBounds(regionsGeo, provId)
        if (b) flyToCenter(boundsCenter(b), 6.3, true)
      }
    },
    [regionsGeo, flyToCenter],
  )

  const handleSelectKabupaten = useCallback(
    (kabId: string) => {
      setSelectedKabId((cur) => (cur === kabId ? null : kabId))
      if (grid) {
        const kb = kabupatenBounds(grid, kabId)
        if (kb) flyToCenter(boundsCenter(kb), 7.6, true)
      }
    },
    [grid, flyToCenter],
  )

  const handleCloseDetail = useCallback(() => {
    setSelectedCellId(null)
    setSelectedProvId(null)
    setSelectedKabId(null)
  }, [])

  const handleResetFocus = useCallback(() => {
    mapRef.current?.fitBounds(KALIMANTAN_BOUNDS, {
      padding: getMapPadding(Boolean(selectedCellId || selectedProvId)),
      duration: 700,
    })
  }, [getMapPadding, selectedCellId, selectedProvId])

  const handleZoomIn = useCallback(() => {
    mapRef.current?.zoomIn({ duration: 250 })
  }, [])

  const handleZoomOut = useCallback(() => {
    mapRef.current?.zoomOut({ duration: 250 })
  }, [])

  const handleChangePeriod = useCallback(
    (id: string) => {
      setSelectedCellId(null)
      setActiveId(id)
    },
    [setActiveId],
  )

  if (error && !bundle) {
    return (
      <div className="p-4 sm:p-6">
        <ErrorBlock message={error} />
      </div>
    )
  }
  if (loading || !grid || !regionsGeo || !period) {
    return (
      <div className="p-4 sm:p-6">
        <LoadingBlock />
      </div>
    )
  }

  const selectedCell = selectedCellId ? cellById.get(selectedCellId) : undefined
  const selectedRegion = selectedProvId ? regionById.get(selectedProvId) : undefined
  const isLatestPeriod = activeId === periods[periods.length - 1]?.target_start

  const detailTarget: DetailTarget | null = selectedCell
    ? { kind: 'cell', cell: selectedCell, info: infoById.get(selectedCell.cell_id) }
    : selectedRegion
      ? { kind: 'province', region: selectedRegion }
      : null

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden">
      {/* Map Area: Full-screen on desktop, 52vh top on mobile */}
      <div className="relative h-[52vh] w-full shrink-0 md:h-full md:flex-1">
        {bundle ? (
          <ForecastMap
            grid={grid}
            regionsGeo={regionsGeo}
            cells={bundle.cells}
            mode={mode}
            overlays={overlays}
            selectedId={selectedCellId}
            highlightProvinceId={selectedProvId}
            hoveredProvinceId={hoveredProvId}
            highlightKabupatenId={selectedKabId}
            onSelect={handleSelectCell}
            onMapReady={(m) => {
              mapRef.current = m
            }}
            legend={false}
            fullBleed
            fitPadding={
              typeof window !== 'undefined' && window.innerWidth >= 768
                ? { top: 24, bottom: 84, left: 350, right: 64 }
                : { top: 16, bottom: 64, left: 16, right: 16 }
            }
            className="h-full w-full"
          />
        ) : (
          <div className="grid h-full w-full place-items-center bg-[#BAE6FD]/40 text-sm text-slate-500">
            Memuat data periode…
          </div>
        )}

        {/* Floating Map Controls (Top-Right) */}
        <div className="pointer-events-none absolute right-3 top-3 z-20 sm:right-4 sm:top-4">
          <FloatingMapControls
            mode={mode}
            onMode={setMode}
            overlays={overlays}
            onOverlays={setOverlays}
            onResetFocus={handleResetFocus}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
          />
        </div>

        {/* Desktop Floating Left Panels */}
        <div className="pointer-events-none absolute inset-4 z-10 hidden items-start gap-3 md:flex">
          <div className={detailTarget ? 'hidden lg:block' : 'block'}>
            <FloatingSummaryPanel
              period={period}
              bundle={bundle}
              bundleLoading={bundleLoading}
              search={search}
              onSearch={setSearch}
              levelFilter={levelFilter}
              onLevelFilter={setLevelFilter}
              expandedProvId={expandedProvId}
              onToggleProv={(id) => setExpandedProvId((cur) => (cur === id ? null : id))}
              selectedProvId={selectedProvId}
              onHoverProv={setHoveredProvId}
              onOpenProvinceDetail={handleOpenProvinceDetail}
              isLatestPeriod={isLatestPeriod}
            />
          </div>

          {bundle && detailTarget && (
            <FloatingDetailDrawer
              target={detailTarget}
              grid={grid}
              cells={bundle.cells}
              regions={bundle.regions}
              bulletin={bundle.bulletin}
              period={period}
              activeKabupatenId={selectedKabId}
              onSelectKabupaten={handleSelectKabupaten}
              onClose={handleCloseDetail}
            />
          )}
        </div>

        {/* Desktop Bottom Bar: TimelineScrubber + Inline MapLegend sejajar (h-[52px], beri ruang utk ikon atribusi map) */}
        <div
          className={`pointer-events-none absolute bottom-4 right-12 z-10 hidden flex-wrap items-center justify-end gap-2.5 transition-all duration-200 md:flex ${
            detailTarget ? 'left-[352px] lg:left-[716px]' : 'left-[352px]'
          }`}
        >
          <TimelineScrubber
            periods={periods}
            activeId={activeId}
            onChange={handleChangePeriod}
          />
          <MapLegend mode={mode} overlays={overlays} inline />
        </div>

        {/* Mobile Compact Timeline Scrubber (di atas bottom sheet) */}
        <div className="pointer-events-none absolute inset-x-3 bottom-5 z-20 md:hidden">
          <TimelineScrubber
            periods={periods}
            activeId={activeId}
            onChange={handleChangePeriod}
            compact
            className="w-full"
          />
        </div>
      </div>

      {/* Mobile Bottom Sheet (< 768px) */}
      <div className="panel-scroll relative z-20 -mt-3 min-h-0 flex-1 overflow-y-auto rounded-t-2xl border-t border-slate-200 bg-white shadow-[0_-8px_24px_rgba(15,23,42,0.08)] md:hidden">
        <div className="sticky top-0 z-10 flex justify-center bg-white pb-1 pt-2">
          <span className="h-1 w-10 rounded-full bg-slate-200" aria-hidden />
        </div>
        {bundle && detailTarget ? (
          <FloatingDetailDrawer
            target={detailTarget}
            grid={grid}
            cells={bundle.cells}
            regions={bundle.regions}
            bulletin={bundle.bulletin}
            period={period}
            activeKabupatenId={selectedKabId}
            onSelectKabupaten={handleSelectKabupaten}
            onClose={handleCloseDetail}
            isMobileSheet
          />
        ) : (
          <FloatingSummaryPanel
            period={period}
            bundle={bundle}
            bundleLoading={bundleLoading}
            search={search}
            onSearch={setSearch}
            levelFilter={levelFilter}
            onLevelFilter={setLevelFilter}
            expandedProvId={expandedProvId}
            onToggleProv={(id) => setExpandedProvId((cur) => (cur === id ? null : id))}
            selectedProvId={selectedProvId}
            onHoverProv={setHoveredProvId}
            onOpenProvinceDetail={handleOpenProvinceDetail}
            isLatestPeriod={isLatestPeriod}
            isMobileSheet
          />
        )}
      </div>
    </div>
  )
}
