/** Opens the phone's share sheet, or copies on a computer. Returns what happened, to show the player. */
export async function shareLink(url: string, text: string): Promise<string> {
  if (matchMedia('(pointer: coarse)').matches && 'share' in navigator) {
    try {
      await navigator.share({ url, text })
      return 'Link shared.'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'Nothing was shared.'
    }
  }
  try {
    await navigator.clipboard.writeText(url)
    return 'Link copied.'
  } catch {
    // Some browsers block copying. Then the player can still copy it by hand.
    prompt('Copy this link', url)
    return 'Link ready.'
  }
}
