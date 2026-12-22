import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { describeDeath, houseBots, snakeRoyale, type HouseBotId } from '@arena/snake-royale'
import starter from '@arena/snake-royale/bots/starter.js?raw'
import { houseBot, randomSeed, runMatch, type Match } from './arena.ts'
import { Player } from './Player.tsx'
import { read, write } from './storage.ts'

const Editor = lazy(() => import('./Editor.tsx'))
const PRACTICE_MATCHES = 20
const GOALS = {
  run: 'Watch your snake play',
  edit: 'Change the code and run it again',
  win: 'Win a match',
  boss: 'Win a match against Surveyor',
}
type Goal = keyof typeof GOALS
type Rivals = [HouseBotId, HouseBotId, HouseBotId]

const isBot = (id: string | null): id is HouseBotId => houseBots.some((b) => b.id === id)
const PLACES = ['', 'You won!', 'Second place', 'Third place', 'Fourth place']

function firstRivals(): Rivals {
  const wanted = new URLSearchParams(location.search).get('vs')
  return ['random', 'random', isBot(wanted) ? wanted : 'greedy']
}

export function Play() {
  const [code, setCode] = useState(() => read('code', starter))
  const [rivals, setRivals] = useState(firstRivals)
  const [match, setMatch] = useState<Match | null>(null)
  const [finished, setFinished] = useState(false)
  const [busy, setBusy] = useState<string | null>('Starting your first match')
  const [error, setError] = useState<string | null>(null)
  const [record, setRecord] = useState<string | null>(null)
  const [done, setDone] = useState<Goal[]>(() => read<Goal[]>('goals', []))
  // Phones get a plain text box. Monaco is several megabytes and does not support touch keyboards.
  const [small] = useState(() => matchMedia('(max-width: 900px), (pointer: coarse)').matches)

  const reach = useCallback((...goals: Goal[]) => {
    setDone((before) => {
      const after = [...new Set([...before, ...goals])]
      write('goals', after)
      return after
    })
  }, [])

  const bots = useCallback(
    () => [{ name: 'You', code }, ...rivals.map((id) => houseBot(id))],
    [code, rivals],
  )

  async function run(seed: number) {
    setBusy('Playing')
    setError(null)
    setRecord(null)
    try {
      const next = await runMatch(seed, bots())
      setMatch(next)
      setFinished(false)
      reach('run', ...(code === starter ? [] : (['edit'] as const)))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(null)
  }

  async function practise() {
    setError(null)
    let wins = 0
    try {
      for (let i = 0; i < PRACTICE_MATCHES; i++) {
        setBusy(`Match ${i + 1} of ${PRACTICE_MATCHES}`)
        const { replay } = await runMatch(randomSeed(), bots())
        if (replay.result.places[0] === 1) wins++
      }
      setRecord(`Your snake won ${wins} of ${PRACTICE_MATCHES} matches. Pure luck would be ${PRACTICE_MATCHES / 4}.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    setBusy(null)
  }

  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })
  useEffect(() => {
    void runRef.current(randomSeed())
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      e.stopPropagation()
      void runRef.current(randomSeed())
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [])

  function edit(next: string) {
    setCode(next)
    write('code', next)
  }
  function onEnd() {
    setFinished(true)
    if (match?.replay.result.places[0] !== 1) return
    reach('win', ...(match.names.includes('Surveyor') ? (['boss'] as const) : []))
  }
  function save() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(match!.replay)], { type: 'application/json' }))
    const link = Object.assign(document.createElement('a'), { href: url, download: `arena-${match!.replay.seed}.json` })
    link.click()
    URL.revokeObjectURL(url)
  }

  const myDeath = match?.states.at(-1)!.snakes[0]!.death
  const mine = match?.strikes.filter((s) => s.player === 0) ?? []
  const logs = match?.logs.filter((l) => l.player === 0) ?? []

  return (
    <main className="play">
      <section className="code" aria-label="Your code">
        <div className="bar">
          <button className="tile primary" disabled={busy !== null} onClick={() => void run(randomSeed())}>
            Run match
          </button>
          <button className="tile" disabled={busy !== null || !match} onClick={() => void run(match!.replay.seed)}>
            Retry same start
          </button>
          <button className="tile" disabled={busy !== null} onClick={() => void practise()}>
            Run {PRACTICE_MATCHES}
          </button>
          <button className="plain" onClick={() => confirm('Replace your code with the starter bot?') && edit(starter)}>
            Start over
          </button>
        </div>
        {small ? (
          <textarea
            value={code}
            onChange={(e) => edit(e.target.value)}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-label="Your bot code"
          />
        ) : (
          <Suspense fallback={<p className="loading">Opening the editor</p>}>
            <Editor value={code} onChange={edit} />
          </Suspense>
        )}
      </section>

      <section className="arena" aria-label="Match">
        <p className="verdict" role="status">
          {error ?? busy ?? record ?? (finished ? PLACES[match!.replay.result.places[0]!] : 'Your match')}
        </p>
        <p className="cause">
          {!error && !busy && !record && finished && myDeath && `${describeDeath(0, myDeath, match!.names)} on turn ${myDeath.turn}`}
        </p>
        {match && <Player key={match.replay.hashes.at(-1)! + match.replay.seed + match.replay.bots[0]!.hash} {...match} onEnd={onEnd} />}

        {(mine.length > 0 || logs.length > 0) && (
          <div className="messages">
            <h2>From your bot</h2>
            <ul>
              {mine.map((s) => (
                <li key={`s${s.turn}`} className="strike">
                  <b>Turn {s.turn}</b> {s.reason}
                  {s.disqualified ? '. Third strike, so your snake is out.' : ''}
                </li>
              ))}
              {logs.slice(0, 200).map((l, i) => (
                <li key={i}>
                  <b>Turn {l.turn}</b> {l.text}
                </li>
              ))}
            </ul>
          </div>
        )}

        <fieldset className="rivals">
          <legend>Opponents</legend>
          {rivals.map((rival, i) => (
            <select
              key={i}
              value={rival}
              aria-label={`Opponent ${i + 1}`}
              onChange={(e) => setRivals(rivals.with(i, e.target.value as HouseBotId) as Rivals)}
            >
              {houseBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          ))}
        </fieldset>

        <div className="goals">
          <h2>First goals</h2>
          <ul>
            {(Object.keys(GOALS) as Goal[]).map((goal) => (
              <li key={goal} className={done.includes(goal) ? 'done' : ''}>
                {GOALS[goal]}
                {done.includes(goal) && <span className="hidden"> (done)</span>}
              </li>
            ))}
          </ul>
        </div>
        {match && (
          <p className="small">
            <button className="plain" onClick={save}>
              Save replay
            </button>{' '}
            to watch it again on the <a href="/replay">replay page</a>. Rules version {snakeRoyale.version}.
          </p>
        )}
      </section>
    </main>
  )
}
