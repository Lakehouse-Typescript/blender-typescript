import { validateMesh, checkSize, type Mesh } from "./mesh.js"
import type { Vec3 } from "./math.js"
import { Gunzip } from "fflate"
import { Decompress } from "fzstd"
import { integer } from "./math.js"

export interface ReadBlendMeshesOptions {
  name?: string
  maxBytes?: number
}

export interface BlendInfo {
  version: string
  fileFormat: 0 | 1
  pointerSize: 4 | 8
  endianness: "little" | "big"
  compression: "gzip" | "zstd" | "none"
  blocks: number
  scenes: { name: string; start: number; end: number }[]
  dataBlocks: { code: string; type: string; name: string }[]
}
const decoder = new TextDecoder()
function string(bytes: Uint8Array, offset: number, length: number) {
  const span = bytes.subarray(offset, offset + length),
    nul = span.indexOf(0)
  return decoder.decode(nul < 0 ? span : span.subarray(0, nul))
}
function unpack(input: Uint8Array, limit: number) {
  const gzip = input[0] === 31 && input[1] === 139
  const zstd = input[0] === 40 && input[1] === 181 && input[2] === 47 && input[3] === 253
  if (!gzip && !zstd) {
    if (input.length > limit) throw new Error("Blend file exceeds byte limit")
    return { bytes: input, compression: "none" as const }
  }
  let size = 0
  const parts: Uint8Array[] = []
  const collect = (chunk: Uint8Array) => {
    size += chunk.byteLength
    if (size > limit) throw new Error("Blend file exceeds byte limit")
    parts.push(chunk.slice())
  }
  const stream = gzip ? new Gunzip(collect) : new Decompress(collect)
  for (let i = 0; i < input.length; i += 32768)
    stream.push(input.subarray(i, i + 32768), i + 32768 >= input.length)
  const bytes = new Uint8Array(size)
  let pos = 0
  for (const chunk of parts) {
    bytes.set(chunk, pos)
    pos += chunk.length
  }
  return { bytes, compression: gzip ? ("gzip" as const) : ("zstd" as const) }
}
// ID layout changes between Blender versions. Derive the name field's offset
// from the file's own structure definitions, including pointer and array widths.
function schema(bytes: Uint8Array, little: boolean, pointers: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let p = 0
  function tag(expected: string) {
    if (string(bytes, p, 4) !== expected) throw new Error("Invalid blend schema, expected " + expected)
    p += 4
  }
  function count() {
    const n = view.getUint32(p, little)
    p += 4
    return integer(n, "DNA count", 0, Math.min(bytes.length, 1000000))
  }
  function short() {
    const n = view.getUint16(p, little)
    p += 2
    return n
  }
  function strings() {
    const n = count(),
      out: string[] = []
    for (let i = 0; i < n; i++) {
      const end = bytes.indexOf(0, p)
      if (end < 0) throw new Error("Unterminated DNA string")
      out.push(decoder.decode(bytes.subarray(p, end)))
      p = end + 1
    }
    p = Math.ceil(p / 4) * 4
    return out
  }
  tag("SDNA")
  tag("NAME")
  const names = strings()
  tag("TYPE")
  const types = strings()
  tag("TLEN")
  const lengths = types.map(() => short())
  p = Math.ceil(p / 4) * 4
  tag("STRC")
  const n = count(),
    structs: string[] = []
  let offset = -1,
    size = 0
  const layouts = new Map<string, { size: number; fields: Map<string, { offset: number; size: number }> }>()
  for (let i = 0; i < n; i++) {
    const typeIndex = short(),
      type = types[typeIndex],
      fields = short()
    structs.push(type)
    if (!["ID", "Mesh", "CustomData", "CustomDataLayer"].includes(type)) {
      p += fields * 4
      if (p > bytes.length) throw new Error("Truncated DNA fields")
      continue
    }
    const layout = { size: lengths[typeIndex], fields: new Map<string, { offset: number; size: number }>() }
    layouts.set(type, layout)
    let pos = 0
    for (let j = 0; j < fields; j++) {
      const index = short(),
        name = names[short()]
      if (!name || lengths[index] === undefined) throw new Error("Invalid ID schema field")
      let length = name.includes("*") ? pointers : lengths[index]
      for (const match of name.matchAll(/\[(\d+)\]/g)) length *= Number(match[1])
      layout.fields.set(name.replace(/^\*+/, "").split("[")[0], { offset: pos, size: length })
      if (type === "ID" && /^name\[\d+\]$/.test(name)) {
        offset = pos
        size = length
      }
      pos += length
    }
  }
  if (offset < 0 || size < 3 || !Number.isSafeInteger(offset + size))
    throw new Error("Missing ID name in blend schema")
  return { structs, offset, size, layouts }
}

interface Block {
  code: string
  index: number
  offset: number
  length: number
  data?: Map<bigint, Block>
}
function parse(input: Uint8Array, maxBytes: number, geometry: boolean) {
  const { bytes, compression } = unpack(input, integer(maxBytes, "maxBytes", 1, 2147483647))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const header = string(bytes, 0, 17)
  const legacy = /^BLENDER([-_])([vV])(\d{3})/.exec(header),
    modern = /^BLENDER17-01v(\d{4})/.exec(header)
  if (!legacy && !modern) throw new Error("Unknown Blender file header")
  const pointerSize = legacy?.[1] === "_" ? 4 : 8,
    little = legacy?.[2] !== "V"
  const version = Number(legacy?.[3] ?? modern![1])
  const info: BlendInfo = {
    version: Math.floor(version / 100) + "." + (version % 100),
    fileFormat: legacy ? 0 : 1,
    pointerSize,
    endianness: little ? "little" : "big",
    compression,
    blocks: 0,
    scenes: [],
    dataBlocks: [],
  }
  const ids: Block[] = []
  const pointer = (at: number) =>
    pointerSize === 8 ? view.getBigUint64(at, little) : BigInt(view.getUint32(at, little))
  let owner: Block | undefined
  let p = legacy ? 12 : 17
  const headerBytes = legacy ? 16 + pointerSize : 32
  let dna: ReturnType<typeof schema> | undefined,
    ended = false
  while (p + headerBytes <= bytes.length) {
    const code = string(bytes, p, 4)
    const length = legacy ? view.getUint32(p + 4, little) : Number(view.getBigUint64(p + 16, true))
    const index = view.getUint32(p + (legacy ? 8 + pointerSize : 4), little)
    const headerStart = p
    p += headerBytes
    if (length > bytes.length - p) throw new Error("Truncated blend block " + code)
    info.blocks++
    if (code === "ENDB") {
      ended = true
      break
    }
    if (code === "DNA1") dna = schema(bytes.subarray(p, p + length), little, pointerSize)
    else if (code === "REND" && length >= 8)
      info.scenes.push({
        start: view.getInt32(p, little),
        end: view.getInt32(p + 4, little),
        name: string(bytes, p + 8, length - 8),
      })
    else if (code.length === 2) {
      owner = { code, index, offset: p, length }
      if (geometry && code === "ME") owner.data = new Map()
      ids.push(owner)
    } else if (code === "DATA" && owner?.data) {
      owner.data.set(pointer(headerStart + 8), { code, index, offset: p, length })
    }
    p += length
  }
  if (!ended || !dna) throw new Error("Missing DNA1 or ENDB block")
  for (const id of ids) {
    if (dna.offset + dna.size > id.length) throw new Error("Truncated ID block " + id.code)
    const label = string(bytes, id.offset + dna.offset, dna.size)
    info.dataBlocks.push({
      code: label.slice(0, 2) || id.code,
      type: dna.structs[id.index] ?? id.code,
      name: label.slice(2),
    })
  }
  return { info, ids, bytes, view, pointer, little, dna }
}

/** Inspect an in-memory Blender file using its block headers and embedded SDNA. */
export function inspectBlend(input: Uint8Array, maxBytes = 512 * 1024 * 1024): BlendInfo {
  return parse(input, maxBytes, false).info
}

/** Extract local, pre-modifier geometry from modern CustomData mesh blocks. */
export function readBlendMeshes(
  input: Uint8Array,
  options: ReadBlendMeshesOptions = {},
): Map<string, Mesh> {
  const { info, ids, bytes, view, pointer, little, dna } = parse(
    input,
    options.maxBytes ?? 512 * 1024 * 1024,
    true,
  )
  const result = new Map<string, Mesh>()
  const field = (type: string, ...names: string[]) => {
    const layout = dna.layouts.get(type)
    for (const key of names) {
      const f = layout?.fields.get(key)
      if (f && f.offset + f.size <= layout!.size) return f
    }
    throw new Error("Expected " + type + "." + names[0] + " in blend schema")
  }
  const int = (at: number) => view.getInt32(at, little)
  for (const [i, id] of ids.entries()) {
    const { name, type } = info.dataBlocks[i]
    if (!id.data || type !== "Mesh" || (options.name !== undefined && name !== options.name)) continue
    if (result.has(name)) throw new Error("Ambiguous Blender mesh name " + name)
    if (id.length < (dna.layouts.get("Mesh")?.size ?? Infinity)) throw new Error("Truncated Mesh block")
    const meshField = (...keys: string[]) => id.offset + field("Mesh", ...keys).offset
    const count = int(meshField("totvert", "verts_num")),
      facesCount = int(meshField("totpoly", "faces_num"))
    const cornersCount = int(meshField("totloop", "corners_num"))
    checkSize(count, facesCount)
    integer(cornersCount, "corners", 0, 16000000)
    const block = (addr: bigint, min: number, label: string) => {
      const b = id.data!.get(addr)
      if (!b || b.length < min) throw new Error("Missing or short " + label + " data in mesh " + name)
      return b.offset
    }
    function layer(domain: string[], key: string, min: number, optional = false) {
      const base = meshField(...domain)
      const n = integer(int(base + field("CustomData", "totlayer").offset), "layer count", 0, 65536)
      const stride = dna.layouts.get("CustomDataLayer")?.size
      if (!stride) throw new Error("Missing CustomDataLayer layout")
      if (n) {
        const layers = block(pointer(base + field("CustomData", "layers").offset), n * stride, "layer table")
        const label = field("CustomDataLayer", "name")
        for (let j = 0; j < n; j++) {
          const at = layers + j * stride
          if (string(bytes, at + label.offset, label.size) === key)
            return block(pointer(at + field("CustomDataLayer", "data").offset), min, key)
        }
      }
      if (optional) return -1
      throw new Error("Expected " + key + " attribute in mesh " + name)
    }
    const vertices: Vec3[] = [],
      faces: number[][] = [],
      smooth: boolean[] = []
    if (count) {
      const points = layer(["vdata", "vert_data"], "position", count * 12)
      for (let v = 0; v < count; v++) {
        const p = points + v * 12
        vertices.push([
          view.getFloat32(p, little),
          view.getFloat32(p + 4, little),
          view.getFloat32(p + 8, little),
        ])
      }
    }
    if (facesCount) {
      const corners = layer(["ldata", "corner_data"], ".corner_vert", cornersCount * 4)
      const sharp = layer(["pdata", "face_data"], "sharp_face", facesCount, true)
      const offsets = block(
        pointer(meshField("poly_offset_indices", "face_offset_indices")),
        4 * (facesCount + 1),
        "face offsets",
      )
      if (int(offsets) !== 0 || int(offsets + 4 * facesCount) !== cornersCount)
        throw new Error("Invalid mesh face offsets")
      let a = 0
      for (let f = 0; f < facesCount; f++) {
        const b = integer(int(offsets + 4 * (f + 1)), "face offset", a + 3, Math.min(a + 65536, cornersCount))
        const face: number[] = []
        for (let j = a; j < b; j++) face.push(int(corners + 4 * j))
        faces.push(face)
        smooth.push(sharp < 0 || !bytes[sharp + f])
        a = b
      }
    }
    result.set(name, validateMesh({ vertices, faces, smooth }))
  }
  if (options.name !== undefined && !result.has(options.name))
    throw new Error("Unknown Blender mesh " + options.name)
  return result
}
