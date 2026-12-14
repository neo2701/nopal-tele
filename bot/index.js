require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const mysql = require('mysql2/promise');

if (!process.env.BOT_TOKEN || process.env.BOT_TOKEN === 'ISI_TOKEN_BOT_TELEGRAM_ANDA') {
    console.error('ERROR: BOT_TOKEN belum diisi di file .env!');
    process.exit(1);
}

// Inisialisasi Bot Telegram (Polling)
const bot = new TelegramBot(process.env.BOT_TOKEN, { polling: true });

// Penyimpanan status input interaktif per chatId
// Contoh nilai: { step: 'WAIT_BELI' } | { step: 'WAIT_UBAH' } | { step: 'WAIT_HAPUS' } | { step: 'WAIT_SEARCH' }
const userState = new Map();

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
        console.log('Berhasil terhubung ke database MySQL dengan charset utf8mb4!');
        connection.release();
    } catch (err) {
        console.error('Gagal terhubung ke database:', err.message);
    }
})();

// Helper aman untuk mengirim pesan Markdown
async function kirimPesanAman(chatId, teks, options = { parse_mode: 'Markdown' }) {
    try {
        await bot.sendMessage(chatId, teks, options);
    } catch (err) {
        const fallbackOptions = { ...options };
        delete fallbackOptions.parse_mode;
        await bot.sendMessage(chatId, teks, fallbackOptions);
    }
}

// Fungsi penghubung untuk mengambil output teks interaktif dari tabel log_perubahan (hasil Trigger MySQL)
async function ambilPesanTrigger(chatId) {
    const [logs] = await pool.query(
        'SELECT pesan_bot FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 1',
        [chatId]
    );
    return logs.length > 0 ? logs[0].pesan_bot : 'Perintah berhasil dieksekusi.';
}

// ==========================================
// FUNGSI INTI PROSES DATABASE
// ==========================================
async function tampilkanDaftarMenu(chatId) {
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

    teks += '\nTekan tombol ➕ BELI atau ketik /beli [ID] [Jumlah] untuk memesan.';
    await kirimPesanAman(chatId, teks);
}

async function cariMenu(chatId, keyword) {
    const pola = `%${keyword.trim()}%`;
    const [rows] = await pool.query(
        'SELECT * FROM menu WHERE nama_menu LIKE ? OR kategori LIKE ? ORDER BY kategori, id_menu',
        [pola, pola]
    );

    if (rows.length === 0) {
        return kirimPesanAman(chatId, `Menu dengan kata kunci *"${keyword}"* tidak ditemukan.`);
    }

    let teks = `*HASIL PENCARIAN: "${keyword}"*\n\n`;
    rows.forEach((item) => {
        teks += `• [${item.id_menu}] ${item.nama_menu} (${item.kategori}) - Rp${item.harga.toLocaleString('id-ID')} | Stok: ${item.stok}\n`;
    });

    await kirimPesanAman(chatId, teks);
}

async function ambilRingkasanPesananAktif(chatId) {
    const [pesananRows] = await pool.query(
        'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
        [chatId]
    );

    if (pesananRows.length === 0) {
        return { ada: false, teks: 'Belum ada pesanan aktif. Pilih ➕ BELI atau ketik /beli [id_menu] [jumlah].' };
    }

    const pesanan = pesananRows[0];
    const [detailRows] = await pool.query(`
        SELECT dp.id_detail, m.nama_menu, dp.jumlah, dp.subtotal 
        FROM detail_pesanan dp
        JOIN menu m ON dp.id_menu = m.id_menu
        WHERE dp.id_pesanan = ?
    `, [pesanan.id_pesanan]);

    if (detailRows.length === 0) {
        return { ada: false, teks: `Pesanan #${pesanan.id_pesanan} masih kosong (Rp0).` };
    }

    let teks = `*PESANAN AKTIF (#${pesanan.id_pesanan})*\n`;
    teks += `Pemesan: ${pesanan.nama_pemesan}\n\n`;

    detailRows.forEach((item) => {
        teks += `• ID Detail *${item.id_detail}* | ${item.nama_menu} (${item.jumlah}x) = Rp${item.subtotal.toLocaleString('id-ID')}\n`;
    });

    teks += `\n*Total Tagihan: Rp${pesanan.total_harga.toLocaleString('id-ID')}*`;
    return { ada: true, teks };
}

async function prosesBeli(chatId, namaPemesan, idMenu, jumlah) {
    const [pesananRows] = await pool.query(
        'SELECT id_pesanan FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
        [chatId]
    );

    let idPesanan;
    if (pesananRows.length === 0) {
        const [res] = await pool.query(
            'INSERT INTO pesanan (chat_id, nama_pemesan) VALUES (?, ?)',
            [chatId, namaPemesan || 'Pelanggan']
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
}

async function prosesUbah(chatId, idDetail, jumlahBaru) {
    const [cek] = await pool.query(`
        SELECT dp.id_detail, dp.id_pesanan
        FROM detail_pesanan dp
        JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
        WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
    `, [idDetail, chatId]);

    if (cek.length === 0) {
        return kirimPesanAman(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`);
    }

    await pool.query(
        'UPDATE detail_pesanan SET jumlah = ? WHERE id_detail = ? AND id_pesanan = ?',
        [jumlahBaru, idDetail, cek[0].id_pesanan]
    );

    const balasanTrigger = await ambilPesanTrigger(chatId);
    await kirimPesanAman(chatId, balasanTrigger);
}

async function prosesHapus(chatId, idDetail) {
    const [cek] = await pool.query(`
        SELECT dp.id_detail, dp.id_pesanan
        FROM detail_pesanan dp
        JOIN pesanan p ON dp.id_pesanan = p.id_pesanan
        WHERE dp.id_detail = ? AND p.chat_id = ? AND p.status = "Aktif"
    `, [idDetail, chatId]);

    if (cek.length === 0) {
        return kirimPesanAman(chatId, `ID Detail *${idDetail}* tidak ditemukan pada pesanan aktif Anda.`);
    }

    await pool.query(
        'DELETE FROM detail_pesanan WHERE id_detail = ? AND id_pesanan = ?',
        [idDetail, cek[0].id_pesanan]
    );

    const balasanTrigger = await ambilPesanTrigger(chatId);
    await kirimPesanAman(chatId, balasanTrigger);
}

// ==========================================
// TAMPILAN TOMBOL UTAMA
// ==========================================
async function kirimMenuUtama(chatId) {
    userState.delete(chatId);

    const teks = [
        'MYSQL MANAGEMENT SYSTEM - DB KAFE',
        '',
        'Selamat datang!',
        'Silakan pilih operasi database:'
    ].join('\n');

    await kirimPesanAman(chatId, teks, {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '📋 MENU', callback_data: 'op_menu' },
                    { text: '➕ BELI', callback_data: 'op_beli' }
                ],
                [
                    { text: '✏️ UBAH', callback_data: 'op_ubah' },
                    { text: '🗑️ HAPUS', callback_data: 'op_hapus' }
                ],
                [
                    { text: '🧾 PESANAN', callback_data: 'op_pesanan' },
                    { text: '🔍 SEARCH', callback_data: 'op_search' }
                ],
                [
                    { text: '🛠️ STATUS DB', callback_data: 'op_status_db' },
                    { text: '📊 DAFTAR TABEL', callback_data: 'op_daftar_tabel' }
                ]
            ]
        }
    });
}

// ==========================================
// HANDLER COMMANDS
// ==========================================
bot.onText(/^\/(start|help|menu)(?:@\w+)?$/, async (msg) => {
    await kirimMenuUtama(msg.chat.id);
});

bot.onText(/^\/batal(?:@\w+)?$/, async (msg) => {
    userState.delete(msg.chat.id);
    await kirimPesanAman(msg.chat.id, 'Input dibatalkan. Kembali ke menu utama.');
    await kirimMenuUtama(msg.chat.id);
});

bot.onText(/^\/katalog(?:@\w+)?$/, async (msg) => {
    try {
        await tampilkanDaftarMenu(msg.chat.id);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/cari(?:@\w+)?(?:\s+(.+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    const keyword = match[1] ? match[1].trim() : '';
    if (!keyword) {
        userState.set(chatId, { step: 'WAIT_SEARCH' });
        return kirimPesanAman(chatId, 'Silakan ketik kata kunci menu yang ingin dicari (contoh: kopi atau Makanan). Ketik /batal untuk membatalkan.');
    }
    try {
        await cariMenu(chatId, keyword);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/pesanan(?:@\w+)?$/, async (msg) => {
    try {
        const ringkasan = await ambilRingkasanPesananAktif(msg.chat.id);
        await kirimPesanAman(msg.chat.id, ringkasan.teks);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/beli(?:@\w+)?(?:\s+(\d+)\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        userState.set(chatId, { step: 'WAIT_BELI' });
        return kirimPesanAman(chatId, 'Masukkan [id_menu] [jumlah]\nContoh: 1 2\n\n_(Ketik /batal untuk membatalkan)_');
    }

    try {
        await prosesBeli(chatId, msg.from.first_name, parseInt(match[1], 10), parseInt(match[2], 10));
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/ubah(?:@\w+)?(?:\s+(\d+)\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        const ringkasan = await ambilRingkasanPesananAktif(chatId);
        userState.set(chatId, { step: 'WAIT_UBAH' });
        return kirimPesanAman(
            chatId,
            `${ringkasan.teks}\n\nMasukkan \`[id_detail] [jumlah_baru]\`\nContoh: \`1 3\`\n\n_(Ketik \`/batal\` untuk membatalkan)_`
        );
    }

    try {
        await prosesUbah(chatId, parseInt(match[1], 10), parseInt(match[2], 10));
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/hapus(?:@\w+)?(?:\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1]) {
        const ringkasan = await ambilRingkasanPesananAktif(chatId);
        userState.set(chatId, { step: 'WAIT_HAPUS' });
        return kirimPesanAman(
            chatId,
            `${ringkasan.teks}\n\nMasukkan \`[id_detail]\` yang ingin dihapus\nContoh: \`1\`\n\n_(Ketik \`/batal\` untuk membatalkan)_`
        );
    }

    try {
        await prosesHapus(chatId, parseInt(match[1], 10));
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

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
        await pool.query('UPDATE pesanan SET status = "Selesai" WHERE id_pesanan = ?', [pesanan.id_pesanan]);

        await kirimPesanAman(
            chatId,
            `✅ Pesanan *#${pesanan.id_pesanan}* telah ditandai *Selesai*.\nTotal akhir: *Rp${pesanan.total_harga.toLocaleString('id-ID')}*.`
        );
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

bot.onText(/^\/log(?:@\w+)?$/, async (msg) => {
    const chatId = msg.chat.id;
    try {
        const [logs] = await pool.query(
            'SELECT id_log, aksi, keterangan, waktu_perubahan FROM log_perubahan WHERE chat_id = ? ORDER BY id_log DESC LIMIT 10',
            [chatId]
        );

        if (logs.length === 0) {
            return kirimPesanAman(chatId, 'Belum ada riwayat perubahan yang tercatat di log.', {});
        }

        let teks = '📜 RIWAYAT LOG PERUBAHAN (10 TERAKHIR)\n\n';
        logs.forEach((log) => {
            const waktu = new Date(log.waktu_perubahan).toLocaleTimeString('id-ID');
            teks += `*[#${log.id_log} | ${log.aksi}]* (${waktu})\n${log.keterangan}\n\n`;
        });

        await kirimPesanAman(chatId, teks);
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error mengambil log: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// HANDLER TOMBOL INLINE KEYBOARD
// ==========================================
bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;

    try {
        await bot.answerCallbackQuery(query.id);

        switch (data) {
            case 'op_menu':
                userState.delete(chatId);
                await tampilkanDaftarMenu(chatId);
                break;

            case 'op_beli':
                userState.set(chatId, { step: 'WAIT_BELI' });
                await kirimPesanAman(
                    chatId,
                    '➕ INPUT BELI (Trigger INSERT)\n\nKetik [id_menu] [jumlah]\nContoh: 1 2\n\n_(Ketik /batal untuk membatalkan)_'
                );
                break;

            case 'op_ubah': {
                const ringkasan = await ambilRingkasanPesananAktif(chatId);
                userState.set(chatId, { step: 'WAIT_UBAH' });
                await kirimPesanAman(
                    chatId,
                    `✏️ *INPUT UBAH JUMLAH (Trigger UPDATE)*\n\n${ringkasan.teks}\n\nKetik \`[id_detail] [jumlah_baru]\`\nContoh: \`1 3\`\n\n_(Ketik \`/batal\` untuk membatalkan)_`
                );
                break;
            }

            case 'op_hapus': {
                const ringkasan = await ambilRingkasanPesananAktif(chatId);
                userState.set(chatId, { step: 'WAIT_HAPUS' });
                await kirimPesanAman(
                    chatId,
                    `🗑️ *INPUT HAPUS ITEM (Trigger DELETE)*\n\n${ringkasan.teks}\n\nKetik \`[id_detail]\` yang ingin dihapus\nContoh: \`1\`\n\n_(Ketik \`/batal\` untuk membatalkan)_`
                );
                break;
            }

            case 'op_pesanan': {
                userState.delete(chatId);
                const ringkasan = await ambilRingkasanPesananAktif(chatId);
                await kirimPesanAman(chatId, ringkasan.teks);
                break;
            }

            case 'op_search':
                userState.set(chatId, { step: 'WAIT_SEARCH' });
                await kirimPesanAman(
                    chatId,
                    '🔍 INPUT PENCARIAN MENU\n\nKetik nama menu atau kategori\nContoh: kopi atau Makanan\n\n_(Ketik /batal untuk membatalkan)_'
                );
                break;

            case 'op_status_db': {
                userState.delete(chatId);
                const [[dbInfo]] = await pool.query('SELECT DATABASE() AS db, VERSION() AS versi');
                const [[menuCount]] = await pool.query('SELECT COUNT(*) AS total FROM menu');
                const [[pesananCount]] = await pool.query('SELECT COUNT(*) AS total FROM pesanan');
                const [[logCount]] = await pool.query('SELECT COUNT(*) AS total FROM log_perubahan');

                const teks = [
                    '🛠️ STATUS DATABASE',
                    '',
                    `• Database: \`${dbInfo.db}\``,
                    `• Versi MySQL: \`${dbInfo.versi}\``,
                    `• Jumlah Menu: *${menuCount.total}* item`,
                    `• Total Transaksi Pesanan: *${pesananCount.total}*`,
                    `• Total Audit Log: *${logCount.total}* baris`
                ].join('\n');
                await kirimPesanAman(chatId, teks);
                break;
            }

            case 'op_daftar_tabel': {
                userState.delete(chatId);
                const [tables] = await pool.query('SHOW FULL TABLES');
                const daftar = tables.map((row) => {
                    const values = Object.values(row);
                    return `• \`${values[0]}\` (${values[1]})`;
                }).join('\n');

                await kirimPesanAman(chatId, `📊 *DAFTAR TABEL & VIEW*\n\n${daftar}`);
                break;
            }

            default:
                break;
        }
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// HANDLER INPUT TEKS BERDASARKAN TOMBOL YANG DIPILIH
// ==========================================
bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = (msg.text || '').trim();

    // Abaikan jika kosong atau merupakan command slash (/)
    if (!text || text.startsWith('/')) return;

    const state = userState.get(chatId);
    if (!state) return;

    try {
        if (state.step === 'WAIT_BELI') {
            const parts = text.split(/\s+/);
            const idMenu = parseInt(parts[0], 10);
            const jumlah = parseInt(parts[1], 10);

            if (parts.length < 2 || Number.isNaN(idMenu) || Number.isNaN(jumlah)) {
                return kirimPesanAman(chatId, 'Format input salah. Ketik [id_menu] [jumlah], contoh: 1 2 atau /batal.');
            }

            userState.delete(chatId);
            await prosesBeli(chatId, msg.from.first_name, idMenu, jumlah);
            return;
        }

        if (state.step === 'WAIT_UBAH') {
            const parts = text.split(/\s+/);
            const idDetail = parseInt(parts[0], 10);
            const jumlahBaru = parseInt(parts[1], 10);

            if (parts.length < 2 || Number.isNaN(idDetail) || Number.isNaN(jumlahBaru)) {
                return kirimPesanAman(chatId, 'Format input salah. Ketik [id_detail] [jumlah_baru], contoh: 1 3 atau /batal.');
            }

            userState.delete(chatId);
            await prosesUbah(chatId, idDetail, jumlahBaru);
            return;
        }

        if (state.step === 'WAIT_HAPUS') {
            const idDetail = parseInt(text, 10);

            if (Number.isNaN(idDetail)) {
                return kirimPesanAman(chatId, 'Input harus berupa angka id_detail, contoh: 1 atau /batal.');
            }

            userState.delete(chatId);
            await prosesHapus(chatId, idDetail);
            return;
        }

        if (state.step === 'WAIT_SEARCH') {
            userState.delete(chatId);
            await cariMenu(chatId, text);
        }
    } catch (err) {
        userState.delete(chatId);
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

console.log('Bot Telegram Kafe (Inline Keyboard + Guided Input) sedang berjalan...');

const shutdown = async () => {
    console.log('Menghentikan bot dan menutup koneksi database...');
    await bot.stopPolling();
    await pool.end();
    process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
