# Karhutla Forecast Inference Pipeline

Pipeline produksi untuk menghasilkan prakiraan hotspot Kalimantan 16 hari ke depan menggunakan model final **`pgbm+grid`** (resolusi patch 32×32 km) dan **`CNN–ConvLSTM`** (`CtxHybridNet`, segmentasi zona inti 1 km), lengkap dengan **TreeSHAP** faktor pendorong per sel.

## Struktur Modul
- `models.py` — definisi arsitektur PyTorch (`CtxHybridNet`, `GridNet`), loader `pgbm`/`grid`/`cnn`, dan kalibrator isotonic bebas-versi (`iso_x`/`iso_y`).
- `preprocess.py` — imputasi citra satelit, normalisasi robust median/IQR, anomali kekeringan (`rain96_z`, `rain160_z`, `sm_z`), dan perakitan 56 fitur patch.
- `explain.py` — komputasi kontribusi TreeSHAP per sel dari 5 model `pgbm` untuk menghasilkan top-3 pendorong risiko.
- `gee_fetcher.py` — penarikan komposit 16 hari terbaru dari Google Earth Engine (MODIS Terra/Aqua, VIIRS 375 m, CHIRPS, ERA5-Land + Canadian FWI).
- `export_web.py` — ekspor ke format JSON/GeoJSON/PNG di `public/data/` sesuai kontrak frontend (`src/types/forecast.ts`).
- `run_forecast.py` — CLI orkestrator (`--mode hf-backfill` dan `--mode gee-live`).

## Menjalankan Secara Lokal

1. Pastikan `.env` berisi `HF_TOKEN`, `GEE_SERVICE_ACCOUNT_FILE`, `GEE_PROJECT`, dan `MODEL_DEPLOY_DIR`.
2. Backfill data uji asli 2026 dari HuggingFace:
   ```bash
   python -m pipeline.run_forecast --mode hf-backfill
   ```
3. Cek periode terbaru dari Google Earth Engine:
   ```bash
   python -m pipeline.run_forecast --mode gee-live
   ```

## GitHub Actions Secrets (Otomatisasi Cron 4 Harian)
Tambahkan secrets berikut di repository GitHub (`Settings → Secrets and variables → Actions`):
- `GEE_SERVICE_ACCOUNT_JSON` — isi lengkap file JSON service account Google Earth Engine (`gee-runner@...`)
- `GEE_PROJECT` — `karhutla-forecast` (opsional, default sudah `karhutla-forecast`)
- `KAGGLE_API_TOKEN` — token Kaggle untuk download `anekazek/kw-model-final`
- `HF_TOKEN` — token read-only HuggingFace untuk `pranaja27/kalimantan-wildfire-extra`
