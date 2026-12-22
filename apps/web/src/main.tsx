import '@fontsource-variable/baloo-2/wght.css'
import '@fontsource/mukta/latin-400.css'
import '@fontsource/mukta/latin-700.css'
import './styles.css'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Home } from './Home.tsx'
import { Play } from './Play.tsx'
import { Replay } from './Replay.tsx'

const pages: Record<string, ReactNode> = { '/': <Home />, '/play': <Play />, '/replay': <Replay /> }
const path = location.pathname.replace(/(.)\/$/, '$1')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <header>
      <a className="logo" href="/">
        Arena
      </a>
      <nav aria-label="Main">
        {[['/play', 'Play'], ['/replay', 'Replays']].map(([href, label]) => (
          <a key={href} href={href} aria-current={path === href ? 'page' : undefined}>
            {label}
          </a>
        ))}
      </nav>
    </header>
    {pages[path] ?? (
      <main className="replay">
        <h1>Nothing here</h1>
        <p>
          That page does not exist. <a href="/play">Write a snake</a> instead.
        </p>
      </main>
    )}
  </StrictMode>,
)
