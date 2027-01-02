import { useEffect, useRef, useState } from 'react'
import { describeDeath, type State } from '@arena/snake-royale'
import { drawMatch, OUTRO, SEATS } from '@arena/snake-royale/renderer'
import { createSound, readSoundPreference, soundEvents, writeSoundPreference } from './sound'

const TURN_MS = 150
const SPEEDS = [0.5, 1, 2, 4]
export const lessMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

interface Props {
  states: State[]
  names: string[]
  /** Hides the controls, for the landing page. */
  bare?: boolean
  onEnd?: () => void
}

/** Plays a match on a canvas. Give it a new key for each match. */
export function Player({ states, names, bare = false, onEnd }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const position = useRef(0)
  const paint = useRef(() => {})
  const ended = useRef(onEnd)
  const soundRef = useRef<ReturnType<typeof createSound> | null>(null)
  const prevTurnRef = useRef(0)
  const draggingRef = useRef(false)
  const [turn, setTurn] = useState(0)
  const [playing, setPlaying] = useState(() => states.length > 1 && !lessMotion())
  const [speed, setSpeed] = useState(1)
  const [soundOn, setSoundOn] = useState(() => !bare && readSoundPreference())
  const last = states.length - 1
  const end = last + OUTRO

  useEffect(() => {
    ended.current = onEnd
  }, [onEnd])

  useEffect(() => {
    return () => {
      soundRef.current?.close()
      soundRef.current = null
    }
  }, [])

  useEffect(() => {
    if (bare || !soundOn || !playing || draggingRef.current) {
      prevTurnRef.current = turn
      return
    }
    const prev = prevTurnRef.current
    prevTurnRef.current = turn
    if (turn === prev + 1 && states[prev] && states[turn]) {
      soundRef.current ??= createSound()
      soundRef.current.play(soundEvents(states[prev]!, states[turn]!), speed)
    }
  }, [bare, soundOn, playing, turn, speed, states])

  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const calm = lessMotion()
    paint.current = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      drawMatch(ctx, states, position.current, { size: canvas.width, names, calm })
    }
    const resize = new ResizeObserver(() => {
      const size = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2))
      if (size !== canvas.width) canvas.width = canvas.height = size
      paint.current()
    })
    resize.observe(canvas)
    void document.fonts.ready.then(() => paint.current())
    return () => resize.disconnect()
  }, [states, names])

  useEffect(() => {
    if (!playing) return
    let before: number | null = null
    let frame = requestAnimationFrame(function tick(time) {
      // A tab that was hidden comes back with a huge gap, so one frame never skips far ahead.
      const passed = before === null ? 0 : Math.min(100, time - before)
      before = time
      position.current = Math.min(end, position.current + (passed / TURN_MS) * speed)
      paint.current()
      setTurn(Math.min(last, Math.floor(position.current)))
      if (position.current >= end) {
        setPlaying(false)
        ended.current?.()
      } else {
        frame = requestAnimationFrame(tick)
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, speed, last, end])

  function seek(to: number) {
    position.current = to
    prevTurnRef.current = to
    setTurn(to)
    paint.current()
  }
  function toggleSound() {
    const next = !soundOn
    setSoundOn(next)
    writeSoundPreference(next)
    if (next) {
      soundRef.current ??= createSound()
      soundRef.current.unlock()
    }
  }
  function togglePlay() {
    if (!playing && position.current >= last) seek(0)
    setPlaying(!playing)
  }

  const now = states[turn]!
  const deaths = states[last]!.snakes
    .flatMap((s, id) => (s.death ? [{ id, ...s.death }] : []))
    .sort((a, b) => a.turn - b.turn)
  const latest = deaths.filter((d) => d.turn <= turn && d.turn > 0).at(-1)

  return (
    <div className="player">
      <canvas ref={canvasRef} className="board" role="img" aria-label={`Snake Royale match between ${names.join(', ')}`} />
      {!bare && (
        <div className="controls">
          <button className="tile" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Play'}>
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d={playing ? 'M4 3h4v14H4zM12 3h4v14h-4z' : 'M5 2.5v15l12-7.5z'} />
            </svg>
          </button>
          <div className="scrub">
            <input
              type="range"
              min={0}
              max={last}
              value={turn}
              aria-label="Turn"
              aria-valuetext={`Turn ${turn} of ${last}`}
              onPointerDown={() => {
                draggingRef.current = true
              }}
              onPointerUp={() => {
                draggingRef.current = false
              }}
              onPointerCancel={() => {
                draggingRef.current = false
              }}
              onChange={(e) => {
                setPlaying(false)
                seek(Number(e.target.value))
              }}
            />
            {deaths.map((d) => (
              <i key={d.id} style={{ left: `${(100 * d.turn) / last}%`, background: SEATS[d.id]!.color }} />
            ))}
          </div>
          <button
            className="tile speed"
            aria-label={`Speed ${speed} times. Change speed`}
            onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!)}
          >
            {speed}×
          </button>
          <button
            className="tile"
            aria-label={soundOn ? 'Sound is on. Mute sound' : 'Sound is off. Turn sound on'}
            aria-pressed={soundOn}
            onClick={toggleSound}
          >
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true">
              <path fill="currentColor" d="M3 7h3l4-4v14l-4-4H3z" />
              {soundOn ? (
                <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M13 6.5a5 5 0 0 1 0 7M15.5 4a8 8 0 0 1 0 12" />
              ) : (
                <path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" d="M13 7l5 6M18 7l-5 6" />
              )}
            </svg>
          </button>
        </div>
      )}
      <p className="feed">
        {latest ? describeDeath(latest.id, latest, names) : `Turn ${turn}`}
        {latest && <span>turn {latest.turn}</span>}
      </p>
      <ol className="snakes">
        {now.snakes.map((snake, id) => (
          <li key={id} className={snake.death ? 'out' : ''}>
            <Swatch seat={id} />
            <b>{names[id]}</b>
            <span>{snake.death ? `out on turn ${snake.death.turn}` : `length ${snake.length}`}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

/** A short piece of the snake, with the same marking as on the board. */
export function Swatch({ seat }: { seat: number }) {
  const { color, mark, dash } = SEATS[seat]!
  return (
    <svg className="swatch" viewBox="0 0 40 16" aria-hidden="true">
      <path d="M8 8h24" stroke={color} strokeWidth="16" strokeLinecap="round" />
      {seat > 0 && (
        <path
          d="M6 8h28"
          stroke={mark}
          strokeWidth={seat === 2 ? 5.5 : 3.5}
          strokeLinecap="round"
          strokeDasharray={dash.map((n) => n * 16).join(' ')}
        />
      )}
    </svg>
  )
}
