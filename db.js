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
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT || 10000),
  ssl: buildSslConfig()
});

async function ensureSchema() {
  const conn = await pool.getConnection();
  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS books (
        id INT AUTO_INCREMENT PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        filename VARCHAR(255) NOT NULL UNIQUE,
        original_name VARCHAR(255) NOT NULL,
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

module.exports = { pool, ensureSchema };
