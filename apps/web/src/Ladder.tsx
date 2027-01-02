import type { Climber, CollegeRow, Kind, LatestRound, Leaderboard, League, Row } from '@arena/api/types'
import { useState, type CSSProperties } from 'react'
import { api, messageOf, useApi, useMe } from './api.ts'
import { shareLink } from './share.ts'

const DAY = 86_400_000
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })

export function Tag({ kind }: { kind: Kind }) {
  if (kind === 'player') return null
  return <small className="tag">{kind === 'house' ? 'house bot' : 'sample data'}</small>
}

/** The table as snakes: the more points, the longer the snake. */
function Snakes({ rows, scale = rows }: { rows: Row[]; scale?: Row[] }) {
  const { me } = useMe()
  const all = scale.map((r) => r.points)
  const low = Math.min(0, ...all)
  const span = Math.max(1, Math.max(...all) - low)
  return (
    <ol className="ladder">
      {rows.map((row) => (
        <li key={row.login} className={row.login === me?.user?.login ? 'me' : row.kind}>
          <b className="rank">{row.played ? row.rank : '–'}</b>
          <span className="who">
            <a href={`/u/${row.login}`}>{row.name}</a> <Tag kind={row.kind} />
            <small>{row.played ? `${row.wins} wins in ${row.played}` : 'waiting for a first round'}</small>
          </span>
          <i style={{ '--length': `${(100 * (row.points - low)) / span}%` } as CSSProperties} aria-hidden="true" />
          <span className="points">{row.points}</span>
        </li>
      ))}
    </ol>
  )
}

/** Your own corner of the ladder, when you are too far down to be in the table above. */
function AroundMe({ path, top }: { path: string; top: Row[] }) {
  const { data, error } = useApi<Row[]>(path)
  if (error) return <p role="alert">{error}.</p>
  if (!data?.length) return null
  return (
    <section aria-label="Around you">
      <p className="gap" aria-hidden="true">⋯</p>
      <h2>Around you</h2>
      <Snakes rows={data} scale={[...top, ...data]} />
    </section>
  )
}

function Climbers() {
  // On Mondays the finished week is the news. After that it is the week in progress.
  const [week, setWeek] = useState(() => (new Date().getUTCDay() === 1 ? 'last' : 'this'))
  const { data, error } = useApi<Climber[]>(`/climbers?week=${week}`)
  return (
    <section className="climbers">
      <h2>{week === 'last' ? "Last week's climbers" : "This week's climbers"}</h2>
      {error && <p>{error}.</p>}
      {data?.length === 0 && <p>Nobody has moved up yet. A bot shows here once it was ranked before Monday and gained points since.</p>}
      <ol>
        {data?.map((c) => (
          <li key={c.login}>
            <a href={`/u/${c.login}`}>{c.name}</a> <Tag kind={c.kind} />
            <b>+{c.climb}</b>
          </li>
        ))}
      </ol>
      <button className="plain" onClick={() => setWeek(week === 'last' ? 'this' : 'last')}>
        {week === 'last' ? 'Show this week' : 'Show last week'}
      </button>
    </section>
  )
}

function LastRound() {
  const { data, error } = useApi<LatestRound>('/rounds/latest')
  const round = data?.round
  if (!round) return error ? <p role="alert">{error}.</p> : null
  return (
    <section>
      <h2>Last round</h2>
      <p>{new Date(round.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.</p>
      <p>{round.bots} bots played {round.matches} matches.</p>
      {round.upset && (
        <p>Biggest upset: <a href={`/match/${round.upset.id}`}>{round.upset.name} won</a>,
          {' '}starting {round.upset.gap} points behind the strongest rival.</p>
      )}
      {round.longest && (
        <p>Longest match: <a href={`/match/${round.longest.id}`}>{round.longest.turns} turns</a>.</p>
      )}
    </section>
  )
}

function CollegeLeagues() {
  const { me } = useMe()
  const { data, error, reload } = useApi<CollegeRow[]>('/colleges')
  const { data: allColleges } = useApi<{ code: string; name: string }[]>('/colleges/list')
  const [collegeCode, setCollegeCode] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const sendCode = async (e: React.FormEvent) => {
    e.preventDefault()
    const target = collegeCode.trim().toLowerCase()
    if (!target || !email.trim()) return
    setBusy(true)
    setNote(null)
    try {
      await api(`/colleges/${encodeURIComponent(target)}/verify/start`, { email: email.trim() })
      setStep('code')
      setNote('Verification code sent. Enter the 6-digit code from your college email.')
    } catch (err) {
      setNote(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  const confirmCode = async (e: React.FormEvent) => {
    e.preventDefault()
    const target = collegeCode.trim().toLowerCase()
    if (!target || !code.trim()) return
    setBusy(true)
    setNote(null)
    try {
      await api(`/colleges/${encodeURIComponent(target)}/verify/confirm`, { code: code.trim() })
      setCode('')
      setEmail('')
      setStep('email')
      setNote(`Verified and joined ${target}.`)
      reload()
    } catch (err) {
      setNote(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section>
      <h2>College leagues</h2>
      <p>
        Each college&apos;s score is the average points of its top 5 active players, so larger schools cannot win purely by
        headcount. A college needs at least 3 active players to appear on the ranked table.
      </p>
      {error && <p role="alert">{error}.</p>}
      {data && data.length === 0 && <p>No colleges have reached 3 active players yet.</p>}
      {data && data.length > 0 && (
        <ol className="ladder">
          {data.map((college) => (
            <li key={college.code} className={college.member ? 'me' : undefined}>
              <b className="rank">{college.rank}</b>
              <span className="who">
                <a href={`/league/${college.code}`}>{college.name}</a>
                <small>{college.activePlayers} active of {college.totalPlayers} players</small>
              </span>
              <span className="points">{college.score}</span>
              {college.member && (
                <button
                  className="plain"
                  onClick={() =>
                    confirm(`Leave ${college.name}?`) &&
                    void api(`/colleges/${college.code}/leave`, {}).then(reload, (e) => setNote(messageOf(e)))
                  }
                >
                  Leave
                </button>
              )}
            </li>
          ))}
        </ol>
      )}
      {me?.user && (
        <form onSubmit={step === 'email' ? sendCode : confirmCode}>
          <h3>Join a college league</h3>
          <label>
            College{' '}
            <select
              value={collegeCode}
              onChange={(e) => {
                setCollegeCode(e.target.value)
                setStep('email')
              }}
              required
            >
              <option value="">Select a college</option>
              {allColleges?.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </label>{' '}
          {step === 'email' ? (
            <>
              <label>
                College email{' '}
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@college.edu"
                  required
                />
              </label>{' '}
              <button type="submit" disabled={busy}>Send code</button>
            </>
          ) : (
            <>
              <label>
                6-digit code{' '}
                <input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="123456"
                  required
                />
              </label>{' '}
              <button type="submit" disabled={busy}>Verify &amp; join</button>{' '}
              <button type="button" className="plain" onClick={() => setStep('email')}>Change email</button>
            </>
          )}
        </form>
      )}
      {note && <p role="status">{note}</p>}
    </section>
  )
}

export function LadderPage() {
  const { me } = useMe()
  // The season to show is in the address, so an old table can be shared.
  const [wanted] = useState(() => new URLSearchParams(location.search).get('season'))
  const { data, error } = useApi<Leaderboard>(wanted === null ? '/leaderboard' : `/leaderboard?season=${encodeURIComponent(wanted)}`)
  const season = data?.season
  const current = season && season.id === data.seasons[0]
  // Taken once: a page left open does not need to count down.
  const [now] = useState(() => Date.now())
  return (
    <main className="tables">
      <div>
        <h1>{season ? `Season ${season.id}` : 'The ladder'}</h1>
        {error && <p role="alert">{error}.</p>}
        {error && wanted !== null && (
          <p>
            <a href="/leaderboard">Show the current season</a>
          </p>
        )}
        {data && data.seasons.length > 1 && (
          <nav className="seasons" aria-label="Seasons">
            {data.seasons.map((id) => (
              <a key={id} href={`/leaderboard?season=${id}`} aria-current={id === season?.id ? 'page' : undefined}>
                Season {id}
              </a>
            ))}
          </nav>
        )}
        {data && !season && (
          <p>
            No ranked round has been played yet. <a href="/play">Write a snake</a> and be in the first one.
          </p>
        )}
        {season && (
          <p>
            {season.ends_at > now
              ? `Ends ${day(season.ends_at)}, in ${Math.ceil((season.ends_at - now) / DAY)} days. `
              : `Ended ${day(season.ends_at)}. `}
            {data.updatedAt && `Last round: ${new Date(data.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.`}
          </p>
        )}
        {data?.rows.some((r) => r.kind === 'sample') && (
          <p className="notice">Rows marked "sample data" are made-up bots from the local setup, not real players.</p>
        )}
        {data && data.rows.length > 0 && <Snakes rows={data.rows} />}
        {me?.user && data && data.rows.length > 0 && (
          <AroundMe path={wanted === null ? '/leaderboard/me' : `/leaderboard/me?season=${encodeURIComponent(wanted)}`} top={data.rows} />
        )}
        <CollegeLeagues />
      </div>
      <aside>
        {current && <LastRound />}
        {current && <Climbers />}
        <section>
          <h2>How points work</h2>
          <p>
            Points are what your snake has proved, not just what it won. A new snake starts at 0 and one lucky win moves it
            very little. Points rise as it keeps doing well, and matter more against strong rivals.
          </p>
        </section>
      </aside>
    </main>
  )
}

export function LeaguesPage() {
  const { me, offline } = useMe()
  if (!me) {
    return (
      <main className="narrow">
        <h1>Leagues</h1>
        {offline && <p role="alert">{offline}.</p>}
      </main>
    )
  }
  return me.user ? (
    <MyLeagues />
  ) : (
    <main className="narrow">
      <h1>Leagues</h1>
      <p>A league is a small table for your friends, hostel or class. Sign in to start one, or open an invite link.</p>
      <a className="tile primary" href="/signin?next=/leagues">
        Sign in
      </a>
    </main>
  )
}

function MyLeagues() {
  const { data, error } = useApi<Pick<League, 'code' | 'name'>[]>('/leagues')
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <main className="narrow">
      <h1>Leagues</h1>
      <p>A league is a small table for your friends, hostel or class. It uses the same ranked matches.</p>
      {data && data.length > 0 && (
        <ul className="links">
          {data.map((l) => (
            <li key={l.code}>
              <a href={`/league/${l.code}`}>{l.name}</a>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          api<{ code: string }>('/leagues', { name }).then(
            ({ code }) => location.assign(`/league/${code}`),
            (reason) => setProblem(messageOf(reason)),
          )
        }}
      >
        <label>
          Name of a new league
          <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={40} />
        </label>
        <button className="tile primary">Start league</button>
      </form>
      {(problem ?? error) && (
        <p className="problem" role="alert">
          {problem ?? error}.
        </p>
      )}
    </main>
  )
}

export function LeaguePage({ code }: { code: string }) {
  const { me } = useMe()
  const { data, error, reload } = useApi<League>(`/leagues/${encodeURIComponent(code)}`)
  const [note, setNote] = useState<string | null>(null)
  const change = (action: 'join' | 'leave') =>
    api(`/leagues/${code}/${action}`, {}).then(reload, (e) => setNote(messageOf(e)))

  return (
    <main className="narrow wide">
      <h1>{data?.name ?? (error ? 'League not found' : 'League')}</h1>
      {error && <p>{error}.</p>}
      {data && (
        <>
          <p>
            Started by {data.owner}. {data.rows.length} {data.rows.length === 1 ? 'player' : 'players'}.
          </p>
          <div className="bar">
            {!data.member &&
              (me?.user ? (
                <button className="tile primary" onClick={() => void change('join')}>
                  Join league
                </button>
              ) : (
                <a className="tile primary" href={`/signin?next=/league/${code}`}>
                  Sign in to join
                </a>
              ))}
            {data.member && (
              <button className="tile primary" onClick={() => void shareLink(location.href, `Join ${data.name} on Arena`).then(setNote)}>
                Invite friends
              </button>
            )}
            {data.member && (
              <button className="plain" onClick={() => confirm(`Leave ${data.name}?`) && void change('leave')}>
                Leave
              </button>
            )}
            <span role="status">{note}</span>
          </div>
          {data.rows.length > 0 && <Snakes rows={data.rows} />}
        </>
      )}
    </main>
  )
}
