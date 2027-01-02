/**
 * Finds bots whose code is suspiciously alike. It only reads the code as text and never runs it, and it only
 * reports: a person decides. The method is winnowing, from "Winnowing: Local Algorithms for Document
 * Fingerprinting" (Schleimer, Wilkerson and Aiken, 2003), the idea behind MOSS.
 */
import ts from 'typescript'

/** How many syntax nodes in a row make one piece. Longer pieces ignore common phrases but miss smaller copies. */
const PIECE = 14
/** One piece is kept out of every window of this many. Any copy of PIECE + WINDOW - 1 nodes is always noticed. */
const WINDOW = 6
/** With fewer pieces of its own than this, a bot says too little to be judged. The starter's TRY THIS lines are 12. */
const MIN_PIECES = 24
/**
 * The share of the smaller bot that must be found in the other one before a pair is reported. Two house bots that
 * share their first lines reach 0.49. A renamed copy with junk before every fourth statement still has 0.73.
 */
const SUSPICIOUS = 0.6

export interface Entry {
  id: number
  code: string
}
export interface Pair {
  a: number
  b: number
  /** From 0 to 1: how much of the smaller bot is also in the other one. */
  score: number
}
export interface Comparison {
  /** Most alike first. */
  pairs: Pair[]
  tooShort: number[]
  unreadable: number[]
}
/** First and last line, counted from 1. */
export type Lines = [first: number, last: number]

/** These come and go with style, so a copy could differ in them without any work. */
const IGNORED = new Set([
  ts.SyntaxKind.Block,
  ts.SyntaxKind.EmptyStatement,
  ts.SyntaxKind.EndOfFileToken,
  ts.SyntaxKind.ParenthesizedExpression,
])

interface Bot {
  file: ts.SourceFile
  nodes: ts.Node[]
  /**
   * For every node, a number for the piece that starts there. Two different pieces get the same number about once
   * in four billion, which is far too rare to matter for a score.
   */
  pieces: number[]
}

/**
 * Only the kind of a node counts, so names, numbers, strings, comments and spacing make no difference.
 * Throws when the code is not JavaScript or is nested too deeply to read.
 */
function read(code: string): Bot {
  const file = ts.createSourceFile('bot.js', code, ts.ScriptTarget.ESNext, false, ts.ScriptKind.JS)
  // The parser repairs broken code instead of failing, and only says so in this untyped field.
  const { parseDiagnostics } = file as unknown as { parseDiagnostics: unknown[] }
  if (parseDiagnostics.length > 0) throw new SyntaxError('This is not JavaScript')

  const nodes: ts.Node[] = []
  const kinds: number[] = []
  const visit = (node: ts.Node) => {
    if (!IGNORED.has(node.kind)) {
      nodes.push(node)
      // The operator in !x or i++ is not a node of its own.
      const unary = ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
      kinds.push(unary ? node.kind * 1000 + node.operator : node.kind)
    }
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(file, visit)

  const pieces: number[] = []
  for (let start = 0; start + PIECE <= kinds.length; start++) {
    let hash = 0x811c9dc5 // FNV-1a
    for (let i = start; i < start + PIECE; i++) hash = Math.imul(hash ^ kinds[i]!, 0x01000193)
    pieces.push((hash ^ (hash >>> 15)) | 0)
  }
  return { file, nodes, pieces }
}

/** Keeps the lowest piece of every window, so two bots keep the same pieces of the same code. Gives the node of each. */
function winnow({ pieces }: Bot, known: ReadonlySet<number>): Map<number, number> {
  const kept = new Map<number, number>()
  for (let start = 0; start === 0 || start + WINDOW <= pieces.length; start++) {
    let lowest = start
    const end = Math.min(start + WINDOW, pieces.length)
    for (let i = start + 1; i < end; i++) if (pieces[i]! <= pieces[lowest]!) lowest = i
    const piece = pieces[lowest]
    if (piece !== undefined && !known.has(piece) && !kept.has(piece)) kept.set(piece, lowest)
  }
  return kept
}

const allPieces = (codes: readonly string[]) => new Set(codes.flatMap((code) => read(code).pieces))

/** Compares every bot with every other. `known` is code that anyone may use, such as the starter. */
export function compareBots(bots: readonly Entry[], known: readonly string[]): Comparison {
  const everyones = allPieces(known)
  const tooShort: number[] = []
  const unreadable: number[] = []
  const judged: { id: number; own: number[] }[] = []
  for (const { id, code } of bots) {
    try {
      const own = [...winnow(read(code), everyones).keys()]
      if (own.length < MIN_PIECES) tooShort.push(id)
      else judged.push({ id, own })
    } catch {
      unreadable.push(id) // Also when the parser runs out of stack.
    }
  }

  const pairs: Pair[] = []
  const seenIn = new Map<number, number[]>()
  for (const [i, { id, own }] of judged.entries()) {
    const shared = new Uint32Array(i)
    for (const piece of own) {
      const earlier = seenIn.get(piece)
      if (earlier) {
        for (const j of earlier) shared[j]!++
        earlier.push(i)
      } else {
        seenIn.set(piece, [i])
      }
    }
    for (const [j, count] of shared.entries()) {
      const other = judged[j]!
      const score = count / Math.min(own.length, other.own.length)
      if (score >= SUSPICIOUS) pairs.push({ a: other.id, b: id, score })
    }
  }
  return { pairs: pairs.sort((x, y) => y.score - x.score), tooShort, unreadable }
}

const touches = (x: Lines, y: Lines) => x[0] <= y[1] + 1 && y[0] <= x[1] + 1
const join = (x: Lines, y: Lines): Lines => [Math.min(x[0], y[0]), Math.max(x[1], y[1])]

/** Where two bots of a pair are alike. Separate from `compareBots`, because only reported pairs need it. */
export function matchingLines(a: string, b: string, known: readonly string[]): { a: Lines; b: Lines }[] {
  const everyones = allPieces(known)
  const [one, two] = [read(a), read(b)]
  const inTwo = winnow(two, everyones)
  const lines = ({ file, nodes }: Bot, first: number): Lines => {
    const at = nodes.slice(first, first + PIECE).map((n) => file.getLineAndCharacterOfPosition(n.getStart(file)).line + 1)
    return [Math.min(...at), Math.max(...at)]
  }
  const found: { a: Lines; b: Lines }[] = []
  for (const [piece, node] of [...winnow(one, everyones)].sort((x, y) => x[1] - y[1])) {
    if (!inTwo.has(piece)) continue
    const next = { a: lines(one, node), b: lines(two, inTwo.get(piece)!) }
    const last = found.at(-1)
    if (last && touches(last.a, next.a) && touches(last.b, next.b)) {
      last.a = join(last.a, next.a)
      last.b = join(last.b, next.b)
    } else {
      found.push(next)
    }
  }
  return found
}
