require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const mysql = require('mysql2/promise');

if (!process.env.BOT_TOKEN || process.env.BOT_TOKEN === 'ISI_TOKEN_BOT_TELEGRAM_ANDA') {
    console.error('ERROR: BOT_TOKEN belum diisi di file .env!');
    process.exit(1);
}

// Inisialisasi Bot Telegram (Polling)
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });

// Konfigurasi Koneksi Database MySQL
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'db',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'db_kafe',
    charset: 'utf8mb4',
    // Dibutuhkan oleh mysql2 untuk plugin auth default MySQL 8 (caching_sha2_password) di jaringan internal Docker
    allowPublicKeyRetrieval: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Cek koneksi database saat aplikasi pertama kali dijalankan
(async () => {
    try {
        const connection = await pool.getConnection();
        console.log('Berhasil terhubung ke database MySQL!');
        connection.release();
    } catch (err) {
        console.error('Gagal terhubung ke database:', err.message);
    }
})();

// Fungsi penghubung untuk mengambil output teks interaktif dari tabel log_perubahan (hasil Trigger MySQL)
async function ambilPesanTrigger(chatId) {
    const [logs] = await pool.query(
        'SELECT pesan_bot FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 1',
        [chatId]
    );
    return logs.length > 0 ? logs[0].pesan_bot : 'Perintah berhasil dieksekusi.';
}

// ==========================================
// 0. /start & /help (Panduan Perintah)
// ==========================================
bot.onText(/\/(start|help)/, (msg) => {
    const panduan = `
Selamat datang di Bot Kafe!
Setiap transaksi memicu Trigger MySQL dan dicatat ke tabel audit \`log_perubahan\`:

1. \`/menu\` - Lihat daftar menu & stok terkini
2. \`/pesanan\` - Cek rincian pesanan aktif
3. \`/beli [id_menu] [jumlah]\` - Tambah pesanan (Trigger INSERT)
4. \`/ubah [id_detail] [jumlah_baru]\` - Ubah jumlah item (Trigger UPDATE)
5. \`/hapus [id_detail]\` - Hapus item pesanan (Trigger DELETE)
6. \`/log\` - Lihat riwayat log perubahan database
    `;
    bot.sendMessage(msg.chat.id, panduan, { parse_mode: 'Markdown' });
});

// ==========================================
// 1. /menu (Melihat Daftar Menu)
// ==========================================
bot.onText(/\/menu/, async (msg) => {
    try {
        const [rows] = await pool.query('SELECT * FROM menu ORDER BY kategori, id_menu');
        let teks = 'DAFTAR MENU KAFE\n';
        let kategori = '';

        rows.forEach((item) => {
            if (item.kategori !== kategori) {
                kategori = item.kategori;
                teks += `\n*--- ${kategori.toUpperCase()} ---*\n`;
            }
            teks += `[${item.id_menu}] ${item.nama_menu} - Rp${item.harga.toLocaleString('id-ID')} (Stok: ${item.stok})\n`;
        });

        teks += '\nKetik /beli [ID] [Jumlah] untuk memesan.';
        bot.sendMessage(msg.chat.id, teks, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`);
    }
});

// ==========================================
// 2. /pesanan (Mengecek Daftar Pesanan Aktif)
// ==========================================
bot.onText(/\/pesanan/, async (msg) => {
    try {
        const [pesananRows] = await pool.query(
            'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [msg.chat.id]
        );

        if (pesananRows.length === 0) {
            return bot.sendMessage(msg.chat.id, 'Belum ada pesanan aktif. Ketik /menu untuk mulai memesan.', { parse_mode: 'Markdown' });
        }

        const pesanan = pesananRows[0];
        const [detailRows] = await pool.query(`
            SELECT dp.id_detail, m.nama_menu, dp.jumlah, dp.subtotal 
            FROM detail_pesanan dp
            JOIN menu m ON dp.id_menu = m.id_menu
            WHERE dp.id_pesanan = ?
        `, [pesanan.id_pesanan]);

        if (detailRows.length === 0) {
            return bot.sendMessage(msg.chat.id, `Pesanan #${pesanan.id_pesanan} masih kosong (Rp0).`);
        }

        let teks = `*PESANAN AKTIF (#${pesanan.id_pesanan})*\n`;
        teks += `Pemesan: ${pesanan.nama_pemesan}\n\n`;

        detailRows.forEach((item) => {
            teks += `• ID Detail *${item.id_detail}* | ${item.nama_menu} (${item.jumlah}x) = Rp${item.subtotal.toLocaleString('id-ID')}\n`;
        });

        teks += `\n*Total Tagihan: Rp${pesanan.total_harga.toLocaleString('id-ID')}*`;
        teks += `\n\n_Gunakan ID Detail di atas untuk /ubah atau /hapus._`;

        bot.sendMessage(msg.chat.id, teks, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`);
    }
});

// ==========================================
// 3. /beli -> Menjalankan Trigger INSERT
// ==========================================
bot.onText(/\/beli(?:\s+(\d+)\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: /beli [id_menu] [jumlah]\nContoh: /beli 1 2', { parse_mode: 'Markdown' });
    }

    const namaPemesan = msg.from.first_name || 'Pelanggan';
    const idMenu = parseInt(match[1], 10);
    const jumlah = parseInt(match[2], 10);

    try {
        const [pesananRows] = await pool.query(
            'SELECT id_pesanan FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [chatId]
        );

        let idPesanan;
        if (pesananRows.length === 0) {
            const [res] = await pool.query(
                'INSERT INTO pesanan (chat_id, nama_pemesan) VALUES (?, ?)',
                [chatId, namaPemesan]
            );
            idPesanan = res.insertId;
        } else {
            idPesanan = pesananRows[0].id_pesanan;
        }

        // Eksekusi INSERT -> Validasi stok, hitung subtotal, update total, & audit log ditangani penuh oleh Trigger
        await pool.query(
            'INSERT INTO detail_pesanan (id_pesanan, id_menu, jumlah) VALUES (?, ?, ?)',
            [idPesanan, idMenu, jumlah]
        );

        // Kirim balasan interaktif hasil dari Trigger MySQL
        const balasanTrigger = await ambilPesanTrigger(chatId);
        bot.sendMessage(chatId, balasanTrigger, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(chatId, `❌ *Gagal (Ditolak Trigger):*\n${err.sqlMessage || err.message}`, { parse_mode: 'Markdown' });
    }
});

// ==========================================
// 4. /ubah -> Menjalankan Trigger UPDATE
// ==========================================
bot.onText(/\/ubah(?:\s+(\d+)\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: /ubah [id_detail] [jumlah_baru]\nContoh: /ubah 1 3', { parse_mode: 'Markdown' });
    }

    const idDetail = parseInt(match[1], 10);
    const jumlahBaru = parseInt(match[2], 10);

    try {
        // Cek kepemilikan pesanan aktif dulu agar UPDATE tidak meng-JOIN tabel pesanan saat trigger berjalan
        const [cek] = await pool.query(`
            SELECT dp.id_detail, dp.id_pesanan
            FROM detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [idDetail, chatId]);

        if (cek.length === 0) {
            return bot.sendMessage(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`, { parse_mode: 'Markdown' });
        }

        // Eksekusi UPDATE -> Validasi stok, subtotal baru, selisih total, & audit log ditangani penuh oleh Trigger
        await pool.query(
            'UPDATE detail_pesanan SET jumlah = ? WHERE id_detail = ? AND id_pesanan = ?',
            [jumlahBaru, idDetail, cek[0].id_pesanan]
        );

        // Kirim balasan interaktif hasil dari Trigger MySQL
        const balasanTrigger = await ambilPesanTrigger(chatId);
        bot.sendMessage(chatId, balasanTrigger, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(chatId, `❌ *Gagal (Ditolak Trigger):*\n${err.sqlMessage || err.message}`, { parse_mode: 'Markdown' });
    }
});

// ==========================================
// 5. /hapus -> Menjalankan Trigger DELETE
// ==========================================
bot.onText(/\/hapus(?:\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: /hapus [id_detail]\nContoh: /hapus 1', { parse_mode: 'Markdown' });
    }

    const idDetail = parseInt(match[1], 10);

    try {
        // Cek kepemilikan pesanan aktif dulu agar DELETE tidak meng-JOIN tabel pesanan saat trigger berjalan
        const [cek] = await pool.query(`
            SELECT dp.id_detail, dp.id_pesanan
            FROM detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [idDetail, chatId]);

        if (cek.length === 0) {
            return bot.sendMessage(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`, { parse_mode: 'Markdown' });
        }

        // Eksekusi DELETE -> Pengurangan total, pengembalian stok, & audit log ditangani penuh oleh Trigger
        await pool.query(
            'DELETE FROM detail_pesanan WHERE id_detail = ? AND id_pesanan = ?',
            [idDetail, cek[0].id_pesanan]
        );

        // Kirim balasan interaktif hasil dari Trigger MySQL
        const balasanTrigger = await ambilPesanTrigger(chatId);
        bot.sendMessage(chatId, balasanTrigger, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(chatId, `❌ *Gagal (Ditolak Trigger):*\n${err.sqlMessage || err.message}`, { parse_mode: 'Markdown' });
    }
});

// ==========================================
// 6. /log -> Menampilkan Riwayat Audit Log Perubahan
// ==========================================
bot.onText(/\/log/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        const [logs] = await pool.query(
            'SELECT id_log, aksi, keterangan, waktu_perubahan FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 10',
            [chatId]
        );

        if (logs.length === 0) {
            return bot.sendMessage(chatId, 'Belum ada riwayat perubahan yang tercatat di log.');
        }

        let teks = '📜 RIWAYAT LOG PERUBAHAN (10 TERAKHIR)\n\n';
        logs.forEach((log) => {
            const waktu = new Date(log.waktu_perubahan).toLocaleTimeString('id-ID');
            teks += `*[#${log.id_log} | ${log.aksi}]* (${waktu})\n${log.keterangan}\n\n`;
        });

        bot.sendMessage(chatId, teks, { parse_mode: 'Markdown' });
    } catch (err) {
        bot.sendMessage(chatId, `❌ Error mengambil log: ${err.sqlMessage || err.message}`);
    }
});

console.log('Bot Telegram Kafe (Connector Mode + Audit Log) sedang berjalan...');

const shutdown = async () => {
    console.log('Menghentikan bot dan menutup koneksi database...');
    await bot.stopPolling();
    await pool.end();
    process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
