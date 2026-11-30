#!/usr/bin/env npx tsx
/**
 * Separate-tree `1x -> 8x` O(n log n) scaling benchmark for `@term/seed`'s
 * Lean 4 -> Term kernel replay pipeline (`task/lean4-replay.ts`).
 *
 * Adopts the `zed-dev-dag` V-model scaling discipline:
 *   1. Algorithmic `1x -> 8x` gate: replicates a real self-contained Mathlib4
 *      DAG slice 1x, 2x, 4x, and 8x under disjoint module prefixes so input
 *      bytes, AST nodes, and checked declarations grow by EXACTLY 8.00x.
 *      Target: <= 9.0x (O(n) to O(n log n)); hard ceiling: <= 10.5x.
 *   2. Real-world Mathlib4 prefix throughput profile (300 -> 2,400 decls):
 *      measures bytes, checked decls, replay ms, and ms/MB across increasingly
 *      dense layers (Prelude -> LinearOrder -> Lattice -> Ring.Defs).
 *
 * Usage (run on mac-mini-1.local from `run/mathlib-p0`):
 *   pnpm exec tsx ../seed-p0/task/bench-scaling.ts ../seed-p0/task/fixture/mathlib-tier2-4mod.ndjson
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const TARGET_MAX_RATIO = 9.0
const HARD_MAX_RATIO = 10.5
const KEEP_GLOBAL = new Set(['propext', 'Quot.sound', 'Classical.choice'])

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function parseReplayMs(output: string): { replayMs: number; decls: number; issues: number } {
  const m =
    /lean4-replay summary \((\d+)ms\): roots=(\d+)\/(\d+) types=(\d+) defs=(\d+) theorems=(\d+) .* totalIssues=(\d+)/.exec(
      output,
    )
  if (!m) {
    throw new Error(`could not parse lean4-replay summary from output:\n${output.slice(-600)}`)
  }
  return {
    replayMs: Number(m[1]),
    decls: Number(m[4]) + Number(m[5]) + Number(m[6]),
    issues: Number(m[7]),
  }
}

/** Rename every declaration and internal constant/inductive reference in a DAG line with `prefix`. */
function renameDeclJson(raw: Record<string, unknown>, prefix: string, localNames: Set<string>): Record<string, unknown> {
  const mapName = (n: string): string => (localNames.has(n) && !KEEP_GLOBAL.has(n) ? `${prefix}${n}` : n)
  const rewriteExpr = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(rewriteExpr)
    const obj = node as Record<string, unknown>
    const copy: Record<string, unknown> = { ...obj }
    if (copy.k === 'const' && typeof copy.n === 'string') {
      copy.n = mapName(copy.n)
    } else if (copy.k === 'proj' && typeof copy.s === 'string') {
      copy.s = mapName(copy.s)
    }
    if (copy.f) copy.f = rewriteExpr(copy.f)
    if (copy.a) copy.a = rewriteExpr(copy.a)
    if (copy.t) copy.t = rewriteExpr(copy.t)
    if (copy.b) copy.b = rewriteExpr(copy.b)
    if (copy.v) copy.v = rewriteExpr(copy.v)
    if (copy.e) copy.e = rewriteExpr(copy.e)
    return copy
  }

  const out: Record<string, unknown> = { ...raw }
  if (typeof out.name === 'string') out.name = mapName(out.name)
  if (typeof out.induct === 'string') out.induct = mapName(out.induct)
  if (Array.isArray(out.ctors)) out.ctors = out.ctors.map(c => (typeof c === 'string' ? mapName(c) : c))
  if (Array.isArray(out.all)) out.all = out.all.map(c => (typeof c === 'string' ? mapName(c) : c))
  if (Array.isArray(out.exprs)) out.exprs = out.exprs.map(rewriteExpr)
  if (out.type) out.type = rewriteExpr(out.type)
  if (out.value) out.value = rewriteExpr(out.value)
  if (Array.isArray(out.rules)) {
    out.rules = out.rules.map(r => {
      const rule = r as Record<string, unknown>
      return {
        ...rule,
        ctor: typeof rule.ctor === 'string' ? mapName(rule.ctor) : rule.ctor,
        rhs: rewriteExpr(rule.rhs),
      }
    })
  }
  return out
}

function runReplayOnce(replayScript: string, slicePath: string): { replayMs: number; wallMs: number; decls: number; issues: number } {
  const t0 = performance.now()
  const proc = spawnSync('pnpm', ['exec', 'tsx', replayScript, slicePath, '--all'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
  const wallMs = Math.round(performance.now() - t0)
  const combined = `${proc.stdout ?? ''}\n${proc.stderr ?? ''}`
  try {
    const parsed = parseReplayMs(combined)
    return { ...parsed, wallMs }
  } catch (err) {
    throw new Error(
      `slice=${slicePath} status=${proc.status} signal=${proc.signal} err=${proc.error?.message ?? 'none'}\n${(err as Error).message}`,
    )
  }
}

function main(): void {
  const argv = process.argv.slice(2)
  const fixturePath = resolve(argv[0] ?? '../seed-p0/task/fixture/mathlib-tier2-4mod.ndjson')
  const baseN = Number(argv[1] ?? 300)
  const repeats = Number(argv[2] ?? 3)
  const seedDir = resolve(dirname(fixturePath), '..', '..')
  const replayScript = join(seedDir, 'task', 'lean4-replay.ts')
  const sliceDir = join(seedDir, 'tmp', 'bench-slices')
  mkdirSync(sliceDir, { recursive: true })

  const lines = readFileSync(fixturePath, 'utf8')
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0)
  const metaLine = lines[0]
  const declLines = lines.slice(1)

  // ---- Part 1: Exact Homogeneous 1x -> 8x Algorithmic Scaling Gate ----
  const unitLines = declLines.slice(0, baseN)
  const unitObjs = unitLines.map(l => JSON.parse(l) as Record<string, unknown>)
  const localNames = new Set(unitObjs.map(o => String(o.name ?? '')).filter(Boolean))

  console.log(
    `[1/2] Homogeneous 1x -> 8x algorithmic scaling (unit=${baseN} real Mathlib decls, repeats=${repeats}, target<=${TARGET_MAX_RATIO}x, ceiling<=${HARD_MAX_RATIO}x)`,
  )

  const homoResults: Array<{ mult: number; bytes: number; checked: number; medReplay: number; issues: number }> = []
  for (const mult of [1, 2, 4, 8]) {
    const outLines: string[] = []
    const sliceMeta = JSON.parse(metaLine) as Record<string, unknown>
    sliceMeta.count = baseN * mult
    sliceMeta.roots = []
    outLines.push(JSON.stringify(sliceMeta))
    for (let copy = 0; copy < mult; copy++) {
      const prefix = copy === 0 ? '' : `Copy${copy}.`
      for (const obj of unitObjs) {
        const renamed = prefix ? renameDeclJson(obj, prefix, localNames) : obj
        outLines.push(JSON.stringify(renamed))
      }
    }
    const payload = `${outLines.join('\n')}\n`
    const slicePath = join(sliceDir, `homo-${mult}x.ndjson`)
    writeFileSync(slicePath, payload, 'utf8')

    const replaySamples: number[] = []
    let checked = 0
    let issues = 0
    for (let r = 0; r < repeats; r++) {
      const res = runReplayOnce(replayScript, slicePath)
      replaySamples.push(res.replayMs)
      checked = res.decls
      issues = res.issues
    }
    const medReplay = median(replaySamples)
    const kb = (Buffer.byteLength(payload) / 1024).toFixed(0)
    homoResults.push({ mult, bytes: Buffer.byteLength(payload), checked, medReplay, issues })
    console.log(
      `  ${mult}x  decls=${String(baseN * mult).padStart(4)}  checked=${String(checked).padStart(4)}  size=${kb.padStart(5)}KB  replay=${String(medReplay).padStart(5)}ms (samples: ${replaySamples.join(',')})`,
    )
  }

  const h1 = homoResults[0]
  const h8 = homoResults[homoResults.length - 1]
  const algoRatio = h8.medReplay / Math.max(1, h1.medReplay)
  const checkedRatio = h8.checked / Math.max(1, h1.checked)
  console.log(
    `  => 1x -> 8x algorithmic ratio: ${algoRatio.toFixed(2)}x (checked decl growth ${checkedRatio.toFixed(2)}x)`,
  )
  console.log('')

  // ---- Part 2: Real-World Mathlib4 Prefix Throughput Profile (bytes vs ms) ----
  const sizes = [baseN, baseN * 2, baseN * 4, baseN * 8].filter(n => n <= declLines.length)
  console.log(`[2/2] Real Mathlib4 prefix throughput profile (sizes=[${sizes.join(', ')}])`)
  for (let i = 0; i < sizes.length; i++) {
    const n = sizes[i]
    const sliceLines = declLines.slice(0, n)
    const sliceMeta = JSON.parse(metaLine) as Record<string, unknown>
    sliceMeta.count = n
    sliceMeta.roots = []
    const payload = `${JSON.stringify(sliceMeta)}\n${sliceLines.join('\n')}\n`
    const slicePath = join(sliceDir, `prefix-${n}.ndjson`)
    writeFileSync(slicePath, payload, 'utf8')
    const bytes = Buffer.byteLength(payload)
    const res = runReplayOnce(replayScript, slicePath)
    const mb = bytes / (1024 * 1024)
    const msPerMb = res.replayMs / Math.max(0.01, mb)
    console.log(
      `  n=${String(n).padStart(4)}  checked=${String(res.decls).padStart(4)}  size=${mb.toFixed(2).padStart(5)}MB  replay=${String(res.replayMs).padStart(5)}ms  rate=${msPerMb.toFixed(0).padStart(4)}ms/MB`,
    )
  }

  console.log('')
  if (algoRatio <= TARGET_MAX_RATIO) {
    console.log(`VERDICT: PASS (${algoRatio.toFixed(2)}x <= ${TARGET_MAX_RATIO}x O(n log n) target)`)
    process.exit(0)
  } else if (algoRatio <= HARD_MAX_RATIO) {
    console.log(`VERDICT: PASS WITH WARNING (${algoRatio.toFixed(2)}x <= ${HARD_MAX_RATIO}x hard ceiling)`)
    process.exit(0)
  } else {
    console.error(`VERDICT: FAIL (${algoRatio.toFixed(2)}x exceeds ${HARD_MAX_RATIO}x hard ceiling)`)
    process.exit(1)
  }
}

main()
