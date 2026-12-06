require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const mysql = require('mysql2/promise');

if (!process.env.BOT_TOKEN || process.env.BOT_TOKEN === 'ISI_TOKEN_BOT_TELEGRAM_ANDA') {
    console.error('ERROR: BOT_TOKEN belum diisi di file .env!');
    process.exit(1);
}

// Inisialisasi Bot Telegram (Polling)
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });

// Konfigurasi Koneksi Database
const pool = mysql.createPool({
    host: process.env.DB_HOST || 'db',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'db_kafe',
    // Dibutuhkan oleh mysql2 untuk plugin auth default MySQL 8 (caching_sha2_password) di jaringan internal Docker
    allowPublicKeyRetrieval: true,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

// Cek koneksi database saat aplikasi berjalan
(async () => {
    try {
        const connection = await pool.getConnection();
        console.log('Berhasil terhubung ke database MySQL!');
        connection.release();
    } catch (err) {
        console.error('Gagal terhubung ke database:', err.message);
    }
})();

// ==========================================
// 0. /start & /help (Panduan Perintah)
// ==========================================
bot.onText(/\/(start|help)/, (msg) => {
    const chatId = msg.chat.id;
    const panduan = `
Selamat datang di Bot Kafe!
Gunakan perintah berikut untuk memesan:

1. \`/menu\` - Melihat daftar 30 menu kafe
2. \`/pesanan\` - Mengecek daftar pesanan aktif Anda
3. \`/beli [id_menu] [jumlah]\` - Membuat/menambah pesanan baru
   Contoh: \`/beli 1 2\` (Beli menu ID 1 sebanyak 2 porsi)
4. \`/ubah [id_detail] [jumlah_baru]\` - Mengubah jumlah item pesanan
   Contoh: \`/ubah 5 3\` (Ubah item detail ID 5 menjadi 3 porsi)
5. \`/hapus [id_detail]\` - Menghapus item dari pesanan
   Contoh: \`/hapus 5\`
    `;
    bot.sendMessage(chatId, panduan, { parse_mode: 'Markdown' });
});

// ==========================================
// 1. /menu (Melihat Daftar Menu)
// ==========================================
bot.onText(/\/menu/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        const [rows] = await pool.query('SELECT * FROM menu ORDER BY kategori, id_menu');

        let teks = 'DAFTAR MENU KAFE\n';
        let kategoriSaatIni = '';

        rows.forEach((item) => {
            if (item.kategori !== kategoriSaatIni) {
                kategoriSaatIni = item.kategori;
                teks += `\n*--- ${kategoriSaatIni.toUpperCase()} ---*\n`;
            }
            teks += `[${item.id_menu}] ${item.nama_menu} - Rp${item.harga.toLocaleString('id-ID')} (Stok: ${item.stok})\n`;
        });

        teks += '\nKetik `/beli [ID] [Jumlah]` untuk memesan.';
        bot.sendMessage(chatId, teks, { parse_mode: 'Markdown' });
    } catch (err) {
        console.error(err);
        bot.sendMessage(chatId, 'Terjadi kesalahan saat mengambil daftar menu.');
    }
});

// ==========================================
// 2. /pesanan (Mengecek Daftar Pesanan Aktif)
// ==========================================
bot.onText(/\/pesanan/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        // Cari pesanan aktif milik user ini
        const [pesananRows] = await pool.query(
            'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [chatId]
        );

        if (pesananRows.length === 0) {
            return bot.sendMessage(chatId, 'Anda belum memiliki pesanan aktif. Ketik `/menu` untuk mulai memesan.', { parse_mode: 'Markdown' });
        }

        const pesanan = pesananRows[0];

        // Ambil rincian item pesanan
        const [detailRows] = await pool.query(`
            SELECT dp.id_detail, m.nama_menu, dp.jumlah, dp.subtotal 
            FROM detail_pesanan dp
            JOIN menu m ON dp.id_menu = m.id_menu
            WHERE dp.id_pesanan = ?
        `, [pesanan.id_pesanan]);

        if (detailRows.length === 0) {
            return bot.sendMessage(chatId, `Pesanan #${pesanan.id_pesanan} masih kosong (Rp0).`);
        }

        let teks = `*PESANAN AKTIF (#${pesanan.id_pesanan})*\n`;
        teks += `Pemesan: ${pesanan.nama_pemesan}\n\n`;

        detailRows.forEach((item) => {
            teks += `• *ID Detail: ${item.id_detail}* | ${item.nama_menu} (${item.jumlah}x) = Rp${item.subtotal.toLocaleString('id-ID')}\n`;
        });

        teks += `\n*Total Harga: Rp${pesanan.total_harga.toLocaleString('id-ID')}*`;
        teks += `\n\n_Gunakan ID Detail di atas untuk /ubah atau /hapus item._`;

        bot.sendMessage(chatId, teks, { parse_mode: 'Markdown' });
    } catch (err) {
        console.error(err);
        bot.sendMessage(chatId, 'Gagal mengecek pesanan aktif.');
    }
});

// ==========================================
// 3. /beli (Trigger INSERT)
// ==========================================
bot.onText(/\/beli(?:\s+(\d+)\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const namaPemesan = msg.from.first_name || 'Pelanggan';

    if (!match[1] || !match[2]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: `/beli [id_menu] [jumlah]`\nContoh: `/beli 1 2`', { parse_mode: 'Markdown' });
    }

    const idMenu = parseInt(match[1], 10);
    const jumlah = parseInt(match[2], 10);

    if (jumlah <= 0) {
        return bot.sendMessage(chatId, 'Jumlah pesanan minimal 1.');
    }

    try {
        // Cek ketersediaan menu dan stok
        const [menuRows] = await pool.query('SELECT * FROM menu WHERE id_menu = ?', [idMenu]);
        if (menuRows.length === 0) {
            return bot.sendMessage(chatId, `Menu dengan ID ${idMenu} tidak ditemukan.`);
        }

        const menu = menuRows[0];
        if (menu.stok < jumlah) {
            return bot.sendMessage(chatId, `Stok *${menu.nama_menu}* tidak mencukupi (Sisa stok: ${menu.stok}).`, { parse_mode: 'Markdown' });
        }

        // Cek apakah user sudah punya pesanan aktif; jika belum, buat baru
        const [pesananRows] = await pool.query(
            'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
            [chatId]
        );

        let idPesanan;
        if (pesananRows.length === 0) {
            const [insertPesanan] = await pool.query(
                'INSERT INTO pesanan (chat_id, nama_pemesan, total_harga, status) VALUES (?, ?, 0, "Aktif")',
                [chatId, namaPemesan]
            );
            idPesanan = insertPesanan.insertId;
        } else {
            idPesanan = pesananRows[0].id_pesanan;
        }

        // INSERT ke detail_pesanan -> Otomatis menjalankan Trigger INSERT di MySQL
        const subtotal = menu.harga * jumlah;
        await pool.query(
            'INSERT INTO detail_pesanan (id_pesanan, id_menu, jumlah, subtotal) VALUES (?, ?, ?, ?)',
            [idPesanan, idMenu, jumlah, subtotal]
        );

        bot.sendMessage(
            chatId,
            `Berhasil menambahkan *${menu.nama_menu}* (${jumlah}x) senilai Rp${subtotal.toLocaleString('id-ID')}.\nKetik \`/pesanan\` untuk melihat total terkini.`,
            { parse_mode: 'Markdown' }
        );
    } catch (err) {
        console.error(err);
        bot.sendMessage(chatId, 'Gagal memproses pembelian.');
    }
});

// ==========================================
// 4. /ubah (Trigger UPDATE)
// ==========================================
bot.onText(/\/ubah(?:\s+(\d+)\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;

    if (!match[1] || !match[2]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: `/ubah [id_detail] [jumlah_baru]`\nContoh: `/ubah 3 5`', { parse_mode: 'Markdown' });
    }

    const idDetail = parseInt(match[1], 10);
    const jumlahBaru = parseInt(match[2], 10);

    if (jumlahBaru <= 0) {
        return bot.sendMessage(chatId, 'Jumlah baru minimal 1. Gunakan `/hapus [id_detail]` jika ingin menghapus item.', { parse_mode: 'Markdown' });
    }

    try {
        // Validasi kepemilikan item pesanan & ambil harga satuan + stok
        const [rows] = await pool.query(`
            SELECT dp.id_detail, dp.jumlah AS jumlah_lama, m.nama_menu, m.harga, m.stok
            FROM detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            JOIN menu m ON dp.id_menu = m.id_menu
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [idDetail, chatId]);

        if (rows.length === 0) {
            return bot.sendMessage(chatId, `Item dengan ID Detail ${idDetail} tidak ditemukan pada pesanan aktif Anda.`);
        }

        const item = rows[0];
        const selisihJumlah = jumlahBaru - item.jumlah_lama;

        if (item.stok < selisihJumlah) {
            return bot.sendMessage(chatId, `Stok *${item.nama_menu}* tidak cukup untuk penambahan tersebut (Sisa stok: ${item.stok}).`, { parse_mode: 'Markdown' });
        }

        // UPDATE detail_pesanan -> Otomatis menjalankan Trigger UPDATE di MySQL
        const subtotalBaru = item.harga * jumlahBaru;
        await pool.query(
            'UPDATE detail_pesanan SET jumlah = ?, subtotal = ? WHERE id_detail = ?',
            [jumlahBaru, subtotalBaru, idDetail]
        );

        bot.sendMessage(
            chatId,
            `Berhasil mengubah *${item.nama_menu}* menjadi *${jumlahBaru}x* (Subtotal: Rp${subtotalBaru.toLocaleString('id-ID')}).`,
            { parse_mode: 'Markdown' }
        );
    } catch (err) {
        console.error(err);
        bot.sendMessage(chatId, 'Gagal mengubah jumlah item pesanan.');
    }
});

// ==========================================
// 5. /hapus (Trigger DELETE)
// ==========================================
bot.onText(/\/hapus(?:\s+(\d+))?/, async (msg, match) => {
    const chatId = msg.chat.id;

    if (!match[1]) {
        return bot.sendMessage(chatId, 'Format salah. Gunakan: `/hapus [id_detail]`\nContoh: `/hapus 3`', { parse_mode: 'Markdown' });
    }

    const idDetail = parseInt(match[1], 10);

    try {
        // Pastikan item tersebut milik user yang sedang aktif memesan
        const [rows] = await pool.query(`
            SELECT dp.id_detail, m.nama_menu
            FROM detail_pesanan dp
            JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
            JOIN menu m ON dp.id_menu = m.id_menu
            WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
        `, [idDetail, chatId]);

        if (rows.length === 0) {
            return bot.sendMessage(chatId, `Item dengan ID Detail ${idDetail} tidak ditemukan pada pesanan aktif Anda.`);
        }

        // DELETE dari detail_pesanan -> Otomatis menjalankan Trigger DELETE di MySQL
        await pool.query('DELETE FROM detail_pesanan WHERE id_detail = ?', [idDetail]);

        bot.sendMessage(
            chatId,
            `Item *${rows[0].nama_menu}* berhasil dihapus dari pesanan Anda.`,
            { parse_mode: 'Markdown' }
        );
    } catch (err) {
        console.error(err);
        bot.sendMessage(chatId, 'Gagal menghapus item pesanan.');
    }
});

console.log('Bot Telegram Kafe sedang berjalan...');

const shutdown = async () => {
    console.log('Menghentikan bot dan menutup koneksi database...');
    await bot.stopPolling();
    await pool.end();
    process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
