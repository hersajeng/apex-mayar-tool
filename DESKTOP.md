# Apex Mayar Tools — panduan tim

Aplikasi ini menjalankan web Apex Mayar di komputer Anda. Anda hanya perlu installer dan API key Mayar sendiri; Node.js tidak diperlukan. Internet diperlukan saat mengambil data Mayar.

## Instal

**macOS 13 Ventura atau lebih baru**

1. Pilih DMG sesuai Mac Anda. Cek di menu Apple → **About This Mac**: jika tertulis **Chip Apple M1/M2/M3/M4**, gunakan `…-mac-arm64.dmg`; jika tertulis **Processor Intel**, gunakan `…-mac-x64.dmg`. Buka file tersebut.
2. Tarik **Apex Mayar Tools** ke **Applications**.
3. Buka aplikasinya dari Applications. Setelah tersalin, DMG boleh dikeluarkan/eject.

**Windows 64-bit (x64)**

1. Buka file setup `.exe` yang dibagikan tim.
2. Ikuti langkah instalasi; instalasi default hanya untuk akun pengguna Anda.
3. Buka **Apex Mayar Tools** dari Start Menu atau shortcut desktop.

### Chromebook

Aplikasi berjalan di lingkungan Linux bawaan ChromeOS. Chromebook sekolah atau kantor yang dikelola admin mungkin menonaktifkan Linux; hubungi admin IT jika menu di langkah 1 tidak ada.

ChromeOS versi baru tidak lagi memasang file `.deb` lewat klik dua kali (muncul pesan "Debian package installs are no longer supported"). Pasang lewat Terminal:

1. Buka **Settings → About ChromeOS → Developers → Linux development environment**, klik **Set up**, lalu ikuti langkahnya (sekali saja, perlu beberapa menit).
2. Buka **Terminal** dari Launcher (folder **Linux apps**), lalu jalankan `dpkg --print-architecture`. Hasilnya `amd64` atau `arm64`.
3. Unduh file yang cocok dengan hasil itu: `…-linux-amd64.deb` atau `…-linux-arm64.deb`.
4. Buka **Files**, lalu pindahkan file `.deb` dari **Downloads** ke **Linux files** (seret, atau klik kanan → Cut, lalu Paste di Linux files).
5. Di Terminal, jalankan perintah berikut. Ganti versi dan arsitektur sesuai nama file Anda:

   ```sh
   sudo apt install ./Apex-Mayar-Tools-0.3.1-linux-amd64.deb
   ```

   Ketik `Y` lalu Enter jika diminta. Pesan `Download is performed unsandboxed as root` boleh diabaikan.
6. Buka **Apex Mayar Tools** dari Launcher (folder **Linux apps**), lalu isi API key dan Start seperti biasa. Web terbuka di Chrome.

Bedanya dengan macOS dan Windows:

- Tidak ada ikon di system tray. **Menutup jendela launcher menghentikan server dan keluar dari aplikasi**, jadi biarkan jendela terbuka (boleh diminimalkan) selama web dipakai.
- Linux di Chromebook tidak punya keyring, sehingga API key disimpan dengan perlindungan dasar di akun Linux tersebut. Jangan pinjamkan akun Chromebook ini.
- **Cek update** membuka unduhan `.deb` versi baru. Pasang file itu seperti langkah 4 dan 5; pengaturan tetap tersimpan.

Build internal ini belum memiliki sertifikat penerbit terverifikasi. Jika macOS menolak membuka aplikasi, setelah mencoba membukanya pilih **System Settings → Privacy & Security → Open Anyway**, hanya setelah memastikan file berasal dari tim Anda. Jika Windows SmartScreen menampilkan peringatan, pilih **More info → Run anyway** untuk file internal yang telah Anda verifikasi. Kebijakan perangkat kantor dapat menonaktifkan pilihan ini; hubungi admin IT. Jangan menonaktifkan proteksi sistem secara global.

## Mulai menggunakan

1. Tempel API key Mayar ke kolom **API key Mayar**.
2. Gunakan port **3000**, atau isi port lain seperti **3001**.
3. Klik **Simpan pengaturan**.
4. Klik **Start server**. Browser akan membuka web lokal.

API key tersimpan terenkripsi pada akun pengguna komputer ini. Saat membuka launcher lagi, key tidak ditampilkan kembali; label **Tersimpan** menandakan key sudah ada. Klik Start untuk mulai. Jangan membagikan key atau file pengaturan kepada orang lain.

## Menu bar / system tray

Ikon **A** berada di menu bar macOS atau system tray Windows (mungkin di balik panah ikon tersembunyi). Klik ikon pada macOS atau klik kanan pada Windows untuk membuka menu:

- **Status**: keadaan server dan port aktif.
- **Buka web**: membuka browser ke server lokal.
- **Pengaturan**: menampilkan launcher.
- **Start / Stop**: menjalankan atau menghentikan server.
- **Quit**: menghentikan server dan keluar dari aplikasi.

Menutup jendela launcher tetap membiarkan aplikasi berjalan. Stop memutus permintaan data yang sedang berlangsung. Setelah Start lagi, muat ulang halaman browser. Komputer harus menyala dan aplikasi berjalan agar web lokal tersedia.

## Mengganti key atau port

Klik Stop, ubah isian, lalu Simpan dan Start. Jika hanya ingin mengganti port, biarkan kolom API key kosong untuk mempertahankan key tersimpan. Jika muncul pesan port sedang dipakai, pilih port lain. Tidak perlu menutup aplikasi lain.

Jika web menampilkan penolakan akses Mayar, periksa API key dan hak aksesnya. Status **Server berjalan** hanya menandakan server lokal siap; validasi key dilakukan Mayar ketika web mengambil data.

Jika key tersimpan tidak dapat dibuka setelah pindah akun/komputer atau perubahan Keychain, masukkan key lagi dan simpan. Setiap anggota tim memakai pengaturannya sendiri. Pengaturan tetap disimpan saat aplikasi dihapus; untuk menghapus key lokal, Quit aplikasi lalu hapus `settings.json` pada direktori aplikasi:

- macOS: `~/Library/Application Support/Apex Mayar Tools/`
- Windows: `%APPDATA%/Apex Mayar Tools/`

Launcher ini khusus fitur web. Notifikasi Telegram dan layanan otomatis versi CLI dikonfigurasi terpisah oleh pengelola proyek.

## Versi dan pembaruan

Versi terpasang tampil di kanan atas web dan launcher. Installer resmi tersedia di:
https://github.com/hersajeng/apex-mayar-tool/releases/latest

Klik **Cek update** di launcher atau **Cek pembaruan…** di menu bar.

- **macOS dan Windows:** klik **Unduh update**, tunggu hingga selesai, kemudian klik **Pasang & restart**. Aplikasi menutup, memasang versi baru, lalu terbuka kembali. Unduhan dan pemasangan hanya dimulai jika Anda mengklik tombolnya.
- **macOS, jika tombolnya berbunyi Unduh installer:** aplikasi tidak dapat mengganti dirinya sendiri. Penyebabnya biasanya aplikasi dibuka langsung dari DMG atau dari folder Downloads. Pindahkan **Apex Mayar Tools** ke **Applications**, lalu buka dari sana. Pembaruan otomatis akan aktif lagi. Anda juga dapat mengunduh DMG, menutup Apex, lalu mengganti aplikasi di Applications secara manual.

Pengaturan API key disimpan di luar aplikasi, sehingga tidak diganti oleh installer. Versi 0.1.0 belum memiliki fitur cek update: pasang versi 0.2.0 sekali lewat installer GitHub. Sesudah itu gunakan menu pembaruan. Jika belum ada GitHub Release, tombol menampilkan bahwa belum ada rilis yang tersedia.
