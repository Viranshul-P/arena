export function matchCount(played: number, voids: number): string {
  const count = played === 1 ? '1 match' : `${played} matches`
  return voids ? `${count} (${voids} void)` : count
}
