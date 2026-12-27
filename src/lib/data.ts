import type {
  BulletinPayload, CellsPayload, GridFeatureCollection, PeriodBundle, PeriodItem,
  PipelineStatusPayload, RegionsFeatureCollection, RegionSummary, VerificationPayload,
} from '../types/forecast'

const cache = new Map<string, Promise<unknown>>()

function getJSON<T>(url: string): Promise<T> {
  let p = cache.get(url) as Promise<T> | undefined
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Gagal memuat ${url} (${r.status})`)
      return r.json() as Promise<T>
    })
    p.catch(() => cache.delete(url))
    cache.set(url, p)
  }
  return p
}

export const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`.replace(/\/{2,}/g, '/')
export const corePngUrl = (targetStart: string) => dataUrl(`forecast/${targetStart}/core_1km.png`)

export const loadPeriods = () => getJSON<PeriodItem[]>(dataUrl('periods.json'))
export const loadGrid = () => getJSON<GridFeatureCollection>(dataUrl('grid.geojson'))
export const loadRegionsGeo = () => getJSON<RegionsFeatureCollection>(dataUrl('regions.geojson'))
export const loadPipelineStatus = () =>
  getJSON<PipelineStatusPayload>(dataUrl('pipeline_status.json')).catch(() => null)

export async function loadBundle(period: PeriodItem): Promise<PeriodBundle> {
  const base = `forecast/${period.target_start}`
  const [cells, regions, bulletin, verification] = await Promise.all([
    getJSON<CellsPayload>(dataUrl(`${base}/cells.json`)),
    getJSON<RegionSummary[]>(dataUrl(`${base}/regions.json`)),
    getJSON<BulletinPayload>(dataUrl(`${base}/bulletin.json`)),
    period.status === 'verified'
      ? getJSON<VerificationPayload>(dataUrl(`${base}/verification.json`)).catch(() => null)
      : Promise.resolve(null),
  ])
  return { cells, regions, bulletin, verification }
}
