import { describe, expect, it } from 'vitest'
import { buildWebm, exportMatchVideo } from '../src/video.ts'

describe('buildWebm', () => {
  it('writes a valid EBML header, track metadata, and clusters with SimpleBlocks', () => {
    const frame0 = new Uint8Array([1, 2, 3, 4])
    const frame1 = new Uint8Array([5, 6, 7])
    const frame2 = new Uint8Array([8, 9, 10, 11])

    const bytes = buildWebm(
      [
        { data: frame0, timestampMs: 0, key: true },
        { data: frame1, timestampMs: 33, key: false },
        { data: frame2, timestampMs: 2000, key: true },
      ],
      { width: 720, height: 720, durationMs: 3000, codecId: 'V_VP8' },
    )

    // EBML header ID
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x1a, 0x45, 0xdf, 0xa3])
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text).toContain('webm')
    expect(text).toContain('V_VP8')

    // Count Cluster elements (0x1F 0x43 0xB6 0x75): two keyframes should start two clusters.
    let clusters = 0
    for (let i = 0; i <= bytes.length - 4; i++) {
      if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) clusters++
    }
    expect(clusters).toBe(2)

    // SimpleBlock headers: track 1 (0x81), keyframe flag 0x80, delta flag 0x00.
    const idx0 = indexOfSubarray(bytes, frame0)
    expect(idx0).toBeGreaterThan(4)
    expect(bytes[idx0 - 4]).toBe(0x81)
    expect(bytes[idx0 - 1]).toBe(0x80)

    const idx1 = indexOfSubarray(bytes, frame1)
    expect(idx1).toBeGreaterThan(4)
    expect(bytes[idx1 - 4]).toBe(0x81)
    expect(new DataView(bytes.buffer, bytes.byteOffset + idx1 - 3, 2).getInt16(0, false)).toBe(33)
    expect(bytes[idx1 - 1]).toBe(0x00)
  })

  it('starts a new cluster if relative timecode reaches 30 seconds without a keyframe', () => {
    const bytes = buildWebm(
      [
        { data: new Uint8Array([1]), timestampMs: 0, key: true },
        { data: new Uint8Array([2]), timestampMs: 30_000, key: false },
      ],
      { width: 720, height: 720, durationMs: 30_033, codecId: 'V_VP9' },
    )

    let clusters = 0
    for (let i = 0; i <= bytes.length - 4; i++) {
      if (bytes[i] === 0x1f && bytes[i + 1] === 0x43 && bytes[i + 2] === 0xb6 && bytes[i + 3] === 0x75) clusters++
    }
    expect(clusters).toBe(2)
  })
})

describe('exportMatchVideo', () => {
  it('refuses when WebCodecs is unavailable', async () => {
    await expect(exportMatchVideo([], ['A', 'B', 'C', 'D'])).rejects.toThrow(/cannot encode video/i)
  })
})

function indexOfSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer
    }
    return i
  }
  return -1
}
