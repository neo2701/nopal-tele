# Bot Telegram Kafe + MySQL + phpMyAdmin (Docker)

Setup lengkap container Docker untuk Bot Telegram pemesanan kafe (`Node.js`), database `db_kafe` (`MySQL 8.0` lengkap dengan tabel, trigger `INSERT`/`UPDATE`/`DELETE`, dan 30 menu awal), serta `phpMyAdmin` untuk manajemen database via browser.

## Struktur Folder

- `docker-compose.yml` — Orkestrasi container `db` (MySQL), `phpmyadmin`, dan `bot` (Node.js)
- `.env` & `.env.example` — Konfigurasi token bot dan kredensial database
- `db/init.sql` — Skema `db_kafe`, 3 trigger otomatis, dan seed data 30 menu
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

1. Buka browser dan kunjungi:
   **http://localhost:8080**
2. Login menggunakan salah satu kredensial dari `.env`:
   - **User biasa (`db_kafe`)**:
     - Username: `kafe_user`
     - Password: `kafe_password_123`
   - **Root (akses penuh)**:
     - Username: `root`
     - Password: `root_password_123`

## Perintah Bot Telegram

- `/start` atau `/help` — Menampilkan panduan perintah
- `/menu` — Melihat daftar 30 menu kafe
- `/pesanan` — Melihat pesanan aktif dan `ID Detail`
- `/beli [id_menu] [jumlah]` — Tambah pesanan (memicu Trigger `INSERT`)
- `/ubah [id_detail] [jumlah_baru]` — Ubah jumlah item (memicu Trigger `UPDATE`)
- `/hapus [id_detail]` — Hapus item pesanan (memicu Trigger `DELETE`)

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
