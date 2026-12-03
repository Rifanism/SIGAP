# SIGAP - Sistem Informasi Geografis Jangkauan Pemadam

WebGIS interaktif untuk analisis jangkauan layanan pos pemadam kebakaran, pemetaan kejadian kebakaran, serta simulasi penempatan pos baru di **Kota Bandar Lampung**.

![Preview Peta SIGAP](docs/preview-map.png)

---

## Fitur Utama

- **Peta Koroplet & Batas Administrasi (20 Kecamatan)**
  - Menampilkan 20 kecamatan Kota Bandar Lampung dengan rendering HTML5 Canvas.
  - Mode pewarnaan dinamis (jumlah kasus, kepadatan, atau status wilayah) beserta tooltip & popup statistik per kecamatan.
- **Analisis Jangkauan Jalan (Dijkstra Isochrone) & Buffer**
  - Menghitung estimasi waktu tempuh mobil damkar melalui graf jaringan jalan (`jalan_bandar_lampung.geojson`) berdasarkan kelas fungsi jalan.
  - Menampilkan layer **Jangkauan Jalan** (segmen jalan berwarna per rentang menit), **Radius Buffer** (lingkaran jarak lurus), serta metrik **Terlayani Jalan (%)**, **Cakupan Buffer (%)**, dan **Blind Spot (%)**.
- **Simulasi Penempatan Pos Baru (*What-If*)**
  - Pengguna publik maupun admin dapat masuk ke mode **Simulasi**, menambahkan titik pos sementara langsung di peta, atau menonaktifkan pos eksisting untuk membandingkan perubahan persentase cakupan secara *real-time*.
- **Filter Runtun Waktu Kebakaran**
  - Filter kejadian kebakaran berdasarkan **Tahun** dan **Bulan** dengan pembaruan koroplet dan titik kejadian secara langsung.
- **Manajemen Data & Autentikasi Admin**
  - Sistem login admin berbasis sesi cookie `HttpOnly` (`node:crypto` scrypt).
  - Admin dapat menambah, mengubah, dan menghapus data **Pos Damkar**, **Titik Kejadian Kebakaran**, serta mengunggah pembaruan GeoJSON kecamatan.
- **Notifikasi Mengambang (*Toast*)**
  - Menggunakan `sonner` di posisi *top-center* dengan animasi halus dan *auto-dismiss* tanpa menggeser tata letak antarmuka.

![Preview Analisis Jangkauan dan Popup Kecamatan](docs/preview-analysis.png)

---

## Teknologi yang Digunakan

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Leaflet.js, Turf.js (`@turf/turf`), Sonner
- **Backend**: Node.js (22+), Express.js, TypeScript, PostgreSQL (`pg`), Turf.js
- **Preprocessing Spasial**: Python 3 + GDAL/OGR (`scripts/prepare_layers.py`)

---

## Struktur Proyek

```text
webgis/
├── api/                    # Entry point Vercel Serverless Function
├── client/                 # Aplikasi Frontend React + Vite + Leaflet
│   └── src/
│       ├── components/     # MapView, ControlSidebar, DataManagerModal, LoginModal, dll.
│       └── utils/          # choropleth, topologySimplify, boundary
├── server/                 # Backend Express API + Layanan Spasial
│   └── src/
│       ├── db/             # Inisialisasi skema & seeding PostgreSQL
│       ├── middleware/     # Proteksi route admin (requireAdmin.ts)
│       ├── routes/         # Endpoint /api/auth, /layers, /pos-damkar, /coverage, /kejadian, /bps-rekap, /config
│       └── services/       # Graf Dijkstra (roadNetworkService.ts), validasi batas, auth
├── public/data/            # Salinan GeoJSON statis besar untuk CDN
├── scripts/
│   └── prepare_layers.py   # Preprocessing shapefile -> GeoJSON bersih (WGS84)
├── data/
│   ├── processed/          # GeoJSON hasil olahan (kecamatan, kota, jalan, pemukiman, objek vital)
│   └── seed/               # CSV data awal
└── docs/                   # Gambar preview untuk dokumentasi
```

---

## Menjalankan Secara Lokal

### Prasyarat
- **Node.js v22+**
- **PostgreSQL**
- **npm**
- *(Opsional)* **Python 3 + GDAL (`osgeo`)** jika ingin menjalankan ulang skrip preprocessing shapefile.

### 1. Instalasi Dependensi & Konfigurasi `.env`
```bash
cp .env.example .env
# Isi DATABASE_URL dengan URL PostgreSQL
npm --prefix server install
npm --prefix client install
```

### 2. Menjalankan Mode Dev
Jalankan backend dan frontend di dua terminal terpisah:
```bash
# Terminal 1
npm run dev:server

# Terminal 2
npm run dev:client
```

### 3. Build & Menjalankan Mode Prod
```bash
npm run build
npm start
```

### 4. Pengujian API & Integrasi Spasial
```bash
npm run test:api
```

---

## Sumber Data Spasial
- **Batas Administrasi Kecamatan, Jaringan Jalan, Area Pemukiman**: Indonesia Geospasial RBI 1:50.000 & penyelarasan batas OSM.
- **Pos Pemadam Kebakaran**: Dinas Pemadam Kebakaran dan Penyelamatan Kota Bandar Lampung.
- **Kejadian Kebakaran & Rekapitulasi Bulanan**: Arsip pemberitaan lokal & BPS Kota Bandar Lampung.
