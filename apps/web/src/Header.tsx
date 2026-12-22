import type { Me } from '@arena/api/types'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { api, MeContext, messageOf, useMe } from './api.ts'

export function MeProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [offline, setOffline] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    const next = await api<Me>('/me')
    setMe(next)
    return next
  }, [])
  useEffect(() => {
    api<Me>('/me').then(setMe, (e) => setOffline(messageOf(e)))
  }, [])
  return <MeContext value={{ me, offline, refresh }}>{children}</MeContext>
}

const LINKS = [
  ['/play', 'Play'],
  ['/leaderboard', 'Ladder'],
  ['/leagues', 'Leagues'],
  ['/replay', 'Replays'],
] as const

export function Header({ path }: { path: string }) {
  const { me } = useMe()
  const mine = me?.user ? `/u/${me.user.login}` : null
  return (
    <header>
      <a className="logo" href="/">
        Arena
      </a>
      <nav aria-label="Main">
        {LINKS.map(([href, label]) => (
          <a key={href} href={href} aria-current={path === href ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
      {me && (
        <a className="account" href={mine ?? '/signin'} aria-current={mine && path === mine ? 'page' : undefined}>
          {me.user?.name ?? 'Sign in'}
        </a>
      )}
    </header>
  )
}

export function SignIn() {
  const { me, offline } = useMe()
  const [login, setLogin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const wanted = new URLSearchParams(location.search).get('next') ?? '/play'
  const next = /^\/(?![/\\])/.test(wanted) ? wanted : '/play'

  return (
    <main className="narrow">
      <h1>Sign in</h1>
      <p>You only need this for ranked matches and leagues. Arena reads your public GitHub name and nothing else.</p>
      {me?.github && (
        <a className="tile primary big" href={`/api/auth/github?next=${encodeURIComponent(next)}`}>
          Continue with GitHub
        </a>
      )}
      {me?.dev && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            api('/auth/dev', { login }).then(
              () => location.assign(next),
              (reason) => setError(messageOf(reason)),
            )
          }}
        >
          <label>
            Local sign-in, for development only. Pick any name.
            <input value={login} onChange={(e) => setLogin(e.target.value)} required maxLength={39} autoComplete="off" />
          </label>
          <button className="tile">Sign in</button>
        </form>
      )}
      {me && !me.github && !me.dev && <p>Sign-in is not set up on this server yet.</p>}
      {(error ?? offline) && (
        <p className="problem" role="alert">
          {error ?? offline}.
        </p>
      )}
    </main>
  )
}
