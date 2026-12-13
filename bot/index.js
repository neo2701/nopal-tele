require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const mysql = require('mysql2/promise');

if (!process.env.BOT_TOKEN || process.env.BOT_TOKEN === 'ISI_TOKEN_BOT_TELEGRAM_ANDA') {
    console.error('ERROR: BOT_TOKEN belum diisi di file .env!');
    process.exit(1);
}

const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });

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

(async () => {
    try {
        const connection = await pool.getConnection();
        console.log('Berhasil terhubung ke database MySQL dengan charset utf8mb4!');
        connection.release();
    } catch (err) {
        console.error('Gagal terhubung ke database:', err.message);
    }
})();

// Helper aman untuk mengirim pesan Markdown (fallback ke plain text jika ada karakter khusus)
async function kirimPesanAman(chatId, teks, useMarkdown = true) {
    try {
        if (useMarkdown) {
            await bot.sendMessage(chatId, teks, { parse_mode: 'Markdown' });
        } else {
            await bot.sendMessage(chatId, teks);
        }
    } catch (err) {
        await bot.sendMessage(chatId, teks);
    }
}

async function ambilPesanTrigger(chatId) {
    const [logs] = await pool.query(
        'SELECT pesan_bot FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 1',
        [chatId]
    );
    return logs.length > 0 ? logs[0].pesan_bot : 'Perintah berhasil dieksekusi.';
}

// ==========================================
// 0. /start & /help
// ==========================================
bot.onText(/^\/(start|help)(?:@\w+)?$/, (msg) => {
    const panduan = [
        'Selamat datang di Bot Kafe!',
        'Setiap transaksi memicu Trigger MySQL dan dicatat ke tabel audit log_perubahan:',
        '',
        '1. /menu - Lihat daftar menu & stok terkini',
        '2. /cari [kata] - Cari menu berdasarkan nama atau kategori',
        '3. /pesanan - Cek rincian pesanan aktif',
        '4. /beli [id_menu] [jumlah] - Tambah pesanan (Trigger INSERT)',
        '5. /ubah [id_detail] [jumlah_baru] - Ubah jumlah item (Trigger UPDATE)',
        '6. /hapus [id_detail] - Hapus item pesanan (Trigger DELETE)',
        '7. /selesai - Selesaikan & tutup pesanan aktif',
        '8. /log - Lihat riwayat log perubahan database'
    ].join('\n');

    kirimPesanAman(msg.chat.id, panduan);
});

// ==========================================
// 1. /menu
// ==========================================
bot.onText(/^\/menu(?:@\w+)?$/, async (msg) => {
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
        await kirimPesanAman(msg.chat.id, teks);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 1b. /cari [kata_kunci]
// ==========================================
bot.onText(/^\/cari(?:@\w+)?(?:\s+(.+))?$/, async (msg, match) => {
    const keyword = match[1] ? match[1].trim() : '';
    if (!keyword) {
        return kirimPesanAman(msg.chat.id, 'Gunakan format: /cari [kata_kunci]\nContoh: /cari kopi atau /cari Makanan');
    }

    try {
        const pola = `%${keyword}%`;
        const [rows] = await pool.query(
            'SELECT * FROM menu WHERE nama_menu LIKE ? OR kategori LIKE ? ORDER BY kategori, id_menu',
            [pola, pola]
        );

        if (rows.length === 0) {
            return kirimPesanAman(msg.chat.id, `Menu dengan kata kunci *"${keyword}"* tidak ditemukan.`);
        }

        let teks = `*HASIL PENCARIAN: "${keyword}"*\n\n`;
        rows.forEach((item) => {
            teks += `• [${item.id_menu}] ${item.nama_menu} (${item.kategori}) - Rp${item.harga.toLocaleString('id-ID')} | Stok: ${item.stok}\n`;
        });

        await kirimPesanAman(msg.chat.id, teks);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 2. /pesanan
// ==========================================
bot.onText(/^\/pesanan(?:@\w+)?$/, async (msg) => {
    try {
        const [pesananRows] = await pool.query(
            'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [msg.chat.id]
        );

        if (pesananRows.length === 0) {
            return kirimPesanAman(msg.chat.id, 'Belum ada pesanan aktif. Ketik /menu untuk mulai memesan.');
        }

        const pesanan = pesananRows[0];
        const [detailRows] = await pool.query(`
            SELECT dp.id_detail, m.nama_menu, dp.jumlah, dp.subtotal 
            FROM detail_pesanan dp
            JOIN menu m ON dp.id_menu = m.id_menu
            WHERE dp.id_pesanan = ?
        `, [pesanan.id_pesanan]);

        if (detailRows.length === 0) {
            return kirimPesanAman(msg.chat.id, `Pesanan #${pesanan.id_pesanan} masih kosong (Rp0).`, false);
        }

        let teks = `*PESANAN AKTIF (#${pesanan.id_pesanan})*\n`;
        teks += `Pemesan: ${pesanan.nama_pemesan}\n\n`;

        detailRows.forEach((item) => {
            teks += `• ID Detail *${item.id_detail}* | ${item.nama_menu} (${item.jumlah}x) = Rp${item.subtotal.toLocaleString('id-ID')}\n`;
        });

        teks += `\n*Total Tagihan: Rp${pesanan.total_harga.toLocaleString('id-ID')}*`;
        teks += `\n\n_Gunakan ID Detail di atas untuk /ubah atau /hapus, atau ketik /selesai untuk menutup pesanan._`;

        await kirimPesanAman(msg.chat.id, teks);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 3. /beli -> Trigger INSERT
// ==========================================
bot.onText(/^\/beli(?:@\w+)?(?:\s+(\d+)\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /beli [id_menu] [jumlah]\nContoh: /beli 1 2');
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

        await pool.query(
            'INSERT INTO detail_pesanan (id_pesanan, id_menu, jumlah) VALUES (?, ?, ?)',
            [idPesanan, idMenu, jumlah]
        );

        const balasanTrigger = await ambilPesanTrigger(chatId);
        await kirimPesanAman(chatId, balasanTrigger);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 4. /ubah -> Trigger UPDATE
// ==========================================
bot.onText(/^\/ubah(?:@\w+)?(?:\s+(\d+)\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /ubah [id_detail] [jumlah_baru]\nContoh: /ubah 1 3');
    }

    const idDetail = parseInt(match[1], 10);
    const jumlahBaru = parseInt(match[2], 10);

    try {
        const [result] = await pool.query(`
            UPDATE detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            SET dp.jumlah = ?
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [jumlahBaru, idDetail, chatId]);

        if (result.affectedRows === 0) {
            return kirimPesanAman(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`);
        }

        const balasanTrigger = await ambilPesanTrigger(chatId);
        await kirimPesanAman(chatId, balasanTrigger);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 5. /hapus -> Trigger DELETE
// ==========================================
bot.onText(/^\/hapus(?:@\w+)?(?:\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1]) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /hapus [id_detail]\nContoh: /hapus 1');
    }

    const idDetail = parseInt(match[1], 10);

    try {
        const [result] = await pool.query(`
            DELETE dp FROM detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [idDetail, chatId]);

        if (result.affectedRows === 0) {
            return kirimPesanAman(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`);
        }

        const balasanTrigger = await ambilPesanTrigger(chatId);
        await kirimPesanAman(chatId, balasanTrigger);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 6. /selesai -> Menyelesaikan Pesanan Aktif
// ==========================================
bot.onText(/^\/selesai(?:@\w+)?$/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        const [rows] = await pool.query(
            'SELECT id_pesanan, total_harga FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [chatId]
        );

        if (rows.length === 0) {
            return kirimPesanAman(chatId, 'Tidak ada pesanan aktif yang perlu diselesaikan.');
        }

        const pesanan = rows[0];
        await pool.query(
            'UPDATE pesanan SET status = "Selesai" WHERE id_pesanan = ?',
            [pesanan.id_pesanan]
        );

        await kirimPesanAman(
            chatId,
            `✅ Pesanan *#${pesanan.id_pesanan}* telah ditandai *Selesai*.\nTotal akhir: *Rp${pesanan.total_harga.toLocaleString('id-ID')}*.`
        );
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error Database: ${err.sqlMessage || err.message}`, false);
    }
});

// ==========================================
// 7. /log -> Riwayat Audit Log Perubahan
// ==========================================
bot.onText(/^\/log(?:@\w+)?$/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        const [logs] = await pool.query(
            'SELECT id_log, aksi, keterangan, waktu_perubahan FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 10',
            [chatId]
        );

        if (logs.length === 0) {
            return kirimPesanAman(chatId, 'Belum ada riwayat perubahan yang tercatat di log.', false);
        }

        let teks = '📜 RIWAYAT LOG PERUBAHAN (10 TERAKHIR)\n\n';
        logs.forEach((log) => {
            const waktu = new Date(log.waktu_perubahan).toLocaleTimeString('id-ID');
            teks += `*[#${log.id_log} | ${log.aksi}]* (${waktu})\n${log.keterangan}\n\n`;
        });

        await kirimPesanAman(chatId, teks);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error mengambil log: ${err.sqlMessage || err.message}`, false);
    }
});

console.log('Bot Telegram Kafe (Connector Mode + UTF-8 + Audit Log) sedang berjalan...');

const shutdown = async () => {
    console.log('Menghentikan bot dan menutup koneksi database...');
    await bot.stopPolling();
    await pool.end();
    process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
