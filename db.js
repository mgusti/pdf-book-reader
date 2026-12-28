const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { loadEnv } = require('./env');

// Load .env before reading process.env
loadEnv();

function buildSslConfig() {
  const sslEnabled = String(process.env.DB_SSL || '').toLowerCase() === 'true';
  if (!sslEnabled) return undefined;

  const rejectUnauthorized =
    String(process.env.DB_SSL_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';

  const ssl = { rejectUnauthorized };

  const caPath = process.env.DB_SSL_CA_PATH;
  if (caPath) {
    const resolved = path.isAbsolute(caPath) ? caPath : path.join(__dirname, caPath);
    ssl.ca = fs.readFileSync(resolved, 'utf8');
  }

  return ssl;
}

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'pdf_book_reader',
  waitForConnections: true,
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 10),
  queueLimit: 0,
  // Default 30s: beberapa MySQL remote lambat mengirim handshake awal (DNS/reverse lookup).
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT || 30000),
  // Jaga koneksi TCP tetap hidup agar tidak diputus NAT/firewall saat idle.
  enableKeepAlive: true,
  keepAliveInitialDelay: Number(process.env.DB_KEEPALIVE_INITIAL_DELAY_MS || 10000),
  // Biarkan koneksi pool tetap tersedia (default 0 = tidak ditutup otomatis oleh client).
  // Keepalive ping di bawah yang menjaga koneksi tetap "hidup" saat idle.
  idleTimeout: Number(process.env.DB_IDLE_TIMEOUT_MS || 0),
  maxIdle: Number(process.env.DB_MAX_IDLE || 10),
  ssl: buildSslConfig()
});

// Ping berkala supaya koneksi pool tidak "idle" terlalu lama lalu diputus oleh MySQL server
// (wait_timeout) / firewall. Default 60 detik; set DB_KEEPALIVE_MS=0 untuk menonaktifkan.
let keepAliveTimer = null;
function startKeepAlive() {
  const ms = Number(process.env.DB_KEEPALIVE_MS || 60000);
  if (!Number.isFinite(ms) || ms <= 0 || keepAliveTimer) return;
  keepAliveTimer = setInterval(async () => {
    try {
      await pool.query('SELECT 1');
    } catch (err) {
      console.warn('[db] keepalive ping gagal (akan dicoba lagi):', err.message || err);
    }
  }, ms);
  // Jangan mencegah proses exit kalau suatu saat dipakai sebagai script.
  if (typeof keepAliveTimer.unref === 'function') keepAliveTimer.unref();
}

async function getServerTimeoutInfo() {
  try {
    const [rows] = await pool.query(
      "SHOW VARIABLES WHERE Variable_name IN ('wait_timeout','interactive_timeout')"
    );
    const info = {};
    for (const row of rows) info[row.Variable_name] = Number(row.Value);
    return info;
  } catch (_) {
    return null;
  }
}

async function ensureSchema() {
  const conn = await pool.getConnection();
  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS books (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        filename VARCHAR(255) NULL DEFAULT NULL,
        original_name VARCHAR(255) NULL DEFAULT NULL,
        file_size BIGINT NOT NULL DEFAULT 0,
        total_pages INT NOT NULL DEFAULT 0,
        last_page INT NOT NULL DEFAULT 1,
        view_mode ENUM('portrait', 'landscape') NOT NULL DEFAULT 'landscape',
        zoom_mode ENUM('fit-screen', 'fit-width', 'custom') NOT NULL DEFAULT 'fit-screen',
        zoom_level DECIMAL(4,2) NOT NULL DEFAULT 1.00,
        video_url VARCHAR(1000) NULL DEFAULT NULL,
        video_studied_at TIMESTAMP NULL DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_read_at TIMESTAMP NULL DEFAULT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS book_parts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        book_id INT NOT NULL,
        filename VARCHAR(255) NOT NULL UNIQUE,
        original_name VARCHAR(255) NOT NULL,
        file_size BIGINT NOT NULL DEFAULT 0,
        total_pages INT NOT NULL DEFAULT 0,
        sort_order INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_book_parts_book
          FOREIGN KEY (book_id) REFERENCES books(id)
          ON DELETE CASCADE,
        KEY idx_book_parts_book_order (book_id, sort_order, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Migrasi kolom video untuk database yang sudah ada sebelumnya.
    const [videoColumns] = await conn.query(`
      SELECT COLUMN_NAME
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'books'
        AND COLUMN_NAME IN ('video_url', 'video_studied_at')
    `);
    const existingVideoColumns = new Set(videoColumns.map((row) => row.COLUMN_NAME));
    if (!existingVideoColumns.has('video_url')) {
      await conn.query('ALTER TABLE books ADD COLUMN video_url VARCHAR(1000) NULL DEFAULT NULL');
    }
    if (!existingVideoColumns.has('video_studied_at')) {
      await conn.query('ALTER TABLE books ADD COLUMN video_studied_at TIMESTAMP NULL DEFAULT NULL');
    }

    // Migrasi: izinkan entri buku tanpa file PDF (judul/video dulu, PDF menyusul).
    const [fileColumns] = await conn.query(`
      SELECT COLUMN_NAME, IS_NULLABLE
      FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'books'
        AND COLUMN_NAME IN ('filename', 'original_name')
    `);
    const nullable = Object.fromEntries(fileColumns.map((row) => [row.COLUMN_NAME, row.IS_NULLABLE]));
    if (nullable.filename === 'NO') {
      await conn.query('ALTER TABLE books MODIFY COLUMN filename VARCHAR(255) NULL DEFAULT NULL');
    }
    if (nullable.original_name === 'NO') {
      await conn.query('ALTER TABLE books MODIFY COLUMN original_name VARCHAR(255) NULL DEFAULT NULL');
    }
    // Lepas UNIQUE lama pada books.filename agar tiap part di book_parts menjadi sumber kebenaran.
    const [uniqueIndexes] = await conn.query(
      "SHOW INDEX FROM books WHERE Key_name = 'filename' AND Non_unique = 0"
    );
    if (uniqueIndexes.length > 0) {
      await conn.query('ALTER TABLE books DROP INDEX filename');
    }

    // Migrasi: pindahkan PDF existing ke book_parts (urutan upload = sort_order).
    const [legacyBooks] = await conn.query(
      "SELECT id, filename, original_name, file_size, total_pages FROM books WHERE filename IS NOT NULL AND filename <> ''"
    );
    for (const b of legacyBooks) {
      const [[alreadyMigrated]] = await conn.query(
        'SELECT id FROM book_parts WHERE filename = ?',
        [b.filename]
      );
      if (alreadyMigrated) continue;
      const [[maxRow]] = await conn.query(
        'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM book_parts WHERE book_id = ?',
        [b.id]
      );
      await conn.query(
        `INSERT INTO book_parts (book_id, filename, original_name, file_size, total_pages, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          b.id,
          b.filename,
          b.original_name || b.filename,
          b.file_size || 0,
          b.total_pages || 0,
          (maxRow?.maxOrder ?? -1) + 1
        ]
      );
    }

    await conn.query(`
      CREATE TABLE IF NOT EXISTS bookmarks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        book_id INT NOT NULL,
        page_number INT NOT NULL,
        label VARCHAR(255) NOT NULL DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT fk_bookmarks_book
          FOREIGN KEY (book_id) REFERENCES books(id)
          ON DELETE CASCADE,
        UNIQUE KEY uq_book_page (book_id, page_number)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } finally {
    conn.release();
  }
}

module.exports = { pool, ensureSchema, startKeepAlive, getServerTimeoutInfo };
