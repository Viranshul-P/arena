import type { BotReply } from '@arena/engine'
import variant from '@jitl/quickjs-wasmfile-release-sync'
import {
  DefaultIntrinsics,
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core'
import { harness } from './harness.ts'

export const LIMITS = {
  /** Size of a bot's source, in bytes. */
  codeBytes: 100 * 1024,
  /** The whole WebAssembly memory of one bot. QuickJS itself needs 16 MB of address space to start. */
  memoryBytes: 32 * 1024 * 1024,
  /**
   * QuickJS checks this before the host's own stack fills up. A bigger limit lets deeply nested code
   * overflow the host first, and that depth is different on every machine.
   */
  stackBytes: 96 * 1024,
  /** QuickJS asks "should I stop?" about once every 10,000 loop steps or calls. One ask is one tick. */
  turnTicks: 150,
  setupTicks: 300,
  replyChars: 10_000,
}

/** The sandbox itself broke (not the bot's JavaScript), so the match cannot be trusted and is void. */
export class SandboxCrash extends Error {}

export interface SandboxedBot {
  act(observation: string): BotReply
  readonly lastTurnTicks: number
  dispose(): void
}

const PAGE = 64 * 1024

/**
 * Starts a new QuickJS with its own capped memory. Use one per bot per match, so nothing is shared or left over.
 * The cap is on the WebAssembly memory because runtime.setMemoryLimit() cannot see allocation sizes in this
 * build: an 8 MB "limit" let one bot take 2 GB.
 */
export function loadQuickJS(): Promise<QuickJSWASMModule> {
  const wasmMemory = new WebAssembly.Memory({ initial: (16 * 1024 * 1024) / PAGE, maximum: LIMITS.memoryBytes / PAGE })
  return newQuickJSWASMModuleFromVariant(newVariant(variant, { wasmMemory }))
}

export function createBot(quickjs: QuickJSWASMModule, code: string, seed: number): SandboxedBot {
  if (new TextEncoder().encode(code).length > LIMITS.codeBytes) return brokenBot('The code is larger than 100 KB')

  const runtime = quickjs.newRuntime()
  runtime.setMaxStackSize(LIMITS.stackBytes)
  let ticksLeft = LIMITS.setupTicks
  runtime.setInterruptHandler(() => --ticksLeft < 0)
  // The built-in Date reads the machine's clock and timezone, so it is left out. The harness adds a fixed one.
  const vm = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false } })

  let lastTurnTicks = 0
  let crashed = false
  /** Runs one entry into the VM under a tick budget. */
  function enter<T>(ticks: number, run: () => T): T {
    ticksLeft = ticks
    try {
      return run()
    } catch (error) {
      crashed = true
      throw new SandboxCrash(`The bot crashed its sandbox (${error instanceof Error ? error.message : error})`)
    }
  }
  function explain(error: QuickJSHandle): string {
    if (ticksLeft < 0) return 'Took too long. Is there a loop that never ends?'
    ticksLeft = LIMITS.turnTicks
    const result = vm.callFunction(describe, vm.undefined, error)
    if (result.error) {
      result.error.dispose()
      return 'Crashed, probably out of memory'
    }
    return result.value.consume(readString) ?? 'Crashed'
  }
  /** Reads a string without trusting its size or type. */
  function readString(handle: QuickJSHandle): string | null {
    if (vm.typeof(handle) !== 'string') return null
    const length = vm.getProp(handle, 'length').consume((h) => vm.getNumber(h))
    return length > LIMITS.replyChars ? null : vm.getString(handle)
  }

  const kit = vm.unwrapResult(vm.evalCode(`(${harness})(${seed >>> 0})`, 'harness.js', { type: 'global' }))
  const [use, turn, describe] = ['use', 'turn', 'describe'].map((name) => vm.getProp(kit, name)) as [
    QuickJSHandle,
    QuickJSHandle,
    QuickJSHandle,
  ]
  kit.dispose()

  const setupError = enter(LIMITS.setupTicks, () => {
    for (const source of [code, 'typeof act === "function" ? act : null']) {
      const result = vm.evalCode(source, 'bot.js', { type: 'global' })
      if (result.error) return result.error.consume(explain)
      if (source === code) {
        result.value.dispose()
        continue
      }
      const isFunction = vm.typeof(result.value) === 'function'
      const used = result.value.consume((act) => vm.callFunction(use, vm.undefined, act))
      ;(used.error ?? used.value).dispose()
      if (!isFunction) return 'There is no act() function. Your bot needs: function act(observation) { ... }'
    }
    return null
  })

  return {
    get lastTurnTicks() { return lastTurnTicks },
    act(observation) {
      if (setupError !== null) return { error: setupError }
      return enter(LIMITS.turnTicks, (): BotReply => {
        const result = vm.newString(observation).consume((input) => vm.callFunction(turn, vm.undefined, input))
        // Read the counter before explain resets the VM budget.
        lastTurnTicks = LIMITS.turnTicks - Math.max(0, ticksLeft)
        if (result.error) return { error: result.error.consume(explain) }
        const reply = result.value.consume(readString)
        if (reply === null) return { error: 'act() returned something far too large' }
        return JSON.parse(reply) as BotReply
      })
    },
    dispose() {
      // A crashed module cannot be cleaned up. Its worker is thrown away instead.
      if (crashed) return
      for (const handle of [use, turn, describe]) handle.dispose()
      vm.dispose()
      runtime.dispose()
    },
  }
}

function brokenBot(error: string): SandboxedBot {
  return { lastTurnTicks: 0, act: () => ({ error }), dispose() {} }
}
