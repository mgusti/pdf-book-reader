const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { loadEnv } = require('./env');

// Muat variabel dari file .env (jika ada) sebelum membaca process.env
loadEnv();

const { pool, ensureSchema } = require('./db');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const UPLOAD_DIR = path.join(__dirname, 'uploads');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build')));
app.use('/cmaps', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'cmaps')));
app.use('/uploads', express.static(UPLOAD_DIR));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    const safeBase = path
      .basename(file.originalname, path.extname(file.originalname))
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60);
    cb(null, `${uniqueSuffix}-${safeBase || 'book'}.pdf`);
  }
});

const upload = multer({
  storage,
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
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'File PDF tidak ditemukan.' });
    }

    const rawTitle = (req.body.title || '').trim();
    const fallbackTitle = path.basename(req.file.originalname, path.extname(req.file.originalname));
    const title = (rawTitle || fallbackTitle || 'Buku PDF').slice(0, 255);
    const totalPages = Math.max(0, Number.parseInt(req.body.total_pages, 10) || 0);

    const [result] = await pool.query(
      `INSERT INTO books (title, filename, original_name, file_size, total_pages, last_page)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [title, req.file.filename, req.file.originalname, req.file.size, totalPages]
    );

    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [result.insertId]);
    res.status(201).json({ book });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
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

// Delete a book and its PDF file
app.delete('/api/books/:id', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    await pool.query('DELETE FROM books WHERE id = ?', [bookId]);

    const filePath = path.join(UPLOAD_DIR, book.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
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

ensureSchema()
  .then(() => {
    app.listen(PORT, () => {
      const dbHost = process.env.DB_HOST || '127.0.0.1';
      const dbName = process.env.DB_NAME || 'pdf_book_reader';
      console.log(`PDF Book Reader berjalan di http://localhost:${PORT}`);
      console.log(`Terhubung ke MySQL: ${dbHost}/${dbName}`);
    });
  })
  .catch((err) => {
    console.error('Gagal menginisialisasi database MySQL:', err.message || err);
    console.error('Periksa konfigurasi .env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, DB_SSL).');
    process.exit(1);
  });
