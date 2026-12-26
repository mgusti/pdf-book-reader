const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { Readable } = require('stream');
const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function buildSafeFilename(originalName) {
  const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
  const safeBase = path
    .basename(originalName, path.extname(originalName))
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 60);
  return `${uniqueSuffix}-${safeBase || 'book'}.pdf`;
}

function createLocalStorage() {
  const uploadDir = process.env.UPLOAD_DIR
    ? path.resolve(process.env.UPLOAD_DIR)
    : path.join(__dirname, 'uploads');
  ensureDir(uploadDir);

  return {
    driver: 'local',
    uploadDir,
    // for multer diskStorage
    getMulterStorage(multer) {
      return multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, uploadDir),
        filename: (_req, file, cb) => cb(null, buildSafeFilename(file.originalname))
      });
    },
    async saveFile(file) {
      // diskStorage already saved it; just normalize metadata
      return {
        filename: file.filename,
        originalName: file.originalname,
        size: file.size
      };
    },
    async deleteFile(filename) {
      const filePath = path.join(uploadDir, filename);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    },
    async getFile(filePathOrName, rangeHeader) {
      const filePath = path.join(uploadDir, filePathOrName);
      if (!fs.existsSync(filePath)) return null;
      const stat = fs.statSync(filePath);
      const total = stat.size;
      const contentType = 'application/pdf';

      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
        if (match) {
          let start = match[1] === '' ? NaN : Number(match[1]);
          let end = match[2] === '' ? NaN : Number(match[2]);
          if (Number.isNaN(start) && !Number.isNaN(end)) {
            // suffix bytes: last N bytes
            start = Math.max(0, total - end);
            end = total - 1;
          } else {
            if (Number.isNaN(start)) start = 0;
            if (Number.isNaN(end) || end >= total) end = total - 1;
          }
          if (start <= end && start < total) {
            return {
              statusCode: 206,
              stream: fs.createReadStream(filePath, { start, end }),
              contentLength: end - start + 1,
              contentType,
              contentRange: `bytes ${start}-${end}/${total}`,
              acceptRanges: 'bytes'
            };
          }
        }
      }

      return {
        statusCode: 200,
        stream: fs.createReadStream(filePath),
        contentLength: total,
        contentType,
        acceptRanges: 'bytes'
      };
    },
    describe() {
      return `local (${uploadDir})`;
    }
  };
}

function createWebdavStorage() {
  const baseUrl = (process.env.WEBDAV_URL || '').trim();
  const username = process.env.WEBDAV_USERNAME || '';
  const password = process.env.WEBDAV_PASSWORD || '';
  const rejectUnauthorized = String(process.env.WEBDAV_REJECT_UNAUTHORIZED || 'true').toLowerCase() !== 'false';

  if (!baseUrl) throw new Error('WEBDAV_URL wajib diisi saat STORAGE_DRIVER=webdav.');
  if (!username || !password) throw new Error('WEBDAV_USERNAME dan WEBDAV_PASSWORD wajib diisi saat STORAGE_DRIVER=webdav.');

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch (_) {
    throw new Error('WEBDAV_URL tidak valid.');
  }
  const isHttps = parsed.protocol === 'https:';
  if (!isHttps && parsed.protocol !== 'http:') {
    throw new Error('WEBDAV_URL harus http:// atau https://.');
  }

  const authHeader = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
  const transport = isHttps ? https : http;
  const normalizedBase = baseUrl.replace(/\/+$/, '');

  function fileUrl(filename) {
    return `${normalizedBase}/${encodeURIComponent(filename)}`;
  }

  function request(method, url, opts = {}) {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      const req = transport.request(
        {
          protocol: target.protocol,
          hostname: target.hostname,
          port: target.port || (isHttps ? 443 : 80),
          path: `${target.pathname}${target.search}`,
          method,
          headers: {
            Authorization: authHeader,
            ...(opts.headers || {})
          },
          ...(isHttps && !rejectUnauthorized ? { rejectUnauthorized: false } : {})
        },
        (res) => {
          if (opts.streamResponse) {
            resolve(res);
            return;
          }
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
          });
        }
      );
      req.on('error', reject);
      if (opts.body) {
        req.write(opts.body);
      }
      req.end();
    });
  }

  return {
    driver: 'webdav',
    getMulterStorage(multer) {
      // upload via HTTP PUT from memory buffer
      return multer.memoryStorage();
    },
    async saveFile(file) {
      const filename = file.filename || buildSafeFilename(file.originalname);
      const res = await request('PUT', fileUrl(filename), {
        headers: {
          'Content-Type': file.mimetype || 'application/pdf',
          'Content-Length': String(file.size)
        },
        body: file.buffer
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`Gagal upload ke WebDAV (HTTP ${res.status}): ${res.body.toString('utf8').slice(0, 300)}`);
      }
      return {
        filename,
        originalName: file.originalname,
        size: file.size
      };
    },
    async deleteFile(filename) {
      const res = await request('DELETE', fileUrl(filename));
      if (res.status >= 300 && res.status !== 404) {
        throw new Error(`Gagal hapus dari WebDAV (HTTP ${res.status}): ${res.body.toString('utf8').slice(0, 300)}`);
      }
    },
    async getFile(filename, rangeHeader) {
      const headers = {};
      if (rangeHeader) headers.Range = rangeHeader;
      const res = await request('GET', fileUrl(filename), { headers, streamResponse: true });

      if (res.statusCode === 404) {
        res.resume();
        return null;
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        throw new Error(`Gagal baca dari WebDAV (HTTP ${res.statusCode})`);
      }

      return {
        statusCode: res.statusCode,
        stream: res,
        contentLength: res.headers['content-length'] ? Number(res.headers['content-length']) : undefined,
        contentType: res.headers['content-type'] || 'application/pdf',
        contentRange: res.headers['content-range'],
        acceptRanges: res.headers['accept-ranges'] || 'bytes'
      };
    },
    describe() {
      return `webdav (${normalizedBase})`;
    }
  };
}

function createS3Storage() {
  const bucket = process.env.S3_BUCKET;
  const endpoint = process.env.S3_ENDPOINT;
  const region = process.env.S3_REGION || 'us-east-1';
  const accessKeyId = process.env.S3_ACCESS_KEY;
  const secretAccessKey = process.env.S3_SECRET_KEY;
  const forcePathStyle = String(process.env.S3_FORCE_PATH_STYLE || 'true').toLowerCase() !== 'false';
  const prefix = (process.env.S3_PREFIX || 'uploads/').replace(/^\/+/, '');
  const normalizedPrefix = prefix.endsWith('/') || prefix === '' ? prefix : `${prefix}/`;

  if (!bucket) throw new Error('S3_BUCKET wajib diisi saat STORAGE_DRIVER=s3.');
  if (!endpoint) throw new Error('S3_ENDPOINT wajib diisi saat STORAGE_DRIVER=s3.');
  if (!accessKeyId || !secretAccessKey) throw new Error('S3_ACCESS_KEY dan S3_SECRET_KEY wajib diisi saat STORAGE_DRIVER=s3.');

  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle,
    credentials: { accessKeyId, secretAccessKey }
  });

  const keyFor = (filename) => `${normalizedPrefix}${filename}`;

  return {
    driver: 's3',
    bucket,
    endpoint,
    getMulterStorage(multer) {
      // store in memory; we upload to S3 in the route handler
      return multer.memoryStorage();
    },
    async saveFile(file) {
      const filename = file.filename || buildSafeFilename(file.originalname);
      const key = keyFor(filename);
      await client.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype || 'application/pdf',
        ContentLength: file.size
      }));
      return {
        filename,
        originalName: file.originalname,
        size: file.size
      };
    },
    async deleteFile(filename) {
      const key = keyFor(filename);
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    async getFile(filename, rangeHeader) {
      const key = keyFor(filename);
      try {
        // head to get total size (also validates existence)
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        const total = Number(head.ContentLength || 0);
        const contentType = head.ContentType || 'application/pdf';

        let range = undefined;
        let statusCode = 200;
        let contentLength = total;
        let contentRange = undefined;

        if (rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
          if (match) {
            let start = match[1] === '' ? NaN : Number(match[1]);
            let end = match[2] === '' ? NaN : Number(match[2]);
            if (Number.isNaN(start) && !Number.isNaN(end)) {
              start = Math.max(0, total - end);
              end = total - 1;
            } else {
              if (Number.isNaN(start)) start = 0;
              if (Number.isNaN(end) || end >= total) end = total - 1;
            }
            if (start <= end && start < total) {
              range = `bytes=${start}-${end}`;
              statusCode = 206;
              contentLength = end - start + 1;
              contentRange = `bytes ${start}-${end}/${total}`;
            }
          }
        }

        const obj = await client.send(new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          ...(range ? { Range: range } : {})
        }));

        const body = obj.Body;
        const stream = body && typeof body.pipe === 'function' ? body : Readable.fromWeb(body.transformToWebStream());
        return {
          statusCode,
          stream,
          contentLength: obj.ContentLength != null ? Number(obj.ContentLength) : contentLength,
          contentType: obj.ContentType || contentType,
          ...(contentRange ? { contentRange } : {}),
          acceptRanges: 'bytes'
        };
      } catch (err) {
        if (err && (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404 || err.name === 'NoSuchKey')) {
          return null;
        }
        throw err;
      }
    },
    describe() {
      return `s3 (${endpoint}, bucket=${bucket}, prefix=${normalizedPrefix})`;
    }
  };
}

function createStorage() {
  const driver = (process.env.STORAGE_DRIVER || 'local').toLowerCase();
  if (driver === 'webdav') return createWebdavStorage();
  if (driver === 's3') return createS3Storage();
  return createLocalStorage();
}

module.exports = { createStorage, buildSafeFilename };
