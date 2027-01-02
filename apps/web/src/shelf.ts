/** The player's own bots, kept in this browser. The functions here never change the shelf they are given. */
import { houseBots } from '@arena/snake-royale'
import { read, write } from './storage.ts'

export const MAX_BOTS = 10

export interface Bot {
  id: string
  name: string
  code: string
}
export interface Shelf {
  active: string
  bots: Bot[]
}

const isBot = (b: unknown): b is Bot =>
  typeof b === 'object' && b !== null && ['id', 'name', 'code'].every((k) => typeof (b as Record<string, unknown>)[k] === 'string')

/** The saved shelf, or a new one whose first bot is the code saved before there was a shelf. */
export function loadShelf(starter: string): Shelf {
  const bots = read<string[]>('bots', []).flatMap((text) => {
    try {
      const bot: unknown = JSON.parse(text)
      return isBot(bot) ? [bot] : []
    } catch {
      return []
    }
  })
  if (!bots.length) bots.push({ id: '1', name: 'My bot', code: read('code', starter) })
  const saved = read('active', '')
  const active = bots.some((b) => b.id === saved) ? saved : bots[0]!.id
  // saveShelf keeps the old key equal to the bot being edited. If it differs, something else wrote newer code there.
  const code = read('code', '')
  return { active, bots: code ? bots.map((b) => (b.id === active ? { ...b, code } : b)) : bots }
}

export function saveShelf({ active, bots }: Shelf): void {
  write('bots', bots.map((b) => JSON.stringify(b)))
  write('active', active)
  // The old key still holds the bot being edited, so nothing that reads it loses track.
  write('code', bots.find((b) => b.id === active)!.code)
}

export const activeBot = (shelf: Shelf) => shelf.bots.find((b) => b.id === shelf.active)!

/** A name nobody else on the shelf or among the house bots has, so the result table is never unclear. */
export function freeName(shelf: Shelf, wanted: string, keep?: string): string {
  const taken = new Set(['you', ...houseBots.map((b) => b.name), ...shelf.bots.filter((b) => b.id !== keep).map((b) => b.name)].map((n) => n.toLowerCase()))
  const base = wanted.trim().slice(0, 24) || 'My bot'
  let name = base
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`
  return name
}

export function addBot(shelf: Shelf, name: string, code: string): Shelf {
  if (shelf.bots.length >= MAX_BOTS) return shelf
  const id = String(Math.max(0, ...shelf.bots.map((b) => Number(b.id) || 0)) + 1)
  return { active: id, bots: [...shelf.bots, { id, name: freeName(shelf, name), code }] }
}

export const changeActive = (shelf: Shelf, change: Partial<Pick<Bot, 'name' | 'code'>>): Shelf => ({
  ...shelf,
  bots: shelf.bots.map((b) => (b.id === shelf.active ? { ...b, ...change } : b)),
})

/** The last bot cannot be deleted: there is always one to edit. */
export function removeActive(shelf: Shelf): Shelf {
  const bots = shelf.bots.filter((b) => b.id !== shelf.active)
  return bots.length ? { active: bots[0]!.id, bots } : shelf
}
