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

// Helper menampilkan daftar menu kafe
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

    teks += '\nKetik /beli [ID] [Jumlah] untuk memesan.';
    await kirimPesanAman(chatId, teks);
}

// ==========================================
// TAMPILAN TOMBOL UTAMA & FITUR LANJUTAN
// ==========================================
async function kirimMenuUtama(chatId) {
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
                    { text: '📋 SELECT', callback_data: 'op_select' },
                    { text: '➕ INSERT', callback_data: 'op_insert' }
                ],
                [
                    { text: '✏️ UPDATE', callback_data: 'op_update' },
                    { text: '🗑️ DELETE', callback_data: 'op_delete' }
                ],
                [
                    { text: '🔍 SEARCH', callback_data: 'op_search' }
                ],
                [
                    { text: '⚙️ FITUR LANJUTAN', callback_data: 'op_fitur' }
                ],
                [
                    { text: '🛠️ STATUS DB', callback_data: 'op_status_db' },
                    { text: '📊 DAFTAR TABEL', callback_data: 'op_daftar_tabel' }
                ]
            ]
        }
    });
}

async function kirimMenuFitur(chatId) {
    const teks = [
        'MENU FITUR LANJUTAN DATABASE',
        'Pilih fitur:'
    ].join('\n');

    await kirimPesanAman(chatId, teks, {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: [
                [
                    { text: '⚙️ Daftar Trigger', callback_data: 'fitur_triggers' },
                    { text: '🧪 Uji 5 Trigger', callback_data: 'fitur_uji_trigger' }
                ],
                [
                    { text: '📜 Riwayat Log', callback_data: 'fitur_log' },
                    { text: '📊 Views (v_audit_log)', callback_data: 'fitur_views' }
                ],
                [
                    { text: '🧾 Pesanan Aktif', callback_data: 'fitur_pesanan' },
                    { text: '✅ Selesaikan Pesanan', callback_data: 'fitur_selesai' }
                ],
                [
                    { text: '⬅️ Kembali ke Menu Utama', callback_data: 'op_menu_utama' }
                ]
            ]
        }
    });
}

// ==========================================
// 0. /start, /help, /menu, & /fitur
// ==========================================
bot.onText(/^\/(start|help|menu)(?:@\w+)?$/, async (msg) => {
    await kirimMenuUtama(msg.chat.id);
});

bot.onText(/^\/fitur(?:@\w+)?$/, async (msg) => {
    await kirimMenuFitur(msg.chat.id);
});

// ==========================================
// 1. /katalog (Lihat Daftar Menu Teks Langsung)
// ==========================================
bot.onText(/^\/katalog(?:@\w+)?$/, async (msg) => {
    try {
        await tampilkanDaftarMenu(msg.chat.id);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 2. /cari [kata_kunci] (Operasi SEARCH)
// ==========================================
bot.onText(/^\/cari(?:@\w+)?(?:\s+(.+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    const keyword = match[1] ? match[1].trim() : '';

    if (!keyword) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /cari [kata_kunci]\nContoh: /cari kopi atau /cari Makanan');
    }

    try {
        const pola = `%${keyword}%`;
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
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 3. /pesanan (Mengecek Daftar Pesanan Aktif)
// ==========================================
async function tampilkanPesananAktif(chatId) {
    const [pesananRows] = await pool.query(
        'SELECT * FROM pesanan WHERE chat_id = ? AND status = "Aktif" ORDER BY id_pesanan DESC LIMIT 1',
        [chatId]
    );

    if (pesananRows.length === 0) {
        return kirimPesanAman(chatId, 'Belum ada pesanan aktif. Ketik /beli [id_menu] [jumlah] untuk mulai memesan.');
    }

    const pesanan = pesananRows[0];
    const [detailRows] = await pool.query(`
        SELECT dp.id_detail, m.nama_menu, dp.jumlah, dp.subtotal 
        FROM detail_pesanan dp
        JOIN menu m ON dp.id_menu = m.id_menu
        WHERE dp.id_pesanan = ?
    `, [pesanan.id_pesanan]);

    if (detailRows.length === 0) {
        return kirimPesanAman(chatId, `Pesanan #${pesanan.id_pesanan} masih kosong (Rp0).`, {});
    }

    let teks = `*PESANAN AKTIF (#${pesanan.id_pesanan})*\n`;
    teks += `Pemesan: ${pesanan.nama_pemesan}\n\n`;

    detailRows.forEach((item) => {
        teks += `• ID Detail *${item.id_detail}* | ${item.nama_menu} (${item.jumlah}x) = Rp${item.subtotal.toLocaleString('id-ID')}\n`;
    });

    teks += `\n*Total Tagihan: Rp${pesanan.total_harga.toLocaleString('id-ID')}*`;
    teks += `\n\n_Gunakan ID Detail di atas untuk /ubah atau /hapus._`;

    await kirimPesanAman(chatId, teks);
}

bot.onText(/^\/pesanan(?:@\w+)?$/, async (msg) => {
    try {
        await tampilkanPesananAktif(msg.chat.id);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 4. /beli -> Menjalankan Trigger INSERT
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
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 5. /ubah -> Menjalankan Trigger UPDATE
// ==========================================
bot.onText(/^\/ubah(?:@\w+)?(?:\s+(\d+)\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1] || !match[2]) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /ubah [id_detail] [jumlah_baru]\nContoh: /ubah 1 3');
    }

    const idDetail = parseInt(match[1], 10);
    const jumlahBaru = parseInt(match[2], 10);

    try {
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
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 6. /hapus -> Menjalankan Trigger DELETE
// ==========================================
bot.onText(/^\/hapus(?:@\w+)?(?:\s+(\d+))?$/, async (msg, match) => {
    const chatId = msg.chat.id;
    if (!match[1]) {
        return kirimPesanAman(chatId, 'Format salah. Gunakan: /hapus [id_detail]\nContoh: /hapus 1');
    }

    const idDetail = parseInt(match[1], 10);

    try {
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
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Gagal (Ditolak Trigger):\n${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 7. /selesai -> Menyelesaikan Pesanan Aktif
// ==========================================
async function selesaikanPesananAktif(chatId) {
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
}

bot.onText(/^\/selesai(?:@\w+)?$/, async (msg) => {
    try {
        await selesaikanPesananAktif(msg.chat.id);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error Database: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 8. /log -> Menampilkan Riwayat Audit Log
// ==========================================
async function tampilkanLogPerubahan(chatId) {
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
}

bot.onText(/^\/log(?:@\w+)?$/, async (msg) => {
    try {
        await tampilkanLogPerubahan(msg.chat.id);
    } catch (err) {
        await kirimPesanAman(msg.chat.id, `❌ Error mengambil log: ${err.sqlMessage || err.message}`, {});
    }
});

// ==========================================
// 9. HANDLER TOMBOL INLINE KEYBOARD
// ==========================================
bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const data = query.data;

    try {
        await bot.answerCallbackQuery(query.id);

        switch (data) {
            case 'op_menu_utama':
                await kirimMenuUtama(chatId);
                break;

            case 'op_fitur':
                await kirimMenuFitur(chatId);
                break;

            case 'op_select':
                await tampilkanDaftarMenu(chatId);
                break;

            case 'op_insert':
                await kirimPesanAman(
                    chatId,
                    '➕ OPERASI INSERT (Trigger BEFORE & AFTER INSERT)\n\nKetik perintah:\n/beli [id_menu] [jumlah]\nContoh: /beli 1 2'
                );
                break;

            case 'op_update':
                await kirimPesanAman(
                    chatId,
                    '✏️ OPERASI UPDATE (Trigger BEFORE & AFTER UPDATE)\n\nCek ID Detail lewat /pesanan, lalu ketik:\n/ubah [id_detail] [jumlah_baru]\nContoh: /ubah 1 3'
                );
                break;

            case 'op_delete':
                await kirimPesanAman(
                    chatId,
                    '🗑️ OPERASI DELETE (Trigger AFTER DELETE)\n\nCek ID Detail lewat /pesanan, lalu ketik:\n/hapus [id_detail]\nContoh: /hapus 1'
                );
                break;

            case 'op_search':
                await kirimPesanAman(
                    chatId,
                    '🔍 OPERASI SEARCH (SELECT LIKE)\n\nKetik perintah:\n/cari [kata_kunci]\nContoh: /cari kopi atau /cari Makanan'
                );
                break;

            case 'op_status_db': {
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
                const [tables] = await pool.query('SHOW FULL TABLES');
                const daftar = tables.map((row) => {
                    const values = Object.values(row);
                    return `• \`${values[0]}\` (${values[1]})`;
                }).join('\n');

                await kirimPesanAman(chatId, `📊 *DAFTAR TABEL & VIEW*\n\n${daftar}`);
                break;
            }

            case 'fitur_triggers': {
                const [triggers] = await pool.query('SHOW TRIGGERS');
                const daftar = triggers
                    .map((t) => `• *${t.Trigger}*\n  _${t.Timing} ${t.Event}_ pada tabel \`${t.Table}\``)
                    .join('\n\n');

                await kirimPesanAman(chatId, `⚙️ *DAFTAR TRIGGER AKTIF (${triggers.length})*\n\n${daftar || 'Belum ada trigger.'}`);
                break;
            }

            case 'fitur_uji_trigger':
                await kirimPesanAman(
                    chatId,
                    [
                        '🧪 PANDUAN UJI 5 TRIGGER DATABASE',
                        '',
                        '1. BEFORE & AFTER INSERT:',
                        '   Ketik /beli 1 2 (cek stok berkurang & subtotal otomatis).',
                        '2. BEFORE & AFTER UPDATE:',
                        '   Ketik /pesanan untuk lihat id_detail, lalu /ubah [id_detail] 4.',
                        '3. AFTER DELETE:',
                        '   Ketik /hapus [id_detail] (cek stok kembali & total berkurang).'
                    ].join('\n')
                );
                break;

            case 'fitur_views': {
                const [views] = await pool.query('SELECT * FROM v_audit_log ORDER BY id_log DESC LIMIT 5');
                if (views.length === 0) {
                    await kirimPesanAman(chatId, 'View v_audit_log masih kosong. Lakukan transaksi /beli terlebih dahulu.');
                    break;
                }

                const isi = views
                    .map((v) => `#${v.id_log} | *${v.jenis_trigger}* | ${v.nama_menu}\nPorsi: ${v.porsi} | Stok: ${v.stok} | Total: ${v.total_harga}`)
                    .join('\n\n');

                await kirimPesanAman(chatId, `📊 *VIEW: v_audit_log (5 TERAKHIR)*\n\n${isi}`);
                break;
            }

            case 'fitur_log':
                await tampilkanLogPerubahan(chatId);
                break;

            case 'fitur_pesanan':
                await tampilkanPesananAktif(chatId);
                break;

            case 'fitur_selesai':
                await selesaikanPesananAktif(chatId);
                break;

            default:
                break;
        }
    } catch (err) {
        await kirimPesanAman(chatId, `❌ Error: ${err.sqlMessage || err.message}`, {});
    }
});

console.log('Bot Telegram Kafe (Inline Keyboard + Trigger Audit Log) sedang berjalan...');

const shutdown = async () => {
    console.log('Menghentikan bot dan menutup koneksi database...');
    await bot.stopPolling();
    await pool.end();
    process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
