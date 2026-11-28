# Apex Mayar tools

A local product browser with a desktop launcher for macOS and Windows. The browser/server implementation uses Node.js built-ins, HTML, CSS, and a small browser script. Running the server directly still needs no packages or build step.

## Aplikasi desktop — untuk tim

Unduh installer terbaru dari [GitHub Releases](https://github.com/hersajeng/apex-mayar-tool/releases/latest) (atau dari folder `dist/` setelah build lokal):

| Sistem | File | Cara instal |
| --- | --- | --- |
| macOS 13+ Apple Silicon (M1 dan lebih baru) | `Apex-Mayar-Tools-X.Y.Z-mac-arm64.dmg` | Buka DMG, tarik **Apex Mayar Tools** ke **Applications**, lalu buka dari Applications. |
| macOS 13+ Intel | `Apex-Mayar-Tools-X.Y.Z-mac-x64.dmg` | Buka DMG, tarik **Apex Mayar Tools** ke **Applications**, lalu buka dari Applications. |
| Windows 64-bit (x64) | `Apex-Mayar-Tools-X.Y.Z-win-x64.exe` | Jalankan installer, pilih lokasi instalasi, lalu buka dari Start Menu atau shortcut desktop. |

Tim tidak perlu memasang Node.js, mengunduh source code, atau membuat `.env`. Bagikan file installer yang sesuai dan [panduan tim](DESKTOP.md). Internet tetap diperlukan untuk mengambil data Mayar.

1. Buka **Apex Mayar Tools**.
2. Masukkan API key Mayar milik pengguna dan port lokal (default **3000**).
3. Klik **Simpan pengaturan**, lalu **Start server**. Web terbuka di browser default.
4. Menutup jendela menyembunyikan launcher; server tetap berjalan. Ikon **A** di menu bar macOS / system tray Windows menyediakan status, **Buka web**, **Pengaturan**, **Start**, **Restart server**, **Stop**, dan **Quit**.
Klik **Restart** di launcher atau **Restart server** di menu bar untuk menghentikan lalu menjalankan kembali server dengan pengaturan tersimpan. Refresh tab web sesudahnya. Jika sebelumnya menggunakan server otomatis macOS, nonaktifkan sekali dengan `npm run auto:disable` agar server dikendalikan hanya dari launcher.

5. Untuk mengganti key atau port, klik **Stop**, ubah pengaturan, simpan, lalu **Start** lagi. Kosongkan kolom key untuk mempertahankan key yang sudah tersimpan.

Setiap pembukaan aplikasi dimulai dalam keadaan berhenti; klik Start untuk menjalankan server. Quit menghentikan server dan keluar. Membuka aplikasi dua kali menampilkan launcher yang sudah berjalan. Jika port bentrok, launcher menjelaskan masalahnya; pilih port lain tanpa menghentikan aplikasi lain. Server hanya mendengarkan `127.0.0.1`.

API key dienkripsi menggunakan Electron `safeStorage` (Keychain di macOS / DPAPI di Windows) dan tidak dikirim kembali ke tampilan launcher. Pengaturan berada di direktori userData aplikasi: umumnya `~/Library/Application Support/Apex Mayar Tools/settings.json` di macOS dan `%APPDATA%/Apex Mayar Tools/settings.json` di Windows. File ini terikat pada akun/komputer; jangan membagikannya. API key tidak masuk URL atau log. Installer memakai allowlist file, sehingga `.env`, `.data`, tes, dan source Telegram tidak ikut dikemas. Desktop tidak membaca `.env` atau menjalankan notifikasi Telegram; alur CLI/LaunchAgent lama tetap tersedia secara terpisah.

Build lokal menggunakan tanda tangan ad-hoc macOS dan tanpa sertifikat penerbit Windows. **Ini bukan Developer ID/notarization atau Authenticode.** Sistem operasi dapat memblokir pembukaan pertama. Lihat [panduan instalasi](DESKTOP.md) untuk langkah membuka installer internal yang sudah diverifikasi. Untuk distribusi tanpa langkah persetujuan OS, gunakan sertifikat penerbit yang sesuai dan notarization macOS.

## Build dan uji desktop — untuk pengembang

Gunakan **Node.js 22.12+** untuk toolchain desktop, lalu:

```sh
npm ci
npm run desktop        # jalankan launcher selama development
npm test               # pengujian server, Telegram, settings, lifecycle desktop
npm run test:desktop   # uji GUI Electron; butuh desktop session, memakai key dummy/profil sementara
npm run dist:mac       # jalankan di macOS; DMG + ZIP per arsitektur (arm64, x64) dan ZIP universal untuk update
npm run dist:win       # installer NSIS Windows x64; bisa cross-build dari macOS
npm run verify:desktop # pastikan kedua paket memuat persis file runtime yang diizinkan
npm run test:desktop:packaged # boot aplikasi macOS hasil packaging; tidak mengubah pengaturan
```

File `package-lock.json` mengunci dependensi. Ikon sudah disertakan; `npm run desktop:icons` meregenerasi ikon dari kode. `npm run test:desktop` memeriksa simpan key terenkripsi, muat ulang pengaturan, bentrok port, Start/Stop, alamat browser, menu tray, tutup-ke-tray, single instance, dan Quit tanpa menghubungi Mayar. Preview tersimpan sebagai `dist/launcher-preview.png`. Uji GUI Windows tetap perlu dijalankan di Windows sebelum rilis luas.

Workflow `.github/workflows/desktop.yml` membangun installer di runner macOS dan Windows. Jika dijalankan manual, hasilnya hanya disimpan sebagai Actions artifacts. Jika dipicu tag `vX.Y.Z`, hasilnya diterbitkan ke GitHub Releases (lihat bagian GitHub Releases di bawah).

Untuk build bertanda tangan, konfigurasi sertifikat melalui mekanisme electron-builder dan override `mac.identity` (yang default-nya `-` untuk build internal). Aktifkan notarization dengan kredensial Apple melalui environment/CI secrets, dan sertifikat Authenticode untuk Windows. Jangan menyimpan kredensial signing dalam source atau installer. Referensi: [code signing electron-builder](https://www.electron.build/code-signing.html), [penyimpanan key Electron](https://www.electronjs.org/docs/latest/api/safe-storage).

## Run

1. Use Node.js 20 or newer.
2. Put `MAYAR_API_KEY=your-key` in `.env` in this directory.
3. Run `npm start` and open <http://localhost:3000>.

Restart the server after changing source files. Run `npm test` for the integration tests.

## How it loads data

The HTML loads immediately. The browser requests the v1 product list, 50 products per page, and shows each page as it arrives. It automatically continues through the catalog, with a clear incomplete state and retry button if a page fails. “Hanya produk published” is enabled by default; it includes Mayar products with status `active` (and `published` if returned). The product picker supports multiple choices and searches the loaded catalog. Click outside the dropdown or press Escape to close it; clicks inside keep it open for more selections. An empty choice means all products. The URL keeps the filters as `published=1` or `published=0` and one `product=ID` parameter per selected product. There is no date filter or monetary total in the product table.

“Salin tabel” copies the products currently visible after both filters, in table order, as numbered text such as `1. Produk A: 2`. A count still being refreshed is copied from the last saved value; a count with no saved value is copied with its visible status instead of a false zero. The copy confirmation reports how many counts are still refreshing.

The server reduces each catalog product to ID, name, and status. No individual customer or transaction records from the catalog are forwarded to the browser. Mayar's documented v1 and v2 product list parameters do not include `status`. A live check on production v1 showed `status=active` returned exactly the same IDs and mixed statuses as an unfiltered request; a v2 request with the same parameter also returned closed and deleted products. The app therefore filters the catalog locally.

**Paid counts:** only transactions with status `paid` or `settled` are included. Neither the product arrays nor Mayar's reported `total` supplies the count: a live response reported `total: 0` while returning 23 settled records, and another returned six paid plus three settled records. For each visible product, `/api/products/{id}/count` reads all pages of `/hl/v2/products/{id}/transactions`, 50 rows at a time, with no single-status filter. The server filters the actual rows, deduplicates by payment ID (falling back to row ID), and caches the sanitized dataset for five minutes. Repeated paid/settled records for the same payment count once. A failed or incomplete scan is not cached or shown as a final count.

Opening a modal requests product metadata and the same complete cached transaction dataset used for the count. The modal's total, table count, and copied count agree. The modal initially renders 50 rows and labels them as “50 dari N”; “Tampilkan berikutnya” renders more of that dataset without another API request. A refreshed dataset updates both totals together, and delayed count responses cannot overwrite modal results. Count and modal requests share an in-flight scan; cancelling one does not cancel another active consumer. Closing a modal cancels work no longer needed by any consumer. Catalog loading pauses between pages and count loading pauses between products while the modal is open.

All Mayar requests, including retries and hourly notifications, use one shared server queue with at least 1.3 seconds between starts. On HTTP 429, the queue waits for `Retry-After` and retries at most twice. Each upstream request times out after 20 seconds. Initial counts for large products take longer because every transaction page must be checked; cached details reuse those results. The server keeps catalog pages, product details and transaction datasets in memory for five minutes, so a browser reload does not spend the Mayar allowance again. The browser saves the last catalog and counts (IDs, names, status, creation dates and counts only, no transactions or customer data) in `localStorage`. On the next visit the table, search, sorting and copy work at once from that snapshot, with “Menampilkan jumlah tersimpan” shown while each count is refreshed. Products missing from the fresh catalog are removed. Notification delivery progress is saved locally as described below.

## Hourly Telegram notifications

The app checks successful (`paid` / `settled`) transactions across **all products** every clock hour in **Asia/Jakarta (WIB)**, independently of the browser's filters. At 02:00 it checks 01:00:00 up to, but excluding, 02:00:00. A transaction exactly at 02:00 belongs to the next window. Empty hours produce no message. Each report includes customer name, phone number, product, amount in IDR, and transaction time. Large reports are split into multiple messages.

### Set up Telegram

1. Open the official [@BotFather](https://t.me/BotFather) in Telegram, send `/newbot`, and follow the prompts. Copy the bot token privately into `.env`.
2. Open your new bot's chat and press **Start** or send `/start`. For a group, add the bot to that group and send `/start@YourBotUsername` there. Give the bot permission to send messages.
3. Add these lines to your existing `.env`, keeping your existing `MAYAR_API_KEY`:

   ```dotenv
   TELEGRAM_ENABLED=false
   TELEGRAM_BOT_TOKEN=your-bot-token
   TELEGRAM_CHAT_ID=
   TELEGRAM_TIMEZONE=Asia/Jakarta
   TELEGRAM_MAX_RETRIES=3
   ```

4. From this project directory, run:

   ```sh
   npm run telegram:chats
   ```

   It lists recent chats with their IDs and names. Copy the intended chat's ID into `TELEGRAM_CHAT_ID` in `.env`; preserve any leading minus sign for a group. If no chat appears, send another `/start` and rerun the command. Use a dedicated bot: chat discovery uses Telegram's `getUpdates`, which cannot run while the bot has an outgoing webhook configured.

5. Send a setup test:

   ```sh
   npm run telegram:test
   ```

   You should receive “Apex Mayar: Telegram setup works.” This sends a test message only; it does not change hourly progress.

6. Change `TELEGRAM_ENABLED=true` and start or restart the app:

   ```sh
   npm start
   ```

   The terminal should say `Hourly Telegram alerts enabled (Asia/Jakarta).` On first activation, tracking starts with the current hour. For example, starting at 12:35 WIB produces the first check at 13:00 for 12:00–13:00. It does not send older history on first activation.

**Keep the Node process running and the computer awake and online for on-time alerts.** The browser may be closed. A restart or wake from sleep catches up saved, unfinished hourly windows in order. Use automatic startup below to avoid starting the app manually after logging in.

### Manual transaction previews

To preview real transaction notifications manually, use the commands below; no service restart is needed.

```sh
# Last 60 minutes, ending now (for example, 14:35–15:35)
npm run telegram:notify

# One hour ending at a specific laptop-local date/time (14:00–15:00)
npm run telegram:notify -- --at "2026-10-04 15:00"

# Custom range, using the laptop's local timezone
npm run telegram:notify -- --from "2026-10-04 14:00" --to "2026-10-04 15:00"

npm run telegram:notify -- --help
```

Dates accept `YYYY-MM-DD HH:mm` or `YYYY-MM-DD HH:mm:ss` (a `T` separator also works). The CLI prints the selected window and laptop timezone before fetching. Input times use the laptop timezone (currently Asia/Tokyo); message times still use `TELEGRAM_TIMEZONE` (Asia/Jakarta/WIB), with the same layout as automatic hourly reports. For example, laptop 14:00–15:00 in Tokyo corresponds to 12:00–13:00 WIB in the message. The start is inclusive and the end is exclusive. Invalid dates and reversed ranges are rejected.

The command sends real successful transactions to the configured Telegram chat. If the range is empty, it prints a notice and sends nothing. It also works when `TELEGRAM_ENABLED=false` as long as all three API/chat settings are present. It does not read or update hourly delivery progress, so you can preview payments already sent by the scheduler; running it twice sends them twice. It can run alongside the service, but uses its own Mayar request queue. Failed scans and sends retry up to `TELEGRAM_MAX_RETRIES` times, resuming at the unsent chunk. If retries run out, it reports the number of confirmed chunks and exits with an error. Rerunning the entire preview command after a partial delivery can repeat messages.

### Automatic startup on macOS

Run `npm run auto:install` once from the project directory. This installs a per-user LaunchAgent (`~/Library/LaunchAgents/id.apex.mayar-tools.plist`) which starts the app immediately and every time you log in, and restarts it if it exits. The installer can stop an existing `node server.js` instance only after verifying that it belongs to this project. Do not also run `npm start` while the service is active.

- Check it with `npm run auto:status`, and open <http://localhost:3000> as usual. No Terminal window needs to remain open.
- Logs are in `.data/service.log` and `.data/service-error.log`.
- Disable and stop it with `npm run auto:disable`. Re-enable it with `npm run auto:install`.
- To restart after editing code or `.env`, run `npm run auto:disable` followed by `npm run auto:install`.
- Keep this project folder and the installed Node executable in place. If either moves, disable the service and install it again from the new location.

The service starts **after you log in**, not before login. Sleep suspends execution; after wake the existing process resumes and catches up within roughly a minute once the network is available. Nothing runs while the laptop is shut down, and Telegram alerts cannot be sent during sleep. Use an always-on machine if alerts must arrive every hour even while this laptop is off.

This uses Apple's [LaunchAgent and KeepAlive mechanism](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html).

Telegram setup references: [creating a bot](https://core.telegram.org/bots/tutorial), [getUpdates](https://core.telegram.org/bots/api#getupdates), [sendMessage](https://core.telegram.org/bots/api#sendmessage).

### Delivery and recovery

Set `TELEGRAM_MAX_RETRIES=3` in `.env` to allow **three retries after the first attempt (four total attempts)** per hourly report or manual command. This is also the default when omitted. Use an integer from `0` (no automatic retries) to `100`. Restart the service after changing it. Retries wait **60 seconds**, or longer when Telegram returns `retry_after`. Both transaction-fetch failures and Telegram-send failures use this budget; Mayar's existing HTTP 429 retries inside each request remain separate.

The hourly retry count and next-attempt time are saved, so restarting or waking the app cannot reset the budget or bypass the wait. Confirmed message chunks are not sent again by subsequent attempts. Once all attempts fail, the report is saved privately in `.data/failed-notifications/`, the failure is logged, and future hourly reports continue. A storage failure pauses progress until the report can be saved, rather than discarding it.

List failed hourly reports, then resend one by the report ID shown:

```sh
npm run telegram:retry-failed -- --list
npm run telegram:retry-failed -- --id REPORT_ID
```

Recovery resumes only the unconfirmed chunks of that saved report. If the original scan failed, it fetches that hour again. Recovery has its own fresh retry budget, saves each confirmed chunk, and marks the report recovered on success; running recovery again for a completed report sends nothing. Recovered files remain for reference but disappear from the pending list. The active hourly state is untouched. A `.lock` file prevents concurrent recovery of the same report; if a recovery process is forcibly interrupted, confirm that process has stopped before removing only its `.data/failed-notifications/REPORT_ID.json.lock` file and retrying.

- The job reads every page of Mayar's [paid transactions endpoint](https://docs.mayar.id/api-reference-v2/transaction/paidtransaction), filters locally to the exact hour, and deduplicates by underlying payment ID. The amount is Mayar's `credit` (or its `amount` alias). Time is the balance-history record's `createdAt`, not the checkout creation time. Mayar records may appear after settlement; records that become visible only after their hourly window was successfully scanned are not revisited.
- `.data/telegram-hourly.json` stores the next window, previously sent payment IDs, retry progress, and any pending message chunks. It and the failed-report archives are excluded from Git, written atomically with owner-only file permissions, and never served by the web app. Pending chunks and archives contain customer information. Keep `.data` when restarting or moving the app; do not run multiple app instances against it. Sent IDs are retained to prevent the same payment being announced again after a status transition.
- Failed scans do not send partial reports. Successful chunks are checkpointed individually so retries and restarts resume the remaining chunks. A long Mayar queue or large report can delay delivery beyond the exact hour.
- Telegram has no idempotency key for `sendMessage`. A timeout after Telegram accepted a message, or a crash before the delivery checkpoint was saved, can cause that message to be repeated on retry.
- Missing phone/name/product/amount values display `Not provided`; zero amounts remain zero. Customer and product text is sent as plain text. Exceptionally long individual names/products are shortened to fit message limits.
- To disable notifications, set `TELEGRAM_ENABLED=false` and restart. Re-enabling catches up from the saved window, including hours while disabled. To intentionally start fresh or change `TELEGRAM_TIMEZONE`, stop the app and move `.data/telegram-hourly.json` to a private backup first. Restarting then tracks only the current hour. A malformed state file or changed timezone stops progress with an error rather than silently discarding pending deliveries.

For Telegram error `401`, check the token. For `400` or `403`, check the chat ID, start the bot in the target chat, and check its message permissions. Mayar `401`/`403` indicates an API key problem. The terminal reports failed hourly attempts without printing tokens or customer details.

## Local access

The server listens only on `127.0.0.1`, validates the Host header, and serves only explicit routes. API keys remain on the server, and `.env` is ignored by Git. Requests use the production origin `https://api.mayar.id`; `https://api.mayar.io` in the documentation is the sandbox. Add authentication before exposing the app to other computers.

API references: [v1 product list](https://docs.mayar.id/api-reference/product/productpage), [v2 product list](https://docs.mayar.id/api-reference-v2/product/productpage), [product detail](https://docs.mayar.id/api-reference-v2/product/detail), [product transactions](https://docs.mayar.id/api-reference-v2/product/transactions).

## GitHub Releases dan pembaruan desktop

Repository: https://github.com/hersajeng/apex-mayar-tool

Versi tunggal ada pada `package.json` dan harus cocok dengan `package-lock.json`. Web menampilkan versi server yang melayaninya. Preview web berjalan terpisah dengan `npm run preview:web` di port 3001; perubahan workspace tidak mengganti aplikasi di Applications.

Untuk rilis berikutnya:

1. Jalankan `npm version patch --no-git-tag-version` (atau `minor` sesuai perubahan).
2. Uji, commit, lalu push perubahan ke `main`.
3. Buat tag `vX.Y.Z` yang cocok dengan `package.json`, lalu push tag tersebut.
4. Workflow **Desktop installers** membangun macOS (arm64, x64, dan ZIP universal) dan Windows x64, memeriksa isi paket, lalu menerbitkan installer, blockmap, dan `latest*.yml` bersama-sama ke GitHub Releases setelah kedua build berhasil.

Workflow manual hanya membuat Actions artifacts, bukan rilis publik. Jangan mengunggah installer ke riwayat Git. Token rilis memakai `github.token` otomatis dengan izin tulis hanya pada job rilis; tidak ada token yang disimpan dalam aplikasi atau source. Repo rilis ini publik agar pengguna bisa memeriksa dan mengunduh tanpa token pribadi.

macOS memakai updater sendiri (`desktop/mac-installer.js`) karena Squirrel.Mac di `electron-updater` memerlukan Developer ID. Setelah pengguna klik **Unduh update**, aplikasi mengunduh ZIP untuk arsitektur Mac tersebut (arm64 atau x64; ZIP universal jika rilis tidak memilikinya) dari rilis, memeriksa ukuran dan SHA-512 terhadap `latest-mac.yml`, mengekstrak dengan `ditto`, lalu memeriksa bundle ID, versi, dan `codesign --verify`. Setelah klik **Pasang & restart**, aplikasi keluar dan helper kecil menukar bundle di Applications (dengan rollback jika gagal), lalu membuka versi baru. Jika aplikasi dijalankan dari DMG, dari App Translocation, atau folder aplikasinya tidak dapat ditulis, launcher kembali ke tombol **Unduh installer** (DMG). Karena itu setiap rilis harus menyertakan ZIP, DMG, dan `latest-mac.yml`. Versi 0.2.0 dan 0.2.1 hanya mencari ZIP universal, sehingga rilis tetap menyertakan `-mac-universal.zip` sampai semua pengguna sudah di 0.2.2 atau lebih baru. Windows menggunakan `electron-updater` dan installer NSIS dengan unduhan/pemasangan atas klik pengguna. Sertifikat penerbit Windows belum dikonfigurasi, sehingga SmartScreen dapat tetap tampil. Paket versi 0.1.0 harus diperbarui sekali lewat installer untuk mendapatkan fitur update.

`.env*`, `.data`, settings pengguna, sertifikat, log, `node_modules`, dan `dist` tidak boleh masuk Git. Periksa daftar file staged dan lakukan pemeriksaan secret sebelum setiap push. Pengguna memasukkan API key sendiri di launcher; jangan menyertakan key dalam installer.
