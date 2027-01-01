import type { State } from '@arena/snake-royale'

export type SoundCue = 'eat' | 'ko' | 'shrink'

const STORAGE_KEY = 'arena.sound'

/** Reads the saved sound preference, defaulting to off. */
export function readSoundPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'on'
  } catch {
    return false
  }
}

/** Saves the sound preference without failing in private browsing. */
export function writeSoundPreference(enabled: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? 'on' : 'off')
  } catch {
    // Private browsing or blocked storage: sound still toggles for this session.
  }
}

/** Compares two neighboring match states to find audible cues. */
export function soundEvents(prev: State, next: State): SoundCue[] {
  const cues: SoundCue[] = []
  let ate = false
  let ko = false
  for (let i = 0; i < next.snakes.length; i++) {
    const before = prev.snakes[i]
    const after = next.snakes[i]
    if (!before || !after) continue
    if (after.length > before.length) ate = true
    if (after.kills > before.kills || (!before.death && after.death !== null)) ko = true
  }
  const shrank =
    next.safe.minX !== prev.safe.minX ||
    next.safe.minY !== prev.safe.minY ||
    next.safe.maxX !== prev.safe.maxX ||
    next.safe.maxY !== prev.safe.maxY
  if (ate) cues.push('eat')
  if (ko) cues.push('ko')
  if (shrank) cues.push('shrink')
  return cues
}

type AudioContextCtor = typeof AudioContext

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null
  return window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext ?? null
}

/**
 * Lazy Web Audio synthesizer with per-cue cooldown so playback at 4x speed
 * stays clean and never turns into clipping noise.
 */
export function createSound() {
  let ctx: AudioContext | null = null
  const lastPlayed: Partial<Record<SoundCue, number>> = {}

  function ensureContext(): AudioContext | null {
    if (ctx) {
      if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
      return ctx
    }
    const Ctor = getAudioContextCtor()
    if (!Ctor) return null
    try {
      ctx = new Ctor()
      return ctx
    } catch {
      return null
    }
  }

  function playTone(
    audio: AudioContext,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    duration: number,
    gainPeak: number,
  ) {
    const now = audio.currentTime
    const osc = audio.createOscillator()
    const gain = audio.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(startFreq, now)
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + duration)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(gain)
    gain.connect(audio.destination)
    osc.start(now)
    osc.stop(now + duration + 0.01)
  }

  function play(cues: SoundCue[], speed: number) {
    if (!cues.length) return
    const audio = ensureContext()
    if (!audio) return
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    // Slightly widen cooldown at high playback speed to prevent overlapping noise.
    const minGap = speed >= 4 ? 140 : speed >= 2 ? 100 : 75
    const volumeScale = speed >= 4 ? 0.65 : 1

    for (const cue of cues) {
      const prev = lastPlayed[cue] ?? -Infinity
      if (nowMs - prev < minGap) continue
      lastPlayed[cue] = nowMs
      if (cue === 'eat') {
        playTone(audio, 'triangle', 520, 780, 0.08, 0.08 * volumeScale)
      } else if (cue === 'ko') {
        playTone(audio, 'sawtooth', 260, 72, 0.18, 0.09 * volumeScale)
      } else if (cue === 'shrink') {
        playTone(audio, 'sine', 120, 82, 0.14, 0.06 * volumeScale)
      }
    }
  }

  function close() {
    if (ctx) {
      void ctx.close().catch(() => {})
      ctx = null
    }
  }

  return { unlock: ensureContext, play, close }
}
