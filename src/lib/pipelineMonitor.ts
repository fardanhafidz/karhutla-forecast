export const GH_REPO = 'fardanhafidz/karhutla-forecast'
export const WORKFLOW_FILE = 'forecast-cron.yml'
export const CRON_EXPR = '0 23 */4 * *'
export const GH_ACTIONS_URL = `https://github.com/${GH_REPO}/actions/workflows/${WORKFLOW_FILE}`

const CACHE_TTL_MS = 3 * 60 * 1000
const RUNS_CACHE_KEY = 'karhutla_gh_runs_v1'
const JOBS_CACHE_PREFIX = 'karhutla_gh_jobs_v1_'

export type PhaseStatus = 'passed' | 'failed' | 'running' | 'skipped' | 'queued' | 'pending'

export interface GHWorkflowRun {
  id: number
  run_number: number
  name: string
  status: string
  conclusion: string | null
  event: string
  head_branch: string
  head_sha: string
  display_title: string
  html_url: string
  created_at: string
  updated_at: string
  run_started_at?: string
}

export interface GHJobStep {
  number: number
  name: string
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
}

export interface GHWorkflowJob {
  id: number
  name: string
  status: string
  conclusion: string | null
  started_at: string | null
  completed_at: string | null
  html_url: string
  steps: GHJobStep[]
}

export interface PipelinePhase {
  id: string
  title: string
  description: string
  status: PhaseStatus
  durationSec: number | null
  note?: string
}

export interface RunsFetchResult {
  runs: GHWorkflowRun[]
  rateLimited: boolean
  error: string | null
  fetchedAt: number
  fromCache: boolean
}

export interface JobsFetchResult {
  jobs: GHWorkflowJob[]
  rateLimited: boolean
  error: string | null
  fromCache: boolean
}

interface CacheEntry<T> {
  ts: number
  data: T
}

function readCache<T>(key: string): CacheEntry<T> | null {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as CacheEntry<T>
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null
    return parsed
  } catch {
    return null
  }
}

function writeCache<T>(key: string, data: T): void {
  try {
    const entry: CacheEntry<T> = { ts: Date.now(), data }
    sessionStorage.setItem(key, JSON.stringify(entry))
  } catch {
    /* sessionStorage unavailable */
  }
}

export function clearPipelineCache(): void {
  try {
    sessionStorage.removeItem(RUNS_CACHE_KEY)
    const toRemove: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i)
      if (k && k.startsWith(JOBS_CACHE_PREFIX)) toRemove.push(k)
    }
    toRemove.forEach((k) => sessionStorage.removeItem(k))
  } catch {
    /* ignore */
  }
}

export async function fetchWorkflowRuns(force = false): Promise<RunsFetchResult> {
  if (!force) {
    const cached = readCache<GHWorkflowRun[]>(RUNS_CACHE_KEY)
    if (cached) {
      return { runs: cached.data, rateLimited: false, error: null, fetchedAt: cached.ts, fromCache: true }
    }
  }
  const url = `https://api.github.com/repos/${GH_REPO}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=10`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
    if (res.status === 403 || res.status === 429) {
      return {
        runs: [],
        rateLimited: true,
        error: 'Batas permintaan GitHub API tercapai (60/jam). Menampilkan jadwal & telemetri statis.',
        fetchedAt: Date.now(),
        fromCache: false,
      }
    }
    if (!res.ok) {
      return {
        runs: [],
        rateLimited: false,
        error: `Gagal memuat riwayat GitHub Actions (HTTP ${res.status}).`,
        fetchedAt: Date.now(),
        fromCache: false,
      }
    }
    const json = (await res.json()) as { workflow_runs?: GHWorkflowRun[] }
    const runs = json.workflow_runs ?? []
    writeCache(RUNS_CACHE_KEY, runs)
    return { runs, rateLimited: false, error: null, fetchedAt: Date.now(), fromCache: false }
  } catch {
    return {
      runs: [],
      rateLimited: false,
      error: 'Tidak dapat terhubung ke GitHub API. Periksa koneksi internet.',
      fetchedAt: Date.now(),
      fromCache: false,
    }
  }
}

export async function fetchRunJobs(runId: number, force = false): Promise<JobsFetchResult> {
  const key = `${JOBS_CACHE_PREFIX}${runId}`
  if (!force) {
    const cached = readCache<GHWorkflowJob[]>(key)
    if (cached) {
      return { jobs: cached.data, rateLimited: false, error: null, fromCache: true }
    }
  }
  const url = `https://api.github.com/repos/${GH_REPO}/actions/runs/${runId}/jobs`
  try {
    const res = await fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
    if (res.status === 403 || res.status === 429) {
      return { jobs: [], rateLimited: true, error: 'Batas permintaan GitHub API tercapai.', fromCache: false }
    }
    if (!res.ok) {
      return { jobs: [], rateLimited: false, error: `Gagal memuat detail langkah (HTTP ${res.status}).`, fromCache: false }
    }
    const json = (await res.json()) as { jobs?: GHWorkflowJob[] }
    const jobs = json.jobs ?? []
    writeCache(key, jobs)
    return { jobs, rateLimited: false, error: null, fromCache: false }
  } catch {
    return { jobs: [], rateLimited: false, error: 'Tidak dapat memuat detail langkah dari GitHub API.', fromCache: false }
  }
}

const PHASE_DEFS: { id: string; title: string; description: string; steps: string[] }[] = [
  {
    id: 'setup',
    title: 'Siapkan Lingkungan & Model',
    description: 'Menyiapkan Python, dependensi CPU, dan bobot model ensemble.',
    steps: [
      'Checkout repository',
      'Set up Python 3.12',
      'Install Python dependencies',
      'Cache model artifacts',
      'Download kw-model-final from Kaggle if not cached',
    ],
  },
  {
    id: 'state',
    title: 'Muat State Historis',
    description: 'Memulihkan memori 10 periode terakhir dan klimatologi kekeringan.',
    steps: [
      'Cache rolling forecast state',
      'Restore rolling state from GitHub Release if missing',
      'Download drought climatology if missing',
    ],
  },
  {
    id: 'inference',
    title: 'Tarik Data GEE & Inferensi',
    description: 'Cek data satelit terbaru, verifikasi periode lalu, dan prediksi 16 hari.',
    steps: ['Run live GEE verification & forecast'],
  },
  {
    id: 'persist',
    title: 'Simpan Snapshot State',
    description: 'Menyimpan state terbaru ke GitHub Release agar run berikutnya sinkron.',
    steps: ['Persist rolling state to GitHub Release'],
  },
  {
    id: 'publish',
    title: 'Publikasi ke Website',
    description: 'Memperbarui data prediksi di branch prod dan memicu deploy otomatis.',
    steps: ['Commit & push updated forecast data'],
  },
]

function stepDurationSec(s: { started_at?: string | null; completed_at?: string | null }): number | null {
  if (!s.started_at || !s.completed_at) return null
  const diff = (new Date(s.completed_at).getTime() - new Date(s.started_at).getTime()) / 1000
  return Number.isFinite(diff) && diff >= 0 ? diff : null
}

function singleStepStatus(s: GHJobStep): PhaseStatus {
  if (s.status === 'in_progress') return 'running'
  if (s.status === 'queued' || s.status === 'waiting' || s.status === 'pending') return 'queued'
  if (s.conclusion === 'success') return 'passed'
  if (s.conclusion === 'failure' || s.conclusion === 'timed_out' || s.conclusion === 'cancelled') return 'failed'
  if (s.conclusion === 'skipped') return 'skipped'
  return 'pending'
}

export function mapStepsToPhases(steps: GHJobStep[]): PipelinePhase[] {
  const byName = new Map(steps.map((s) => [s.name, s]))

  return PHASE_DEFS.map((def) => {
    const matched = def.steps.map((n) => byName.get(n)).filter((x): x is GHJobStep => Boolean(x))
    if (matched.length === 0) {
      return {
        id: def.id,
        title: def.title,
        description: def.description,
        status: 'skipped',
        durationSec: null,
        note: 'Belum ada pada versi workflow ini',
      }
    }

    const statuses = matched.map(singleStepStatus)
    let status: PhaseStatus = 'skipped'
    if (statuses.includes('failed')) status = 'failed'
    else if (statuses.includes('running')) status = 'running'
    else if (statuses.includes('queued')) status = 'queued'
    else if (statuses.includes('passed')) status = 'passed'
    else if (statuses.every((st) => st === 'skipped')) status = 'skipped'
    else status = 'pending'

    const durs = matched.map(stepDurationSec).filter((d): d is number => d !== null)
    const durationSec = durs.length ? durs.reduce((a, b) => a + b, 0) : null

    return {
      id: def.id,
      title: def.title,
      description: def.description,
      status,
      durationSec,
    }
  })
}

export function runDisplayStatus(run: Pick<GHWorkflowRun, 'status' | 'conclusion'>): PhaseStatus {
  if (run.status === 'in_progress') return 'running'
  if (run.status === 'queued' || run.status === 'waiting' || run.status === 'requested') return 'queued'
  if (run.conclusion === 'success') return 'passed'
  if (run.conclusion === 'failure' || run.conclusion === 'timed_out' || run.conclusion === 'cancelled') return 'failed'
  if (run.conclusion === 'skipped') return 'skipped'
  return 'pending'
}

export function runDurationSec(run: GHWorkflowRun): number | null {
  const start = run.run_started_at ?? run.created_at
  if (!start || !run.updated_at || run.status !== 'completed') return null
  const diff = (new Date(run.updated_at).getTime() - new Date(start).getTime()) / 1000
  return Number.isFinite(diff) && diff >= 0 ? diff : null
}

/**
 * Hitung jadwal eksekusi berikutnya untuk cron POSIX "0 23 *\/4 * *" (UTC).
 * Hari eksekusi UTC: 1, 5, 9, 13, 17, 21, 25, 29 pukul 23:00 UTC (= 06:00 WIB hari berikutnya).
 */
export function getNextCronRuns(from: Date, count = 4): Date[] {
  const out: Date[] = []
  const validDays = [1, 5, 9, 13, 17, 21, 25, 29]
  let year = from.getUTCFullYear()
  let month = from.getUTCMonth()

  for (let mOffset = 0; mOffset < 12 && out.length < count; mOffset++) {
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
    for (const day of validDays) {
      if (day > daysInMonth) continue
      const candidate = new Date(Date.UTC(year, month, day, 23, 0, 0, 0))
      if (candidate.getTime() > from.getTime()) {
        out.push(candidate)
        if (out.length >= count) break
      }
    }
    month += 1
    if (month > 11) {
      month = 0
      year += 1
    }
  }
  return out
}

export function formatCountdown(ms: number): {
  days: number
  hours: number
  minutes: number
  seconds: number
  compact: string
  verbose: string
} {
  const safe = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(safe / 86400)
  const hours = Math.floor((safe % 86400) / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60

  const compact = days > 0 ? `${days}h ${hours}j` : hours > 0 ? `${hours}j ${minutes}m` : `${minutes}m ${seconds}d`
  const parts: string[] = []
  if (days > 0) parts.push(`${days} hari`)
  if (hours > 0 || days > 0) parts.push(`${hours} jam`)
  parts.push(`${String(minutes).padStart(2, '0')} menit`)
  parts.push(`${String(seconds).padStart(2, '0')} detik`)
  return { days, hours, minutes, seconds, compact, verbose: parts.join(' ') }
}

export function formatDurationSec(sec: number | null): string {
  if (sec === null) return '–'
  if (sec < 1) return '< 1d'
  const rounded = Math.round(sec)
  const m = Math.floor(rounded / 60)
  const s = rounded % 60
  if (m === 0) return `${s}d`
  return `${m}m ${s}d`
}

export function formatDateTimeWIB(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate
  return (
    new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d) + ' WIB'
  )
}

export function formatRelativeID(iso: string, nowMs = Date.now()): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000))
  if (diffSec < 60) return 'Baru saja'
  const min = Math.floor(diffSec / 60)
  if (min < 60) return `${min} menit lalu`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr} jam lalu`
  const days = Math.floor(hr / 24)
  return `${days} hari lalu`
}
