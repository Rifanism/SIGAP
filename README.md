# SIGAP — Sistem Informasi Geografis Jangkauan Pemadam

WebGIS interaktif untuk analisis jangkauan layanan pos pemadam kebakaran (Damkarmat), pemetaan kejadian kebakaran, serta simulasi penempatan pos baru (*what-if*) di **Kota Bandar Lampung**.

![Preview Peta SIGAP](docs/preview-map.png)

---

## Fitur Utama

- **Peta Koroplet & Batas Administrasi (20 Kecamatan)**
  - Menampilkan 20 kecamatan Kota Bandar Lampung dengan penyederhanaan topologi tanpa celah (*shared-border topology simplification*) dan rendering HTML5 Canvas.
  - Mode pewarnaan dinamis (jumlah kasus, kepadatan, atau status wilayah) beserta tooltip & popup statistik per kecamatan.
- **Analisis Jangkauan Jalan (Dijkstra Isochrone) & Buffer**
  - Menghitung estimasi waktu tempuh mobil damkar melalui graf jaringan jalan (`jalan_bandar_lampung.geojson`) berdasarkan kelas fungsi jalan.
  - Menampilkan layer **Jangkauan Jalan** (segmen jalan berwarna per rentang menit), **Radius Buffer** (lingkaran jarak lurus), serta metrik **Terlayani Jalan (%)**, **Cakupan Buffer (%)**, dan **Blind Spot (%)**.
- **Simulasi Penempatan Pos Baru (*What-If*)**
  - Pengguna publik maupun admin dapat masuk ke mode **Simulasi**, menambahkan titik pos sementara langsung di peta, atau menonaktifkan pos eksisting untuk membandingkan perubahan persentase cakupan secara *real-time*.
- **Filter Runtun Waktu & Penyebab Kebakaran**
  - Filter kejadian kebakaran berdasarkan **Tahun**, **Bulan**, dan **Penyebab** dengan pembaruan koroplet dan titik kejadian secara langsung.
- **Manajemen Data & Autentikasi Admin**
  - Sistem login admin berbasis sesi cookie `HttpOnly` (`node:crypto` scrypt).
  - Admin dapat menambah, mengubah, dan menghapus data **Pos Damkar**, **Titik Kejadian Kebakaran**, serta mengunggah pembaruan GeoJSON kecamatan.
- **Notifikasi Mengambang (*Toast*)**
  - Menggunakan `sonner` di posisi *top-center* dengan animasi halus dan *auto-dismiss* tanpa menggeser tata letak antarmuka.

![Preview Analisis Jangkauan dan Popup Kecamatan](docs/preview-analysis.png)

---

## Teknologi yang Digunakan

- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Leaflet (`react-leaflet`), `@turf/turf`, `sonner`, `lucide-react`
- **Backend**: Node.js (22+), Express.js, TypeScript, `node:sqlite` (`DatabaseSync`), `@turf/turf`
- **Preprocessing Spasial**: Python 3 + GDAL/OGR (`scripts/prepare_layers.py`)

---

## Struktur Proyek

```text
webgis/
├── client/                 # Aplikasi Frontend React + Vite + Leaflet
│   └── src/
│       ├── components/     # MapView, ControlSidebar, DataManagerModal, LoginModal, dll.
│       └── utils/          # choropleth, topologySimplify, boundary
├── server/                 # Backend Express API + Layanan Spasial
│   └── src/
│       ├── db/             # Inisialisasi skema & seeding SQLite (database.ts)
│       ├── middleware/     # Proteksi route admin (requireAdmin.ts)
│       ├── routes/         # Endpoint /api/auth, /layers, /pos-damkar, /coverage, /kejadian, /bps-rekap, /config
│       └── services/       # Graf Dijkstra (roadNetworkService.ts), validasi batas, auth
├── scripts/
│   └── prepare_layers.py   # Preprocessing shapefile -> GeoJSON bersih (WGS84)
├── data/
│   ├── processed/          # GeoJSON hasil olahan (kecamatan, kota, jalan, pemukiman, objek vital)
│   ├── seed/               # CSV data awal (pos_damkar, kejadian_kebakaran_awal, rekap_bps_bulanan)
│   └── webgis.db           # Database SQLite runtime (otomatis dibuat saat startup)
└── docs/                   # Gambar preview untuk dokumentasi
```

---

## Menjalankan Secara Lokal

### Prasyarat
- **Node.js v22+** (dibutuhkan untuk modul bawaan `node:sqlite`)
- **npm**
- *(Opsional)* **Python 3 + GDAL (`osgeo`)** jika ingin menjalankan ulang skrip preprocessing shapefile.

### 1. Instalasi Dependensi
```bash
npm --prefix server install
npm --prefix client install
```

### 2. Menjalankan Mode Pengembangan (*Development*)
Jalankan backend dan frontend di dua terminal terpisah:
```bash
# Terminal 1 — Backend API (port 4000)
npm run dev:server

# Terminal 2 — Frontend Vite (port 5173)
npm run dev:client
```

### 3. Build & Menjalankan Mode Produksi
```bash
npm run build
npm start
```
Aplikasi akan berjalan di `http://localhost:4000` (backend melayani API sekaligus bundle statis `client/dist`).

### 4. Pengujian API & Integrasi Spasial
```bash
npm run test:api
```

---

## Sumber Data Spasial
- **Batas Administrasi Kecamatan, Jaringan Jalan, Area Pemukiman, Objek Vital**: Badan Informasi Geospasial (BIG) Ina-Geoportal RBI 1:50.000 & penyelarasan batas OSM.
- **Pos Pemadam Kebakaran**: Dinas Pemadam Kebakaran dan Penyelamatan (Damkarmat) Kota Bandar Lampung.
- **Kejadian Kebakaran & Rekapitulasi Bulanan**: Arsip pemberitaan lokal & BPS Kota Bandar Lampung.
