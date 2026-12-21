// ── A small zip writer and reader ─────────────────────────────────────────────
// Backups are plain zip files, so anyone can open one with any unzip tool and
// find their notes as JSON and their pictures as files, even if this app is
// gone. Writing uses "stored" entries (pictures are already compressed) and
// builds the result from Blob parts, so a big library isn't copied into one
// giant buffer. Reading accepts stored and deflated entries (a backup that
// was re-zipped by hand still opens). No zip64: up to 4 GB and 65,000 files.

const enc = new TextEncoder()
const dec = new TextDecoder()

export const MAX_ZIP_BYTES = 0xfff00000
export const MAX_ZIP_ENTRIES = 0xfff0

let table: Uint32Array | null = null
export function crc32(data: Uint8Array, seed = 0): number {
  if (!table) {
    table = new Uint32Array(256)
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0 }
  }
  let c = ~seed >>> 0
  for (let i = 0; i < data.length; i++) c = table[(c ^ data[i]) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}

/** Reads a Blob's bytes (works in browsers, Tauri and the test environment) */
export async function bytesOf(b: Blob): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof b.arrayBuffer === "function") return new Uint8Array(await b.arrayBuffer())
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer))
    r.onerror = () => reject(r.error)
    r.readAsArrayBuffer(b)
  })
}

const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0))

export interface ZipInput { name: string, data: Blob | Uint8Array<ArrayBuffer> }

function dosTime(d: Date) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() }
}

export async function writeZip(entries: ZipInput[], opts: { onProgress?: (done: number, total: number) => void, now?: Date } = {}): Promise<Blob> {
  if (entries.length > MAX_ZIP_ENTRIES) throw new Error("There are too many pictures for one backup file")
  const { time, date } = dosTime(opts.now ?? new Date())
  const parts: BlobPart[] = []
  const central: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  let i = 0
  for (const e of entries) {
    const bytes = ArrayBuffer.isView(e.data) ? (e.data as Uint8Array<ArrayBuffer>) : await bytesOf(e.data as Blob)
    const name = enc.encode(e.name) as Uint8Array<ArrayBuffer>
    const crc = crc32(bytes)
    const head = new DataView(new ArrayBuffer(30))
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true); head.setUint16(8, 0, true)
    head.setUint16(10, time, true); head.setUint16(12, date, true); head.setUint32(14, crc, true)
    head.setUint32(18, bytes.length, true); head.setUint32(22, bytes.length, true); head.setUint16(26, name.length, true); head.setUint16(28, 0, true)
    parts.push(head.buffer, name, bytes)
    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true)
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true)
    c.setUint32(20, bytes.length, true); c.setUint32(24, bytes.length, true); c.setUint16(28, name.length, true)
    c.setUint32(42, offset, true)
    central.push(new Uint8Array(c.buffer), name)
    offset += 30 + name.length + bytes.length
    if (offset > MAX_ZIP_BYTES) throw new Error("This library is too big for one backup file (4 GB)")
    opts.onProgress?.(++i, entries.length)
    await yieldToUi()
  }
  const cdSize = central.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true)
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true)
  parts.push(...central, end.buffer)
  return new Blob(parts, { type: "application/zip" })
}

export interface ZipEntry { name: string, size: number, read: () => Promise<Uint8Array<ArrayBuffer>> }

export class ZipError extends Error {}

/** Lists a zip's files without reading them. Each entry reads (and checks) itself when asked */
export async function readZip(blob: Blob): Promise<Map<string, ZipEntry>> {
  const size = blob.size
  if (size < 22) throw new ZipError("This isn't a zip file")
  const tail = await bytesOf(blob.slice(Math.max(0, size - 65557), size))
  const tv = new DataView(tail.buffer)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new ZipError("This zip file is damaged or cut short")
  const count = tv.getUint16(eocd + 10, true)
  const cdSize = tv.getUint32(eocd + 12, true)
  const cdOffset = tv.getUint32(eocd + 16, true)
  if (cdOffset + cdSize > size) throw new ZipError("This zip file is damaged or cut short")
  const cd = await bytesOf(blob.slice(cdOffset, cdOffset + cdSize))
  const v = new DataView(cd.buffer)
  const out = new Map<string, ZipEntry>()
  let p = 0
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.length || v.getUint32(p, true) !== 0x02014b50) throw new ZipError("This zip file is damaged")
    const method = v.getUint16(p + 10, true)
    const crc = v.getUint32(p + 16, true)
    const csize = v.getUint32(p + 20, true)
    const usize = v.getUint32(p + 24, true)
    const nlen = v.getUint16(p + 28, true), elen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true)
    const local = v.getUint32(p + 42, true)
    const name = dec.decode(cd.subarray(p + 46, p + 46 + nlen))
    p += 46 + nlen + elen + clen
    out.set(name, {
      name, size: usize,
      read: async () => {
        const h = new DataView((await bytesOf(blob.slice(local, local + 30))).buffer)
        if (h.getUint32(0, true) !== 0x04034b50) throw new ZipError(`${name} is damaged`)
        const start = local + 30 + h.getUint16(26, true) + h.getUint16(28, true)
        const raw = blob.slice(start, start + csize)
        let data: Uint8Array<ArrayBuffer>
        if (method === 0) data = await bytesOf(raw)
        else if (method === 8 && typeof DecompressionStream !== "undefined") data = await bytesOf(await new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob())
        else throw new ZipError(`${name} uses a compression this app can't read`)
        if (data.length !== usize || crc32(data) !== crc) throw new ZipError(`${name} is damaged`)
        return data
      }
    })
  }
  return out
}
