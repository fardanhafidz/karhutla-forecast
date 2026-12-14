import { useEffect, useMemo } from 'react'
import { useForecast } from '../context/ForecastContext'
import { formatPeriodRange, LEVELS, LEVEL_ORDER, pct, REGIME_LABEL } from '../lib/format'
import SyncedVerifyMaps from '../components/SyncedVerifyMaps'
import LevelBadge from '../components/LevelBadge'
import { ErrorBlock, LoadingBlock } from '../components/StateBlocks'

function Metric({ label, value, note, accent = false }: { label: string; value: string; note?: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className={`mt-1 text-3xl font-bold tracking-tight tabular-nums ${accent ? 'text-[#16A34A]' : 'text-slate-900'}`}>
        {value}
      </div>
      {note && <div className="mt-1 text-[11px] leading-snug text-slate-400">{note}</div>}
    </div>
  )
}

export default function VerificationPage() {
  const { loading, error, periods, grid, activeId, setActiveId, period, bundle } = useForecast()
  const verified = useMemo(() => periods.filter((p) => p.status === 'verified'), [periods])

  // halaman ini hanya untuk periode verified: pindahkan ke yang terakhir jika aktif masih "pending"
  useEffect(() => {
    if (period && period.status !== 'verified' && verified.length) setActiveId(verified[verified.length - 1].target_start)
  }, [period, verified, setActiveId])

  if (error && !bundle) return <ErrorBlock message={error} />
  if (loading || !grid || !period) return <LoadingBlock />

  const v = bundle?.verification
  const delta = v ? v.f1 - v.persist_f1 : 0

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Verifikasi Model</h1>
          <p className="mt-0.5 text-sm text-slate-600">
            Perbandingan prediksi dengan deteksi hotspot MODIS aktual pada periode yang sudah berlalu.
          </p>
        </div>
        <label className="text-xs">
          <span className="mb-1.5 block font-medium text-slate-500">Periode Terverifikasi</span>
          <select
            value={period.status === 'verified' ? activeId ?? '' : ''}
            onChange={(e) => setActiveId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 tabular-nums focus:border-[#16A34A] focus:outline-none sm:w-64"
          >
            {verified.map((p) => (
              <option key={p.target_start} value={p.target_start}>
                {formatPeriodRange(p.target_start, p.target_end)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!bundle || !v || period.status !== 'verified' ? (
        <LoadingBlock text="Memuat verifikasi…" />
      ) : (
        <>
          <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 tabular-nums">
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" aria-hidden />
            <span>
              Rezim periode:{' '}
              <strong className="font-semibold text-slate-900">
                {REGIME_LABEL[bundle.cells.regime] ?? bundle.cells.regime}
              </strong>
            </span>
            <span className="text-slate-300">•</span>
            <span>
              <strong className="font-semibold text-slate-900">{bundle.cells.n_fire_cells_input}</strong> sel berapi pada periode input
            </span>
          </div>

          <section aria-label="Ringkasan skor" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="Skor F1" value={v.f1.toFixed(2)} note="Keseimbangan precision dan recall" accent />
            <Metric label="Precision" value={v.precision.toFixed(2)} note="Proporsi alarm yang benar terbakar" />
            <Metric label="Recall" value={v.recall.toFixed(2)} note="Proporsi hotspot aktual yang tertangkap" />
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">Model vs Baseline Persistence</div>
              <div className="mt-2.5 space-y-2" aria-label={`F1 model ${v.f1.toFixed(2)} dibanding persistence ${v.persist_f1.toFixed(2)}`}>
                {[
                  ['Model', v.f1, '#16A34A'],
                  ['Persistence', v.persist_f1, '#CBD5E1'],
                ].map(([name, val, color]) => (
                  <div key={name as string} className="flex items-center gap-2 text-xs">
                    <span className="w-20 shrink-0 text-slate-600">{name}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full rounded-full" style={{ width: pct(val as number), backgroundColor: color as string }} />
                    </div>
                    <span className="w-9 text-right font-semibold text-slate-900 tabular-nums">
                      {(val as number).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
              <div className={`mt-2 text-[11px] font-medium tabular-nums ${delta >= 0 ? 'text-[#15803D]' : 'text-[#DC2626]'}`}>
                {delta >= 0 ? 'Unggul +' : 'Selisih '}
                {delta >= 0 ? delta.toFixed(2) : delta.toFixed(2)} poin dibanding persistence
              </div>
            </div>
          </section>

          <SyncedVerifyMaps grid={grid} cells={bundle.cells} verification={v} />

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-labelledby="hit-title">
            <header className="border-b border-slate-100 px-4 py-3.5">
              <h2 id="hit-title" className="text-base font-semibold text-slate-900">Hit Rate per Tingkat Peringatan</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Persentase sel pada tiap tingkat peringatan yang benar-benar mengalami hotspot aktual.
              </p>
            </header>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-left text-sm">
                <thead className="bg-[#F8FAFC] text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Tingkat</th>
                    <th className="px-3 py-2.5">Rentang Probabilitas</th>
                    <th className="px-3 py-2.5 text-right">Hit Rate</th>
                    <th className="w-1/3 px-4 py-2.5">Proporsi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...LEVEL_ORDER].reverse().map((k) => {
                    const thr = bundle.cells.threshold
                    const range =
                      k === 'rendah'
                        ? '< 10%'
                        : k === 'waspada'
                          ? `10% – ${Math.round(thr * 100)}%`
                          : k === 'siaga'
                            ? `${Math.round(thr * 100)}% – 60%`
                            : '≥ 60%'
                    const hr = v.per_level_hit_rate[k]
                    return (
                      <tr key={k} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-2.5"><LevelBadge level={k} /></td>
                        <td className="px-3 py-2.5 text-xs text-slate-600 tabular-nums">{range}</td>
                        <td className="px-3 py-2.5 text-right text-xs font-semibold text-slate-900 tabular-nums">{pct(hr)}</td>
                        <td className="px-4 py-2.5">
                          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full" style={{ width: pct(hr), backgroundColor: LEVELS[k].color }} />
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  )
}
