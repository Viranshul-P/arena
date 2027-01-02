import type { State } from '@arena/snake-royale'
import { drawMatch, OUTRO } from '@arena/snake-royale/renderer'

const SIZE = 720
const FPS = 30
const TURN_MS = 150
const BITRATE = 2_500_000
const BACKGROUND = '#ffc229'

const CODECS = [
  { codec: 'vp8', muxerCodec: 'V_VP8' },
  { codec: 'vp09.00.10.08', muxerCodec: 'V_VP9' },
] as const

export interface EncodedChunk {
  data: Uint8Array
  timestampMs: number
  key: boolean
}

export interface WebmOptions {
  width: number
  height: number
  durationMs: number
  codecId: string
}

export interface ExportOptions {
  calm?: boolean
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
}

/** Encodes a match into a WebM video Blob in the browser using WebCodecs. */
export async function exportMatchVideo(
  states: readonly State[],
  names: readonly string[],
  options: ExportOptions = {},
): Promise<Blob> {
  const { calm = false, signal, onProgress } = options
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('This browser cannot encode video.')
  }

  const chosen = await pickCodec()
  if (!chosen) throw new Error('This browser has no supported video codec.')

  await document.fonts.ready
  throwIfAborted(signal)

  const end = Math.max(0, states.length - 1) + OUTRO
  const durationMs = end * TURN_MS
  const totalFrames = Math.max(1, Math.ceil((durationMs * FPS) / 1000))

  const boardCanvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
  const boardCtx = boardCanvas.getContext('2d')!
  const frameCanvas = Object.assign(document.createElement('canvas'), { width: SIZE, height: SIZE })
  const frameCtx = frameCanvas.getContext('2d')!

  const chunks: EncodedChunk[] = []
  let encodeError: unknown = null
  const encoder = new VideoEncoder({
    output: (chunk) => {
      const data = new Uint8Array(chunk.byteLength)
      chunk.copyTo(data)
      chunks.push({ data, timestampMs: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key' })
    },
    error: (err) => {
      encodeError = err
    },
  })

  encoder.configure({
    codec: chosen.codec,
    width: SIZE,
    height: SIZE,
    bitrate: BITRATE,
    framerate: FPS,
  })

  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      throwIfAborted(signal)
      if (encodeError) throw encodeError

      const position = Math.min(end, (frame * 1000) / (FPS * TURN_MS))
      drawMatch(boardCtx, states, position, { size: SIZE, names, calm })
      // drawMatch clears the board to transparent, so paint the arena background behind it.
      frameCtx.fillStyle = BACKGROUND
      frameCtx.fillRect(0, 0, SIZE, SIZE)
      frameCtx.drawImage(boardCanvas, 0, 0)

      const timestamp = Math.round((frame * 1_000_000) / FPS)
      const videoFrame = new VideoFrame(frameCanvas, { timestamp })
      encoder.encode(videoFrame, { keyFrame: frame % (FPS * 2) === 0 })
      videoFrame.close()

      onProgress?.((frame + 1) / totalFrames)

      // Yield periodically so progress updates paint and Cancel stays responsive.
      while (encoder.encodeQueueSize > 8) {
        throwIfAborted(signal)
        if (encodeError) throw encodeError
        await yieldFrame()
      }
      if (frame % 4 === 3) await yieldFrame()
    }

    throwIfAborted(signal)
    await encoder.flush()
    if (encodeError) throw encodeError
  } finally {
    if (encoder.state !== 'closed') encoder.close()
  }

  const webm = buildWebm(chunks, {
    width: SIZE,
    height: SIZE,
    durationMs,
    codecId: chosen.muxerCodec,
  })
  return new Blob([webm as BlobPart], { type: 'video/webm' })
}

async function pickCodec() {
  for (const candidate of CODECS) {
    const support = await VideoEncoder.isConfigSupported({
      codec: candidate.codec,
      width: SIZE,
      height: SIZE,
      bitrate: BITRATE,
      framerate: FPS,
    })
    if (support.supported) return candidate
  }
  return null
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
}

function yieldFrame() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0))
}

/** Packs encoded video chunks into a self-contained WebM (EBML/Matroska) container. */
export function buildWebm(chunks: readonly EncodedChunk[], options: WebmOptions): Uint8Array {
  const header = el([0x1a, 0x45, 0xdf, 0xa3], [
    el([0x42, 0x86], uint(1)),
    el([0x42, 0xf7], uint(1)),
    el([0x42, 0xf2], uint(4)),
    el([0x42, 0xf3], uint(8)),
    el([0x42, 0x82], ascii('webm')),
    el([0x42, 0x87], uint(2)),
    el([0x42, 0x85], uint(2)),
  ])

  const info = el([0x15, 0x49, 0xa9, 0x66], [
    el([0x2a, 0xd7, 0xb1], uint(1_000_000)),
    el([0x4d, 0x80], ascii('arena')),
    el([0x57, 0x41], ascii('arena')),
    el([0x44, 0x89], float64(options.durationMs)),
  ])

  const tracks = el([0x16, 0x54, 0xae, 0x6b], [
    el([0xae], [
      el([0xd7], uint(1)),
      el([0x73, 0xc5], uint(1)),
      el([0x83], uint(1)),
      el([0x86], ascii(options.codecId)),
      el([0xe0], [
        el([0xb0], uint(options.width)),
        el([0xba], uint(options.height)),
      ]),
    ]),
  ])

  const clusters = groupClusters(chunks).map((group) => {
    const startMs = group[0]!.timestampMs
    const blocks = group.map((chunk) => simpleBlock(chunk, startMs))
    return el([0x1f, 0x43, 0xb6, 0x75], [el([0xe7], uint(startMs)), ...blocks])
  })

  const segment = el([0x18, 0x53, 0x80, 0x67], [info, tracks, ...clusters])
  return concat([header, segment])
}

function groupClusters(chunks: readonly EncodedChunk[]): EncodedChunk[][] {
  const groups: EncodedChunk[][] = []
  let current: EncodedChunk[] = []
  let clusterStart = 0

  for (const chunk of chunks) {
    const rel = chunk.timestampMs - clusterStart
    const startNew = current.length === 0 || (chunk.key && current.length > 0) || rel >= 30_000
    if (startNew) {
      current = [chunk]
      clusterStart = chunk.timestampMs
      groups.push(current)
    } else {
      current.push(chunk)
    }
  }
  return groups
}

function simpleBlock(chunk: EncodedChunk, clusterStartMs: number): Uint8Array {
  const header = new Uint8Array(4)
  header[0] = 0x81 // Track 1 as EBML VINT.
  const rel = chunk.timestampMs - clusterStartMs
  new DataView(header.buffer).setInt16(1, rel, false)
  header[3] = chunk.key ? 0x80 : 0x00
  return el([0xa3], [header, chunk.data])
}

function el(id: number[], children: Uint8Array | Uint8Array[]): Uint8Array {
  const body = children instanceof Uint8Array ? children : concat(children)
  return concat([new Uint8Array(id), vintSize(body.length), body])
}

function vintSize(n: number): Uint8Array {
  if (n < 0x7f) return new Uint8Array([0x80 | n])
  if (n < 0x3fff) return new Uint8Array([0x40 | (n >> 8), n & 0xff])
  if (n < 0x1fffff) return new Uint8Array([0x20 | (n >> 16), (n >> 8) & 0xff, n & 0xff])
  return new Uint8Array([0x10 | (n >> 24), (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff])
}

function uint(n: number): Uint8Array {
  if (n === 0) return new Uint8Array([0])
  const bytes: number[] = []
  let v = n
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v = Math.floor(v / 256)
  }
  return new Uint8Array(bytes)
}

function float64(n: number): Uint8Array {
  const buf = new Uint8Array(8)
  new DataView(buf.buffer).setFloat64(0, n, false)
  return buf
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}
