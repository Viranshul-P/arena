import { useState } from 'react'
import { parseReplay } from '@arena/engine'
import { snakeRoyale } from '@arena/snake-royale'
import { openReplay, type Match } from './arena.ts'
import { Player } from './Player.tsx'

export function Replay() {
  const [match, setMatch] = useState<Match | null>(null)
  const [opened, setOpened] = useState(0)
  const [error, setError] = useState<string | null>(null)

  async function open(file: File | undefined) {
    if (!file) return
    try {
      setMatch(openReplay(parseReplay(await file.text(), snakeRoyale)))
      setOpened((n) => n + 1)
      setError(null)
    } catch (e) {
      setMatch(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <main className="narrow">
      <h1>Watch a replay</h1>
      <p>
        Open a file you saved from a practice match. Arena plays the whole match again from its moves and checks every
        turn, so an edited file will not open.
      </p>
      <label className="tile file">
        Open replay file
        <input
          type="file"
          accept="application/json,.json"
          onChange={(e) => {
            void open(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </label>
      {error && (
        <p className="problem" role="alert">
          {error}.
        </p>
      )}
      {match && <Player key={opened} states={match.states} names={match.names} />}
    </main>
  )
}
