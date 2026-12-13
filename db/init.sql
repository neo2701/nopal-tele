CREATE DATABASE IF NOT EXISTS db_kafe
    CHARACTER SET = utf8mb4
    COLLATE = utf8mb4_unicode_ci;

USE db_kafe;

SET NAMES utf8mb4;
SET CHARACTER SET utf8mb4;

-- ==========================================
-- BERSIHKAN TABEL, VIEW, & TRIGGER LAMA
-- ==========================================
DROP VIEW IF EXISTS v_audit_log;
DROP TRIGGER IF EXISTS trg_before_insert_detail;
DROP TRIGGER IF EXISTS trg_after_insert_detail;
DROP TRIGGER IF EXISTS trg_before_update_detail;
DROP TRIGGER IF EXISTS trg_after_update_detail;
DROP TRIGGER IF EXISTS trg_after_delete_detail;

DROP TABLE IF EXISTS log_perubahan;
DROP TABLE IF EXISTS detail_pesanan;
DROP TABLE IF EXISTS pesanan;
DROP TABLE IF EXISTS menu;

-- ==========================================
-- 1. TABEL MENU
-- ==========================================
CREATE TABLE menu (
    id_menu INT AUTO_INCREMENT PRIMARY KEY,
    nama_menu VARCHAR(100) NOT NULL,
    kategori ENUM('Makanan', 'Minuman', 'Snack') NOT NULL,
    harga INT NOT NULL,
    stok INT NOT NULL DEFAULT 50
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- 2. TABEL PESANAN (Header Transaksi)
-- ==========================================
CREATE TABLE pesanan (
    id_pesanan INT AUTO_INCREMENT PRIMARY KEY,
    chat_id BIGINT NOT NULL,
    nama_pemesan VARCHAR(100) NOT NULL,
    total_harga INT NOT NULL DEFAULT 0,
    status ENUM('Aktif', 'Selesai') DEFAULT 'Aktif',
    waktu_pesan TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- 3. TABEL DETAIL PESANAN (Item yang Dibeli)
-- ==========================================
CREATE TABLE detail_pesanan (
    id_detail INT AUTO_INCREMENT PRIMARY KEY,
    id_pesanan INT NOT NULL,
    id_menu INT NOT NULL,
    jumlah INT NOT NULL,
    subtotal INT NOT NULL DEFAULT 0,
    FOREIGN KEY (id_pesanan) REFERENCES pesanan(id_pesanan) ON DELETE CASCADE,
    FOREIGN KEY (id_menu) REFERENCES menu(id_menu)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- 4. TABEL LOG PERUBAHAN (Audit Log + Pesan Interaktif Bot)
-- ==========================================
CREATE TABLE log_perubahan (
    id_log INT AUTO_INCREMENT PRIMARY KEY,
    chat_id BIGINT NOT NULL,
    id_pesanan INT NOT NULL,
    id_menu INT NOT NULL,
    aksi ENUM('INSERT', 'UPDATE', 'DELETE') NOT NULL,
    jumlah_lama INT DEFAULT 0,
    jumlah_baru INT DEFAULT 0,
    stok_lama INT NOT NULL,
    stok_baru INT NOT NULL,
    total_lama INT NOT NULL,
    total_baru INT NOT NULL,
    keterangan TEXT NOT NULL,
    pesan_bot TEXT NOT NULL,
    waktu_perubahan TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==========================================
-- 5. VIEW AUDIT LOG (Untuk Cek Riwayat di SQL)
-- ==========================================
CREATE VIEW v_audit_log AS
SELECT 
    l.id_log,
    l.waktu_perubahan,
    p.nama_pemesan,
    l.aksi AS jenis_trigger,
    m.nama_menu,
    CONCAT(l.jumlah_lama, ' -> ', l.jumlah_baru) AS porsi,
    CONCAT(l.stok_lama, ' -> ', l.stok_baru) AS stok,
    CONCAT('Rp', FORMAT(l.total_lama, 0), ' -> Rp', FORMAT(l.total_baru, 0)) AS total_harga,
    l.keterangan
FROM log_perubahan l
JOIN pesanan p ON l.id_pesanan = p.id_pesanan
JOIN menu m ON l.id_menu = m.id_menu;

-- ==========================================
-- 6. TRIGGER INSERT, UPDATE, DELETE
-- ==========================================
DELIMITER //

-- A. TRIGGER INSERT
CREATE TRIGGER trg_before_insert_detail
BEFORE INSERT ON detail_pesanan
FOR EACH ROW
BEGIN
    DECLARE v_harga INT;
    DECLARE v_stok INT;

    SELECT harga, stok INTO v_harga, v_stok
    FROM menu WHERE id_menu = NEW.id_menu;

    IF v_harga IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Menu dengan ID tersebut tidak ditemukan!';
    END IF;

    IF NEW.jumlah <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Jumlah pesanan minimal 1 porsi!';
    END IF;

    IF v_stok < NEW.jumlah THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Maaf, stok menu tidak mencukupi!';
    END IF;

    SET NEW.subtotal = v_harga * NEW.jumlah;
END //

CREATE TRIGGER trg_after_insert_detail
AFTER INSERT ON detail_pesanan
FOR EACH ROW
BEGIN
    DECLARE v_nama_menu VARCHAR(100);
    DECLARE v_stok_lama INT;
    DECLARE v_stok_baru INT;
    DECLARE v_total_lama INT;
    DECLARE v_total_baru INT;
    DECLARE v_chat_id BIGINT;
    DECLARE v_ket TEXT;
    DECLARE v_pesan TEXT;

    SELECT nama_menu, stok INTO v_nama_menu, v_stok_lama FROM menu WHERE id_menu = NEW.id_menu;
    SELECT chat_id, total_harga INTO v_chat_id, v_total_lama FROM pesanan WHERE id_pesanan = NEW.id_pesanan;

    SET v_stok_baru = v_stok_lama - NEW.jumlah;
    SET v_total_baru = v_total_lama + NEW.subtotal;

    UPDATE pesanan SET total_harga = v_total_baru WHERE id_pesanan = NEW.id_pesanan;
    UPDATE menu SET stok = v_stok_baru WHERE id_menu = NEW.id_menu;

    SET v_ket = CONCAT('Menambah item ', v_nama_menu, ' (', NEW.jumlah, 'x). Stok: ', v_stok_lama, ' -> ', v_stok_baru, '. Total: Rp', FORMAT(v_total_lama, 0), ' -> Rp', FORMAT(v_total_baru, 0));
    SET v_pesan = CONCAT(
        '✅ TRIGGER INSERT BERHASIL\n',
        '• Menu: ', v_nama_menu, ' (', NEW.jumlah, 'x)\n',
        '• Subtotal: Rp', FORMAT(NEW.subtotal, 0), '\n',
        '• Update Stok: ', v_stok_lama, ' ➡️ ', v_stok_baru, '\n',
        '• Total Tagihan: Rp', FORMAT(v_total_lama, 0), ' ➡️ Rp', FORMAT(v_total_baru, 0), ''
    );

    INSERT INTO log_perubahan (
        chat_id, id_pesanan, id_menu, aksi,
        jumlah_lama, jumlah_baru, stok_lama, stok_baru,
        total_lama, total_baru, keterangan, pesan_bot
    ) VALUES (
        v_chat_id, NEW.id_pesanan, NEW.id_menu, 'INSERT',
        0, NEW.jumlah, v_stok_lama, v_stok_baru,
        v_total_lama, v_total_baru, v_ket, v_pesan
    );
END //

-- B. TRIGGER UPDATE
CREATE TRIGGER trg_before_update_detail
BEFORE UPDATE ON detail_pesanan
FOR EACH ROW
BEGIN
    DECLARE v_harga INT;
    DECLARE v_stok INT;
    DECLARE v_selisih INT;

    IF NEW.jumlah <= 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Jumlah baru minimal 1! Gunakan /hapus jika ingin membatalkan item.';
    END IF;

    SELECT harga, stok INTO v_harga, v_stok
    FROM menu WHERE id_menu = NEW.id_menu;

    SET v_selisih = NEW.jumlah - OLD.jumlah;

    IF v_stok < v_selisih THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stok menu tidak mencukupi untuk penambahan jumlah tersebut!';
    END IF;

    SET NEW.subtotal = v_harga * NEW.jumlah;
END //

CREATE TRIGGER trg_after_update_detail
AFTER UPDATE ON detail_pesanan
FOR EACH ROW
BEGIN
    DECLARE v_nama_menu VARCHAR(100);
    DECLARE v_stok_lama INT;
    DECLARE v_stok_baru INT;
    DECLARE v_total_lama INT;
    DECLARE v_total_baru INT;
    DECLARE v_chat_id BIGINT;
    DECLARE v_ket TEXT;
    DECLARE v_pesan TEXT;

    SELECT nama_menu, stok INTO v_nama_menu, v_stok_lama FROM menu WHERE id_menu = NEW.id_menu;
    SELECT chat_id, total_harga INTO v_chat_id, v_total_lama FROM pesanan WHERE id_pesanan = NEW.id_pesanan;

    SET v_stok_baru = v_stok_lama + OLD.jumlah - NEW.jumlah;
    SET v_total_baru = v_total_lama - OLD.subtotal + NEW.subtotal;

    UPDATE pesanan SET total_harga = v_total_baru WHERE id_pesanan = NEW.id_pesanan;
    UPDATE menu SET stok = v_stok_baru WHERE id_menu = NEW.id_menu;

    SET v_ket = CONCAT('Mengubah ', v_nama_menu, ' dari ', OLD.jumlah, 'x -> ', NEW.jumlah, 'x. Stok: ', v_stok_lama, ' -> ', v_stok_baru, '. Total: Rp', FORMAT(v_total_lama, 0), ' -> Rp', FORMAT(v_total_baru, 0));
    SET v_pesan = CONCAT(
        '🔄 TRIGGER UPDATE BERHASIL\n',
        '• Menu: ', v_nama_menu, '\n',
        '• Perubahan Porsi: ', OLD.jumlah, 'x ➡️ ', NEW.jumlah, 'x\n',
        '• Subtotal Baru: Rp', FORMAT(NEW.subtotal, 0), '\n',
        '• Update Stok: ', v_stok_lama, ' ➡️ ', v_stok_baru, '\n',
        '• Total Tagihan: Rp', FORMAT(v_total_lama, 0), ' ➡️ Rp', FORMAT(v_total_baru, 0), ''
    );

    INSERT INTO log_perubahan (
        chat_id, id_pesanan, id_menu, aksi,
        jumlah_lama, jumlah_baru, stok_lama, stok_baru,
        total_lama, total_baru, keterangan, pesan_bot
    ) VALUES (
        v_chat_id, NEW.id_pesanan, NEW.id_menu, 'UPDATE',
        OLD.jumlah, NEW.jumlah, v_stok_lama, v_stok_baru,
        v_total_lama, v_total_baru, v_ket, v_pesan
    );
END //

-- C. TRIGGER DELETE
CREATE TRIGGER trg_after_delete_detail
AFTER DELETE ON detail_pesanan
FOR EACH ROW
BEGIN
    DECLARE v_nama_menu VARCHAR(100);
    DECLARE v_stok_lama INT;
    DECLARE v_stok_baru INT;
    DECLARE v_total_lama INT;
    DECLARE v_total_baru INT;
    DECLARE v_chat_id BIGINT;
    DECLARE v_ket TEXT;
    DECLARE v_pesan TEXT;

    SELECT nama_menu, stok INTO v_nama_menu, v_stok_lama FROM menu WHERE id_menu = OLD.id_menu;
    SELECT chat_id, total_harga INTO v_chat_id, v_total_lama FROM pesanan WHERE id_pesanan = OLD.id_pesanan;

    SET v_stok_baru = v_stok_lama + OLD.jumlah;
    SET v_total_baru = v_total_lama - OLD.subtotal;

    UPDATE pesanan SET total_harga = v_total_baru WHERE id_pesanan = OLD.id_pesanan;
    UPDATE menu SET stok = v_stok_baru WHERE id_menu = OLD.id_menu;

    SET v_ket = CONCAT('Menghapus ', v_nama_menu, ' (', OLD.jumlah, 'x). Stok kembali: ', v_stok_lama, ' -> ', v_stok_baru, '. Total: Rp', FORMAT(v_total_lama, 0), ' -> Rp', FORMAT(v_total_baru, 0));
    SET v_pesan = CONCAT(
        '🗑️ TRIGGER DELETE BERHASIL\n',
        '• Menu Dihapus: ', v_nama_menu, ' (', OLD.jumlah, 'x)\n',
        '• Pengembalian Stok: ', v_stok_lama, ' ➡️ ', v_stok_baru, '\n',
        '• Total Tagihan: Rp', FORMAT(v_total_lama, 0), ' ➡️ Rp', FORMAT(v_total_baru, 0), ''
    );

    INSERT INTO log_perubahan (
        chat_id, id_pesanan, id_menu, aksi,
        jumlah_lama, jumlah_baru, stok_lama, stok_baru,
        total_lama, total_baru, keterangan, pesan_bot
    ) VALUES (
        v_chat_id, OLD.id_pesanan, OLD.id_menu, 'DELETE',
        OLD.jumlah, 0, v_stok_lama, v_stok_baru,
        v_total_lama, v_total_baru, v_ket, v_pesan
    );
END //

DELIMITER ;

-- ==========================================
-- 7. SEED DATA: 30 MENU (15 Makanan, 5 Minuman, 10 Snack)
-- ==========================================
INSERT INTO menu (nama_menu, kategori, harga, stok) VALUES
-- 15 Makanan
('Nasi Goreng Spesial', 'Makanan', 25000, 50),
('Nasi Goreng Seafood', 'Makanan', 30000, 50),
('Mie Goreng Jawa', 'Makanan', 22000, 50),
('Ayam Geprek Sambal Matah', 'Makanan', 23000, 50),
('Ayam Bakar Madu', 'Makanan', 28000, 50),
('Nasi Beef Teriyaki', 'Makanan', 35000, 50),
('Nasi Chicken Katsu', 'Makanan', 27000, 50),
('Spaghetti Carbonara', 'Makanan', 32000, 50),
('Spaghetti Bolognese', 'Makanan', 30000, 50),
('Mac and Cheese Original', 'Makanan', 28000, 50),
('Nasi Soto Ayam', 'Makanan', 20000, 50),
('Nasi Rawon', 'Makanan', 26000, 50),
('Kwetiau Goreng Sapi', 'Makanan', 29000, 50),
('Nasi Kulit Sambal Bawang', 'Makanan', 21000, 50),
('Rice Bowl Dori Sambal Dabu', 'Makanan', 27000, 50),

-- 5 Minuman
('Es Kopi Susu Gula Aren', 'Minuman', 18000, 100),
('Iced Americano', 'Minuman', 15000, 100),
('Matcha Latte', 'Minuman', 22000, 100),
('Lemon Tea', 'Minuman', 12000, 100),
('Chocolate Hazelnut', 'Minuman', 20000, 100),

-- 10 Snack
('French Fries', 'Snack', 15000, 60),
('Cireng Bumbu Rujak', 'Snack', 14000, 60),
('Tahu Crispy Lada Garam', 'Snack', 15000, 60),
('Pisang Bakar Coklat Keju', 'Snack', 18000, 60),
('Roti Bakar Kaya Toast', 'Snack', 17000, 60),
('Onion Rings', 'Snack', 16000, 60),
('Chicken Wings BBQ', 'Snack', 24000, 60),
('Sosis Bakar', 'Snack', 16000, 60),
('Dimsum Ayam (4 pcs)', 'Snack', 18000, 60),
('Churros Saus Coklat', 'Snack', 19000, 60);
