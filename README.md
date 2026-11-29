# Apex Mayar Tools

Web lokal untuk melihat produk Mayar dan jumlah transaksi lunasnya, dengan aplikasi desktop (launcher) untuk macOS dan Windows.

- **Pengguna** cukup memasang aplikasi desktop dan mengisi API key Mayar sendiri. Tidak perlu Node.js.
- **Pengembang** dapat menjalankan server langsung dengan Node.js, tanpa build.

## Daftar isi

1. [Untuk pengguna](#untuk-pengguna)
2. [Untuk pengembang](#untuk-pengembang)
3. [Merilis versi baru](#merilis-versi-baru)
4. [Notifikasi Telegram per jam](#notifikasi-telegram-per-jam)
5. [Cara kerja data](#cara-kerja-data)
6. [Keamanan dan privasi](#keamanan-dan-privasi)
7. [Masalah umum](#masalah-umum)

---

## Untuk pengguna

Panduan lengkap untuk tim ada di [DESKTOP.md](DESKTOP.md). Ringkasannya:

### 1. Unduh installer

Buka [GitHub Releases terbaru](https://github.com/hersajeng/apex-mayar-tool/releases/latest), lalu pilih file sesuai komputer Anda:

| Komputer | File |
| --- | --- |
| Mac dengan chip Apple (M1, M2, M3, M4) | `Apex-Mayar-Tools-X.Y.Z-mac-arm64.dmg` |
| Mac dengan prosesor Intel | `Apex-Mayar-Tools-X.Y.Z-mac-x64.dmg` |
| Windows 64-bit | `Apex-Mayar-Tools-X.Y.Z-win-x64.exe` |
| Chromebook Intel/AMD, atau Linux 64-bit | `Apex-Mayar-Tools-X.Y.Z-linux-amd64.deb` |
| Chromebook ARM (MediaTek, Snapdragon) | `Apex-Mayar-Tools-X.Y.Z-linux-arm64.deb` |

Tidak yakin jenis Mac Anda? Buka menu Apple → **About This Mac**, lalu lihat baris **Chip** atau **Processor**.

### 2. Pasang

- **macOS 13 atau lebih baru:** buka DMG, tarik **Apex Mayar Tools** ke **Applications**, lalu buka dari Applications.
- **Windows:** jalankan installer, ikuti langkahnya, lalu buka dari Start Menu atau shortcut desktop.
- **Chromebook:** lihat [panduan Chromebook](DESKTOP.md#chromebook). Ringkasnya: aktifkan Linux di Settings, pindahkan file `.deb` ke **Linux files**, jalankan `sudo apt install ./nama-file.deb` di Terminal, lalu buka **Apex Mayar Tools** dari Launcher. Klik dua kali file `.deb` tidak lagi didukung di ChromeOS versi baru.

Aplikasi ini belum ditandatangani sertifikat Apple atau Microsoft, jadi saat pertama dibuka sistem akan memberi peringatan:

- **macOS** ("Apple could not verify…"): klik **Done**, buka **System Settings → Privacy & Security**, lalu klik **Open Anyway**.
- **Windows** ("Windows protected your PC"): klik **More info → Run anyway**.

Lakukan ini hanya untuk installer yang Anda unduh dari halaman Releases di atas.

### 3. Mulai memakai

1. Tempel **API key Mayar** Anda.
2. Biarkan port **3000**, atau isi port lain jika 3000 sudah dipakai.
3. Klik **Simpan pengaturan**, lalu **Start server**. Web terbuka di browser.

Menutup jendela tidak menghentikan server. Gunakan ikon **A** di menu bar (macOS) atau system tray (Windows) untuk **Buka web**, **Start**, **Restart server**, **Stop**, dan **Quit**.

Untuk mengganti API key atau port: **Stop** → ubah → **Simpan pengaturan** → **Start**. Kosongkan kolom API key jika hanya mengganti port.

### 4. Memperbarui aplikasi

Klik **Cek update** di launcher. Jika ada versi baru, klik **Unduh update**, tunggu selesai, lalu **Pasang & restart**. API key dan port tidak hilang.

Di macOS, pembaruan otomatis hanya bekerja jika aplikasi dibuka dari folder **Applications**. Di Chromebook dan Linux, **Cek update** membuka unduhan file `.deb` versi baru; pasang file itu lewat Terminal seperti saat pertama kali.

---

## Untuk pengembang

### Menjalankan server saja (tanpa launcher)

Butuh **Node.js 20+**.

1. Buat file `.env` di folder proyek dan isi `MAYAR_API_KEY=key-anda`.
2. Jalankan `npm start`.
3. Buka <http://localhost:3000>.

Restart server setelah mengubah source.

### Mengembangkan aplikasi desktop

Butuh **Node.js 22.12+**.

```sh
npm ci                         # pasang dependensi sesuai package-lock.json
npm run desktop                # jalankan launcher dari source
npm test                       # semua unit test (server, web, Telegram, desktop)
npm run test:desktop           # uji GUI launcher dengan key palsu dan profil sementara
```

### Membuat installer secara lokal

```sh
npm run dist:mac               # di macOS: DMG + ZIP arm64 dan x64, ZIP universal untuk update
npm run dist:win               # installer Windows x64 (bisa dari macOS)
npm run dist:linux             # .deb Linux/Chromebook amd64 dan arm64 (bisa dari macOS)
npm run verify:desktop         # cek isi setiap paket di dist/
npm run test:desktop:packaged  # buka aplikasi macOS hasil build, tanpa mengubah pengaturan
```

Hasil build ada di `dist/`. Perintah lain:

| Perintah | Fungsi |
| --- | --- |
| `npm run preview:web` | Preview web di port 3001, terpisah dari aplikasi terpasang |
| `npm run desktop:icons` | Buat ulang ikon aplikasi dari kode |

Uji GUI Windows tetap perlu dicoba di komputer Windows sebelum rilis besar.

---

## Merilis versi baru

Rilis dibuat otomatis oleh GitHub Actions saat tag versi di-push.

1. Naikkan versi: `npm version patch --no-git-tag-version` (atau `minor`).
2. Jalankan `npm test`, lalu commit dan push ke `main`.
3. Buat dan push tag yang sama dengan versi di `package.json`:

   ```sh
   git tag -a vX.Y.Z -m "Apex Mayar Tools vX.Y.Z"
   git push origin vX.Y.Z
   ```

4. Workflow **Desktop installers** membangun macOS, Windows, dan Linux/Chromebook, mengecek paket, lalu menerbitkan semua file ke GitHub Releases. Build macOS adalah langkah terlama; pantau progresnya di tab [Actions](https://github.com/hersajeng/apex-mayar-tool/actions).

Yang perlu diketahui:

- **Push ke `main` tidak memicu workflow.** Hanya tag `v*` (rilis) atau tombol **Run workflow** (build tanpa rilis, hasilnya di Actions artifacts).
- Jika tag tidak cocok dengan versi di `package.json`, workflow berhenti.
- Setiap rilis wajib berisi DMG, ZIP, `latest-mac.yml`, dan `latest.yml`. File inilah yang dibaca tombol **Cek update**.
- Versi 0.2.0 dan 0.2.1 hanya mengenali `-mac-universal.zip`. Pertahankan ZIP universal di rilis sampai semua pengguna sudah di 0.2.2 atau lebih baru.
- Jangan commit installer, `.env`, `.data/`, `dist/`, atau sertifikat. Jalankan `node scripts/check-secrets.cjs` sebelum push.

### Cara kerja pembaruan

- **Windows** memakai `electron-updater` dengan installer NSIS.
- **Linux dan Chromebook** memakai unduhan manual: tombol membuka file `.deb` untuk arsitektur perangkat (`amd64` atau `arm64`). Pemasangan otomatis tidak dipakai karena butuh hak admin di dalam container Linux.
- **macOS** memakai updater sendiri (`desktop/mac-installer.js`), karena updater bawaan Electron butuh Apple Developer ID. Langkahnya:
  1. Unduh ZIP untuk arsitektur Mac tersebut (arm64 atau x64; universal jika tidak ada).
  2. Cocokkan ukuran dan SHA-512 dengan `latest-mac.yml`.
  3. Ekstrak dengan `ditto`, lalu cek bundle ID, versi, dan tanda tangan (`codesign --verify`).
  4. Setelah **Pasang & restart**, aplikasi keluar, versi lama ditukar dengan yang baru (dikembalikan jika gagal), lalu aplikasi dibuka lagi.
- Jika aplikasi dibuka dari DMG atau foldernya tidak bisa ditulis, launcher menampilkan **Unduh installer** sebagai gantinya.

### Menghilangkan peringatan keamanan

Peringatan saat pertama dibuka hilang jika aplikasi ditandatangani:

- macOS: Apple Developer Program, sertifikat **Developer ID Application**, dan notarization.
- Windows: sertifikat code signing (Authenticode).

Simpan sertifikat dan kredensial sebagai GitHub Secrets, jangan di source. Lihat [code signing electron-builder](https://www.electron.build/code-signing.html).

---

## Notifikasi Telegram per jam

Fitur ini hanya untuk server yang dijalankan dengan `npm start` (bukan aplikasi desktop).

Setiap jam (zona **Asia/Jakarta**), server mengirim daftar transaksi lunas dari **semua produk** pada jam sebelumnya. Contoh: pukul 02:00 mengirim transaksi 01:00:00 sampai sebelum 02:00:00. Jam tanpa transaksi tidak mengirim pesan. Isi pesan: nama pelanggan, nomor telepon, produk, nominal, dan waktu.

### Pengaturan

1. Buat bot lewat [@BotFather](https://t.me/BotFather): kirim `/newbot`, ikuti langkahnya, simpan token bot.
2. Buka chat bot dan kirim `/start`. Untuk grup: tambahkan bot ke grup, kirim `/start@NamaBotAnda`, dan izinkan bot mengirim pesan.
3. Tambahkan ke `.env` (tetap simpan `MAYAR_API_KEY`):

   ```dotenv
   TELEGRAM_ENABLED=false
   TELEGRAM_BOT_TOKEN=token-bot-anda
   TELEGRAM_CHAT_ID=
   TELEGRAM_TIMEZONE=Asia/Jakarta
   TELEGRAM_MAX_RETRIES=3
   ```

4. Cari ID chat dengan `npm run telegram:chats`, lalu salin ke `TELEGRAM_CHAT_ID`. ID grup diawali tanda minus; jangan dihapus. Jika chat tidak muncul, kirim `/start` lagi.
5. Kirim pesan uji dengan `npm run telegram:test`. Anda akan menerima "Apex Mayar: Telegram setup works."
6. Ubah ke `TELEGRAM_ENABLED=true`, lalu jalankan `npm start`. Terminal menampilkan `Hourly Telegram alerts enabled`.

Pengiriman pertama dimulai dari jam berjalan; riwayat lama tidak dikirim. Komputer harus menyala, online, dan server berjalan agar notifikasi tepat waktu. Setelah restart atau bangun dari sleep, jam yang tertunda dikirim berurutan.

Gunakan bot khusus untuk aplikasi ini: pencarian chat memakai `getUpdates`, yang tidak bisa dipakai jika bot memiliki webhook.

### Kirim manual

Tidak perlu restart server. Perintah ini mengirim transaksi sungguhan ke chat Telegram.

```sh
npm run telegram:notify                                          # 60 menit terakhir
npm run telegram:notify -- --at "2026-10-04 15:00"               # 14:00 sampai 15:00
npm run telegram:notify -- --from "2026-10-04 14:00" --to "2026-10-04 15:00"
npm run telegram:notify -- --help
```

- Format waktu: `YYYY-MM-DD HH:mm` atau `YYYY-MM-DD HH:mm:ss`, memakai zona waktu laptop. Waktu di pesan tetap memakai `TELEGRAM_TIMEZONE`.
- Waktu mulai ikut dihitung, waktu akhir tidak.
- Tetap bisa dipakai saat `TELEGRAM_ENABLED=false`, asalkan API key, token, dan chat ID terisi.
- Tidak mengubah progres notifikasi per jam. Menjalankannya dua kali berarti mengirim dua kali.

### Jalan otomatis saat login (macOS)

| Perintah | Fungsi |
| --- | --- |
| `npm run auto:install` | Pasang dan jalankan server setiap login (LaunchAgent) |
| `npm run auto:status` | Cek status |
| `npm run auto:disable` | Hentikan dan nonaktifkan |

- Log ada di `.data/service.log` dan `.data/service-error.log`.
- Setelah mengubah kode atau `.env`, jalankan `auto:disable` lalu `auto:install`.
- Jangan jalankan `npm start` bersamaan dengan layanan ini.
- Jangan pindahkan folder proyek atau Node.js. Jika pindah, pasang ulang dari lokasi baru.
- Jika memakai aplikasi desktop, nonaktifkan dulu dengan `npm run auto:disable` agar port tidak bentrok.
- Layanan berjalan setelah login, berhenti saat sleep, dan tidak berjalan saat laptop mati.

### Jika pengiriman gagal

`TELEGRAM_MAX_RETRIES` (bawaan `3`) adalah jumlah percobaan ulang setelah percobaan pertama, dengan jeda 60 detik atau sesuai permintaan Telegram. Nilai yang diizinkan: `0` sampai `100`.

Jika semua percobaan gagal, laporan disimpan di `.data/failed-notifications/` dan notifikasi jam berikutnya tetap berjalan. Untuk mengirim ulang:

```sh
npm run telegram:retry-failed -- --list           # lihat laporan yang gagal
npm run telegram:retry-failed -- --id REPORT_ID   # kirim ulang satu laporan
```

Hanya bagian yang belum terkirim yang dikirim ulang. Jika proses pengiriman ulang terhenti paksa, pastikan prosesnya sudah berhenti, lalu hapus `.data/failed-notifications/REPORT_ID.json.lock` sebelum mencoba lagi.

<details>
<summary>Detail teknis notifikasi</summary>

- Data diambil dari semua halaman [paid transactions](https://docs.mayar.id/api-reference-v2/transaction/paidtransaction), difilter tepat per jam, dan diduplikasi berdasarkan ID pembayaran. Nominal memakai `credit` (atau `amount`). Waktu memakai `createdAt` riwayat saldo.
- Transaksi yang baru muncul di Mayar setelah jamnya selesai dipindai tidak dikirim ulang.
- `.data/telegram-hourly.json` menyimpan jam berikutnya, ID yang sudah terkirim, progres percobaan, dan potongan pesan yang tertunda. File ini dan arsip laporan gagal berisi data pelanggan, disimpan dengan izin khusus pemilik, dan tidak masuk Git.
- Jumlah percobaan dan waktu percobaan berikutnya disimpan, jadi restart tidak mengulang hitungan. Potongan pesan yang sudah terkirim tidak dikirim lagi.
- Telegram tidak menjamin pesan tidak ganda: jika koneksi putus setelah Telegram menerima pesan, pesan itu bisa terkirim dua kali saat dicoba ulang.
- Data kosong ditampilkan sebagai `Not provided`. Nama yang sangat panjang dipotong agar muat.
- Untuk mematikan: `TELEGRAM_ENABLED=false` lalu restart. Saat dinyalakan lagi, jam yang terlewat ikut dikirim. Untuk mulai dari awal atau mengganti `TELEGRAM_TIMEZONE`, hentikan server dan pindahkan `.data/telegram-hourly.json` ke tempat aman terlebih dahulu.

</details>

---

## Cara kerja data

- **Batas Mayar:** 50 permintaan per menit per API key ([dokumentasi](https://docs.mayar.id/api-reference/rate-limit)). Semua permintaan memakai satu antrean dengan jeda minimal 1,3 detik. Permintaan yang sedang ditunggu di layar (daftar produk, panel detail, pemeriksaan perubahan) didahulukan dari penghitungan di latar belakang. Saat Mayar membalas HTTP 429, antrean menunggu sesuai `Retry-After` dan mencoba ulang paling banyak dua kali. Setiap permintaan dibatasi 20 detik.
- **Daftar produk** dimuat 50 per halaman dan langsung tampil per halaman. Filter **Published** (bawaan aktif) menampilkan produk berstatus `active` atau `published`. Filter disaring di aplikasi karena parameter `status` dari Mayar tidak menyaring dengan benar.
- **Jumlah lunas** dihitung dari semua transaksi produk berstatus `paid` atau `settled`, diduplikasi berdasarkan ID pembayaran. Angka `total` dari Mayar tidak dipakai karena terbukti tidak akurat. Produk dengan banyak transaksi butuh waktu lebih lama karena semua halaman harus dibaca.
- **Ringkasan** di atas tabel: jumlah produk yang tampil, total transaksi lunas dari produk tersebut, jumlah produk yang dipin, dan waktu hitung terakhir (WIB). Semua angka mengikuti filter dan pencarian yang aktif.
- **Cari di tabel** (tekan `/` untuk langsung ke kotak cari, `Esc` untuk menghapus) menyaring tabel dan mengurutkannya berdasarkan relevansi. **Pencarian di daftar produk** bekerja sama. Urutan relevansi: kata utuh, lalu awal kata, lalu huruf berurutan seperti singkatan `trynov`. Huruf yang cocok disorot. Hasil singkatan hanya muncul jika tidak ada nama yang memuat semua kata secara utuh.
- **Urutkan** juga bisa berdasarkan **Lunas terbanyak** atau **Lunas tersedikit**.
- **Detail produk** memakai data yang sama dengan jumlah di tabel, sehingga angkanya selalu cocok. Kolomnya: tanggal, pelanggan, email, telepon, metode pembayaran, jawaban formulir checkout (satu kolom per isian, maksimal 8), nominal, status, dan ID. ID disingkat; arahkan kursor atau fokus keyboard untuk melihat lengkapnya. Jawaban yang panjang juga dipotong dengan tooltip. Tabel menampilkan 50 baris dulu; **Tampilkan berikutnya** tidak meminta data baru ke Mayar. Detail terbuka sebagai panel dari kanan, dengan tombol **Unduh CSV** untuk semua transaksi lunas produk itu (termasuk telepon dan jawaban formulir). Sel yang diawali `=`, `+`, `-`, atau `@` diberi tanda `'` di depannya agar tidak dijalankan sebagai rumus oleh Excel atau Google Sheets.
- **Tombol tanpa tulisan** (pin, detail, salin email, hapus pilihan, tutup) menampilkan tooltip saat kursor diam sebentar di atasnya, atau langsung saat difokus dengan keyboard.
- **Salin tabel** menyalin produk yang sedang tampil, misalnya `1. Produk A: 65`. Jumlah yang sedang diperbarui disalin dari nilai tersimpan terakhir.
- **Cache agar cepat:**
  - Server menyimpan daftar produk, detail, dan transaksi di memori selama 5 menit, sehingga refresh browser tidak memakai kuota Mayar lagi. Setelah 5 menit, data transaksi suatu produk tidak langsung dipindai ulang: server cukup memeriksa feed transaksi lunas (1 permintaan, berlaku untuk semua produk selama 30 detik). Jika produk itu tidak mendapat pembayaran baru, data yang tersimpan dipakai lagi. Ini berlaku untuk jumlah di tabel maupun isi modal detail, selama server belum direstart.
  - Browser menyimpan daftar produk, jumlah terakhir, dan waktu jumlah itu dihitung (hanya ID, nama, status, tanggal dibuat, jumlah, dan waktu hitung; tanpa transaksi atau data pelanggan). Saat web dibuka lagi, tabel, pencarian, urutan, dan salin langsung bisa dipakai, dengan keterangan "Memakai jumlah tersimpan, memperbarui N…" di kotak Total transaksi lunas selama angka diperbarui. Progres hitung tampil sebagai garis tipis di tepi bawah kotak ringkasan, sehingga tabel tidak bergeser saat penghitungan selesai.
- **Hanya menghitung ulang produk yang berubah:** saat web dibuka lagi, browser memanggil `/api/changes?since=…`. Server membaca feed semua transaksi lunas Mayar ([`/hl/v2/transactions`](https://docs.mayar.id/api-reference-v2/transaction/paidtransaction), terbaru dulu) sejak hitungan tersimpan paling lama, dikurangi 10 menit untuk jaga-jaga. Biasanya cukup 1 permintaan. Produk yang mendapat pembayaran baru dihitung ulang dengan cara biasa; produk lain langsung memakai jumlah tersimpan. Jika hitungan tersimpan lebih dari 7 hari, perubahannya lebih dari 10 halaman, atau pemeriksaan gagal, semua produk dihitung ulang seperti biasa.
- **URL** menyimpan filter (`published=1` atau `0`, dan `product=ID` untuk setiap produk yang dipilih), sehingga tampilan bisa dibagikan atau di-bookmark.

Referensi API: [daftar produk v1](https://docs.mayar.id/api-reference/product/productpage), [detail produk](https://docs.mayar.id/api-reference-v2/product/detail), [transaksi produk](https://docs.mayar.id/api-reference-v2/product/transactions).

---

## Keamanan dan privasi

- Server hanya bisa diakses dari komputer itu sendiri (`127.0.0.1`), memeriksa header Host, dan hanya melayani rute yang ditentukan. Tambahkan autentikasi sebelum membukanya ke komputer lain.
- API key tidak pernah dikirim ke browser, tidak masuk URL, dan tidak dicatat di log.
- Di aplikasi desktop, API key dienkripsi dengan Keychain (macOS) atau DPAPI (Windows) dan disimpan di:
  - macOS: `~/Library/Application Support/Apex Mayar Tools/settings.json`
  - Windows: `%APPDATA%/Apex Mayar Tools/settings.json`

  File ini hanya bisa dibuka di akun dan komputer yang sama. Jangan dibagikan.
- Installer hanya berisi file yang diizinkan. `.env`, `.data/`, tes, dan kode Telegram tidak ikut dikemas.
- Aplikasi memanggil server produksi `https://api.mayar.id`. Alamat `https://api.mayar.io` di dokumentasi Mayar adalah sandbox.

---

## Masalah umum

| Gejala | Yang dicoba |
| --- | --- |
| Port sedang dipakai | Pilih port lain di launcher, lalu Simpan dan Start. |
| Mayar menolak akses (401/403) | Periksa API key dan hak aksesnya. |
| Batas permintaan Mayar tercapai (429) | Tunggu sebentar; aplikasi mencoba ulang sendiri. |
| API key tersimpan tidak bisa dibuka | Terjadi setelah pindah akun atau komputer. Masukkan ulang key, lalu simpan. |
| Tombol update berbunyi **Unduh installer** (macOS) | Pindahkan aplikasi ke Applications dan buka dari sana. |
| Telegram error 401 | Periksa token bot. |
| Telegram error 400 atau 403 | Periksa chat ID, kirim `/start` ke bot di chat tujuan, dan cek izin kirim pesan. |
