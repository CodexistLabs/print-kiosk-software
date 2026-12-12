// Minimal ZIP writer (store only, UTF-8 names). JPEGs and PDFs are already compressed,
// so storing keeps it fast and avoids a dependency. Limited to 4 GB (no ZIP64).
import fs from 'node:fs/promises';
import zlib from 'node:zlib';

const LIMIT = 0xffffffff;

function dosDateTime(date) {
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, day };
}

// entries: [{ name, data: Buffer }]
export async function writeZip(target, entries, now = new Date()) {
  const { time, day } = dosDateTime(now);
  const fh = await fs.open(target, 'wx');
  const central = [];
  let offset = 0;

  try {
    for (const { name, data } of entries) {
      if (!/^[\w .()-]+(\/[\w .()-]+)*$/.test(name) || name.includes('..')) throw new Error(`Unsafe zip entry name: ${name}`);
      const nameBuf = Buffer.from(name, 'utf8');
      const crc = zlib.crc32(data);
      if (offset + 30 + nameBuf.length + data.length > LIMIT) throw new Error('Order archive exceeds 4 GB');

      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0800, 6); // UTF-8 names
      local.writeUInt16LE(0, 8); // stored
      local.writeUInt16LE(time, 10);
      local.writeUInt16LE(day, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(data.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBuf.length, 26);
      local.writeUInt16LE(0, 28);
      await fh.write(local);
      await fh.write(nameBuf);
      await fh.write(data);

      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      cd.writeUInt16LE(20, 4);
      cd.writeUInt16LE(20, 6);
      cd.writeUInt16LE(0x0800, 8);
      cd.writeUInt16LE(0, 10);
      cd.writeUInt16LE(time, 12);
      cd.writeUInt16LE(day, 14);
      cd.writeUInt32LE(crc, 16);
      cd.writeUInt32LE(data.length, 20);
      cd.writeUInt32LE(data.length, 24);
      cd.writeUInt16LE(nameBuf.length, 28);
      cd.writeUInt32LE(offset, 42);
      central.push(cd, nameBuf);
      offset += 30 + nameBuf.length + data.length;
    }

    const cdBuf = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(cdBuf.length, 12);
    end.writeUInt32LE(offset, 16);
    await fh.write(cdBuf);
    await fh.write(end);
  } catch (err) {
    await fh.close();
    await fs.rm(target, { force: true });
    throw err;
  }
  await fh.close();
}
