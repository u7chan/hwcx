import { promisify } from 'node:util'
import { crc32, deflateRaw } from 'node:zlib'

export type ZipSource = { name: string; modifiedMs: number; read: () => Promise<Uint8Array> }

export const maxZipEntries = 0xffff

const deflate = promisify(deflateRaw)
const zipVersion = 20
const utf8Names = 0x0800
const deflated = 8
const localHeaderSignature = 0x04034b50
const directorySignature = 0x02014b50
const directoryEndSignature = 0x06054b50

function dosTime(ms: number) {
  const date = new Date(ms)
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)
  const years = Math.max(0, date.getFullYear() - 1980)
  const day = (years << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  return { time, day }
}

function entryFields(source: ZipSource, name: Buffer, content: Uint8Array, packed: Uint8Array) {
  const { time, day } = dosTime(source.modifiedMs)
  const fields = Buffer.alloc(26)
  fields.writeUInt16LE(zipVersion, 0)
  fields.writeUInt16LE(utf8Names, 2)
  fields.writeUInt16LE(deflated, 4)
  fields.writeUInt16LE(time, 6)
  fields.writeUInt16LE(day, 8)
  fields.writeUInt32LE(crc32(content), 10)
  fields.writeUInt32LE(packed.length, 14)
  fields.writeUInt32LE(content.length, 18)
  fields.writeUInt16LE(name.length, 22)
  return fields
}

async function* zipChunks(sources: ZipSource[]) {
  const directory: Buffer[] = []
  let offset = 0
  for (const source of sources) {
    const name = Buffer.from(source.name)
    const content = await source.read()
    const packed = await deflate(content)
    const fields = entryFields(source, name, content, packed)
    const header = Buffer.alloc(4)
    header.writeUInt32LE(localHeaderSignature)
    const directoryStart = Buffer.alloc(6)
    directoryStart.writeUInt32LE(directorySignature)
    directoryStart.writeUInt16LE(zipVersion, 4)
    const directoryRest = Buffer.alloc(14)
    directoryRest.writeUInt32LE(offset, 10)
    directory.push(directoryStart, fields, directoryRest, name)
    const entry = Buffer.concat([header, fields, name, packed])
    offset += entry.length
    yield entry
  }
  const listing = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(directoryEndSignature)
  end.writeUInt16LE(sources.length, 8)
  end.writeUInt16LE(sources.length, 10)
  end.writeUInt32LE(listing.length, 12)
  end.writeUInt32LE(offset, 16)
  yield Buffer.concat([listing, end])
}

export function zipStream(sources: ZipSource[]) {
  const chunks = zipChunks(sources)
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await chunks.next()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    async cancel() {
      await chunks.return()
    },
  })
}
