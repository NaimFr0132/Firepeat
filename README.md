# FIREPEAT

**Pemantauan risiko kebakaran lahan gambut berbasis IoT dan GIS.** FIREPEAT menggabungkan pembacaan sensor, kondisi tiap zona, dan lokasi hotspot dalam satu dashboard. Saat peringatan muncul, operator bisa memeriksa riwayat sensor dan melihat rute dari pos pemantau ke lokasi kejadian.

[Galeri](#galeri) · [Jalankan secara lokal](#jalankan-secara-lokal) · [Coba simulasi](#coba-simulasi) · [Struktur proyek](#struktur-proyek)

![Ringkasan FIREPEAT dengan skor risiko Zona C Selatan, indikator kelembapan tanah, dan peta tiga zona](.github/images/ringkasan.png)

> **Status proyek** — Prototipe demonstrasi. Semua gambar di halaman ini memakai data simulasi di sekitar Gunung Lawu. Skor 0–100 dihitung dengan aturan berbobot. Angka tersebut bukan probabilitas kebakaran. Indikator cairan menunjukkan indeks kelembapan tanah relatif.

## Galeri

### Peta GIS

Pilih zona untuk memeriksa sensor di dalamnya. Gunakan filter waktu dan sumber untuk meninjau hotspot, lalu aktifkan lapisan pos pemantau, node, atau titik akses sesuai kebutuhan.

![Peta GIS FIREPEAT dengan batas zona, pos, node sensor, serta daftar hotspot dan filter](.github/images/peta.png)

### Sensor langsung

Pilih node, parameter, dan rentang waktu untuk membandingkan pembacaan dengan ambang peringatan. Bagian grafik yang kosong menandakan tidak ada data valid pada interval tersebut.

![Riwayat kelembapan tanah Node 01 dalam mode gelap dengan garis ambang bawah](.github/images/sensor.png)

## Jalankan secara lokal

Siapkan Git, Python 3.10 atau lebih baru, serta Docker Desktop atau Docker Engine dengan Compose v2. Pastikan Docker sudah berjalan.

~~~sh
git clone https://github.com/NaimFr0132/Firepeat.git
cd Firepeat
python scripts/init_env.py
docker compose up -d --build
~~~

Buka [localhost:8080](http://localhost:8080). Jika perintah Python di komputer Anda bernama `python3`, gunakan `python3 scripts/init_env.py`. Skrip ini hanya perlu dijalankan sekali dan tidak menimpa `.env` yang sudah ada.

### Akun demo

Ketiga akun memakai kata sandi yang dibuat di komputer Anda. Cari nilai `DEMO_PASSWORD` dalam `.env` di folder utama. Simpan file tersebut secara pribadi.

| Akun | Akses |
| --- | --- |
| `viewer@firepeat.local` | Melihat dashboard, peta, dan riwayat sensor |
| `operator@firepeat.local` | Menjalankan skenario, menangani peringatan, dan mengendalikan pompa |
| `admin@firepeat.local` | Mengelola konfigurasi perangkat, lokasi, dan pengguna |

## Coba simulasi

1. Masuk sebagai **Operator** dan pilih situs berlabel **Simulasi**.
2. Buka **Skenario demo**, pilih satu node, lalu jalankan **Indikasi api**.
3. Tunggu sekitar 20 detik. Buka **Alert** dan pilih **Tindakan** untuk melihat lokasi kejadian dan rute respons.
4. Kembali ke **Skenario demo** dan jalankan **Normal** pada node yang sama untuk mengembalikan pembacaan dasar.

| Kebutuhan | Perintah |
| --- | --- |
| Periksa status layanan | `docker compose ps` |
| Pantau log API dan simulator | `docker compose logs -f api simulator` |
| Hentikan layanan tanpa menghapus volume data | `docker compose down` |
| Jalankan kembali setelah perubahan kode | `docker compose up -d --build` |

## Struktur proyek

| Direktori | Isi |
| --- | --- |
| [frontend/](frontend/) | Dashboard React dan TypeScript, peta MapLibre, serta grafik ECharts |
| [backend/](backend/) | API FastAPI, pemrosesan telemetri, peringatan, dan migrasi PostgreSQL/PostGIS |
| [simulator/](simulator/) | Simulasi node dan pengiriman telemetri lewat MQTT |
| [contracts/](contracts/) | Spesifikasi OpenAPI dan skema pesan MQTT |
| [infra/](infra/) | Konfigurasi Nginx dan broker MQTT |
| [data/demo/](data/demo/) | Zona, jaringan jalan, pos, dan konfigurasi awal simulasi |

## Lisensi dan atribusi

Kode proyek menggunakan [lisensi MIT](LICENSE). Komponen React Bits mengikuti [lisensi React Bits](frontend/src/reactbits/LICENSE.txt). Data peta mencakup © kontributor [OpenStreetMap](https://www.openstreetmap.org/copyright), geoBoundaries, dan Terrain Tiles. Lihat [sumber dan batasan data](data/SOURCES.txt).
