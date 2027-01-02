const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const https = require('https');
const { spawn } = require('child_process');
const { loadEnv } = require('./env');

// Muat variabel dari file .env (jika ada) sebelum membaca process.env
loadEnv();

const { pool, ensureSchema, startKeepAlive, getServerTimeoutInfo } = require('./db');
const { createStorage, buildSafeFilename } = require('./storage');
const { ZipStreamWriter } = require('./zip-stream');

const app = express();
let activeServer = null;
const startedAt = Date.now();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const HTTPS_ENABLED = String(process.env.HTTPS_ENABLED || '').toLowerCase() === 'true';
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 443);
const SSL_KEY_PATH = process.env.SSL_KEY_PATH ? path.resolve(process.env.SSL_KEY_PATH) : '';
const SSL_CERT_PATH = process.env.SSL_CERT_PATH ? path.resolve(process.env.SSL_CERT_PATH) : '';
const SSL_CA_PATH = process.env.SSL_CA_PATH ? path.resolve(process.env.SSL_CA_PATH) : '';
const APP_DEBUG = String(process.env.APP_DEBUG || '').toLowerCase() === 'true';
const storage = createStorage();

const recentErrors = [];
function recordError(err, context = {}) {
  recentErrors.unshift({
    time: new Date().toISOString(),
    message: err?.message || String(err),
    code: err?.code || null,
    status: err?.status || null,
    stack: err?.stack || null,
    context
  });
  if (recentErrors.length > 50) recentErrors.length = 50;
}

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

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function getBookParts(conn, bookId) {
  const [parts] = await conn.query(
    'SELECT * FROM book_parts WHERE book_id = ? ORDER BY sort_order ASC, id ASC',
    [bookId]
  );
  return parts;
}

// Sinkronkan field ringkasan di books (filename = part pertama, total halaman & ukuran = gabungan)
async function syncBookSummary(conn, bookId) {
  const parts = await getBookParts(conn, bookId);
  const totalPages = parts.reduce((sum, p) => sum + (Number(p.total_pages) || 0), 0);
  const fileSize = parts.reduce((sum, p) => sum + (Number(p.file_size) || 0), 0);
  const first = parts[0] || null;
  const [[current]] = await conn.query('SELECT last_page FROM books WHERE id = ?', [bookId]);
  const lastPage = Math.max(1, Number(current?.last_page) || 1);

  await conn.query(
    `UPDATE books
     SET filename = ?, original_name = ?, file_size = ?, total_pages = ?, last_page = ?
     WHERE id = ?`,
    [
      first ? first.filename : null,
      first ? first.original_name : null,
      fileSize,
      totalPages,
      totalPages > 0 ? Math.min(lastPage, totalPages) : lastPage,
      bookId
    ]
  );
  return parts;
}

// Petakan ulang penanda (nomor halaman global) saat urutan/daftar part berubah.
async function remapBookmarks(conn, bookId, oldParts, newParts) {
  const rangeOf = (parts) => {
    let start = 1;
    return parts.map((p) => {
      const count = Math.max(0, Number(p.total_pages) || 0);
      const item = { id: p.id, start, end: start + count - 1, count };
      start += count;
      return item;
    });
  };

  const oldRanges = rangeOf(oldParts);
  const newRanges = rangeOf(newParts);
  const oldTotal = oldRanges.length ? oldRanges[oldRanges.length - 1].end : 0;
  const newTotal = newRanges.length ? newRanges[newRanges.length - 1].end : 0;
  if (oldTotal === 0 || newTotal === 0) return;

  const [bookmarks] = await conn.query('SELECT * FROM bookmarks WHERE book_id = ?', [bookId]);
  const mapped = [];
  for (const bm of bookmarks) {
    const oldPart = oldRanges.find((r) => bm.page_number >= r.start && bm.page_number <= r.end);
    if (!oldPart) continue;
    const localPage = bm.page_number - oldPart.start + 1;
    const newPart = newRanges.find((r) => r.id === oldPart.id);
    if (!newPart || localPage > newPart.count) continue;
    const newPage = newPart.start + localPage - 1;
    if (newPage <= newTotal) mapped.push({ page: newPage, label: bm.label });
  }

  await conn.query('DELETE FROM bookmarks WHERE book_id = ?', [bookId]);
  for (const m of mapped) {
    await conn.query(
      'INSERT INTO bookmarks (book_id, page_number, label) VALUES (?, ?, ?)',
      [bookId, m.page, m.label || `Halaman ${m.page}`]
    );
  }
}

async function cleanupFailedUpload(req, savedFilename) {
  try {
    if (savedFilename) {
      await storage.deleteFile(savedFilename);
    } else if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
  } catch (_) {
    // ignore cleanup errors
  }
}

// List all books with bookmark & part counts
app.get('/api/books', async (_req, res, next) => {
  try {
    const [rows] = await pool.query(`
      SELECT
        b.*,
        COUNT(DISTINCT bm.id) AS bookmark_count,
        (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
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

// Download all books as a streaming ZIP archive
function sanitizeZipFilenamePart(text, maxLen = 110) {
  return String(text || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
    .replace(/[.\s_]+$/g, '');
}

function formatVideoLinkForFilename(videoUrl) {
  if (!videoUrl) return '';
  const withoutProtocol = String(videoUrl).trim().replace(/^https?:\/\//i, '');
  return sanitizeZipFilenamePart(withoutProtocol, 80);
}

function buildBookDownloadBaseName(book) {
  const titlePart = sanitizeZipFilenamePart(book.title || `Buku ${book.id}`, 100) || `Buku_${book.id}`;
  const videoPart = formatVideoLinkForFilename(book.video_url);
  return videoPart ? `${titlePart} - ${videoPart}` : titlePart;
}

function ensureUniqueZipEntryName(desiredName, usedNames) {
  if (!usedNames.has(desiredName.toLowerCase())) {
    usedNames.add(desiredName.toLowerCase());
    return desiredName;
  }
  const extIndex = desiredName.lastIndexOf('.');
  const stem = extIndex > 0 ? desiredName.slice(0, extIndex) : desiredName;
  const ext = extIndex > 0 ? desiredName.slice(extIndex) : '';
  let counter = 2;
  while (usedNames.has(`${stem} (${counter})${ext}`.toLowerCase())) {
    counter += 1;
  }
  const uniqueName = `${stem} (${counter})${ext}`;
  usedNames.add(uniqueName.toLowerCase());
  return uniqueName;
}

app.get('/api/books/download-all', async (_req, res, next) => {
  try {
    const [books] = await pool.query('SELECT * FROM books ORDER BY id ASC');
    if (!books.length) {
      return res.status(404).json({ error: 'Belum ada buku untuk didownload.' });
    }

    const [allParts] = await pool.query(
      'SELECT * FROM book_parts ORDER BY book_id ASC, sort_order ASC, id ASC'
    );
    const partsByBook = new Map();
    for (const part of allParts) {
      if (!partsByBook.has(part.book_id)) partsByBook.set(part.book_id, []);
      partsByBook.get(part.book_id).push(part);
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="pustaka-pdf-semua-buku.zip"');
    res.setHeader('Cache-Control', 'no-store');

    const zip = new ZipStreamWriter(res);
    const usedNames = new Set();

    for (const book of books) {
      const baseName = buildBookDownloadBaseName(book);
      const parts = partsByBook.get(book.id) || [];
      const fallbackFiles = parts.length
        ? parts.map((p) => p.filename)
        : (book.filename ? [book.filename] : []);

      if (fallbackFiles.length > 0) {
        for (let i = 0; i < fallbackFiles.length; i += 1) {
          const partSuffix = fallbackFiles.length > 1 ? ` - Part ${i + 1}` : '';
          const entryName = ensureUniqueZipEntryName(`${baseName}${partSuffix}.pdf`, usedNames);
          const file = await storage.getFile(fallbackFiles[i]);
          if (file && file.stream) {
            await zip.addStream(entryName, file.stream);
          }
        }
      } else if (book.video_url) {
        // Buku tanpa PDF: tampilkan link video saja di dalam file .txt
        const entryName = ensureUniqueZipEntryName(`${baseName}.txt`, usedNames);
        await zip.addBuffer(entryName, `${book.video_url}\n`);
      }
    }

    await zip.finalize();
  } catch (err) {
    if (!res.headersSent) {
      next(err);
    } else {
      res.destroy(err);
    }
  }
});

// Get single book + ordered parts + bookmarks
app.get('/api/books/:id', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[book]] = await pool.query(
      `SELECT b.*, (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
       FROM books b WHERE b.id = ?`,
      [bookId]
    );
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }
    const [parts, bookmarks] = await Promise.all([
      getBookParts(pool, bookId),
      pool.query('SELECT * FROM bookmarks WHERE book_id = ? ORDER BY page_number ASC', [bookId]).then(([r]) => r)
    ]);
    res.json({ book, parts, bookmarks });
  } catch (err) {
    next(err);
  }
});

// Create a book entry without PDF (title + optional video link). PDF can be uploaded later.
app.post('/api/books', async (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim().slice(0, 255);
    if (!title) {
      return res.status(400).json({ error: 'Judul buku tidak boleh kosong.' });
    }

    const rawVideo = req.body.video_url;
    let videoUrl = null;
    if (rawVideo !== null && rawVideo !== undefined && String(rawVideo).trim() !== '') {
      const value = String(rawVideo).trim();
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

    const [result] = await pool.query(
      `INSERT INTO books (title, filename, original_name, file_size, total_pages, last_page, video_url)
       VALUES (?, NULL, NULL, 0, 0, 1, ?)`,
      [title, videoUrl]
    );
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [result.insertId]);
    res.status(201).json({ book });
  } catch (err) {
    next(err);
  }
});

// Upload a new PDF book (part 1 dari buku baru)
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

    const payload = await withTransaction(async (conn) => {
      const [result] = await conn.query(
        `INSERT INTO books (title, filename, original_name, file_size, total_pages, last_page)
         VALUES (?, ?, ?, ?, ?, 1)`,
        [title, saved.filename, saved.originalName, saved.size, totalPages]
      );
      const bookId = result.insertId;
      await conn.query(
        `INSERT INTO book_parts (book_id, filename, original_name, file_size, total_pages, sort_order)
         VALUES (?, ?, ?, ?, ?, 0)`,
        [bookId, saved.filename, saved.originalName, saved.size, totalPages]
      );
      const parts = await syncBookSummary(conn, bookId);
      const [[book]] = await conn.query(
        `SELECT b.*, (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
         FROM books b WHERE b.id = ?`,
        [bookId]
      );
      return { book, parts };
    });

    res.status(201).json(payload);
  } catch (err) {
    await cleanupFailedUpload(req, savedFilename);
    next(err);
  }
});

// Reset reading progress back to 0% (unread state)
app.post('/api/books/:id/reset-progress', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[existing]] = await pool.query('SELECT id FROM books WHERE id = ?', [bookId]);
    if (!existing) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    await pool.query(
      `UPDATE books
       SET last_page = 1,
           last_read_at = NULL
       WHERE id = ?`,
      [bookId]
    );

    const [[updated]] = await pool.query(
      `SELECT b.*,
        COUNT(DISTINCT bm.id) AS bookmark_count,
        (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
       FROM books b
       LEFT JOIN bookmarks bm ON bm.book_id = b.id
       WHERE b.id = ?
       GROUP BY b.id`,
      [bookId]
    );

    res.json({ book: updated });
  } catch (err) {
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

    // Sinkronkan jumlah halaman tiap part dari pembaca (pdfjs) agar total gabungan selalu akurat.
    if (Array.isArray(req.body.part_page_counts)) {
      for (const item of req.body.part_page_counts) {
        const partId = Number(item?.id);
        const partPages = Math.max(0, Number.parseInt(item?.num_pages, 10) || 0);
        if (Number.isFinite(partId) && partId > 0) {
          await pool.query(
            'UPDATE book_parts SET total_pages = ? WHERE id = ? AND book_id = ?',
            [partPages, partId, bookId]
          );
        }
      }
    }

    const [parts] = await pool.query(
      'SELECT total_pages FROM book_parts WHERE book_id = ?',
      [bookId]
    );
    const totalPages = parts.length
      ? parts.reduce((sum, p) => sum + (Number(p.total_pages) || 0), 0)
      : req.body.total_pages !== undefined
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

// Lampirkan PDF baru sebagai part berikutnya (urutan sesuai urutan upload).
// Juga dipakai oleh /file untuk kompatibilitas "judul/video dulu, PDF menyusul".
async function addBookPart(req, res, next) {
  let savedFilename = null;
  try {
    const bookId = Number(req.params.id);
    if (!req.file) {
      return res.status(400).json({ error: 'File PDF tidak ditemukan.' });
    }

    const totalPages = Math.max(0, Number.parseInt(req.body.total_pages, 10) || 0);
    if (!req.file.filename) {
      req.file.filename = buildSafeFilename(req.file.originalname);
    }

    const saved = await storage.saveFile(req.file);
    savedFilename = saved.filename;

    const payload = await withTransaction(async (conn) => {
      const [[existing]] = await conn.query('SELECT id FROM books WHERE id = ?', [bookId]);
      if (!existing) throw httpError(404, 'Buku tidak ditemukan.');

      const [[maxRow]] = await conn.query(
        'SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM book_parts WHERE book_id = ?',
        [bookId]
      );
      const nextOrder = (Number(maxRow?.maxOrder) ?? -1) + 1;

      await conn.query(
        `INSERT INTO book_parts (book_id, filename, original_name, file_size, total_pages, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [bookId, saved.filename, saved.originalName, saved.size, totalPages, nextOrder]
      );

      const parts = await syncBookSummary(conn, bookId);
      const [[book]] = await conn.query(
        `SELECT b.*, (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
         FROM books b WHERE b.id = ?`,
        [bookId]
      );
      return { book, parts };
    });

    res.status(201).json(payload);
  } catch (err) {
    await cleanupFailedUpload(req, savedFilename);
    next(err);
  }
}

app.post('/api/books/:id/file', upload.single('pdf'), addBookPart);
app.post('/api/books/:id/parts', upload.single('pdf'), addBookPart);

// Ubah urutan part (default mengikuti urutan upload)
app.put('/api/books/:id/parts/order', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const requestedIds = Array.isArray(req.body.part_ids)
      ? req.body.part_ids.map(Number)
      : null;

    const payload = await withTransaction(async (conn) => {
      const [[existing]] = await conn.query('SELECT id FROM books WHERE id = ?', [bookId]);
      if (!existing) throw httpError(404, 'Buku tidak ditemukan.');

      const oldParts = await getBookParts(conn, bookId);
      const validIds = new Set(oldParts.map((p) => p.id));
      if (
        !requestedIds ||
        requestedIds.length !== oldParts.length ||
        requestedIds.some((id) => !validIds.has(id)) ||
        new Set(requestedIds).size !== requestedIds.length
      ) {
        throw httpError(400, 'Daftar urutan part tidak valid.');
      }

      for (let i = 0; i < requestedIds.length; i++) {
        await conn.query(
          'UPDATE book_parts SET sort_order = ? WHERE id = ? AND book_id = ?',
          [i, requestedIds[i], bookId]
        );
      }

      const newParts = await getBookParts(conn, bookId);
      await remapBookmarks(conn, bookId, oldParts, newParts);
      const parts = await syncBookSummary(conn, bookId);
      const [[book]] = await conn.query(
        `SELECT b.*, (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
         FROM books b WHERE b.id = ?`,
        [bookId]
      );
      return { book, parts };
    });

    res.json(payload);
  } catch (err) {
    next(err);
  }
});

// Hapus satu part dari buku
app.delete('/api/books/:id/parts/:partId', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const partId = Number(req.params.partId);

    const result = await withTransaction(async (conn) => {
      const oldParts = await getBookParts(conn, bookId);
      const target = oldParts.find((p) => p.id === partId);
      if (!target) throw httpError(404, 'Part buku tidak ditemukan.');

      await conn.query('DELETE FROM book_parts WHERE id = ? AND book_id = ?', [partId, bookId]);
      const newParts = await getBookParts(conn, bookId);
      await remapBookmarks(conn, bookId, oldParts, newParts);
      const parts = await syncBookSummary(conn, bookId);
      const [[book]] = await conn.query(
        `SELECT b.*, (SELECT COUNT(*) FROM book_parts p WHERE p.book_id = b.id) AS part_count
         FROM books b WHERE b.id = ?`,
        [bookId]
      );
      return { book, parts, removedPart: target };
    });

    try {
      await storage.deleteFile(result.removedPart.filename);
    } catch (err) {
      console.warn('Gagal menghapus file part dari storage:', err.message || err);
    }

    res.json({ book: result.book, parts: result.parts });
  } catch (err) {
    next(err);
  }
});

// Delete a book and all of its PDF part files
app.delete('/api/books/:id', async (req, res, next) => {
  try {
    const bookId = Number(req.params.id);
    const [[book]] = await pool.query('SELECT * FROM books WHERE id = ?', [bookId]);
    if (!book) {
      return res.status(404).json({ error: 'Buku tidak ditemukan.' });
    }

    const parts = await getBookParts(pool, bookId);
    const filenames = new Set(parts.map((p) => p.filename));
    if (book.filename) filenames.add(book.filename);

    await pool.query('DELETE FROM books WHERE id = ?', [bookId]);

    for (const filename of filenames) {
      try {
        await storage.deleteFile(filename);
      } catch (err) {
        // Jangan gagalkan penghapusan record kalau file storage sudah tidak ada / gagal dihapus.
        console.warn('Gagal menghapus file dari storage:', err.message || err);
      }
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

app.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'Ukuran file maksimal 150 MB.' });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err.status) {
    return res.status(err.status).json({ error: err.message });
  }
  recordError(err, { method: req.method, path: req.originalUrl || req.url });
  console.error(err);
  const payload = { error: err.message || 'Terjadi kesalahan pada server.' };
  if (APP_DEBUG) {
    payload.debug = { code: err.code || null, stack: err.stack || null };
  }
  res.status(500).json(payload);
});

// ================= DEBUG (HANYA SAAT APP_DEBUG=true) =================
app.get('/api/debug', async (_req, res) => {
  if (!APP_DEBUG) {
    return res.status(404).json({ enabled: false });
  }

  const db = { ok: false };
  try {
    const t = Date.now();
    const conn = await pool.getConnection();
    try {
      const [[ping]] = await conn.query('SELECT 1 AS ok');
      const [[dbName]] = await conn.query('SELECT DATABASE() AS db');
      const [[version]] = await conn.query('SELECT VERSION() AS version');
      const [vars] = await conn.query(
        "SHOW VARIABLES WHERE Variable_name IN ('wait_timeout','interactive_timeout','max_connections')"
      );
      const variables = {};
      for (const row of vars) variables[row.Variable_name] = row.Value;
      db.ok = ping?.ok === 1;
      db.latencyMs = Date.now() - t;
      db.database = dbName?.db || null;
      db.version = version?.version || null;
      db.variables = variables;
    } finally {
      conn.release();
    }
  } catch (err) {
    db.error = { message: err.message, code: err.code || null };
    recordError(err, { scope: 'debug-db-check' });
  }

  res.json({
    enabled: true,
    app: {
      node: process.version,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      startedAt: new Date(startedAt).toISOString(),
      now: new Date().toISOString()
    },
    server: {
      host: HOST,
      port: PORT,
      httpsEnabled: HTTPS_ENABLED,
      httpsPort: HTTPS_PORT,
      listening: Boolean(activeServer?.listening)
    },
    storage: {
      driver: storage.driver || (process.env.STORAGE_DRIVER || 'local'),
      description: typeof storage.describe === 'function' ? storage.describe() : null
    },
    mysql: db,
    config: {
      DB_HOST: process.env.DB_HOST || '127.0.0.1',
      DB_PORT: process.env.DB_PORT || '3306',
      DB_NAME: process.env.DB_NAME || 'pdf_book_reader',
      STORAGE_DRIVER: process.env.STORAGE_DRIVER || 'local',
      UPLOAD_DIR: process.env.UPLOAD_DIR || '(default uploads/)',
      WEBDAV_URL: process.env.WEBDAV_URL || '(tidak diset)'
    },
    recentErrors: recentErrors.slice(0, 10)
  });
});

// ================= KONTROL SERVER (RESTART / SHUTDOWN) =================
// Hanya untuk pemakaian lokal: mengosongkan port dengan menutup listener
// dan, saat restart, menjalankan ulang proses server secara terpisah.
let isRestarting = false;
let isShuttingDown = false;

function terminateServer({ restart }) {
  const finish = () => {
    if (restart) {
      const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], {
        cwd: __dirname,
        env: process.env,
        detached: true,
        stdio: 'ignore'
      });
      child.unref();
    }
    process.exit(0);
  };

  // Beri jeda sebentar agar respon JSON sempat sampai ke browser sebelum port ditutup.
  setTimeout(() => {
    if (!activeServer) return finish();
    activeServer.close(finish);
    activeServer.closeAllConnections?.();
  }, restart ? 500 : 150);
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.post('/api/server/shutdown', (_req, res) => {
  if (isRestarting || isShuttingDown) {
    return res.status(409).json({ error: 'Server sedang dimatikan atau di-restart.' });
  }
  isShuttingDown = true;
  res.json({ ok: true, message: 'Server dimatikan, port dikosongkan.' });
  terminateServer({ restart: false });
});

app.post('/api/server/restart', (_req, res) => {
  if (isRestarting || isShuttingDown) {
    return res.status(409).json({ error: 'Server sedang di-restart.' });
  }
  isRestarting = true;
  res.json({ ok: true, message: 'Server di-restart.' });
  terminateServer({ restart: true });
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

    activeServer = https.createServer(httpsOptions, app).listen(HTTPS_PORT, HOST, () => {
      void onListening(`PDF Book Reader (HTTPS) berjalan di https://localhost:${HTTPS_PORT}\nListening di ${HOST}:${HTTPS_PORT} (TCP)`);
    });
    return;
  }

  activeServer = app.listen(PORT, HOST, () => {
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
