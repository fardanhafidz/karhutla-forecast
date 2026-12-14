# Siaga Hotspot Kalimantan (frontend prototipe)

Prototipe riset **Final Project Data Mining**: peta peringatan dini potensi hotspot Kalimantan (grid 32 km, horizon 16 hari).
Bukan sistem peringatan resmi. Untuk informasi resmi rujuk instansi berwenang.

Aplikasi 100% statis: Vite + React + TypeScript + Tailwind CSS + MapLibre GL JS. Semua data dibaca dari `public/data/`, tanpa backend.

## Jalankan lokal

```bash
npm install
npm run dev        # http://localhost:5173
```

Perintah lain: `npm run build` (output `dist/`), `npm run preview`, `npm run generate-data` (membuat ulang data contoh).

Halaman: `/` peta prediksi, `/wilayah`, `/verifikasi`, `/tentang`, `/unduh`.

## Mengganti data contoh dengan output pipeline Python

Data contoh dibuat oleh `scripts/generate-mock-data.mjs`. Untuk memakai data asli, timpa isi `public/data/` dengan struktur yang sama:

```text
public/data/
├── periods.json              # daftar periode 16 harian (status: verified | pending)
├── grid.geojson              # poligon sel 32 km; properties: cell_id, province, kabupaten, peat_pct, land_cover, ...
├── regions.geojson           # batas 5 provinsi
└── forecast/<target_start>/  # mis. 2026-07-28
    ├── cells.json            # p, level, category, drivers, history per sel
    ├── regions.json          # ringkasan provinsi + kabupaten
    ├── bulletin.json         # teks buletin + by_level
    ├── core_1km.png          # raster zona inti 1 km (RGBA transparan, mengikuti core_bounds)
    └── verification.json     # hanya periode verified
```

Catatan kontrak:
- `cells.json` memuat `core_bounds` (sudut kiri-atas, kanan-atas, kanan-bawah, kiri-bawah dalam lon/lat) untuk menempatkan `core_1km.png`.
- `cell_id` di `cells.json`/`verification.json` harus sama dengan `properties.cell_id` di `grid.geojson`.
- Level: `rendah` p < 0,10; `waspada` 0,10 ≤ p < `threshold`; `siaga` `threshold` ≤ p < 0,60; `awas` p ≥ 0,60.
- Keyakinan dihitung di frontend: VIIRS < 16 hari (`viirs_coverage` < 0,8) = data tidak lengkap; `n_fire_cells_input` < 30 = rendah; selain itu tinggi.
- `grid.geojson` perlu `province`, `kabupaten`, `peat_pct` (0-1), dan `land_cover` agar detail sel terisi.

Tidak perlu mengubah kode; cukup `npm run build` ulang.

## Deploy

**Vercel**: impor repo di vercel.com/new (framework Vite terdeteksi otomatis), atau `npx vercel --prod`. `vercel.json` sudah berisi rewrite SPA.

**Netlify**: impor repo di app.netlify.com, atau `npx netlify deploy --prod`. `netlify.toml` sudah berisi build command (`npm run build`), folder publish (`dist`), dan redirect SPA `/* -> /index.html`.

Peta dasar memakai CARTO Positron (tanpa API key), sehingga peta membutuhkan koneksi internet.
