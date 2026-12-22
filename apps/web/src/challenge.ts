import type { BotSource } from '@arena/sandbox'

const MAX_CHARS = 110_000
const BAD_LINK = 'This challenge link is broken. Ask your friend to copy it again'

const pipe = (data: BlobPart, through: CompressionStream | DecompressionStream) =>
  new Blob([data]).stream().pipeThrough(through as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>)

/** Everything is in the part after #, which browsers never send to a server. So it needs no account. */
export async function makeChallenge(name: string, code: string): Promise<string> {
  const packed = new Uint8Array(await new Response(pipe(JSON.stringify({ name, code }), new CompressionStream('deflate-raw'))).arrayBuffer())
  let binary = ''
  for (const byte of packed) binary += String.fromCharCode(byte)
  const text = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
  return `${location.origin}/play#c=${text}`
}

export async function readChallenge(text: string): Promise<BotSource> {
  try {
    const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
    const reader = pipe(Uint8Array.from(binary, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw')).getReader()
    const decoder = new TextDecoder()
    let json = ''
    // Stops early, because a small link can unpack into gigabytes.
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      json += decoder.decode(part.value, { stream: true })
      if (json.length > MAX_CHARS * 2) throw new Error('too big')
    }
    const { name, code } = JSON.parse(json) as Partial<BotSource>
    if (typeof name !== 'string' || typeof code !== 'string' || !name.trim() || code.length > MAX_CHARS) throw new Error('bad shape')
    // "You" is how the page names the player.
    return { name: name.trim() === 'You' ? 'A friend' : name.trim().slice(0, 40), code }
  } catch {
    throw new Error(BAD_LINK)
  }
}
