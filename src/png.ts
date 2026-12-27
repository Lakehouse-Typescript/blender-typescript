import { zlibSync } from "fflate"
import { integer } from "./math.js"

export interface Image {
  width: number
  height: number
  data: Uint8Array
}
const table = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = i & 1 ? 0xedb88320 ^ (i >>> 1) : i >>> 1
  return i
})
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(data.length + 12),
    view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  let crc = 0xffffffff
  for (let i = 4; i < out.length - 4; i++) crc = table[(crc ^ out[i]) & 255] ^ (crc >>> 8)
  view.setUint32(out.length - 4, crc ^ 0xffffffff)
  return out
}
export function encodePNG({ width, height, data }: Image): Uint8Array {
  integer(width, "width", 1, 16384)
  integer(height, "height", 1, 16384)
  if (data.length !== width * height * 4) throw new Error("Expected RGBA8 pixels")
  const header = new Uint8Array(13),
    view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, 6], 8)
  const stride = width * 4,
    raw = new Uint8Array(height * (stride + 1))
  for (let y = 0; y < height; y++) {
    const offset = y * (stride + 1)
    raw[offset] = 1
    for (let x = 0; x < stride; x++)
      raw[offset + x + 1] = data[y * stride + x] - (x >= 4 ? data[y * stride + x - 4] : 0)
  }
  const chunks = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("sRGB", new Uint8Array([0])),
    chunk("IDAT", zlibSync(raw)),
    chunk("IEND", new Uint8Array()),
  ]
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let offset = 0
  for (const part of chunks) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
