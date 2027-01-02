import { useCallback, useEffect, useState } from 'react'
import { houseBots, snakeRoyale } from '@arena/snake-royale'
import starter from '@arena/snake-royale/bots/starter.js?raw'
import { houseBot, randomSeed, runMatch, type Match } from './arena.ts'
import { Player, Swatch } from './Player.tsx'

const LINEUP = houseBots.slice(0, snakeRoyale.players - 1).map((b) => houseBot(b.id)).concat({ name: 'Starter', code: starter })
const NAMES = LINEUP.map((b) => b.name)

const SMALLEST_BOT = `function act(observation) {
  return 'up'
}`

export function Home() {
  const [seed, setSeed] = useState(randomSeed)
  const [match, setMatch] = useState<Match | null>(null)
  const [broken, setBroken] = useState(false)
  // The starting board shows at once, while the sandbox is still loading.
  const [waiting] = useState(() => [snakeRoyale.init(seed, snakeRoyale.setup!(seed))])

  useEffect(() => {
    let live = true
    runMatch(seed, LINEUP).then(
      (next) => live && setMatch(next),
      () => live && setBroken(true),
    )
    return () => {
      live = false
    }
  }, [seed])
  const again = useCallback(() => setSeed(randomSeed()), [])

  return (
    <main className="home">
      <section className="hero">
        <div className="pitch">
          <h1>
            <span>Write a snake.</span> <span>Watch it fight.</span>
          </h1>
          <p>
            Four snakes, one board, and the floor keeps falling away. Yours is a few lines of JavaScript that you write
            right here. No login, nothing to install.
          </p>
          <a className="tile primary big" href="/play">
            Write your snake
          </a>
        </div>
        <div className="stage">
          <Player key={match?.replay.seed ?? 'waiting'} states={match?.states ?? waiting} names={match?.names ?? NAMES} bare onEnd={again} />
          <p className="small">
            {broken
              ? 'This browser could not start the match. It needs WebAssembly and web workers.'
              : 'A live match between the house bots, played in your browser.'}
          </p>
        </div>
      </section>

      <section className="smallest">
        <pre>
          <code>{SMALLEST_BOT}</code>
        </pre>
        <div>
          <h2>That is a complete bot</h2>
          <p>
            Every turn your <code>act</code> function gets the board and returns a direction. This one marches straight
            off the edge, so there is room to improve.
          </p>
        </div>
      </section>

      <section className="roster">
        <h2>Who you will fight</h2>
        <ul>
          {houseBots.map((bot, i) => (
            <li key={bot.id}>
              <Swatch seat={i % snakeRoyale.players} />
              <h3>{bot.name}</h3>
              <p>{bot.about}</p>
              <a href={`/play?vs=${bot.id}`}>Fight {bot.name}</a>
            </li>
          ))}
        </ul>
      </section>

      <section className="rules">
        <h2>How to stay alive</h2>
        <ul>
          <li>Eat to grow. In a head-on crash the longer snake lives, and equal snakes both die.</li>
          <li>Stay off walls and bodies, including your own.</li>
          <li>Red tiles are about to fall. Do not be on them.</li>
          <li>Dead snakes turn into food. The last one moving wins.</li>
        </ul>
        <p>
          When your snake is good enough, sign in and submit it. It plays ranked matches overnight, and you can see how it did
          on the <a href="/leaderboard">ladder</a>.
        </p>
      </section>
    </main>
  )
}
