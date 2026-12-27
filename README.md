# Pantau Hotspot Kalimantan

Sistem riset peringatan dini potensi hotspot Kalimantan (grid 32 × 32 km, horizon 16 hari) berbasis ensemble machine learning, segmentasi zona inti 1 km, TreeSHAP explainability, dan pipeline otomatis Google Earth Engine + GitHub Actions. Bukan sistem peringatan resmi; untuk informasi resmi rujuk instansi berwenang.

Aplikasi frontend 100% statis: Vite + React + TypeScript + Tailwind CSS + MapLibre GL JS. Seluruh data dibaca dari `public/data/`, tanpa backend khusus.

## Halaman

- `/` — Peta prediksi interaktif (sebaran mulus & grid 32 km, overlay zona inti 1 km, filter provinsi/tingkat, detail sel & TreeSHAP)
- `/wilayah` — Ringkasan 5 provinsi & kabupaten/kota, tren 5 periode, ekspor CSV, dan lompat langsung ke peta
- `/verifikasi` — Evaluasi model terhadap hotspot MODIS aktual (F1, precision, recall, hit rate, peta sinkron)
- `/pipeline` — Monitoring cronjob GitHub Actions live (countdown run berikut, stepper fase eksekusi, riwayat run, dan telemetri sensor GEE)
- `/tentang` — Arsitektur ensemble, metrik evaluasi 2026, sumber data satelit, dan keterbatasan

## Jalankan lokal

```bash
npm install
npm run dev        # http://localhost:5173
```

Perintah lain: `npm run build` (output `dist/`), `npm run preview`, `npm run generate-data` (data contoh mock).

## Pipeline Otomatis (GEE + GitHub Actions)

Workflow `.github/workflows/forecast-cron.yml` berjalan setiap 4 hari (`0 23 */4 * *`, pukul 06.00 WIB) pada branch `prod`:
1. Memasang dependensi Python & PyTorch CPU-only.
2. Memulihkan state bergulir (`rolling_tail.npz`) dari Actions cache → GitHub Release `forecast-state` → atau auto-bootstrap dari subset HF 2026 + GEE jika kosong.
3. Menjalankan `python -m pipeline.run_forecast --mode gee-live` dengan fallback otomatis bila sensor satelit tertinggal (`MOD14A1 → MYD14A1 → FIRMS`, `VNP14A1 → MYD14A1 → FIRMS`, `MOD11A2 → MYD11A2`, `CHIRPS → ERA5-Land`).
4. Memperbarui `public/data/` (termasuk `pipeline_status.json`), menyimpan state ke Release `forecast-state`, dan melakukan commit/push ke `prod` untuk memicu auto-deploy Vercel.

## Struktur `public/data/`

```text
public/data/
├── periods.json              # daftar periode 16 harian (status: verified | pending)
├── pipeline_status.json      # telemetri ketersediaan sensor GEE & jadwal cron
├── grid.geojson              # poligon sel 32 km (province, kabupaten, peat_pct, land_cover)
├── regions.geojson           # batas 5 provinsi Kalimantan
└── forecast/<target_start>/  # mis. 2026-12-19
    ├── cells.json            # probabilitas, level, kategori, drivers TreeSHAP, riwayat sel
    ├── regions.json          # ringkasan provinsi + kabupaten
    ├── bulletin.json         # teks buletin + by_level
    ├── core_1km.png          # raster zona inti 1 km (RGBA transparan, mengikuti core_bounds)
    └── verification.json     # hanya periode verified
```

Ambang kalibrasi model final (`pgbm+grid`):
- `rendah`: `p < 0,08`
- `waspada`: `0,08 ≤ p < 0,422`
- `siaga`: `0,422 ≤ p < 0,571`
- `awas`: `p ≥ 0,571`

Keyakinan dihitung di frontend: cakupan VIIRS resmi `< 80%` = data tidak lengkap; `n_fire_cells_input < 30` = rendah; selain itu tinggi.

## Deploy

**Vercel**: impor repo di vercel.com/new (framework Vite terdeteksi otomatis) atau `npx vercel --prod`. `vercel.json` sudah berisi rewrite SPA.

**Netlify**: `netlify.toml` sudah berisi build command (`npm run build`), folder publish (`dist`), dan redirect SPA `/* -> /index.html`.

Peta dasar memakai CARTO Positron (tanpa API key) dan membutuhkan koneksi internet.
