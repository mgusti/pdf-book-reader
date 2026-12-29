const zlib = require('zlib');

/**
 * Minimal streaming ZIP writer using STORE (method 0) + Data Descriptor + UTF-8 filenames.
 * Streams file entries directly to an HTTP response without buffering entire archives in RAM.
 */
function toDosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime =
    ((date.getHours() & 0x1f) << 11) |
    ((date.getMinutes() & 0x3f) << 5) |
    ((date.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((date.getMonth() + 1) & 0x0f) << 5) |
    (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

class ZipStreamWriter {
  constructor(outputStream) {
    this.out = outputStream;
    this.offset = 0;
    this.entries = [];
  }

  async writeChunk(buf) {
    this.offset += buf.length;
    if (!this.out.write(buf)) {
      await new Promise((resolve, reject) => {
        const onDrain = () => {
          cleanup();
          resolve();
        };
        const onError = (err) => {
          cleanup();
          reject(err);
        };
        const cleanup = () => {
          this.out.off('drain', onDrain);
          this.out.off('error', onError);
        };
        this.out.once('drain', onDrain);
        this.out.once('error', onError);
      });
    }
  }

  buildLocalHeader(nameBuf, flags, dosTime, dosDate, crc, size) {
    const header = Buffer.alloc(30 + nameBuf.length);
    header.writeUInt32LE(0x04034b50, 0); // Local file header signature
    header.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    header.writeUInt16LE(flags, 6); // General purpose bit flag
    header.writeUInt16LE(0, 8); // Compression method: 0 (STORE)
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc >>> 0, 14);
    header.writeUInt32LE(size >>> 0, 18);
    header.writeUInt32LE(size >>> 0, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28); // Extra field length
    nameBuf.copy(header, 30);
    return header;
  }

  async addBuffer(name, data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const { dosTime, dosDate } = toDosDateTime();
    const crc = zlib.crc32(buf) >>> 0;
    const flags = 0x0800; // UTF-8 filename
    const localOffset = this.offset;

    await this.writeChunk(this.buildLocalHeader(nameBuf, flags, dosTime, dosDate, crc, buf.length));
    if (buf.length > 0) {
      await this.writeChunk(buf);
    }

    this.entries.push({
      nameBuf,
      flags,
      dosTime,
      dosDate,
      crc,
      size: buf.length,
      localOffset
    });
  }

  async addStream(name, readableStream) {
    const nameBuf = Buffer.from(name, 'utf8');
    const { dosTime, dosDate } = toDosDateTime();
    const flags = 0x0808; // Bit 3: Data descriptor + Bit 11: UTF-8 filename
    const localOffset = this.offset;

    await this.writeChunk(this.buildLocalHeader(nameBuf, flags, dosTime, dosDate, 0, 0));

    let crc = 0;
    let size = 0;

    for await (const chunk of readableStream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (buf.length === 0) continue;
      crc = zlib.crc32(buf, crc) >>> 0;
      size += buf.length;
      await this.writeChunk(buf);
    }

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0); // Data descriptor signature
    descriptor.writeUInt32LE(crc >>> 0, 4);
    descriptor.writeUInt32LE(size >>> 0, 8);
    descriptor.writeUInt32LE(size >>> 0, 12);
    await this.writeChunk(descriptor);

    this.entries.push({
      nameBuf,
      flags,
      dosTime,
      dosDate,
      crc,
      size,
      localOffset
    });
  }

  async finalize() {
    const centralStart = this.offset;
    let centralSize = 0;

    for (const entry of this.entries) {
      const cd = Buffer.alloc(46 + entry.nameBuf.length);
      cd.writeUInt32LE(0x02014b50, 0); // Central file header signature
      cd.writeUInt16LE(20, 4); // Version made by
      cd.writeUInt16LE(20, 6); // Version needed
      cd.writeUInt16LE(entry.flags, 8);
      cd.writeUInt16LE(0, 10); // STORE
      cd.writeUInt16LE(entry.dosTime, 12);
      cd.writeUInt16LE(entry.dosDate, 14);
      cd.writeUInt32LE(entry.crc >>> 0, 16);
      cd.writeUInt32LE(entry.size >>> 0, 20);
      cd.writeUInt32LE(entry.size >>> 0, 24);
      cd.writeUInt16LE(entry.nameBuf.length, 28);
      cd.writeUInt16LE(0, 30); // Extra field length
      cd.writeUInt16LE(0, 32); // File comment length
      cd.writeUInt16LE(0, 34); // Disk number start
      cd.writeUInt16LE(0, 36); // Internal file attributes
      cd.writeUInt32LE(0, 38); // External file attributes
      cd.writeUInt32LE(entry.localOffset >>> 0, 42);
      entry.nameBuf.copy(cd, 46);
      centralSize += cd.length;
      await this.writeChunk(cd);
    }

    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); // End of central dir signature
    eocd.writeUInt16LE(0, 4); // Number of this disk
    eocd.writeUInt16LE(0, 6); // Disk where central directory starts
    eocd.writeUInt16LE(this.entries.length, 8);
    eocd.writeUInt16LE(this.entries.length, 10);
    eocd.writeUInt32LE(centralSize >>> 0, 12);
    eocd.writeUInt32LE(centralStart >>> 0, 16);
    eocd.writeUInt16LE(0, 20); // Comment length
    await this.writeChunk(eocd);
    this.out.end();
  }
}

module.exports = { ZipStreamWriter };
