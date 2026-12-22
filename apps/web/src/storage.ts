/** Practice works without an account, so drafts live in this browser. Storage can be blocked or hold old data. */
export function read<T extends string | string[]>(key: string, fallback: T): T {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(`arena.${key}`) ?? 'null')
    const sameKind = typeof value === typeof fallback && Array.isArray(value) === Array.isArray(fallback)
    return value !== null && sameKind ? (value as T) : fallback
  } catch {
    return fallback
  }
}

export function write(key: string, value: string | string[]): void {
  try {
    localStorage.setItem(`arena.${key}`, JSON.stringify(value))
  } catch {
    // Private browsing: the code still runs, it just is not remembered.
  }
}
