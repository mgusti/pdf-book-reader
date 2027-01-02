# 📖 PDF Book Reader

Aplikasi web sederhana untuk membaca file PDF dengan pengalaman seperti membuka buku nyata. PDF disimpan di server, sementara metadata buku, progres baca, preferensi tampilan, dan bookmark disimpan di MySQL (mendukung koneksi ke MySQL remote).

![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8%2B-4479A1?logo=mysql&logoColor=white)
![License](https://img.shields.io/badge/License-Private-lightgrey)

## ✨ Fitur

- **Upload PDF** lewat drag & drop atau pilih file (hingga 150 MB).
- **Beberapa PDF dalam 1 buku (multi-part)**:
  - Centang **"Gabungkan banyak PDF menjadi 1 buku"** di area upload untuk membuat satu buku dari beberapa PDF sekaligus; **urutan part mengikuti urutan upload**.
  - Tambah part kapan saja dari kartu buku (tombol **＋📄**) atau dari panel **📄 Part** di pembaca; part baru selalu masuk di urutan paling akhir.
  - Seluruh halaman part dibaca **berkesinambungan** (penanda baca, slider, dan bookmark memakai nomor halaman gabungan). Urutan part bisa diubah (▲/▼) atau part dihapus dari panel Part; bookmark otomatis disesuaikan.
- **Tambah entri tanpa PDF**: bisa simpan **judul + tautan video** dulu, lalu **unggah PDF menyusul** dari kartu buku (tombol "Upload PDF" / klik sampul entri). Bisa juga langsung memilih beberapa PDF sekaligus untuk dijadikan part berurutan.
- **Progres belajar di halaman utama**: kartu ringkasan dengan *progress bar* keseluruhan serta rincian **Buku selesai**, **Halaman dibaca**, dan **Video dipelajari** (dihitung dari tautan video yang sudah diklik/ditandai), sekaligus bisa diklik untuk memfilter rak buku, ditambah tombol **kembali ke atas (`↑`)** saat scroll panjang.
- **Rak buku & pencarian cepat**:
  - Kolom pencarian judul dilengkapi tombol **Cari**, tombol bersihkan (**✕**), serta **dropdown hasil pencarian cepat** (klik langsung membuka buku atau melampirkan PDF).
  - Pintasan keyboard **`/`** atau **`Ctrl+K`** di rak buku untuk langsung fokus ke pencarian.
- **Muat bertahap (Load more) & hemat memori**: rak hanya merender **15 buku** per batch (grid 3×5) dengan tombol **Muat lebih banyak**; thumbnail sampul dimuat secara *lazy* saat mendekati viewport (`IntersectionObserver`) dan PDF.js menggunakan *byte-range request* (`disableAutoFetch`) agar tidak mengunduh seluruh file PDF sekaligus.
- **Filter & urutan rak buku**:
  - Urutkan: terakhir dibaca, **judul A–Z / Z–A** (urutan abjad Indonesia, angka alami), terbaru/terlama ditambahkan, progres tertinggi/terendah, halaman terbanyak, ukuran terbesar, penanda terbanyak.
  - Filter status: Semua, Belum dibaca, Sedang dibaca, Selesai, Ada penanda, **Video belum dipelajari**.
  - Filter **huruf awal judul** (A–Z / `#`) dan tombol **Reset filter** bila tidak ada hasil. Pencarian, filter, dan huruf bisa digabung; preferensi urutan & filter status tersimpan di browser.
- **Ubah judul buku** langsung dari rak (tombol ✏️ → modal), tanpa mengubah file PDF.
- **Tautan video pembahasan (opsional, 1 per buku)**:
  - Tambah/ubah/hapus tautan `http://` atau `https://` lewat modal di kartu buku.
  - Status **Belum dipelajari / Sudah dipelajari**: otomatis berubah saat tautan diklik (dibuka di tab baru), bisa dikoreksi manual dengan tombol toggle.
  - Filter **Video belum dipelajari** untuk mencari buku yang videonya belum ditonton. Mengganti tautan otomatis mereset status.
- **Mode baca** portrait (1 halaman) / landscape (2 halaman seperti buku): pada mode landscape, navigasi (`→`/`←`, klik, maupun slider/input halaman) otomatis melompat **2 halaman sekaligus** sesuai halaman yang terbuka dan progres baca mencatat halaman terjauh pada spread tersebut.
- **Layar ucapan selamat setelah halaman terakhir**: saat sudah di halaman terakhir lalu menekan `→` / `Spasi` / tombol berikutnya, tampil layar ucapan selamat (tidak menutupi halaman terakhir saat masih dibaca) dengan pintasan **`Enter`** untuk kembali ke halaman utama, **`Backspace`** untuk mengulang dari halaman 1, serta **`←`** / **`Esc`** untuk kembali melihat halaman terakhir.
- **Download semua buku (`⬇ Download Semua`)**: mengunduh seluruh koleksi dalam satu file ZIP (`pustaka-pdf-semua-buku.zip`) secara *streaming*; nama file mengikuti format `<Judul Buku> - <Link Video>` (jika ada tautan video, atau `- Part 1`, `- Part 2` untuk multi-part), dan untuk buku tanpa PDF dibuatkan file `.txt` berisi tautan video saja.
- **Zoom fleksibel**: fit layar, fit lebar, atau zoom manual.
- **Penanda baca otomatis**: halaman terakhir tersimpan dan dibuka kembali saat buku dipilih. Bila progres sudah **100%**, tombol berubah menjadi **↺ Ulangi Baca** (gaya outline berbeda) dan membuka buku dari halaman 1. Tersedia juga tombol **↺ 0%** pada kartu buku yang sudah/sedang dibaca untuk mereset progres baca kembali ke **0% (Belum dibaca)**.
- **Bookmark halaman** dengan label opsional.
- **5 tema warna dari keluarga berbeda**: Kertas Hangat (`paper`), Hijau Daun (`sage`), Biru Batu (`slate`), Ungu Lembut (`plum`), dan Mode Malam (`dark`). Pemilih tersedia di rak buku maupun toolbar pembaca; pilihan tersimpan di browser (diterapkan sebelum halaman dirender agar tidak berkedip). Seluruh permukaan UI mengikuti tema secara konsisten hingga bagian bawah halaman saat di-scroll, sementara **thumbnail sampul dan isi halaman buku saat dibaca tetap menampilkan warna asli PDF** (tidak terpengaruh filter tema). Permukaan diredam (tidak putih menyilaukan) dengan kontras teks memenuhi WCAG AA; tema `sepia` lama digabung ke `paper`.
- **Kontrol server dari UI**: tombol **↻ Restart** (mematikan listener, mengosongkan port, lalu menjalankan ulang `server.js` otomatis dan memuat ulang halaman) dan **⏻ Matikan** (menutup server & membebaskan port; tersedia layar "Coba sambungkan ulang" saat server dinyalakan lagi). Ditujukan untuk pemakaian lokal — jika diekspos ke internet, batasi atau hapus endpoint `/api/server/*`.
- **Mode fokus, jam digital & kursor otomatis**:
  - **Mode fokus (`Z`)**: menyembunyikan header & footer saat membaca.
  - **Jam digital**: tampil kecil dan jelas di toolbar pembaca; saat berada di Mode Fokus (`Z`) atau layar penuh (`F`), **tahan tombol `T`** untuk memunculkan jam digital mengambang sementara (otomatis hilang saat tombol `T` dilepas).
  - **Sembunyikan kursor otomatis**: kursor disembunyikan setelah 3 detik tidak bergerak saat membaca agar lebih fokus, dan muncul kembali saat mouse digerakkan.
- **Penyimpanan MySQL**: mendukung database lokal maupun remote, dengan **migrasi kolom otomatis** saat server dijalankan.
- **Penyimpanan file fleksibel**: upload ke **WebDAV NAS via HTTPS** (default), folder lokal / drive yang di-mount, atau S3-compatible storage.

## 🧱 Teknologi

- **Backend:** Node.js, Express, Multer
- **Database:** MySQL (`mysql2`)
- **PDF Rendering:** `pdfjs-dist`
- **Frontend:** HTML, CSS, Vanilla JavaScript

## 📁 Struktur Proyek

```text
.
├── public/            # Frontend (UI pembaca)
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── uploads/           # File PDF lokal (default, diabaikan git)
├── db.js              # Koneksi MySQL + inisialisasi schema
├── env.js             # Loader file .env sederhana (tanpa dependency tambahan)
├── storage.js         # Abstraksi storage (webdav / local / s3)
├── zip-stream.js      # Streaming ZIP writer untuk download semua buku
├── server.js          # Server Express + REST API
├── schema.sql         # Skema database (opsional, bisa dijalankan manual)
├── .env.example       # Contoh konfigurasi environment
└── package.json
```

## 🚀 Cara Menjalankan (Lokal)

### 1. Prasyarat

- [Node.js](https://nodejs.org/) **22+** (disarankan, sesuai `engines` di `package.json`)
- MySQL 8+ (lokal atau remote)

### 2. Install dependency

```bash
npm install
```

### 3. Siapkan konfigurasi environment

Salin file contoh environment lalu sesuaikan nilainya:

```bash
# Windows (PowerShell)
Copy-Item .env.example .env

# macOS / Linux
cp .env.example .env
```

Lalu edit `.env` (contoh default: WebDAV ke NAS Synology):

```env
PORT=3000

# Debug (khusus pengembangan lokal). false = sembunyikan /debug
APP_DEBUG=true

# Storage: webdav | local | s3
STORAGE_DRIVER=webdav
WEBDAV_URL=https://nas.domain-anda.com:5006/web/pdf-uploads
WEBDAV_USERNAME=isi_username_webdav
WEBDAV_PASSWORD=isi_password_webdav

DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=isi_password_mysql
DB_NAME=pdf_book_reader

# Aktifkan jika server MySQL remote mewajibkan SSL
DB_SSL=false
# DB_SSL_REJECT_UNAUTHORIZED=true
# DB_SSL_CA_PATH=/path/to/ca.pem

# Opsional: tuning koneksi MySQL remote
# DB_CONNECT_TIMEOUT=30000      # naikkan jika handshake MySQL remote lambat (ETIMEDOUT)
# DB_KEEPALIVE_MS=60000         # ping berkala agar koneksi idle tidak diputus server/firewall (0 = nonaktif)
```

### 4. Siapkan database

Aplikasi akan **membuat tabel otomatis** saat dijalankan (`books`, `book_parts`, dan `bookmarks`) jika database sudah ada dan user punya izin. Untuk database yang sudah ada, `ensureSchema()` di `db.js` **menambahkan kolom baru otomatis** (`video_url`, `video_studied_at`), melonggarkan `filename`/`original_name`, membuat tabel `book_parts`, serta **memindahkan PDF lama ke `book_parts`** tanpa perlu migrate manual.

Minimal, buat databasenya dulu:

```sql
CREATE DATABASE pdf_book_reader
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
```

Atau jalankan file `schema.sql` secara manual:

```bash
mysql -u root -p < schema.sql
```

### 5. Pindahkan PDF lama dari folder lokal ke NAS (jika sudah ada data)

Karena sekarang storage aktif `webdav`, file PDF yang **sebelumnya tersimpan di `./uploads`** tidak otomatis pindah. Migrasikan dulu dengan nama file yang sama (database tidak perlu diubah):

```bash
npm run migrate:webdav
```

Skrip ini membaca daftar file dari tabel `books` + `book_parts` + folder `./uploads`, lalu meng-upload setiap PDF ke `WEBDAV_URL` (melewati yang sudah ada). Tambahkan `-- --force` untuk menimpa yang sudah ada.

> File di `./uploads` sengaja **tidak dihapus** sebagai backup. Hapus manual setelah memastikan semua buku bisa dibuka dari aplikasi.

### 6. Jalankan aplikasi

```bash
npm start
```

Buka: [http://localhost:3000](http://localhost:3000) (default HTTP)

#### Mode HTTPS langsung di Node.js (opsional, cocok untuk port forwarding 443)

Jika port 443 di router/NAS sudah di-forward ke mesin yang menjalankan app ini, Anda bisa aktifkan HTTPS langsung dari Node.js:

```env
HOST=0.0.0.0
HTTPS_ENABLED=true
HTTPS_PORT=443
SSL_KEY_PATH=C:\certs\privkey.pem
SSL_CERT_PATH=C:\certs\fullchain.pem
# SSL_CA_PATH=C:\certs\chain.pem
```

Lalu jalankan lagi `npm start` dan akses `https://domain-anda/`.

> Catatan Windows: bind port 443 bisa membutuhkan permission/firewall rule (jalankan terminal sebagai Administrator jika perlu, dan izinkan Node.js di Windows Firewall).

## 🌐 Koneksi ke MySQL Remote

Untuk memakai MySQL remote (mis. VPS / managed MySQL), cukup ubah nilai di `.env`:

```env
DB_HOST=your-mysql-host.example.com
DB_PORT=3306
DB_USER=your_user
DB_PASSWORD=your_password
DB_NAME=pdf_book_reader
```

### Catatan penting untuk remote MySQL

- Pastikan host/IP aplikasi Anda diizinkan pada firewall/security group MySQL (port `3306`).
- Pastikan user MySQL punya hak akses ke host asal koneksi (mis. `'user'@'%'` atau IP spesifik).
- Jika provider mewajibkan SSL, set `DB_SSL=true`.
- Jika butuh CA certificate, isi `DB_SSL_CA_PATH`.
- Untuk koneksi remote, disarankan gunakan user khusus (bukan `root`) dengan hak akses seperlunya.

## 🗄️ Menyimpan File Upload ke NAS Synology (Remote Storage)

Aplikasi ini mendukung 3 mode storage (`STORAGE_DRIVER`):

- `webdav` = konek langsung ke **WebDAV Server NAS via HTTPS** (**Opsi 1, aktif**)
- `local` = simpan ke folder filesystem / drive NAS yang di-mount (**Opsi 2, dinonaktifkan / dikomentari**)
- `s3` = simpan ke object storage S3-compatible (MinIO / R2 / B2)

### Opsi 1 (aktif): WebDAV Server di Synology DS418j (tanpa Docker, tanpa drive Z:)

DS418j tidak mendukung Container Manager/Docker, jadi **WebDAV Server bawaan Synology** adalah pilihan paling sederhana.

1. **Di DSM NAS**
   - Buka **Package Center** → install **WebDAV Server**.
   - Buka **Control Panel > File Services > WebDAV** → aktifkan **HTTPS** (default port `5006`).
   - Pastikan user WebDAV punya akses **Read/Write** ke folder upload (mis. `web/pdf-uploads`).

2. **Di `.env` aplikasi lokal**
   ```env
   STORAGE_DRIVER=webdav
   WEBDAV_URL=https://nas.domain-anda.com:5006/web/pdf-uploads
   WEBDAV_USERNAME=isi_username_webdav
   WEBDAV_PASSWORD=isi_password_webdav
   # Jika sertifikat self-signed / CA privat:
   # WEBDAV_REJECT_UNAUTHORIZED=false
   ```

3. Jika sudah ada PDF lama di folder `./uploads`, jalankan `npm run migrate:webdav` dulu (lihat langkah 5 di atas).
4. Jalankan `npm start`. File PDF baru akan di-upload langsung ke folder NAS via HTTPS, tanpa perlu map drive `Z:`.

### Opsi 2 (dinonaktifkan / dikomentari): Mode `local` lewat drive `Z:`

> Di `.env.example`, konfigurasi ini **sengaja dikomentari**. Aktifkan hanya jika Anda lebih memilih memakai drive yang di-mount.

1. Di Windows, map drive `Z:` ke WebDAV NAS (`https://nas.domain-anda.com:5006/web/pdf-uploads`).
2. Di `.env`, ubah/aktifkan:
   ```env
   STORAGE_DRIVER=local
   # UPLOAD_DIR=Z:\web\pdf-uploads
   ```
   (Hapus tanda `#` pada `UPLOAD_DIR` jika ingin memakai drive `Z:`.)
3. Jalankan Node.js dengan **user Windows yang sama** yang memetakan drive `Z:`.
4. Pastikan drive `Z:` selalu terhubung saat aplikasi berjalan (bisa perlu di-map ulang setelah restart/login).

### Opsi 3 (alternatif lanjutan): S3-compatible storage

Jika suatu saat butuh object storage (MinIO di mesin lain, Cloudflare R2, Backblaze B2), set `STORAGE_DRIVER=s3` dan isi `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (lihat `.env.example`).

### Catatan penting keamanan

- Jangan expose SMB (port 445/139) ke IP publik.
- WebDAV juga sebaiknya **HTTPS + akun khusus dengan izin folder minimal + password kuat**.
- Aplikasi ini men-*proxy* file PDF lewat endpoint `/uploads/:filename`, jadi browser tidak perlu akses langsung ke kredensial WebDAV.

## 🔌 API Ringkas

| Method | Endpoint | Deskripsi |
|---|---|---|
| `GET` | `/api/books` | List buku + jumlah bookmark & part |
| `GET` | `/api/books/download-all` | Unduh semua buku sebagai arsip ZIP (PDF + `.txt` tautan video untuk buku tanpa PDF) |
| `GET` | `/api/books/:id` | Detail buku + daftar part berurutan + bookmark |
| `POST` | `/api/books` | Buat entri buku tanpa PDF (judul + `video_url` opsional) |
| `POST` | `/api/books/upload` | Upload buku baru dengan PDF pertama (`multipart/form-data`, field: `pdf`, `total_pages` opsional) |
| `POST` | `/api/books/:id/parts` | Tambah PDF sebagai part berikutnya (urutan upload); alias: `POST /api/books/:id/file` |
| `PUT` | `/api/books/:id/parts/order` | Ubah urutan part (`{ part_ids: [...] }`), bookmark ikut dipetakan ulang |
| `DELETE` | `/api/books/:id/parts/:partId` | Hapus satu part + file PDF-nya |
| `PATCH` | `/api/books/:id/progress` | Simpan progres baca & preferensi tampilan |
| `POST` | `/api/books/:id/reset-progress` | Reset progres baca buku kembali ke 0% (`last_page = 1`, `last_read_at = NULL`) |
| `PATCH` | `/api/books/:id/title` | Ubah judul buku |
| `PATCH` | `/api/books/:id/video` | Simpan/hapus tautan video opsional (`video_url`) |
| `PATCH` | `/api/books/:id/video/studied` | Tandai tautan video sudah/belum dipelajari (`studied`) |
| `DELETE` | `/api/books/:id` | Hapus buku + seluruh file part |
| `GET` | `/api/health` | Cek status server |
| `POST` | `/api/server/restart` | Tutup port lalu jalankan ulang proses server |
| `POST` | `/api/server/shutdown` | Matikan server dan kosongkan port |
| `GET` | `/api/books/:id/bookmarks` | List bookmark buku |
| `POST` | `/api/books/:id/bookmarks` | Tambah/update bookmark halaman |
| `DELETE` | `/api/books/:id/bookmarks/:bookmarkId` | Hapus bookmark |

## 🗃️ Skema Data (Ringkas)

- `books`: ringkasan buku (judul, progres baca global `last_page`/`total_pages`, mode tampilan, zoom, waktu terakhir dibaca, `filename` = part pertama, ukuran & halaman gabungan, serta tautan video opsional `video_url` + `video_studied_at`). Kolom `filename`/`original_name` boleh kosong untuk entri "judul/video dulu, PDF menyusul".
- `book_parts`: daftar file PDF per buku dengan `sort_order` sesuai urutan upload (sumber kebenaran part).
- `bookmarks`: penanda halaman per buku memakai **nomor halaman gabungan** (unik per `book_id + page_number`).

Detail skema ada di [`schema.sql`](./schema.sql).

## ⌨️ Keyboard Shortcut & Kontrol Pembaca

Shortcut berikut aktif saat **halaman pembaca terbuka** (tidak aktif ketika kursor sedang di kolom input/textarea, misalnya pencarian, isi label bookmark, atau modal).

| Tombol / Aksi | Fungsi |
|---|---|
| `→` / `Spasi` | Halaman/lembar berikutnya |
| `←` | Halaman/lembar sebelumnya |
| `+` / `=` | Perbesar zoom |
| `-` | Perkecil zoom |
| `B` | Tambah / lepas penanda (bookmark) halaman saat ini |
| `P` | Ganti ke mode baca **Portrait** (1 halaman) |
| `L` | Ganti ke mode baca **Landscape** (2 halaman) |
| `Z` | Buka/tutup mode fokus (sembunyikan header & footer) |
| `T` (tahan) | Tampilkan jam digital sementara saat mode fokus (`Z`) atau layar penuh (`F`); hilang saat dilepas |
| `F` | Buka/tutup layar penuh (fullscreen) |
| `Enter` | Kembali ke halaman utama (saat layar ucapan selamat setelah halaman terakhir tampil) |
| `Backspace` | Ulangi membaca dari halaman 1 (saat layar ucapan selamat setelah halaman terakhir tampil) |
| `Esc` | Tutup layar ucapan selamat → panel penanda / part → keluar dari mode fokus → kembali ke rak buku (berurutan) |

Kontrol tambahan di pembaca:
- Klik panah kiri/kanan atau sisi halaman (mode landscape) untuk pindah halaman.
- `Ctrl` + scroll mouse untuk zoom.
- Saat diperbesar (zoom custom), klik-tahan lalu seret untuk menggeser halaman (pan).
- Input **Hal.** / slider di footer untuk lompat ke halaman tertentu.

> Catatan: tombol `Z` juga terpakai untuk "redo" di beberapa editor saat mengetik, tapi di aplikasi ini shortcut pembaca sengaja dinonaktifkan ketika fokus berada di kolom input. Saat modal (ubah judul / tautan video) terbuka, `Esc` menutup modal.
## ⚠️ Catatan

- Folder upload lokal (`UPLOAD_DIR`, default `uploads/`) **tidak disertakan ke git** (lihat `.gitignore`).
- Jangan commit file `.env` karena berisi kredensial database & WebDAV.
- Aplikasi ini belum memakai autentikasi user (cocok untuk pemakaian lokal/internal).
- Mode default sekarang `webdav` (langsung ke NAS via HTTPS). Mode `local` lewat drive `Z:` tersedia sebagai opsi yang dikomentari di `.env.example`.
- **Debug mode (pengembangan lokal):** set `APP_DEBUG=true` di `.env` untuk menampilkan bar debug di navbar halaman utama (status port, MySQL, storage, error terakhir). Set `APP_DEBUG=false` untuk menyembunyikannya.

## 🧪 Troubleshooting

- **`Gagal menginisialisasi database / server: connect ETIMEDOUT`**
  - Biasanya port MySQL (`3306`) sudah terbuka, tapi **handshake MySQL lambat** (mis. DNS reverse lookup di server MySQL / latency jaringan) sehingga koneksi keburu timeout.
  - Naikkan timeout koneksi di `.env`: `DB_CONNECT_TIMEOUT=30000` (atau `60000` jika masih lambat).
  - Jika Anda mengelola server MySQL sendiri, pertimbangkan `skip_name_resolve=ON` di konfigurasi MySQL untuk menghilangkan delay handshake.
- **Koneksi MySQL putus setelah lama idle (aplikasi dibiarkan menyala)**
  - Aplikasi sekarang mengaktifkan TCP keepalive dan **ping berkala** (`SELECT 1`, default tiap `DB_KEEPALIVE_MS=60000`) agar koneksi tidak diputus oleh `wait_timeout` MySQL / NAT / firewall.
  - Saat startup, server menampilkan `wait_timeout`/`interactive_timeout` MySQL dan memberi warning jika `DB_KEEPALIVE_MS` terlalu besar.
  - Jika masih putus, set `DB_KEEPALIVE_MS` lebih kecil dari `wait_timeout` server (contoh: `DB_KEEPALIVE_MS=30000`).
- **`Gagal menginisialisasi database MySQL` (umum)**
  - Cek `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` di `.env`.
  - Pastikan database sudah dibuat dan user punya izin `CREATE TABLE` (untuk inisialisasi otomatis).
  - Untuk MySQL remote, cek firewall/whitelist IP dan pengaturan SSL.
- **Upload gagal**
  - Pastikan file berformat `.pdf` dan ukurannya <= 150 MB.
- **Port bentrok**
  - Ubah `PORT` di `.env`, misalnya `PORT=3001`.
- **`doc type is not valid json` / 404 HTML saat memakai fitur baru**
  - Proses server masih menjalankan kode lama. Hentikan lalu jalankan ulang `npm start` agar route baru dan migrasi kolom (`ensureSchema()`) berjalan, lalu **hard refresh browser** (`Ctrl+F5`) supaya `app.js`/`styles.css` terbaru termuat.
