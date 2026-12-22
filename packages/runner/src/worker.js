// Node starts this file in a worker thread. tsx is registered here so the rest can be TypeScript.
import { register } from 'tsx/esm/api'

register()
await import('./worker.ts')
