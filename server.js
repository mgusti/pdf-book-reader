const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { loadEnv } = require('./env');

// Muat variabel dari file .env (jika ada) sebelum membaca process.env
loadEnv();

const { pool, ensureSchema, startKeepAlive, getServerTimeoutInfo } = require('./db');
const { createStorage, buildSafeFilename } = require('./storage');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_ENABLED = String(process.env.HTTPS_ENABLED || '').toLowerCase() === 'true';
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 443);
const SSL_KEY_PATH = process.env.SSL_KEY_PATH ? path.resolve(process.env.SSL_KEY_PATH) : '';
const SSL_CERT_PATH = process.env.SSL_CERT_PATH ? path.resolve(process.env.SSL_CERT_PATH) : '';
const SSL_CA_PATH = process.env.SSL_CA_PATH ? path.resolve(process.env.SSL_CA_PATH) : '';
const storage = createStorage();

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build')));
app.use('/cmaps', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'cmaps')));

// Serve uploaded PDFs (supports local folder or S3/MinIO backend)
app.get('/uploads/:filename', async (req, res, next) => {
  try {
    const filename = path.basename(req.params.filename || '');
    if (!filename) return res.status(400).end();

    const file = await storage.getFile(filename, req.headers.range);
    if (!file) return res.status(404).end();

    res.status(file.statusCode || 200);
    res.setHeader('Accept-Ranges', file.acceptRanges || 'bytes');
    res.setHeader('Content-Type', file.contentType || 'application/pdf');
    if (file.contentLength != null) res.setHeader('Content-Length', String(file.contentLength));
    if (file.contentRange) res.setHeader('Content-Range', file.contentRange);
    // Content-Disposition bisa ditambahkan bila perlu; WebDAV/S3 sudah mengirim header own.
    if (storage.driver !== 'webdav') {
      res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
    }

    file.stream.on('error', next);
    file.stream.pipe(res);
  } catch (err) {
    next(err);
  }
});

const upload = multer({
  storage: storage.getMulterStorage(multer),
  limits: { fileSize: 150 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfExt = path.extname(file.originalname).toLowerCase() === '.pdf';
    if (!isPdfMime && !isPdfExt) {
      return cb(new Error('Hanya file PDF yang diperbolehkan.'));
    }
    cb(null, true);
  }
});

// List all books with bookmark count
app.get('/api/books', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        b.*,
        COUNT(bm.id) AS bookmark_count
      FROM books b
      LEFT JOIN bookmarks bm ON bm.book_id = b.id
      GROUP BY b.id
      ORDER BY COALESCE(b.last_read_at, b.created_at) DESC, b.id DESC
    `);
    res.json({ books: rows });
  } catch (err) {
    next(err);
  }
});

// Get single book + bookmarks
app.get('/api/books/:id', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }
    const [bookmarks] = await pool.query(
      'SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC',
      [bookId]
    );
    res.json({ book, bookmarks });
  } catch (err) {
    next(err);
  }
});

// Upload a new PDF book
app.post('/api/books/upload', upload.single('pdf'), async (req, res, next) => {
  let savedFilename = null;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File PDF tidak ditemukan.' });
    }

    const rawTitle = (req.body.title || '').trim();
    const fallbackTitle = path.basename(req.file.originalname, path.extname(req.file.originalname));
    const title = (rawTitle || fallbackTitle || 'Buku PDF').slice(0, 255);
    const totalPages = Math.max(0, Number.parseInt(req.body.total_pages, 10) || 0);

    // diskStorage already provides filename; memoryStorage (S3) needs one generated.
    if (!req.file.filename) {
      req.file.filename = buildSafeFilename(req.file.originalname);
    }

    const saved = await storage.saveFile(req.file);
    savedFilename = saved.filename;

    const [result] = await pool.query(
      `INSERT INTO books (title, filename, original_name, file_size, total_pages, last_page)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [title, saved.filename, saved.originalName, saved.size, totalPages]
    );

    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [result.insertId]);
    res.status(201).json({ book });
  } catch (err) {
    // Cleanup on failure (local temp file or uploaded S3 object)
    try {
      if (savedFilename) {
        await storage.deleteFile(savedFilename);
      } else if (req.file && req.file.path && fs.existsSync(req.file.path)) {
        fs.unlinkSync(req.file.path);
      }
    } catch (_) {
      // ignore cleanup errors
    }
    next(err);
  }
});

// Update reading progress & viewer preferences
app.patch('/api/books/:id/progress', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[existing]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!existing) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    const totalPages =
      req.body.total_pages !== undefined
        ? Math.max(0, Number.parseInt(req.body.total_pages, 10) || 0)
        : existing.total_pages;

    let lastPage =
      req.body.last_page !== undefined
        ? Math.max(1, Number.parseInt(req.body.last_page, 10) || 1)
        : existing.last_page;

    if (totalPages > 0 && lastPage > totalPages) {
      lastPage = totalPages;
    }

    const validViewModes = new Set(['portrait', 'landscape']);
    const viewMode = validViewModes.has(req.body.view_mode)
      ? req.body.view_mode
      : existing.view_mode;

    const validZoomModes = new Set(['fit-screen', 'fit-width', 'custom']);
    const zoomMode = validZoomModes.has(req.body.zoom_mode)
      ? req.body.zoom_mode
      : existing.zoom_mode;

    const zoomLevel =
      req.body.zoom_level !== undefined
        ? Math.min(3.0, Math.max(0.4, Number.parseFloat(req.body.zoom_level) || 1.0))
        : existing.zoom_level;

    await pool.query(
      `UPDATE books
       SET total_pages = ?,
           last_page = ?,
           view_mode = ?,
           zoom_mode = ?,
           zoom_level = ?,
           last_read_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [totalPages, lastPage, viewMode, zoomMode, zoomLevel, bookId]
    );

    const [[updated]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    res.json({ book: updated });
  } catch (err) {
    next(err);
  }
});

// Rename book title
app.patch('/api/books/:id/title', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const title = (req.body.title || '').trim().slice(0, 255);
    if (!title) {
      return res.status(400).json({ error: 'Judul buku tidak boleh kosong.' });
    }
    const [result] = await pool.query('UPDATE books SET title = ? WHERE id = ?', [title, bookId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    res.json({ book });
  } catch (err) {
    next(err);
  }
});

// Set or clear an optional video link for a book
app.patch('/api/books/:id/video', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[existing]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!existing) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    const raw = req.body.video_url;
    let videoUrl = null;
    if (raw !== null && raw !== undefined && String(raw).trim() !== '') {
      const value = String(raw).trim();
      if (value.length > 1000) {
        return res.status(400).json({ error: 'Tautan video terlalu panjang (maksimal 1000 karakter).' });
      }
      let parsed;
      try {
        parsed = new URL(value);
      } catch {
        return res.status(400).json({
          error: 'Format tautan video tidak valid. Gunakan alamat http:// atau https://'
        });
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return res.status(400).json({ error: 'Hanya tautan http:// atau https:// yang diperbolehkan.' });
      }
      videoUrl = parsed.toString();
    }

    // Tautan baru/berubah selalu dimulai dari status "belum dipelajari".
    const resetStudied = videoUrl !== existing.video_url;
    await pool.query(
      `UPDATE books
       SET video_url = ?,
           video_studied_at = CASE WHEN ? THEN NULL ELSE video_studied_at END
       WHERE id = ?`,
      [videoUrl, resetStudied, bookId]
    );

    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    res.json({ book });
  } catch (err) {
    next(err);
  }
});

// Mark/unmark the video link as studied
app.patch('/api/books/:id/video/studied', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[existing]] = await pool.query('SELECT id, video_url FROM books WHERE id = ?', [bookId]);
    if (!existing) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }
    if (!existing.video_url) {
      return res.status(400).json({ error: 'Buku ini belum memiliki tautan video.' });
    }

    const studied = req.body.studied !== false;
    await pool.query(
      `UPDATE books SET video_studied_at = ${studied ? 'CURRENT_TIMESTAMP' : 'NULL'} WHERE id = ?`,
      [bookId]
    );

    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    res.json({ book });
  } catch (err) {
    next(err);
  }
});

// Delete a book and its PDF file
app.delete('/api/books/:id', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    await pool.query('DELETE FROM books WHERE id = ?', [bookId]);

    try {
      await storage.deleteFile(book.filename);
    } catch (err) {
      // Jangan gagalkan penghapusan record kalau file storage sudah tidak ada / gagal dihapus.
      console.warn('Gagal menghapus file dari storage:', err.message || err);
    }

    res.json({ success: true, deletedId: bookId });
  } catch (err) {
    next(err);
  }
});

// List bookmarks for a book
app.get('/api/books/:id/bookmarks', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [bookmarks] = await pool.query(
      'SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC',
      [bookId]
    );
    res.json({ bookmarks });
  } catch (err) {
    next(err);
  }
});

// Add or update a bookmark on a page
app.post('/api/books/:id/bookmarks', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const pageNumber = Math.max(1, Number.parseInt(req.body.page_number, 10) || 1);
    const label = (req.body.label || `Halaman ${pageNumber}`).trim().slice(0, 255);

    const [[book]] = await pool.query('SELECT id FROM books WHERE id = ?', [bookId]);
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    await pool.query(
      `INSERT INTO bookmarks (book_id, page_number, label)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE label = VALUES(label)`,
      [bookId, pageNumber, label]
    );

    const [bookmarks] = await pool.query(
      'SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC',
      [bookId]
    );
    res.status(201).json({ bookmarks });
  } catch (err) {
    next(err);
  }
});

// Remove a bookmark
app.delete('/api/books/:id/bookmarks/:bookmarkId', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const bookmarkId = Number(req.params.bookmarkId);
    await pool.query('DELETE FROM bookmarks WHERE id = ? AND book_id = ?', [bookmarkId, bookId]);
    const [bookmarks] = await pool.query(
      'SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC',
      [bookId]
    );
    res.json({ bookmarks });
  } catch (err) {
    next(err);
  }
});

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Ukuran file maksimal 150 MB.' });
    }
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: err.message || 'Terjadi kesalahan pada server.' });
});

function startServer() {
  const dbHost = process.env.DB_HOST || '127.0.0.1';
  const dbName = process.env.DB_NAME || 'pdf_book_reader';

  const onListening = async (label) => {
    console.log(label);
    console.log(`Terhubung ke MySQL: ${dbHost}/${dbName}`);
    console.log(`Storage: ${storage.describe()}`);

    // Jaga koneksi DB tetap hidup saat app idle (lokal).
    startKeepAlive();

    const info = await getServerTimeoutInfo();
    if (info && (info.wait_timeout || info.interactive_timeout)) {
      const wait = info.wait_timeout;
      const keepAliveMs = Number(process.env.DB_KEEPALIVE_MS || 60000);
      console.log(`[db] MySQL timeout server: wait_timeout=${wait}s, interactive_timeout=${info.interactive_timeout}s`);
      if (Number.isFinite(wait) && wait > 0 && keepAliveMs >= wait * 1000) {
        console.warn(`[db] Peringatan: DB_KEEPALIVE_MS (${keepAliveMs}ms) >= wait_timeout (${wait}s). Set DB_KEEPALIVE_MS lebih kecil agar koneksi tidak diputus saat idle.`);
      }
    }
  };

  if (HTTPS_ENABLED) {
    if (!SSL_KEY_PATH || !SSL_CERT_PATH) {
      throw new Error('HTTPS_ENABLED=true tetapi SSL_KEY_PATH / SSL_CERT_PATH belum diisi.');
    }
    if (!fs.existsSync(SSL_KEY_PATH)) {
      throw new Error(`SSL_KEY_PATH tidak ditemukan: ${SSL_KEY_PATH}`);
    }
    if (!fs.existsSync(SSL_CERT_PATH)) {
      throw new Error(`SSL_CERT_PATH tidak ditemukan: ${SSL_CERT_PATH}`);
    }

    const httpsOptions = {
      key: fs.readFileSync(SSL_KEY_PATH),
      cert: fs.readFileSync(SSL_CERT_PATH)
    };
    if (SSL_CA_PATH) {
      if (!fs.existsSync(SSL_CA_PATH)) {
        throw new Error(`SSL_CA_PATH tidak ditemukan: ${SSL_CA_PATH}`);
      }
      httpsOptions.ca = fs.readFileSync(SSL_CA_PATH);
    }

    https.createServer(httpsOptions, app).listen(HTTPS_PORT, HOST, () => {
      void onListening(`PDF Book Reader (HTTPS) berjalan di https://localhost:${HTTPS_PORT}\nListening di ${HOST}:${HTTPS_PORT} (TCP)`);
    });
    return;
  }

  app.listen(PORT, HOST, () => {
    void onListening(`PDF Book Reader berjalan di http://localhost:${PORT}\nListening di ${HOST}:${PORT}`);
  });
}

ensureSchema()
  .then(() => {
    startServer();
  })
  .catch((err) => {
    console.error('Gagal menginisialisasi database / server:', err.message || err);
    console.error('Periksa konfigurasi .env (DB_HOST/PORT/USER/PASSWORD/NAME, DB_CONNECT_TIMEOUT, HTTPS_*, SSL_*).');
    process.exit(1);
  });
