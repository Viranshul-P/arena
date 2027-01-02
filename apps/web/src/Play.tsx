import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { hashBot } from '@arena/engine'
import { describeDeath, houseBots, snakeRoyale, type HouseBotId } from '@arena/snake-royale'
import starter from '@arena/snake-royale/bots/starter.js?raw'
import type { BotSource } from '@arena/sandbox'
import { api, messageOf, useMe } from './api.ts'
import { createHost, host, houseBot, randomSeed, runMatch, type Match } from './arena.ts'
import { makeChallenge, readChallenge } from './challenge.ts'
import { shareLink } from './share.ts'
import { Player, type PlayerHandle } from './Player.tsx'
import { read, write } from './storage.ts'
import { activeBot, addBot, changeActive, freeName, loadShelf, MAX_BOTS, removeActive, saveShelf, type Shelf } from './shelf.ts'

const Editor = lazy(() => import('./Editor.tsx'))
const PRACTICE_MATCHES = 20
const GOALS = {
  run: 'Watch your snake play',
  edit: 'Change the code and run it again',
  win: 'Win a match',
  boss: 'Win a match against Surveyor',
}
type Goal = keyof typeof GOALS
/** A house bot id, or `mine:` and the id of one of your own bots. */
type Rivals = [string, string, string]

const isBot = (id: string | null): id is HouseBotId => houseBots.some((b) => b.id === id)
const PLACES = ['', 'You won!', 'Second place', 'Third place', 'Fourth place']
const PLACE_NAMES = ['First', 'Second', 'Third', 'Fourth'] as const

/**
 * Run 20 shares the matches across a few workers. Keep one core free for the page, and never use
 * more than 4: four bots can need up to 128 MB in one match, which matters on phones.
 */
const practiceWidth = () => Math.min(4, Math.max(1, (navigator.hardwareConcurrency ?? 2) - 1))

function firstRivals(shelf: Shelf): Rivals {
  const wanted = new URLSearchParams(location.search).get('vs')
  if (isBot(wanted)) return ['random', 'random', wanted]

  const saved = read<string[]>('rivals', [])
  const defaults: Rivals = ['random', 'random', 'greedy']

  return defaults.map((fallback, i) => {
    const id = saved[i]
    return typeof id === 'string' && (isBot(id) || shelf.bots.some((b) => `mine:${b.id}` === id)) ? id : fallback
  }) as Rivals
}

function verdict({ replay: { result } }: Match, challenger: BotSource | null): string {
  const [mine, theirs] = result.places
  if (!challenger || mine === 1) return PLACES[mine!]!
  return mine! < theirs! ? `You beat ${challenger.name}` : mine === theirs ? `Level with ${challenger.name}` : `${challenger.name} beat you`
}

export function Play() {
  const player = useRef<PlayerHandle>(null)
  const { me, refresh } = useMe()
  const [challenger, setChallenger] = useState<BotSource | null>(null)
  const [ready, setReady] = useState(() => !location.hash.startsWith('#c='))
  const [shelf, setShelf] = useState(() => loadShelf(starter))
  const code = activeBot(shelf).code
  const [rivals, setRivals] = useState(() => firstRivals(shelf))
  const [match, setMatch] = useState<Match | null>(null)
  const [finished, setFinished] = useState(false)
  const [busy, setBusy] = useState<string | null>('Starting your first match')
  const [error, setError] = useState<string | null>(() =>
    new URLSearchParams(location.search).get('signin') === 'failed' ? 'GitHub sign-in did not finish. Try again' : null,
  )
  const [record, setRecord] = useState<string | null>(null)
  /** Counts of first, second, third and fourth places from the latest Run 20. */
  const [spread, setSpread] = useState<number[] | null>(null)
  const [codeHash, setCodeHash] = useState<string | null>(null)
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
    () => {
      const others = rivals.map((id) => {
        const own = shelf.bots.find((b) => `mine:${b.id}` === id)
        // A deleted bot leaves its seat to Wobble.
        return own ? { name: own.name, code: own.code } : houseBot(isBot(id) ? id : 'random')
      })
      return [{ name: 'You', code }, ...(challenger ? [challenger, ...others.slice(1)] : others)]
    },
    [code, rivals, challenger, shelf],
  )

  async function run(seed: number, opening = false) {
    setBusy('Playing')
    // The match that starts by itself must not wipe a message about the link or the sign-in.
    if (!opening) setError(null)
    setRecord(null)
    setSpread(null)
    try {
      const next = await runMatch(seed, bots())
      setMatch(next)
      setFinished(false)
      reach('run', ...(code === starter ? [] : (['edit'] as const)))
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(null)
  }

  async function submit() {
    if (!me?.user) {
      location.href = '/signin?next=/play'
      return
    }
    setBusy('Checking your snake')
    setError(null)
    setRecord(null)
    setSpread(null)
    try {
      // The server never runs bots, so the check that it can play at all happens here.
      const trial = await runMatch(randomSeed(), bots())
      setMatch(trial)
      setFinished(false)
      if (trial.strikes.some((s) => s.player === 0 && s.disqualified)) {
        throw new Error('Not submitted. Your snake was disqualified in a test match, see the messages below')
      }
      await api('/submissions', { code })
      const { submissionsLeft: left } = await refresh()
      setRecord(`Submitted! It plays in the next ranked round. ${left} ${left === 1 ? 'submission' : 'submissions'} left today.`)
    } catch (e) {
      setError(messageOf(e))
    }
    setBusy(null)
  }

  async function challenge() {
    setError(null)
    setSpread(null)
    try {
      const link = await makeChallenge(me?.user?.name ?? 'A friend', code)
      setRecord(await shareLink(link, 'Can your snake beat mine?'))
    } catch (e) {
      setError(messageOf(e))
    }
  }

  async function practise() {
    setError(null)
    setSpread(null)
    const width = practiceWidth()
    // Lane one is the shared host that also runs single matches. Only the other lanes are extra
    // workers made for this run, and only those are closed in the finally below.
    const extraHosts = Array.from({ length: width - 1 }, () => createHost())
    const lanes = [host, ...extraHosts]
    // counts[place - 1] is how often the player finished in that place.
    const counts = [0, 0, 0, 0]
    let next = 0
    let played = 0
    // The shared lane cannot be terminated, so it checks this after its one in-flight match and stops.
    let aborted = false
    setBusy(`0 of ${PRACTICE_MATCHES} matches finished`)
    try {
      await Promise.all(
        lanes.map(async (matchHost) => {
          // Lanes share `next` and pull the next match when free, so a slow match holds up only its lane.
          while (!aborted && next < PRACTICE_MATCHES) {
            next++
            const { replay } = await runMatch(randomSeed(), bots(), matchHost)
            // Another lane failed and ended the run; do not count it or paint progress after the finally.
            if (aborted) return
            const place = replay.result.places[0]
            if (place !== undefined && place >= 1 && place <= counts.length) {
              counts[place - 1] = (counts[place - 1] ?? 0) + 1
            }
            played++
            setBusy(`${played} of ${PRACTICE_MATCHES} matches finished`)
          }
        }),
      )
      const wins = counts[0] ?? 0
      setSpread(counts)
      setRecord(`Your snake won ${wins} of ${PRACTICE_MATCHES} matches. Pure luck would be ${PRACTICE_MATCHES / 4}.`)
    } catch (e) {
      // The first failed match rejects Promise.all; the flag stops the shared lane, the finally stops the extras.
      aborted = true
      setError(messageOf(e))
    } finally {
      // Close only the workers Run 20 added, on success and on failure. The shared host stays open.
      for (const matchHost of extraHosts) matchHost.close()
      setBusy(null)
    }
  }

  useEffect(() => {
    let active = true
    void hashBot(code).then((hash) => {
      if (active) setCodeHash(hash)
    })
    return () => {
      active = false
    }
  }, [code])

  const runRef = useRef(run)
  useEffect(() => {
    runRef.current = run
  })
  useEffect(() => {
    if (ready) return
    readChallenge(location.hash.slice(3))
      .then(setChallenger, (e) => setError(messageOf(e)))
      .finally(() => setReady(true))
  }, [ready])
  useEffect(() => {
    if (!ready) return
    void runRef.current(randomSeed(), true)
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      e.stopPropagation()
      void runRef.current(randomSeed())
    }
    addEventListener('keydown', onKey, true)
    return () => removeEventListener('keydown', onKey, true)
  }, [ready])

  // Saved at once, so the move from the old single bot happens even if nothing is edited.
  useEffect(() => saveShelf(shelf), [shelf])

  function edit(next: string) {
    setShelf((before) => changeActive(before, { code: next }))
  }
  function rename() {
    const wanted = prompt('A new name for this bot', activeBot(shelf).name)
    if (wanted?.trim()) setShelf(changeActive(shelf, { name: freeName(shelf, wanted, shelf.active) }))
  }
  function remove() {
    if (!confirm(`Delete "${activeBot(shelf).name}"? This cannot be undone.`)) return
    const next = rivals.map((id) => (id === `mine:${shelf.active}` ? 'random' : id)) as Rivals
    setRivals(next)
    write('rivals', next)
    setShelf(removeActive(shelf))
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
        <div className="bar shelf">
          <label>
            Bot{' '}
            <select aria-label="Bot" value={shelf.active} disabled={busy !== null} onChange={(e) => setShelf({ ...shelf, active: e.target.value })}>
              {shelf.bots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <button className="plain" disabled={busy !== null || shelf.bots.length >= MAX_BOTS} onClick={() => setShelf(addBot(shelf, 'My bot', starter))}>
            New
          </button>
          <button className="plain" disabled={busy !== null || shelf.bots.length >= MAX_BOTS} onClick={() => setShelf(addBot(shelf, `${activeBot(shelf).name} copy`, code))}>
            Copy
          </button>
          <button className="plain" disabled={busy !== null} onClick={rename}>
            Rename
          </button>
          <button className="plain" disabled={busy !== null || shelf.bots.length === 1} onClick={remove}>
            Delete
          </button>
        </div>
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
          <button className="tile" disabled={busy !== null} onClick={() => void submit()}>
            Submit to ladder
          </button>
          <button className="plain" onClick={() => confirm('Replace your code with the starter bot?') && edit(starter)}>
            Start over
          </button>
        </div>
        {me?.user && me.current && codeHash && (
          <p className="small" role="status">
            {codeHash === me.current ? 'This version is on the ladder' : 'Changed since you submitted'}
          </p>
        )}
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
            <Editor key={shelf.active} value={code} onChange={edit} />
          </Suspense>
        )}
      </section>

      <section className="arena" aria-label="Match">
        <p className="verdict" role="status">
          {error ?? busy ?? record ?? (finished ? verdict(match!, challenger) : challenger ? `You against ${challenger.name}` : 'Your match')}
        </p>
        <p className="cause">
          {!error && !busy && !record && finished && myDeath && `${describeDeath(0, myDeath, match!.names)} on turn ${myDeath.turn}`}
        </p>
        {spread && (
          <div className="spread small" role="group" aria-label="How often your snake finished in each place">
            {PLACE_NAMES.map((name, place) => (
              <span key={name}>
                {name} <b>{spread[place] ?? 0}</b>
              </span>
            ))}
          </div>
        )}
        {match && <Player key={match.replay.hashes.at(-1)! + match.replay.seed + match.replay.bots[0]!.hash} {...match} ref={player} ownBotObservation onEnd={onEnd} />}

        {(mine.length > 0 || logs.length > 0) && (
          <div className="messages">
            <h2>From your bot</h2>
            <ul>
              {mine.map((s) => (
                <li key={`s${s.turn}`} className="strike">
                  <button className="tile" onClick={() => player.current?.jump(s.turn)}>Turn {s.turn}</button> {s.reason}
                  {s.disqualified ? '. Third strike, so your snake is out.' : ''}
                </li>
              ))}
              {logs.slice(0, 200).map((l, i) => (
                <li key={i}>
                  <button className="tile" onClick={() => player.current?.jump(l.turn)}>Turn {l.turn}</button> {l.text}
                </li>
              ))}
            </ul>
          </div>
        )}

        <fieldset className="rivals">
          <legend>Opponents</legend>
          {challenger && (
            <p className="challenger">
              <b>{challenger.name}</b> sent you this challenge.{' '}
              <button className="plain" onClick={() => setChallenger(null)}>
                Remove
              </button>
            </p>
          )}
          {rivals.map((rival, i) => challenger && i === 0 ? null : (
            <select
              key={i}
              value={rival}
              aria-label={`Opponent ${i + 1}`}
              onChange={(e) => {
                const next = rivals.with(i, e.target.value) as Rivals
                setRivals(next)
                write('rivals', next)
              }}
            >
              {houseBots.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              {shelf.bots.length > 1 && (
                <optgroup label="Your bots">
                  {shelf.bots.map((b) => (
                    <option key={b.id} value={`mine:${b.id}`}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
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
        <div className="goals">
          <h2>Challenge a friend</h2>
          <p>Send a link that puts your snake on their board. The link holds your code, so whoever gets it can read it.</p>
          <button className="tile" onClick={() => void challenge()}>
            Get challenge link
          </button>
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
