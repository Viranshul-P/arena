import type { Me } from '@arena/api/types'
import { createContext, useContext, useEffect, useState } from 'react'

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Calls the API. A body makes it a POST. Throws an Error whose message can be shown to the player. */
export async function api<T>(path: string, body?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  } catch {
    throw new Error('Could not reach the server. Practice still works without it')
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null
  if (response.ok && data !== null) return data
  throw new Error(data?.error ?? 'The server did not answer. Practice still works without it')
}

/** Loads something when the page opens, and again whenever the path changes. */
export function useApi<T>(path: string) {
  const [state, setState] = useState<{ path: string; data: T | null; error: string | null }>({ path, data: null, error: null })
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let live = true
    api<T>(path).then(
      (data) => live && setState({ path, data, error: null }),
      (e) => live && setState({ path, data: null, error: messageOf(e) }),
    )
    return () => {
      live = false
    }
  }, [path, version])
  const current = state.path === path ? state : { data: null, error: null }
  return { data: current.data, error: current.error, reload: () => setVersion((v) => v + 1) }
}

interface MeContext {
  /** Null until the server answers, and also when there is no server. */
  me: Me | null
  /** Why there is no answer, if there is none. */
  offline: string | null
  refresh: () => Promise<Me>
}
export const MeContext = createContext<MeContext>({ me: null, offline: null, refresh: () => api<Me>('/me') })
export const useMe = () => useContext(MeContext)
