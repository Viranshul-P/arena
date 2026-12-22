import type { Profile } from '@arena/api/types'
import { useState, type PointerEvent } from 'react'

const WIDTH = 640
const HEIGHT = 220
const PAD = { left: 62, right: 78, top: 18, bottom: 30 }
const when = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })

/** Points after each ranked round. Every bot starts at 0. */
export function RatingGraph({ history }: { history: Profile['history'] }) {
  const [active, setActive] = useState<number | null>(null)
  const data = [{ at: null as number | null, points: 0 }, ...history]
  const values = data.map((d) => d.points)
  const step = [50, 100, 250, 500, 1000, 2000, 5000].find((s) => (Math.max(...values) - Math.min(...values)) / s <= 4) ?? 10_000
  const low = Math.floor(Math.min(...values) / step) * step
  const high = Math.max(low + step, Math.ceil(Math.max(...values) / step) * step)
  const x = (i: number) => PAD.left + (i / (data.length - 1)) * (WIDTH - PAD.left - PAD.right)
  const y = (v: number) => HEIGHT - PAD.bottom - ((v - low) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom)
  const ticks = Array.from({ length: (high - low) / step + 1 }, (_, i) => low + i * step)
  const label = (i: number) => (i === 0 ? 'Start' : `Round ${i}, ${when(data[i]!.at!)}`)
  const last = data.length - 1

  function follow(e: PointerEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    const at = ((e.clientX - box.left) / box.width) * WIDTH
    const i = Math.round(((at - PAD.left) / (WIDTH - PAD.left - PAD.right)) * last)
    setActive(Math.min(last, Math.max(0, i)))
  }

  return (
    <figure className="graph">
      <figcaption>
        <h2>Points over time</h2>
        <span>{active === null ? '' : `${label(active)}: ${data[active]!.points} points`}</span>
      </figcaption>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)} aria-hidden="true">
        {ticks.map((v) => (
          <g key={v}>
            <path d={`M${PAD.left} ${y(v)}H${WIDTH - PAD.right}`} className="grid" />
            <text x={PAD.left - 10} y={y(v) + 5} textAnchor="end">
              {v}
            </text>
          </g>
        ))}
        <text x={x(0)} y={HEIGHT - 6}>
          Start
        </text>
        <text x={x(last)} y={HEIGHT - 6} textAnchor="end">
          {when(data[last]!.at!)}
        </text>
        {active !== null && <path d={`M${x(active)} ${PAD.top}V${HEIGHT - PAD.bottom}`} className="cross" />}
        <path d={data.map((d, i) => `${i ? 'L' : 'M'}${x(i)} ${y(d.points)}`).join('')} className="line" />
        {[...new Set([last, active ?? last])].map((i) => (
          <circle key={i} cx={x(i)} cy={y(data[i]!.points)} r="5" />
        ))}
        <text x={x(last) + 12} y={y(data[last]!.points) + 6} className="value">
          {data[last]!.points}
        </text>
      </svg>
      <details>
        <summary>Show as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Round</th>
              <th scope="col">Points</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d, i) => (
              <tr key={i}>
                <td>{label(i)}</td>
                <td>{d.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
