/**
 * Independent Metamath (.mm) verifier for Pilot A (math-port-0030 / K9).
 *
 * Implements the full Metamath Book Appendix C verification algorithm:
 *   - Scoped frames (${ ... $}), $c constants, $v variables, $f floating hypotheses,
 *     $e essential hypotheses, $d disjoint variable constraints, $a axioms, $p theorems
 *   - Uncompressed and compressed proof decoding (A-T / U-Y / Z save-and-recall)
 *   - Exact token-sequence substitution and mandatory $d disjoint-variable checking
 *   - Replays every $p theorem in set.mm from start through a target label (default: 2p2e4)
 *   - Runs tampered-proof refusal probes (truncated, swapped step, corrupted code,
 *     wrong conclusion, violated $d constraint) and fails non-zero if ANY tamper passes
 *
 * Usage:
 *   pnpm exec tsx deck/term/deck/seed.tree/task/metamath-replay.ts [set.mm] [stopLabel]
 */

import * as fs from 'node:fs'
import * as path from 'node:path'

interface Frame {
  constants: Set<string>
  variables: Set<string>
  disjoint: Array<[string, string]>
  floating: Array<[string, string, string]> // [label, typecode, var]
  floatingByVar: Map<string, [string, string]> // var -> [label, typecode]
  essential: Array<[string, string[]]> // [label, expr]
}

interface Assertion {
  label: string
  kind: 'a' | 'p'
  mandatoryVars: Set<string>
  mandatoryHyps: Array<{ kind: 'f' | 'e'; label: string; expr: string[] }>
  mandatoryDisjoint: Array<[string, string]>
  statement: string[]
}

interface ReplaySummary {
  source: string
  stopLabel: string
  reachedStopLabel: boolean
  axiomsCount: number
  theoremsVerified: number
  theoremsFailed: number
  firstFailure: string | null
  stopStatement: string | null
  stopSteps: number
  propCalcCount: number
  tamperTests: Array<{ name: string; refused: boolean; reason: string }>
  elapsedMs: number
}

function tokenize(raw: string): string[] {
  const tokens: string[] = []
  let i = 0
  const n = raw.length
  while (i < n) {
    // Skip whitespace
    while (i < n && raw.charCodeAt(i) <= 32) i++
    if (i >= n) break
    // Comment $( ... $)
    if (raw.charCodeAt(i) === 36 && i + 1 < n && raw.charCodeAt(i + 1) === 40) {
      i += 2
      while (i + 1 < n && !(raw.charCodeAt(i) === 36 && raw.charCodeAt(i + 1) === 41)) {
        i++
      }
      i += 2
      continue
    }
    const start = i
    while (i < n && raw.charCodeAt(i) > 32) i++
    tokens.push(raw.slice(start, i))
  }
  return tokens
}

function exprEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function applySubst(expr: string[], subst: Map<string, string[]>): string[] {
  const out: string[] = []
  for (let i = 0; i < expr.length; i++) {
    const tok = expr[i]!
    const rep = subst.get(tok)
    if (rep) {
      for (let j = 0; j < rep.length; j++) out.push(rep[j]!)
    } else {
      out.push(tok)
    }
  }
  return out
}

class MetamathVerifier {
  frames: Frame[] = [this.emptyFrame()]
  allConstants = new Set<string>()
  labels = new Map<string, { kind: 'f' | 'e' | 'a' | 'p'; expr: string[]; assertion?: Assertion }>()
  axiomsCount = 0
  theoremsVerified = 0
  theoremsFailed = 0
  firstFailure: string | null = null
  propCalcCount = 0
  inPropCalc = true

  emptyFrame(): Frame {
    return {
      constants: new Set(),
      variables: new Set(),
      disjoint: [],
      floating: [],
      floatingByVar: new Map(),
      essential: [],
    }
  }

  isVariable(tok: string): boolean {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (this.frames[i]!.variables.has(tok)) return true
    }
    return false
  }

  hasDisjoint(u: string, v: string): boolean {
    const a = u < v ? u : v
    const b = u < v ? v : u
    for (let i = this.frames.length - 1; i >= 0; i--) {
      const ds = this.frames[i]!.disjoint
      for (let j = 0; j < ds.length; j++) {
        if (ds[j]![0] === a && ds[j]![1] === b) return true
      }
    }
    return false
  }

  makeAssertion(label: string, kind: 'a' | 'p', statement: string[]): Assertion {
    const activeHyps: Array<{ kind: 'f' | 'e'; label: string; expr: string[]; variable?: string }> = []
    const mandatoryVars = new Set<string>()
    for (const tok of statement) {
      if (this.isVariable(tok)) mandatoryVars.add(tok)
    }
    for (const f of this.frames) {
      for (const [eLabel, eExpr] of f.essential) {
        for (const tok of eExpr) {
          if (this.isVariable(tok)) mandatoryVars.add(tok)
        }
      }
    }
    // Collect mandatory hypotheses in exact frame declaration order
    for (const f of this.frames) {
      // Interleave order isn't needed if we track declaration order per frame;
      // actually Metamath requires exact declaration order of $f and $e within each frame!
      // Wait: handled below by keeping a unified ordered list on Frame.
      void f
    }
    void activeHyps
    throw new Error('unreachable')
  }
}

interface OrderedFrame {
  variables: Set<string>
  disjoint: Set<string> // canonical "a\0b" with a < b
  hyps: Array<{ kind: 'f' | 'e'; label: string; expr: string[]; variable?: string }>
}

function pairKey(u: string, v: string): string {
  return u < v ? `${u}\0${v}` : `${v}\0${u}`
}

class StrictMetamathDB {
  frames: OrderedFrame[] = [{ variables: new Set(), disjoint: new Set(), hyps: [] }]
  constants = new Set<string>()
  labels = new Map<string, { kind: 'f' | 'e' | 'a' | 'p'; expr: string[]; assertion?: Assertion }>()
  axiomsCount = 0
  theoremsVerified = 0
  propCalcCount = 0
  pastPropCalc = false
  stopAssertion: { label: string; statement: string[]; proofTokens: string[]; steps: number } | null = null

  isVar(tok: string): boolean {
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (this.frames[i]!.variables.has(tok)) return true
    }
    return false
  }

  isDisjoint(u: string, v: string): boolean {
    if (u === v) return false
    const k = pairKey(u, v)
    for (let i = this.frames.length - 1; i >= 0; i--) {
      if (this.frames[i]!.disjoint.has(k)) return true
    }
    return false
  }

  buildAssertion(label: string, kind: 'a' | 'p', statement: string[]): Assertion {
    const mandatoryVars = new Set<string>()
    for (const tok of statement) {
      if (this.isVar(tok)) mandatoryVars.add(tok)
    }
    for (const f of this.frames) {
      for (const h of f.hyps) {
        if (h.kind === 'e') {
          for (const tok of h.expr) {
            if (this.isVar(tok)) mandatoryVars.add(tok)
          }
        }
      }
    }
    const mandatoryHyps: Array<{ kind: 'f' | 'e'; label: string; expr: string[] }> = []
    for (const f of this.frames) {
      for (const h of f.hyps) {
        if (h.kind === 'e') {
          mandatoryHyps.push({ kind: 'e', label: h.label, expr: h.expr })
        } else if (h.variable && mandatoryVars.has(h.variable)) {
          mandatoryHyps.push({ kind: 'f', label: h.label, expr: h.expr })
        }
      }
    }
    const mandatoryDisjoint: Array<[string, string]> = []
    const seen = new Set<string>()
    for (const f of this.frames) {
      for (const k of f.disjoint) {
        if (seen.has(k)) continue
        const sep = k.indexOf('\0')
        const a = k.slice(0, sep)
        const b = k.slice(sep + 1)
        if (mandatoryVars.has(a) && mandatoryVars.has(b)) {
          seen.add(k)
          mandatoryDisjoint.push([a, b])
        }
      }
    }
    return { label, kind, mandatoryVars, mandatoryHyps, mandatoryDisjoint, statement }
  }

  verifyProof(label: string, assertion: Assertion, proofTokens: string[]): number {
    if (proofTokens.length === 0) {
      throw new Error(`${label}: empty proof`)
    }
    if (proofTokens[0] === '(') {
      return this.verifyCompressedProof(label, assertion, proofTokens)
    }
    return this.verifyNormalProof(label, assertion, proofTokens)
  }

  stepApply(
    ctxLabel: string,
    stepLabel: string,
    stack: string[][],
  ): void {
    const entry = this.labels.get(stepLabel)
    if (!entry) {
      throw new Error(`${ctxLabel}: unknown step label "${stepLabel}"`)
    }
    if (entry.kind === 'f' || entry.kind === 'e') {
      stack.push(entry.expr)
      return
    }
    const a = entry.assertion!
    const arity = a.mandatoryHyps.length
    if (stack.length < arity) {
      throw new Error(`${ctxLabel}: stack underflow applying "${stepLabel}" (need ${arity}, have ${stack.length})`)
    }
    const base = stack.length - arity
    const subst = new Map<string, string[]>()
    for (let i = 0; i < arity; i++) {
      const hyp = a.mandatoryHyps[i]!
      const arg = stack[base + i]!
      if (hyp.kind === 'f') {
        if (arg.length < 1 || arg[0] !== hyp.expr[0]) {
          throw new Error(
            `${ctxLabel}: typecode mismatch on "${stepLabel}" hyp "${hyp.label}": expected "${hyp.expr[0]}", got "${arg[0] ?? '<empty>'}"`,
          )
        }
        subst.set(hyp.expr[1]!, arg.slice(1))
      } else {
        const expected = applySubst(hyp.expr, subst)
        if (!exprEqual(arg, expected)) {
          throw new Error(
            `${ctxLabel}: essential hyp mismatch on "${stepLabel}" hyp "${hyp.label}"`,
          )
        }
      }
    }
    // Check mandatory disjoint-variable conditions
    if (a.mandatoryDisjoint.length > 0) {
      for (const [v1, v2] of a.mandatoryDisjoint) {
        const e1 = subst.get(v1) ?? []
        const e2 = subst.get(v2) ?? []
        const vars1: string[] = []
        for (const t of e1) if (this.isVar(t)) vars1.push(t)
        const vars2: string[] = []
        for (const t of e2) if (this.isVar(t)) vars2.push(t)
        for (const x of vars1) {
          for (const y of vars2) {
            if (x === y || !this.isDisjoint(x, y)) {
              throw new Error(
                `${ctxLabel}: disjoint variable violation on "${stepLabel}" ($d ${v1} ${v2} -> ${x}, ${y})`,
              )
            }
          }
        }
      }
    }
    stack.length = base
    stack.push(applySubst(a.statement, subst))
  }

  verifyNormalProof(label: string, assertion: Assertion, proofTokens: string[]): number {
    const stack: string[][] = []
    for (const tok of proofTokens) {
      if (tok === '?') throw new Error(`${label}: incomplete proof (?)`)
      this.stepApply(label, tok, stack)
    }
    if (stack.length !== 1) {
      throw new Error(`${label}: final stack size ${stack.length} (expected 1)`)
    }
    if (!exprEqual(stack[0]!, assertion.statement)) {
      throw new Error(`${label}: final statement does not match declared $p statement`)
    }
    return proofTokens.length
  }

  verifyCompressedProof(label: string, assertion: Assertion, proofTokens: string[]): number {
    let idx = 1
    const refLabels: string[] = []
    while (idx < proofTokens.length && proofTokens[idx] !== ')') {
      refLabels.push(proofTokens[idx]!)
      idx++
    }
    if (idx >= proofTokens.length || proofTokens[idx] !== ')') {
      throw new Error(`${label}: unterminated compressed label list`)
    }
    idx++
    let code = ''
    while (idx < proofTokens.length) {
      code += proofTokens[idx]!
      idx++
    }
    const mandLabels = assertion.mandatoryHyps.map((h) => h.label)
    const m = mandLabels.length
    const n = refLabels.length
    const saved: string[][] = []
    const stack: string[][] = []
    let num = 0
    let steps = 0

    for (let i = 0; i < code.length; i++) {
      const ch = code.charCodeAt(i)
      if (ch === 90) {
        // 'Z': save top of stack
        if (stack.length === 0) throw new Error(`${label}: Z on empty stack`)
        saved.push(stack[stack.length - 1]!)
      } else if (ch >= 65 && ch <= 84) {
        // 'A'..'T': terminating digit 1..20
        const stepId = num * 20 + (ch - 64)
        num = 0
        steps++
        if (stepId <= m) {
          this.stepApply(label, mandLabels[stepId - 1]!, stack)
        } else if (stepId <= m + n) {
          this.stepApply(label, refLabels[stepId - m - 1]!, stack)
        } else {
          const sIdx = stepId - m - n - 1
          if (sIdx < 0 || sIdx >= saved.length) {
            throw new Error(`${label}: saved step index ${stepId} out of bounds`)
          }
          stack.push(saved[sIdx]!)
        }
      } else if (ch >= 85 && ch <= 89) {
        // 'U'..'Y': high base-5 digit 1..5
        num = num * 5 + (ch - 84)
      } else if (ch === 63) {
        throw new Error(`${label}: incomplete compressed proof (?)`)
      } else {
        throw new Error(`${label}: invalid compressed proof char "${code[i]}"`)
      }
    }
    if (num !== 0) {
      throw new Error(`${label}: dangling high-order compressed proof digits`)
    }
    if (stack.length !== 1) {
      throw new Error(`${label}: final stack size ${stack.length} (expected 1)`)
    }
    if (!exprEqual(stack[0]!, assertion.statement)) {
      throw new Error(`${label}: final statement does not match declared $p statement`)
    }
    return steps
  }

  replayUntil(tokens: string[], stopLabel: string): boolean {
    let i = 0
    const n = tokens.length
    let pendingLabel: string | null = null

    while (i < n) {
      const tok = tokens[i++]!
      if (tok === '${') {
        this.frames.push({ variables: new Set(), disjoint: new Set(), hyps: [] })
      } else if (tok === '$}') {
        if (this.frames.length <= 1) throw new Error('unmatched $}')
        const popped = this.frames.pop()!
        // Remove scoped $f/$e labels from active map when frame closes
        for (const h of popped.hyps) {
          this.labels.delete(h.label)
        }
      } else if (tok === '$c') {
        while (i < n && tokens[i] !== '$.') {
          this.constants.add(tokens[i++]!)
        }
        i++
      } else if (tok === '$v') {
        const top = this.frames[this.frames.length - 1]!
        while (i < n && tokens[i] !== '$.') {
          top.variables.add(tokens[i++]!)
        }
        i++
      } else if (tok === '$d') {
        const top = this.frames[this.frames.length - 1]!
        const vars: string[] = []
        while (i < n && tokens[i] !== '$.') {
          vars.push(tokens[i++]!)
        }
        i++
        for (let a = 0; a < vars.length; a++) {
          for (let b = a + 1; b < vars.length; b++) {
            top.disjoint.add(pairKey(vars[a]!, vars[b]!))
          }
        }
      } else if (tok === '$f') {
        if (!pendingLabel) throw new Error('$f without label')
        const typecode = tokens[i++]!
        const variable = tokens[i++]!
        if (tokens[i++] !== '$.') throw new Error('$f expected $.')
        const expr = [typecode, variable]
        this.frames[this.frames.length - 1]!.hyps.push({
          kind: 'f',
          label: pendingLabel,
          expr,
          variable,
        })
        this.labels.set(pendingLabel, { kind: 'f', expr })
        pendingLabel = null
      } else if (tok === '$e') {
        if (!pendingLabel) throw new Error('$e without label')
        const expr: string[] = []
        while (i < n && tokens[i] !== '$.') expr.push(tokens[i++]!)
        i++
        this.frames[this.frames.length - 1]!.hyps.push({
          kind: 'e',
          label: pendingLabel,
          expr,
        })
        this.labels.set(pendingLabel, { kind: 'e', expr })
        pendingLabel = null
      } else if (tok === '$a') {
        if (!pendingLabel) throw new Error('$a without label')
        if (pendingLabel === 'ax-gen') this.pastPropCalc = true
        const stmt: string[] = []
        while (i < n && tokens[i] !== '$.') stmt.push(tokens[i++]!)
        i++
        const assertion = this.buildAssertion(pendingLabel, 'a', stmt)
        this.labels.set(pendingLabel, { kind: 'a', expr: stmt, assertion })
        this.axiomsCount++
        pendingLabel = null
      } else if (tok === '$p') {
        if (!pendingLabel) throw new Error('$p without label')
        const stmt: string[] = []
        while (i < n && tokens[i] !== '$=') stmt.push(tokens[i++]!)
        if (tokens[i++] !== '$=') throw new Error(`${pendingLabel}: missing $=`)
        const proofTokens: string[] = []
        while (i < n && tokens[i] !== '$.') proofTokens.push(tokens[i++]!)
        i++
        const assertion = this.buildAssertion(pendingLabel, 'p', stmt)
        const steps = this.verifyProof(pendingLabel, assertion, proofTokens)
        this.labels.set(pendingLabel, { kind: 'p', expr: stmt, assertion })
        this.theoremsVerified++
        if (!this.pastPropCalc) this.propCalcCount++
        if (pendingLabel === stopLabel) {
          this.stopAssertion = { label: pendingLabel, statement: stmt, proofTokens, steps }
          return true
        }
        pendingLabel = null
      } else if (tok === '$[') {
        // File inclusion (unused in monolithic set.mm)
        while (i < n && tokens[i] !== '$]') i++
        i++
      } else {
        pendingLabel = tok
      }
    }
    return false
  }
}

function runTamperProbes(db: StrictMetamathDB): Array<{ name: string; refused: boolean; reason: string }> {
  const results: Array<{ name: string; refused: boolean; reason: string }> = []
  const stop = db.stopAssertion!
  const stopEntry = db.labels.get(stop.label)!.assertion!

  const tryTamper = (name: string, fn: () => void) => {
    try {
      fn()
      results.push({ name, refused: false, reason: 'ACCEPTED (BUG!)' })
    } catch (e) {
      results.push({ name, refused: true, reason: (e as Error).message })
    }
  }

  // 1. Truncated compressed proof of 2p2e4 (drop final proof char)
  tryTamper('2p2e4-truncated-step', () => {
    const mutated = [...stop.proofTokens]
    const last = mutated[mutated.length - 1]!
    mutated[mutated.length - 1] = last.slice(0, -1)
    db.verifyProof(stop.label, stopEntry, mutated)
  })

  // 2. Swapped axiom reference in 2p2e4 (`df-2` -> `df-3`)
  tryTamper('2p2e4-swapped-df2-df3', () => {
    const mutated = stop.proofTokens.map((t) => (t === 'df-2' ? 'df-3' : t))
    db.verifyProof(stop.label, stopEntry, mutated)
  })

  // 3. Corrupted compressed proof code byte (`N` -> `M`)
  tryTamper('2p2e4-corrupted-proof-byte', () => {
    const mutated = [...stop.proofTokens]
    const last = mutated[mutated.length - 1]!
    mutated[mutated.length - 1] = last.slice(0, -1) + 'M'
    db.verifyProof(stop.label, stopEntry, mutated)
  })

  // 4. Perturbed conclusion (`|- ( 2 + 2 ) = 5` instead of `4`)
  tryTamper('2p2e4-false-conclusion-5', () => {
    const fakeAssertion: Assertion = {
      ...stopEntry,
      statement: ['|-', '(', '2', '+', '2', ')', '=', '5'],
    }
    db.verifyProof('2p2e4-fake', fakeAssertion, stop.proofTokens)
  })

  // 5. Violated disjoint-variable constraint ($d x y with x substituted for both x and y)
  tryTamper('disjoint-variable-violation', () => {
    const ax5 = db.labels.get('ax-5')?.assertion
    if (!ax5) throw new Error('ax-5 not loaded')
    // Try to apply ax-5 (`$d x ph |- ( ph -> A. x ph )`) with `x = x` and `ph = ( x = x )`!
    const fakeStack: string[][] = [
      ['wff', '(', 'x', '=', 'x', ')'],
      ['setvar', 'x'],
    ]
    // Ensure x is an active variable in frame 0 for the check
    db.frames[0]!.variables.add('x')
    db.stepApply('tamper-d', 'ax-5', fakeStack)
  })

  return results
}

function main(): void {
  const t0 = Date.now()
  const mmPath =
    process.argv[2] ??
    '/Users/lancepollard/base/land/code/github.com/metamath/set.mm/set.mm'
  const stopLabel = process.argv[3] ?? '2p2e4'
  const outPath =
    process.argv[4] ??
    '/Users/lancepollard/base/crew/cluesurf/deck/term/deck/seed.tree/tmp/metamath-replay-report.json'

  const raw = fs.readFileSync(mmPath, 'utf8')
  const tokens = tokenize(raw)
  const db = new StrictMetamathDB()
  let firstFailure: string | null = null
  let reached = false

  try {
    reached = db.replayUntil(tokens, stopLabel)
  } catch (e) {
    firstFailure = (e as Error).message
  }

  const tamperTests = reached && db.stopAssertion ? runTamperProbes(db) : []
  const allTamperRefused = tamperTests.length > 0 && tamperTests.every((t) => t.refused)

  const summary: ReplaySummary = {
    source: mmPath,
    stopLabel,
    reachedStopLabel: reached,
    axiomsCount: db.axiomsCount,
    theoremsVerified: db.theoremsVerified,
    theoremsFailed: firstFailure ? 1 : 0,
    firstFailure,
    stopStatement: db.stopAssertion ? db.stopAssertion.statement.join(' ') : null,
    stopSteps: db.stopAssertion ? db.stopAssertion.steps : 0,
    propCalcCount: db.propCalcCount,
    tamperTests,
    elapsedMs: Date.now() - t0,
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n')

  console.log(
    `metamath-replay: ${summary.theoremsVerified} theorems verified (prop-calc: ${summary.propCalcCount}, axioms: ${summary.axiomsCount}) up to ${stopLabel} (${summary.stopStatement}) in ${summary.elapsedMs}ms`,
  )
  for (const t of tamperTests) {
    console.log(`  tamper [${t.refused ? 'REFUSED' : 'FAILED'}] ${t.name}: ${t.reason}`)
  }

  if (!reached || firstFailure || !allTamperRefused) {
    console.error('metamath-replay FAILED:', firstFailure ?? 'stop label not reached or tamper not refused')
    process.exit(1)
  }
}

main()
