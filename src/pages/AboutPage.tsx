import { Activity, AlertTriangle, ArrowRight, Database, Layers, Network, TreePine } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from '../lib/router'

function Section({ title, children, id }: { title: string; children: ReactNode; id: string }) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border border-slate-200 bg-white p-5">
      <h2 id={id} className="mb-3 text-base font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  )
}

const MODELS = [
  {
    Icon: Layers,
    name: 'CNN–ConvLSTM (Zona Inti 1 km)',
    text: 'Membaca urutan peta 1 km (api, kekeringan, cuaca ERA5-Land) untuk memetakan sub-area paling rawan di dalam sel Siaga/Awas.',
  },
  {
    Icon: TreePine,
    name: 'LightGBM (pgbm, 56 fitur)',
    text: 'Menilai tiap sel 32 × 32 km dari aktivitas VIIRS, anomali hujan 96/160 hari, Drought Code (FWI), dan gambut, plus menghasilkan pendorong TreeSHAP.',
  },
  {
    Icon: Network,
    name: 'GridNet (ConvGRU Spatio-Temporal)',
    text: 'Menangkap penjalaran spasial-temporal antarsel 6 periode terakhir; digabung dengan LightGBM sebagai model zona utama (pgbm+grid).',
  },
]

const PERF: [string, string, string, string, string][] = [
  ['Model Final (pgbm+grid)', '0,750', '0,822', '0,747', '0,753'],
  ['Baseline Persistence', '0,683', '–', '–', '–'],
  ['Baseline Klimatologi', '0,276', '–', '–', '–'],
]

const SOURCES = [
  ['MODIS Terra & Aqua (MOD/MYD 11, 13, 14, 16)', 'NDVI, LST, ET/PET, deteksi hotspot aktif sebagai target verifikasi (MOD14A1) dan fallback operasional Aqua (MYD14A1/MYD11A2).'],
  ['NASA VIIRS (VNP14A1) & FIRMS NRT', 'Deteksi hotspot resolusi 375 m untuk fitur api input, dengan FIRMS sebagai fallback saat koleksi utama tertunda.'],
  ['CHIRPS & ERA5-Land (Copernicus)', 'Curah hujan harian untuk z-score kekeringan 96/160 hari, suhu permukaan, kelembapan tanah, angin, dan FWI Kanada (hujan ERA5 sebagai fallback).'],
  ['Hansen Global Forest Change', 'Tutupan pohon dan riwayat kehilangan hutan di Kalimantan.'],
  ['JRC GHSL', 'Permukiman, kepadatan bangunan, dan jarak ke permukiman.'],
]

export default function AboutPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Tentang Model &amp; Data</h1>
        <p className="mt-1 text-sm text-slate-600">
          Arsitektur ensemble, metrik evaluasi data uji 2026, sumber data satelit, dan keterbatasan prototipe riset.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Editorial Column */}
        <div className="space-y-6 lg:col-span-7">
          <Section id="how" title="Bagaimana Sistem Ini Bekerja?">
            <p className="text-sm leading-relaxed text-slate-600">
              Wilayah daratan Kalimantan dibagi menjadi sel berukuran <strong className="font-semibold text-slate-900">32 × 32 km</strong> (grid 33 × 36).
              Setiap 16 hari, sistem membaca kondisi 16 hari terakhir (riwayat api VIIRS, curah hujan, kelembapan tanah, dan fraksi gambut)
              lalu memperkirakan probabilitas sebuah sel mengalami minimal satu hotspot pada 16 hari ke depan.
              Nilai peluang tersebut dipetakan ke empat tingkat peringatan: Rendah, Waspada, Siaga, dan Awas.
            </p>

            <div className="mt-4 space-y-2.5">
              {MODELS.map(({ Icon, name, text }) => (
                <div key={name} className="flex items-start gap-3 rounded-xl border border-slate-100 bg-[#F8FAFC] p-3.5">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#F0FDF4] text-[#16A34A]">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-slate-900">{name}</div>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600">{text}</p>
                  </div>
                </div>
              ))}
            </div>

            <p className="mt-4 text-xs leading-relaxed text-slate-500">
              Overlay <strong>Zona Inti 1 km</strong> di peta adalah raster resolusi lebih halus untuk menandai sub-area di dalam sel Siaga/Awas yang paling berpotensi menjadi pusat api.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-[#F0FDF4] p-3.5">
              <div className="flex items-start gap-2.5">
                <Activity className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" aria-hidden />
                <div>
                  <div className="text-xs font-semibold text-slate-900">Otomatisasi Pipeline GEE &amp; GitHub Actions</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-600">
                    Workflow terjadwal tiap 4 hari (<code className="font-mono text-[10.5px]">0 23 */4 * *</code>) menarik data GEE terbaru, memverifikasi periode lampau, menerbitkan prakiraan 16 harian, dan menyimpan state ke GitHub Release.
                  </p>
                </div>
              </div>
              <Link
                to="/pipeline"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-emerald-700"
              >
                Lihat Status Pipeline
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </Section>

          <Section id="sources" title="Sumber Data">
            <ul className="divide-y divide-slate-100">
              {SOURCES.map(([n, d]) => (
                <li key={n} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <Database className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" aria-hidden />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{n}</div>
                    <div className="text-xs text-slate-600">{d}</div>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-slate-400">
              Peta dasar: CARTO Positron, kontributor data peta OpenStreetMap.
            </p>
          </Section>
        </div>

        {/* Right Performance & Limitations Column */}
        <div className="space-y-6 lg:col-span-5">
          <Section id="perf" title="Kinerja pada Data Uji 2026">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Model</th>
                    <th className="px-2 py-2 text-right font-medium">F1</th>
                    <th className="px-2 py-2 text-right font-medium">PR-AUC</th>
                    <th className="px-2 py-2 text-right font-medium">Prec.</th>
                    <th className="pl-2 py-2 text-right font-medium">Rec.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PERF.map((r, i) => (
                    <tr key={r[0]} className={i === 0 ? 'bg-[#F0FDF4]/60 font-semibold text-[#15803D]' : 'text-slate-600'}>
                      <td className="py-2.5 pr-2">{r[0]}</td>
                      {r.slice(1).map((c, j) => (
                        <td key={j} className="px-2 py-2.5 text-right tabular-nums">{c}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              <div className="rounded-xl border border-emerald-100 bg-[#F0FDF4] p-3.5">
                <div className="text-xs font-medium text-[#15803D]">Musim Api Aktif</div>
                <div className="mt-0.5 text-2xl font-bold text-slate-900 tabular-nums">F1 ≈ 0,80</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                  Api banyak dan berkelanjutan sehingga pola spasial-temporal mudah dipelajari.
                </p>
              </div>
              <div className="rounded-xl border border-amber-200/70 bg-[#FFFBEB] p-3.5">
                <div className="text-xs font-medium text-[#B45309]">Periode Sepi Api</div>
                <div className="mt-0.5 text-2xl font-bold text-slate-900 tabular-nums">F1 ≈ 0,40</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                  Kejadian jarang dan dominan api baru sehingga lebih sulit diprediksi.
                </p>
              </div>
            </div>
          </Section>

          <Section id="limits" title="Keterbatasan Sistem">
            <ul className="space-y-2.5 text-xs leading-relaxed text-slate-600">
              {[
                'Hotspot MODIS bukan luas area terbakar. Satu titik panas menandai deteksi termal satelit, bukan luasan kebakaran.',
                'Api kecil, api yang tertutup awan atau asap tebal, serta api di bawah kanopi rapat dapat terlewat oleh sensor.',
                'Potensi api baru pada periode sepi api sulit diprediksi; gunakan status pada rezim ini sebagai indikasi awal.',
                'Resolusi 32 × 32 km mencakup area luas sehingga tingkat peringatan tidak menunjuk titik koordinat api yang pasti; gunakan overlay Zona Inti 1 km untuk fokus sub-area.',
                'Publikasi komposit satelit MODIS, VIIRS, dan ERA5-Land di Google Earth Engine memiliki jeda rilis alami sekitar 3–9 hari setelah akhir jendela input.',
              ].map((t) => (
                <li key={t} className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden />
                  <span>{t}</span>
                </li>
              ))}
            </ul>
          </Section>
        </div>
      </div>
    </div>
  )
}
