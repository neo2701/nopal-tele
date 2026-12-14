# Bot Telegram Kafe + MySQL + phpMyAdmin (Docker)

Setup lengkap container Docker untuk Bot Telegram pemesanan kafe (`Node.js`), database `db_kafe` (`MySQL 8.0` lengkap dengan tabel, trigger `INSERT`/`UPDATE`/`DELETE`, dan 30 menu awal), serta `phpMyAdmin` untuk manajemen database via browser.

## Struktur Folder

- `docker-compose.yml` — Orkestrasi container `db` (MySQL), `phpmyadmin`, dan `bot` (Node.js)
- `.env` & `.env.example` — Konfigurasi token bot dan kredensial database
- `db/init.sql` — Skema `db_kafe` (`menu`, `pesanan`, `detail_pesanan`, `log_perubahan`), view `v_audit_log`, 5 trigger (`BEFORE`/`AFTER` `INSERT`/`UPDATE` & `AFTER DELETE`), serta seed data 30 menu
- `bot/` — Source code bot Telegram (`index.js`, `package.json`, `Dockerfile`)

## Cara Menjalankan

1. **Isi `BOT_TOKEN` di file `.env`**
   Buka file `.env` dan ganti `ISI_TOKEN_BOT_TELEGRAM_ANDA` dengan token bot dari `@BotFather`.

2. **Jalankan semua container**
   ```bash
   docker compose up -d --build
   ```

3. **Cek status & log container**
   ```bash
   docker compose ps
   docker compose logs -f bot
   ```

## Akses Database dengan phpMyAdmin

### Lokal
1. Buka browser dan kunjungi:
   **http://localhost:8080**
2. Login menggunakan salah satu kredensial dari `.env`:
   - **User biasa (`db_kafe`)**:
     - Username: `kafe_user`
     - Password: `kafe_password_123`
   - **Root (akses penuh)**:
     - Username: `root`
     - Password: `root_password_123`

### Via Cloudflare Tunnel
Secara default `BIND_IP=127.0.0.1` membatasi port `8080` dan `3306` hanya ke localhost server (tidak terbuka langsung ke IP publik) serta `phpmyadmin/config.user.inc.php` otomatis membaca header `X-Forwarded-Proto: https` dari Cloudflare.

1. Di **Cloudflare Zero Trust → Networks → Tunnels → Public Hostname**, arahkan domain (misal `pma.domainanda.com`) ke:
   - **Service Type**: `HTTP`
   - **URL**: `localhost:8080` *(jika `cloudflared` berjalan di host)* atau `kafe_phpmyadmin:80` *(jika `cloudflared` berjalan di network Docker yang sama)*
2. *(Disarankan)* Lindungi endpoint phpMyAdmin dengan **Cloudflare Access** (Zero Trust Application Policy) agar hanya email/akun Anda yang bisa membuka halaman login phpMyAdmin.
3. Restart container jika baru memperbarui konfigurasi:
   ```bash
   docker compose up -d
   ```

## Perintah Bot Telegram

- `/start`, `/help`, atau `/menu` — Menampilkan menu tombol interaktif utama
- `/fitur` — Menampilkan menu fitur lanjutan database (Trigger, View `v_audit_log`, Log, Pesanan)
- `/katalog` — Melihat daftar 30 menu kafe dalam bentuk teks
- `/cari [kata]` — Mencari menu berdasarkan nama atau kategori
- `/pesanan` — Melihat pesanan aktif dan `ID Detail`
- `/beli [id_menu] [jumlah]` — Tambah pesanan (memicu Trigger `INSERT`)
- `/ubah [id_detail] [jumlah_baru]` — Ubah jumlah item (memicu Trigger `UPDATE`)
- `/hapus [id_detail]` — Hapus item pesanan (memicu Trigger `DELETE`)
- `/selesai` — Menyelesaikan dan menutup pesanan aktif
- `/log` — Melihat 10 riwayat log perubahan terakhir dari `log_perubahan`

## Menghentikan / Reset Database

- Menghentikan container (data tetap tersimpan):
  ```bash
  docker compose down
  ```
- Menghentikan container dan mereset ulang database dari awal (`db/init.sql`):
  ```bash
  docker compose down -v
  docker compose up -d --build
  ```
