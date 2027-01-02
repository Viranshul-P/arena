import type { MatchSummary, Profile, Strike } from '@arena/api/types'
import { useEffect, useState } from 'react'
import { api, messageOf, useApi, useMe } from './api.ts'
import { fetchMatch, type Match } from './arena.ts'
import { Tag } from './Ladder.tsx'
import { Player } from './Player.tsx'
import { makeRankCard, shareRankCard } from './rankCard.ts'
import { RatingGraph } from './RatingGraph.tsx'
import { shareLink } from './share.ts'

const PLACE = ['', '1st', '2nd', '3rd', '4th']

/** Loads one match and forgets it if the page moves on first. */
function useMatch(id: number | string | null) {
  const [state, setState] = useState<{ match: Match | null; error: string | null }>({ match: null, error: null })
  useEffect(() => {
    if (id === null) return
    let live = true
    fetchMatch(id).then(
      (match) => live && setState({ match, error: null }),
      (e) => live && setState({ match: null, error: messageOf(e) }),
    )
    return () => {
      live = false
    }
  }, [id])
  return state
}

export function ProfilePage({ login }: { login: string }) {
  const { me } = useMe()
  const { data, error } = useApi<Profile>(`/players/${encodeURIComponent(login)}`)
  const best = useMatch(data?.bestWin?.id ?? null)
  const [note, setNote] = useState<string | null>(null)

  if (!data) {
    return (
      <main className="narrow">
        <h1>{error ? 'No such player' : login}</h1>
        {error && <p>{error}.</p>}
      </main>
    )
  }
  const { standing } = data
  const mine = me?.user?.login === data.login
  return (
    <main className="profile">
      <div>
        <h1>
          {data.name} <Tag kind={data.kind} />
        </h1>
        {standing ? (
          <p className="headline">
            <b>#{standing.rank}</b> with {standing.points} points. {standing.wins} wins in {standing.played} matches.
          </p>
        ) : (
          <p>
            {data.versions > 0
              ? 'This snake is submitted and plays in the next ranked round.'
              : mine
                ? 'You have not submitted a snake yet.'
                : 'No ranked snake yet.'}
          </p>
        )}
        <div className="bar">
          {standing && (
            <button
              className="tile primary"
              onClick={() => void makeRankCard(data, best.match).then(shareRankCard).then(setNote, (e) => setNote(messageOf(e)))}
            >
              Get rank card
            </button>
          )}
          {mine && (
            <a className="tile" href="/play">
              Improve your snake
            </a>
          )}
          {mine && (
            <button className="plain" onClick={() => void api('/auth/logout', {}).then(() => location.assign('/'))}>
              Sign out
            </button>
          )}
          <span role="status">{note}</span>
        </div>
        {mine && <Strikes />}
        {data.history.length > 0 && <RatingGraph history={data.history} />}
        {data.matches.length > 0 && (
          <section>
            <h2>Latest matches</h2>
            <ul className="matches">
              {data.matches.map((m) => (
                <Line key={m.id} match={m} login={data.login} />
              ))}
            </ul>
          </section>
        )}
        {mine && <DeleteAccount name={data.name} />}
      </div>
      {data.bestWin && (
        <aside>
          <h2>Best win</h2>
          {best.error && <p>{best.error}.</p>}
          {best.match && <Player {...best.match} />}
          <button
            className="tile"
            onClick={() => void shareLink(`${location.origin}/match/${data.bestWin!.id}`, `${data.name}'s best win`).then(setNote)}
          >
            Share replay
          </button>
        </aside>
      )}
    </main>
  )
}

/** Only shown on your own profile. Requires typing your name before deleting. */
function DeleteAccount({ name }: { name: string }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="delete-account">
      <h2>Delete account</h2>
      <p>
        Removes your sign-in, bot code, league places and GitHub ID. Past matches stay for the other players, shown as
        Deleted player. Leagues you own go to the earliest remaining member, or are deleted if you are alone. If a round
        is already open, your bot code is removed when it finishes.
      </p>
      {!open ? (
        <button className="plain" onClick={() => setOpen(true)}>
          Delete account
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (typed !== name || busy) return
            setBusy(true)
            setError(null)
            api('/me/delete', { name: typed }).then(
              () => location.assign('/'),
              (err) => {
                setError(messageOf(err))
                setBusy(false)
              },
            )
          }}
        >
          <label>
            Type <b>{name}</b> to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" required />
          </label>
          <div className="bar">
            <button className="tile primary" type="submit" disabled={typed !== name || busy}>
              {busy ? 'Deleting…' : 'Delete my account'}
            </button>
            <button
              className="plain"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false)
                setTyped('')
                setError(null)
              }}
            >
              Cancel
            </button>
          </div>
          {error && (
            <p className="problem" role="alert">
              {error}.
            </p>
          )}
        </form>
      )}
    </section>
  )
}

/** Only shown on your own profile. The server only ever sends your own. */
function Strikes() {
  const { data, error } = useApi<Strike[]>('/me/strikes')
  if (error) return <p role="alert">{error}.</p>
  if (!data?.length) return null
  return (
    <section>
      <h2>Why your snake got strikes</h2>
      <p>Only you can see this. These are from ranked matches, newest first.</p>
      <ul className="strikes">
        {data.map((s) => (
          <li key={`${s.match}-${s.turn}`}>
            <a href={`/match/${s.match}`}>Turn {s.turn}</a>
            {s.disqualified && <b> (knocked out)</b>}
            <code>{s.reason}</code>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Line({ match, login }: { match: MatchSummary; login: string }) {
  const own = match.players.find((p) => p.login === login)!
  const rivals = match.players.filter((p) => p.login !== login).map((p) => p.name)
  return (
    <li>
      <b>{own.place === null ? 'Void' : PLACE[own.place]}</b>
      <span>against {rivals.join(', ')}</span>
      {match.void_reason === null && <a href={`/match/${match.id}`}>Watch</a>}
    </li>
  )
}

export function MatchPage({ id }: { id: string }) {
  const { match, error } = useMatch(id)
  const [note, setNote] = useState<string | null>(null)
  return (
    <main className="narrow">
      <h1>Ranked match</h1>
      {error && <p role="alert">{error}.</p>}
      {match && (
        <>
          <Player {...match} />
          <div className="bar">
            <button className="tile primary" onClick={() => void shareLink(location.href, match.names.join(' vs ')).then(setNote)}>
              Share this match
            </button>
            <a className="tile" href="/play">
              Write your own snake
            </a>
            <span role="status">{note}</span>
          </div>
        </>
      )}
    </main>
  )
}
