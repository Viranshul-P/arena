import type { Profile } from '@arena/api/types'
import { drawMatch } from '@arena/snake-royale/renderer'
import type { Match } from './arena.ts'

const WIDTH = 1200
const HEIGHT = 630
const FONT = '"Baloo 2 Variable", system-ui, sans-serif'

/** Draws the share image here in the browser, so no server has to make pictures. */
export async function makeRankCard(profile: Profile, best: Match | null): Promise<File> {
  await document.fonts.load(`800 40px ${FONT}`)
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffc229'
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  if (best) {
    // A few turns before the end, while there is still a fight to look at.
    const size = 610
    const layer = Object.assign(document.createElement('canvas'), { width: size, height: size })
    drawMatch(layer.getContext('2d')!, best.states, Math.max(0, best.states.length - 6), { size, names: best.names, calm: true })
    ctx.drawImage(layer, WIDTH - size - 10, 20)
  }

  const { standing, season } = profile
  const text = (value: string, top: number, size: number, weight = 800) => {
    // Long names shrink to stay clear of the board.
    const room = best ? 480 : WIDTH - 120
    ctx.font = `${weight} ${size}px ${FONT}`
    const fit = Math.min(1, room / ctx.measureText(value).width)
    ctx.font = `${weight} ${Math.floor(size * fit)}px ${FONT}`
    ctx.fillText(value, 60, top)
  }
  ctx.fillStyle = '#1d1547'
  text(profile.name, 125, 76)
  text(standing ? `#${standing.rank}` : 'New', 340, 220)
  text(standing ? `${standing.points} points` : 'No ranked matches yet', 420, 54, 700)
  if (standing) text(`${standing.wins} wins in ${standing.played} matches`, 480, 38, 500)
  text(`Arena, Snake Royale${season ? `, season ${season.id}` : ''}`, 570, 32, 700)
  // The card can be seen far from the site, so made-up bots carry their label with them.
  if (profile.kind === 'sample') text('Sample data, not a real player', 610, 26, 700)

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('This browser could not make the image')
  return new File([blob], `arena-${profile.login}.png`, { type: 'image/png' })
}

export async function shareRankCard(file: File): Promise<string> {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'Card shared.'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'Nothing was shared.'
    }
  }
  const url = URL.createObjectURL(file)
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click()
  URL.revokeObjectURL(url)
  return 'Card saved.'
}
