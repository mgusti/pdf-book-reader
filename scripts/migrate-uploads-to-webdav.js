/**
 * Migrasi PDF lama dari folder lokal ./uploads ke WebDAV NAS.
 * Baris tabel `books.filename` tidak diubah, jadi cukup salin file dengan nama yang sama.
 *
 * Jalankan: npm run migrate:webdav
 * Opsi:     npm run migrate:webdav -- --force   (timpa file yang sudah ada di WebDAV)
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const { loadEnv } = require('../env');
loadEnv();

const { pool } = require('../db');

const LOCAL_DIR = path.join(__dirname, '..', 'uploads');
const FORCE = process.argv.includes('--force');

function webdavRequest(method, url, opts = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    const auth = 'Basic ' + Buffer.from(
      `${process.env.WEBDAV_USERNAME || ''}:${process.env.WEBDAV_PASSWORD || ''}`
    ).toString('base64');
    const rejectUnauthorized =
      String(process.env.WEBDAV_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';

    const req = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: `${target.pathname}${target.search}`,
        method,
        headers: { Authorization: auth, ...(opts.headers || {}) },
        ...(target.protocol === 'https:' && !rejectUnauthorized ? { rejectUnauthorized: false } : {})
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({ status: res.statusCode, body: Buffer.concat(chunks) });
        });
      }
    );
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

async function main() {
  const driver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
  if (driver !== 'webdav') {
    throw new Error('Set STORAGE_DRIVER=webdav dan isi WEBDAV_URL/USERNAME/PASSWORD sebelum migrasi.');
  }
  if (!process.env.WEBDAV_URL || !process.env.WEBDAV_USERNAME || !process.env.WEBDAV_PASSWORD) {
    throw new Error('WEBDAV_URL, WEBDAV_USERNAME, WEBDAV_PASSWORD wajib diisi.');
  }

  const baseUrl = process.env.WEBDAV_URL.replace(/\/+$/, '');
  const fileUrl = (filename) => `${baseUrl}/${encodeURIComponent(filename)}`;

  const filenames = new Set();

  // 1) Semua nama file yang dirujuk di database (books + book_parts)
  const [rows] = await pool.query('SELECT filename FROM books');
  for (const row of rows) {
    if (row.filename) filenames.add(row.filename);
  }
  const [partRows] = await pool.query('SELECT filename FROM book_parts');
  for (const row of partRows) {
    if (row.filename) filenames.add(row.filename);
  }

  // 2) Semua PDF yang ada di folder lokal
  if (fs.existsSync(LOCAL_DIR)) {
    for (const name of fs.readdirSync(LOCAL_DIR)) {
      if (name.toLowerCase().endsWith('.pdf')) filenames.add(name);
    }
  }

  console.log(`WebDAV: ${baseUrl}`);
  console.log(`Ditemukan ${filenames.size} nama file (DB + folder lokal ${LOCAL_DIR}).\n`);

  let ok = 0;
  let skipped = 0;
  let failed = 0;

  for (const filename of filenames) {
    const localPath = path.join(LOCAL_DIR, filename);
    if (!fs.existsSync(localPath)) {
      console.log(`[LEWATI] ${filename} — tidak ada di folder lokal (mungkin sudah pindah).`);
      skipped++;
      continue;
    }

    if (!FORCE) {
      const head = await webdavRequest('HEAD', fileUrl(filename));
      if (head.status >= 200 && head.status < 300) {
        console.log(`[LEWATI] ${filename} — sudah ada di WebDAV (pakai --force untuk menimpa).`);
        skipped++;
        continue;
      }
    }

    const buffer = fs.readFileSync(localPath);
    try {
      const res = await webdavRequest('PUT', fileUrl(filename), {
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Length': String(buffer.length)
        },
        body: buffer
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`HTTP ${res.status}: ${res.body.toString('utf8').slice(0, 200)}`);
      }
      console.log(`[OK]     ${filename} (${(buffer.length / 1024 / 1024).toFixed(2)} MB)`);
      ok++;
    } catch (err) {
      console.error(`[GAGAL]  ${filename} — ${err.message || err}`);
      failed++;
    }
  }

  console.log(`\nSelesai: ${ok} berhasil, ${skipped} dilewati, ${failed} gagal.`);
  console.log('File lokal di ./uploads sengaja dibiarkan sebagai backup. Hapus manual setelah memastikan semua PDF bisa dibuka dari aplikasi.');

  await pool.end();
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('Migrasi gagal:', err.message || err);
  process.exit(1);
});
