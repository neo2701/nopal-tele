CREATE DATABASE IF NOT EXISTS db_kafe;
USE db_kafe;

-- 1. Tabel Menu
CREATE TABLE IF NOT EXISTS menu (
    id_menu INT AUTO_INCREMENT PRIMARY KEY,
    nama_menu VARCHAR(100) NOT NULL,
    kategori ENUM('Makanan', 'Minuman', 'Snack') NOT NULL,
    harga INT NOT NULL,
    stok INT NOT NULL DEFAULT 50
);

-- 2. Tabel Pesanan (Header Transaksi)
CREATE TABLE IF NOT EXISTS pesanan (
    id_pesanan INT AUTO_INCREMENT PRIMARY KEY,
    chat_id BIGINT NOT NULL,
    nama_pemesan VARCHAR(100) NOT NULL,
    total_harga INT NOT NULL DEFAULT 0,
    status ENUM('Aktif', 'Selesai') DEFAULT 'Aktif',
    waktu_pesan TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- 3. Tabel Detail Pesanan (Item yang dibeli)
CREATE TABLE IF NOT EXISTS detail_pesanan (
    id_detail INT AUTO_INCREMENT PRIMARY KEY,
    id_pesanan INT NOT NULL,
    id_menu INT NOT NULL,
    jumlah INT NOT NULL,
    subtotal INT NOT NULL,
    FOREIGN KEY (id_pesanan) REFERENCES pesanan(id_pesanan) ON DELETE CASCADE,
    FOREIGN KEY (id_menu) REFERENCES menu(id_menu)
);

-- ==========================================
-- TRIGGER INSERT, UPDATE, DELETE
-- ==========================================
DELIMITER //

-- Trigger INSERT: Tambah total_harga di pesanan & kurangi stok menu
CREATE TRIGGER trg_after_insert_detail
AFTER INSERT ON detail_pesanan
FOR EACH ROW
BEGIN
    UPDATE pesanan 
    SET total_harga = total_harga + NEW.subtotal 
    WHERE id_pesanan = NEW.id_pesanan;
    
    UPDATE menu 
    SET stok = stok - NEW.jumlah 
    WHERE id_menu = NEW.id_menu;
END //

-- Trigger UPDATE: Sesuaikan selisih total_harga & selisih stok menu
CREATE TRIGGER trg_after_update_detail
AFTER UPDATE ON detail_pesanan
FOR EACH ROW
BEGIN
    UPDATE pesanan 
    SET total_harga = total_harga - OLD.subtotal + NEW.subtotal 
    WHERE id_pesanan = NEW.id_pesanan;
    
    UPDATE menu 
    SET stok = stok + OLD.jumlah - NEW.jumlah 
    WHERE id_menu = NEW.id_menu;
END //

-- Trigger DELETE: Kurangi total_harga di pesanan & kembalikan stok menu
CREATE TRIGGER trg_after_delete_detail
AFTER DELETE ON detail_pesanan
FOR EACH ROW
BEGIN
    UPDATE pesanan 
    SET total_harga = total_harga - OLD.subtotal 
    WHERE id_pesanan = OLD.id_pesanan;
    
    UPDATE menu 
    SET stok = stok + OLD.jumlah 
    WHERE id_menu = OLD.id_menu;
END //

DELIMITER ;

-- ==========================================
-- SEED DATA: 30 MENU (15 Makanan, 5 Minuman, 10 Snack)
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
