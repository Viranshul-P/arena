import '@fontsource-variable/baloo-2/wght.css'
import '@fontsource/mukta/latin-400.css'
import '@fontsource/mukta/latin-700.css'
import './styles.css'
import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Header, MeProvider, SignIn } from './Header.tsx'
import { Home } from './Home.tsx'
import { LadderPage, LeaguePage, LeaguesPage } from './Ladder.tsx'
import { Play } from './Play.tsx'
import { MatchPage, ProfilePage } from './Profile.tsx'
import { Replay } from './Replay.tsx'

const path = location.pathname.replace(/(.)\/$/, '$1')

function page(): ReactNode {
  const [, section, id] = path.split('/')
  if (id && path.split('/').length === 3) {
    if (section === 'u') return <ProfilePage login={decodeURIComponent(id)} />
    if (section === 'match') return <MatchPage id={id} />
    if (section === 'league') return <LeaguePage code={id} />
  }
  switch (path) {
    case '/':
      return <Home />
    case '/play':
      return <Play />
    case '/leaderboard':
      return <LadderPage />
    case '/leagues':
      return <LeaguesPage />
    case '/replay':
      return <Replay />
    case '/signin':
      return <SignIn />
  }
  return (
    <main className="narrow">
      <h1>Nothing here</h1>
      <p>
        That page does not exist. <a href="/play">Write a snake</a> instead.
      </p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MeProvider>
      <Header path={path} />
      {page()}
    </MeProvider>
  </StrictMode>,
)
