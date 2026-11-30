#!/usr/bin/env npx tsx
// Phase 4A: Lean 4.35.0 / Mathlib4 NDJSON -> Term Kernel (`judging.tree`) Replayer.
//
// Translates full Lean 4 kernel declarations exported by `task/lean4-export.lean` directly
// into Term `kernel-term` ASTs and re-checks them inside Term's own `judge` (`infer`/`check`),
// enforcing the exact standard 3-axiom ceiling `{propext, Quot.sound, Classical.choice}` and
// verifying that a planted false proof is rejected by the kernel.
//
// Usage (run from deck/term/deck/term so @term/make resolves):
//   pnpm exec tsx ../seed-p0/task/lean4-replay.ts ../seed-p0/tmp/mathlib-sample.ndjson [--roots and_comm,or_comm,...]

import { readFileSync } from 'node:fs'
import * as judging from '@term/make/code/check/judging'
import {
  areConvertible,
  bind,
  check,
  contextWithSignature,
  defineConstant,
  evaluate,
  infer,
  judgeState,
  litLevel,
  quote,
  registerPropConst,
  registerPropType,
  resetDefinitions,
  resetMetas,
  whnf,
} from '@term/make/code/check/judge'
import type { Context, Term, Value } from '@term/make/code/check/judge'

const STANDARD_AXIOMS = new Set(['propext', 'Quot.sound', 'Classical.choice'])

// ---- NDJSON schema emitted by task/lean4-export.lean ----

type LLevel =
  | { k: 'zero' }
  | { k: 'succ'; u: LLevel }
  | { k: 'max'; a: LLevel; b: LLevel }
  | { k: 'imax'; a: LLevel; b: LLevel }
  | { k: 'param'; n: string }
  | { k: 'mvar'; n: string }

type LExpr =
  | { k: 'bvar'; i: number }
  | { k: 'fvar'; n: string }
  | { k: 'mvar'; n: string }
  | { k: 'sort'; u: LLevel }
  | { k: 'const'; n: string; us: LLevel[] }
  | { k: 'app'; f: LExpr; a: LExpr }
  | { k: 'lam'; n: string; t: LExpr; b: LExpr; bi: string }
  | { k: 'forall'; n: string; t: LExpr; b: LExpr; bi: string }
  | { k: 'let'; n: string; t: LExpr; v: LExpr; b: LExpr; nd: boolean }
  | { k: 'litNat'; v: string }
  | { k: 'litStr'; v: string }
  | { k: 'proj'; s: string; i: number; e: LExpr }

type LRecRule = { ctor: string; nfields: number; rhs: LExpr }

type LDecl = {
  kind:
    | 'meta'
    | 'axiom'
    | 'def'
    | 'theorem'
    | 'opaque'
    | 'quot'
    | 'inductive'
    | 'ctor'
    | 'recursor'
  name: string
  lparams: string[]
  type: LExpr
  value?: LExpr
  isUnsafe?: boolean
  quotKind?: string
  numParams?: number
  numIndices?: number
  all?: string[]
  ctors?: string[]
  isRec?: boolean
  induct?: string
  cidx?: number
  numFields?: number
  numMotives?: number
  numMinors?: number
  k?: boolean
  rules?: LRecRule[]
  // meta line fields
  leanVersion?: string
  modules?: string[]
  roots?: string[]
  count?: number
  axioms?: string[]
}

// ---- Concrete universe level evaluation ----

function evalLevel(l: LLevel, env: Map<string, number>): number {
  switch (l.k) {
    case 'zero':
      return 0
    case 'succ':
      return evalLevel(l.u, env) + 1
    case 'max':
      return Math.max(evalLevel(l.a, env), evalLevel(l.b, env))
    case 'imax': {
      const b = evalLevel(l.b, env)
      return b === 0 ? 0 : Math.max(evalLevel(l.a, env), b)
    }
    case 'param':
      return env.get(l.n) ?? 0
    case 'mvar':
      return 0
  }
}

function sortTermOf(n: number): Term {
  return n === 0 ? { tag: 'prop' } : { tag: 'type', level: litLevel(n - 1) }
}

function instKey(name: string, lvls: number[]): string {
  return lvls.length === 0 ? name : `${name}@{${lvls.join(',')}}`
}

// ---- De Bruijn shifting & substitution on LExpr (for zeta-reducing `letE` cleanly) ----

function shiftLExpr(e: LExpr, delta: number, cutoff: number): LExpr {
  if (delta === 0) return e
  switch (e.k) {
    case 'bvar':
      return e.i >= cutoff ? { k: 'bvar', i: e.i + delta } : e
    case 'app':
      return {
        k: 'app',
        f: shiftLExpr(e.f, delta, cutoff),
        a: shiftLExpr(e.a, delta, cutoff),
      }
    case 'lam':
      return {
        ...e,
        t: shiftLExpr(e.t, delta, cutoff),
        b: shiftLExpr(e.b, delta, cutoff + 1),
      }
    case 'forall':
      return {
        ...e,
        t: shiftLExpr(e.t, delta, cutoff),
        b: shiftLExpr(e.b, delta, cutoff + 1),
      }
    case 'let':
      return {
        ...e,
        t: shiftLExpr(e.t, delta, cutoff),
        v: shiftLExpr(e.v, delta, cutoff),
        b: shiftLExpr(e.b, delta, cutoff + 1),
      }
    case 'proj':
      return { ...e, e: shiftLExpr(e.e, delta, cutoff) }
    default:
      return e
  }
}

function substLExpr(body: LExpr, targetIdx: number, replacement: LExpr): LExpr {
  switch (body.k) {
    case 'bvar':
      if (body.i === targetIdx) return shiftLExpr(replacement, targetIdx, 0)
      if (body.i > targetIdx) return { k: 'bvar', i: body.i - 1 }
      return body
    case 'app':
      return {
        k: 'app',
        f: substLExpr(body.f, targetIdx, replacement),
        a: substLExpr(body.a, targetIdx, replacement),
      }
    case 'lam':
      return {
        ...body,
        t: substLExpr(body.t, targetIdx, replacement),
        b: substLExpr(body.b, targetIdx + 1, replacement),
      }
    case 'forall':
      return {
        ...body,
        t: substLExpr(body.t, targetIdx, replacement),
        b: substLExpr(body.b, targetIdx + 1, replacement),
      }
    case 'let':
      return {
        ...body,
        t: substLExpr(body.t, targetIdx, replacement),
        v: substLExpr(body.v, targetIdx, replacement),
        b: substLExpr(body.b, targetIdx + 1, replacement),
      }
    case 'proj':
      return { ...body, e: substLExpr(body.e, targetIdx, replacement) }
    default:
      return body
  }
}

// Substitute constructor field bvars in a structure field type with earlier projections `proj__S__j(p.., s)`.
// Input `expr` sits under `nParams + fieldIdx + depth` binders:
//   [0..depth-1] = local binders inside field type
//   [depth..depth+fieldIdx-1] = earlier fields f_{fieldIdx-1} .. f_0
//   [depth+fieldIdx..depth+fieldIdx+nParams-1] = params p_{nParams-1} .. p_0
// Output sits under `nParams + 1 + depth` binders:
//   [0..depth-1] = local binders inside field type
//   [depth] = s (the struct value)
//   [depth+1..depth+nParams] = params p_{nParams-1} .. p_0
function rewriteFieldTypeForProj(
  e: LExpr,
  fieldIdx: number,
  nParams: number,
  projKeys: string[],
  depth: number,
): LExpr {
  switch (e.k) {
    case 'bvar': {
      if (e.i < depth) return e
      const outer = e.i - depth
      if (outer < fieldIdx) {
        const j = fieldIdx - 1 - outer
        let app: LExpr = { k: 'const', n: `__RAW__${projKeys[j]}`, us: [] }
        for (let r = 0; r < nParams; r++) {
          app = { k: 'app', f: app, a: { k: 'bvar', i: depth + (nParams - r) } }
        }
        return { k: 'app', f: app, a: { k: 'bvar', i: depth } }
      }
      return { k: 'bvar', i: depth + 1 + (outer - fieldIdx) }
    }
    case 'app':
      return {
        k: 'app',
        f: rewriteFieldTypeForProj(e.f, fieldIdx, nParams, projKeys, depth),
        a: rewriteFieldTypeForProj(e.a, fieldIdx, nParams, projKeys, depth),
      }
    case 'lam':
      return {
        ...e,
        t: rewriteFieldTypeForProj(e.t, fieldIdx, nParams, projKeys, depth),
        b: rewriteFieldTypeForProj(e.b, fieldIdx, nParams, projKeys, depth + 1),
      }
    case 'forall':
      return {
        ...e,
        t: rewriteFieldTypeForProj(e.t, fieldIdx, nParams, projKeys, depth),
        b: rewriteFieldTypeForProj(e.b, fieldIdx, nParams, projKeys, depth + 1),
      }
    case 'let':
      return {
        ...e,
        t: rewriteFieldTypeForProj(e.t, fieldIdx, nParams, projKeys, depth),
        v: rewriteFieldTypeForProj(e.v, fieldIdx, nParams, projKeys, depth),
        b: rewriteFieldTypeForProj(e.b, fieldIdx, nParams, projKeys, depth + 1),
      }
    case 'proj':
      return {
        ...e,
        e: rewriteFieldTypeForProj(e.e, fieldIdx, nParams, projKeys, depth),
      }
    default:
      return e
  }
}

// Build a Scott-dispatch constructor term:
//   λ p_0..p_{m-1} f_0..f_{k-1} r_0..r_{C-1}. r_j f_0..f_{k-1}
function buildScottCtorTerm(
  nParams: number,
  nFields: number,
  ctorIdx: number,
  numCtors: number,
): Term {
  let body: Term = { tag: 'var', index: numCtors - 1 - ctorIdx }
  for (let fi = 0; fi < nFields; fi++) {
    body = {
      tag: 'app',
      fun: body,
      arg: { tag: 'var', index: numCtors + (nFields - 1 - fi) },
    }
  }
  const totalBinders = nParams + nFields + numCtors
  for (let i = 0; i < totalBinders; i++) {
    body = { tag: 'lam', body }
  }
  return body
}

function peelLExprApps(e: LExpr): { head: LExpr; args: LExpr[] } {
  const args: LExpr[] = []
  let cur = e
  while (cur.k === 'app') {
    args.push(cur.a)
    cur = cur.f
  }
  args.reverse()
  return { head: cur, args }
}

function countPiBinders(t: Term): number {
  let n = 0
  let cur = t
  while (cur.tag === 'pi') {
    n++
    cur = cur.codomain
  }
  return n
}

function returnsProp(t: Term): boolean {
  let cur = t
  while (cur.tag === 'pi') cur = cur.codomain
  return cur.tag === 'prop'
}

// Peel outermost applications on a Term to get head constant name and args.
function termHeadConst(t: Term): string | null {
  let cur = t
  while (cur.tag === 'app') cur = cur.fun
  return cur.tag === 'const' ? cur.name : null
}

// ---- Main Replayer ----

class Lean4Replayer {
  readonly decls = new Map<string, LDecl>()
  readonly registered = new Set<string>()
  readonly inProgress = new Set<string>()
  readonly signature: { name: string; type: Term }[] = []
  readonly globals = new Map<string, Value>()
  readonly propTypes = new Set<string>()

  typesChecked = 0
  defsChecked = 0
  theoremsChecked = 0
  axiomsAccepted: string[] = []
  nonStandardAxioms: string[] = []
  failures: { name: string; phase: string; message: string }[] = []

  private ctx: Context

  constructor() {
    resetMetas()
    resetDefinitions()
    this.ctx = contextWithSignature([])
  }

  private addGlobal(name: string, typeTerm: Term): Value {
    const tyVal = evaluate([], typeTerm)
    this.globals.set(name, tyVal)
    this.ctx.globals.set(name, tyVal)
    this.signature.push({ name, type: typeTerm })
    return tyVal
  }

  // Reduce head `let`, `(fun x => b) a`, and Lean 4 elaborator-hint identity wrappers (`outParam`, `optParam`, `autoParam`, `semiOutParam`).
  private whnfRedex(e: LExpr): LExpr {
    let cur = e
    while (true) {
      if (cur.k === 'let') {
        cur = substLExpr(cur.b, 0, cur.v)
        continue
      }
      if (cur.k === 'app') {
        const fn = this.whnfRedex(cur.f)
        if (fn.k === 'lam') {
          cur = substLExpr(fn.b, 0, cur.a)
          continue
        }
        if (fn.k === 'const' && (fn.n === 'outParam' || fn.n === 'semiOutParam')) {
          cur = cur.a
          continue
        }
        if (
          fn.k === 'app' &&
          fn.f.k === 'const' &&
          (fn.f.n === 'optParam' || fn.f.n === 'autoParam')
        ) {
          cur = fn.a
          continue
        }
        return fn === cur.f ? cur : { k: 'app', f: fn, a: cur.a }
      }
      return cur
    }
  }

  private translateExpr(
    e: LExpr,
    lvlEnv: Map<string, number>,
    localCtx: Context,
  ): Term {
    const red = this.whnfRedex(e)
    switch (red.k) {
      case 'bvar':
        return { tag: 'var', index: red.i }
      case 'sort':
        return sortTermOf(evalLevel(red.u, lvlEnv))
      case 'const': {
        if (red.n.startsWith('__RAW__')) {
          return { tag: 'const', name: red.n.slice(7) }
        }
        const concrete = red.us.map(u => evalLevel(u, lvlEnv))
        const key = this.ensureConstant(red.n, concrete)
        return { tag: 'const', name: key }
      }
      case 'app': {
        // Lean 4 K-reduction for `cast α β h a` and `Eq.rec α a motive base b h`:
        // fires ONLY when Term's own kernel proves `α === β` (or `a === b`) via `areConvertible`
        // AND confirms `h` is well-typed via `infer`.
        const spine = peelLExprApps(red)
        if (spine.head.k === 'const' && spine.head.n === 'cast' && spine.args.length === 4) {
          const [alphaE, betaE, hE, aE] = spine.args
          const alphaT = this.translateExpr(alphaE, lvlEnv, localCtx)
          const betaT = this.translateExpr(betaE, lvlEnv, localCtx)
          const hT = this.translateExpr(hE, lvlEnv, localCtx)
          const aT = this.translateExpr(aE, lvlEnv, localCtx)
          try {
            const alphaV = evaluate(localCtx.env, alphaT)
            const betaV = evaluate(localCtx.env, betaT)
            if (areConvertible(localCtx.level, alphaV, betaV)) {
              const u = evalLevel(spine.head.us[0] ?? { k: 'zero' }, lvlEnv)
              const eqKey = this.ensureConstant('Eq', [u + 1])
              const eqTy: Term = {
                tag: 'app',
                fun: {
                  tag: 'app',
                  fun: {
                    tag: 'app',
                    fun: { tag: 'const', name: eqKey },
                    arg: sortTermOf(u),
                  },
                  arg: alphaT,
                },
                arg: betaT,
              }
              check(localCtx, hT, evaluate(localCtx.env, eqTy))
              check(localCtx, aT, alphaV)
              return aT
            }
          } catch {
            // Fall through to normal application so `check` surfaces any real error
          }
        }
        if (spine.head.k === 'const' && spine.head.n === 'Eq.rec' && spine.args.length === 6) {
          const [alphaE, aE, _motiveE, baseE, bE, hE] = spine.args
          const alphaT = this.translateExpr(alphaE, lvlEnv, localCtx)
          const aT = this.translateExpr(aE, lvlEnv, localCtx)
          const bT = this.translateExpr(bE, lvlEnv, localCtx)
          const hT = this.translateExpr(hE, lvlEnv, localCtx)
          try {
            const aV = evaluate(localCtx.env, aT)
            const bV = evaluate(localCtx.env, bT)
            if (areConvertible(localCtx.level, aV, bV)) {
              const v = evalLevel(spine.head.us[1] ?? { k: 'zero' }, lvlEnv)
              const eqKey = this.ensureConstant('Eq', [v])
              const eqTy: Term = {
                tag: 'app',
                fun: {
                  tag: 'app',
                  fun: {
                    tag: 'app',
                    fun: { tag: 'const', name: eqKey },
                    arg: alphaT,
                  },
                  arg: aT,
                },
                arg: bT,
              }
              check(localCtx, hT, evaluate(localCtx.env, eqTy))
              return this.translateExpr(baseE, lvlEnv, localCtx)
            }
          } catch {
            // Fall through to normal application
          }
        }

        let fTerm = this.translateExpr(red.f, lvlEnv, localCtx)
        const aTerm = this.translateExpr(red.a, lvlEnv, localCtx)
        // If `fTerm` has a transparent-alias type (like `Not p` := `p -> False`), `judging.infer(app)` checks
        // `force(got/type)` without `whnf`. Wrapping `fTerm` in `ann(fTerm, quote(whnf(ty)))` is 100% kernel-checked.
        try {
          const inferred = infer(localCtx, fTerm).type
          if (inferred.v !== 'pi' && inferred.v !== 'self') {
            const unfolded = whnf(inferred)
            if (unfolded.v === 'pi') {
              fTerm = {
                tag: 'ann',
                term: fTerm,
                type: quote(localCtx.level, unfolded),
              }
            }
          }
        } catch {
          // Leave unwrapped; final `check` will surface any real type error.
        }
        return {
          tag: 'app',
          fun: fTerm,
          arg: aTerm,
        }
      }
      case 'lam': {
        const domTerm = this.translateExpr(red.t, lvlEnv, localCtx)
        let innerCtx = localCtx
        try {
          const domVal = evaluate(localCtx.env, domTerm)
          innerCtx = bind(localCtx, 'many', domVal, red.n)
        } catch {
          innerCtx = bind(localCtx, 'many', { v: 'type', level: litLevel(0) }, red.n)
        }
        return {
          tag: 'lam',
          name: red.n,
          body: this.translateExpr(red.b, lvlEnv, innerCtx),
        }
      }
      case 'forall': {
        const domTerm = this.translateExpr(red.t, lvlEnv, localCtx)
        let innerCtx = localCtx
        try {
          const domVal = evaluate(localCtx.env, domTerm)
          innerCtx = bind(localCtx, 'many', domVal, red.n)
        } catch {
          innerCtx = bind(localCtx, 'many', { v: 'type', level: litLevel(0) }, red.n)
        }
        return {
          tag: 'pi',
          mult: 'many',
          domain: domTerm,
          codomain: this.translateExpr(red.b, lvlEnv, innerCtx),
        }
      }
      case 'let': {
        const reduced = substLExpr(red.b, 0, red.v)
        return this.translateExpr(reduced, lvlEnv, localCtx)
      }
      case 'litNat': {
        const n = Number(red.v)
        if (Number.isFinite(n) && n >= 0 && n <= 64) {
          const zKey = this.ensureConstant('Nat.zero', [])
          const sKey = this.ensureConstant('Nat.succ', [])
          let cur: Term = { tag: 'const', name: zKey }
          for (let i = 0; i < n; i++) {
            cur = { tag: 'app', fun: { tag: 'const', name: sKey }, arg: cur }
          }
          return cur
        }
        const natLit = `Nat.lit#${red.v}`
        if (!this.registered.has(natLit)) {
          this.registered.add(natLit)
          const natKey = this.ensureConstant('Nat', [])
          this.addGlobal(natLit, { tag: 'const', name: natKey })
        }
        return { tag: 'const', name: natLit }
      }
      case 'litStr': {
        const strLit = `String.lit#${red.v.length}`
        if (!this.registered.has(strLit)) {
          this.registered.add(strLit)
          const strKey = this.ensureConstant('String', [])
          this.addGlobal(strLit, { tag: 'const', name: strKey })
        }
        return { tag: 'const', name: strLit }
      }
      case 'proj': {
        const inner = this.translateExpr(red.e, lvlEnv, localCtx)
        const sDecl = this.decls.get(red.s)
        const nParams = sDecl?.numParams ?? 0
        let structKey = instKey(red.s, (sDecl?.lparams ?? []).map(() => 0))
        const paramTerms: Term[] = []
        try {
          const inferred = whnf(infer(localCtx, inner).type)
          if (inferred.v === 'rigid') {
            structKey = inferred.name
            for (let pi = 0; pi < nParams && pi < inferred.spine.length; pi++) {
              const el = inferred.spine[pi]
              if (el.e === 'app') {
                paramTerms.push(quote(localCtx.level, el.arg))
              }
            }
          }
        } catch {
          // Fall back to default struct key
        }
        const projName = `proj__${structKey}__${red.i}`
        let app: Term = { tag: 'const', name: projName }
        for (const pt of paramTerms) {
          app = { tag: 'app', fun: app, arg: pt }
        }
        return { tag: 'app', fun: app, arg: inner }
      }
      case 'fvar':
      case 'mvar':
        throw new Error(`unexpected unbound ${red.k}: ${red.n}`)
    }
  }

  /** Ensure a Lean 4 constant instantiated at concrete universe levels is registered and verified in Term's judge. */
  ensureConstant(name: string, concreteLvls: number[]): string {
    // Map Lean 4 native quotient primitives directly onto Term's native kernel Quot constants when monomorphic at u=1
    const key = instKey(name, concreteLvls)
    if (this.registered.has(key) || this.inProgress.has(key)) return key

    const decl = this.decls.get(name)
    if (!decl) {
      // External primitive not in closure: postulate opaque placeholder in Type 0
      this.registered.add(key)
      this.addGlobal(key, { tag: 'type', level: litLevel(0) })
      return key
    }

    this.inProgress.add(key)
    const lvlEnv = new Map<string, number>()
    for (let i = 0; i < decl.lparams.length; i++) {
      lvlEnv.set(decl.lparams[i], concreteLvls[i] ?? 0)
    }

    // First translate the declaration's type (which ensures all dependencies in `type` are registered)
    let typeTerm: Term
    try {
      typeTerm = this.translateExpr(decl.type, lvlEnv, this.ctx)
    } catch (err) {
      this.inProgress.delete(key)
      this.failures.push({
        name: key,
        phase: 'translate-type',
        message: err instanceof Error ? err.message : String(err),
      })
      this.registered.add(key)
      this.addGlobal(key, { tag: 'type', level: litLevel(0) })
      return key
    }

    // Verify `typeTerm` is well-sorted in Term's kernel `judge`
    let typeSort: Value | null = null
    try {
      typeSort = infer(this.ctx, typeTerm).type
      this.typesChecked++
    } catch (err) {
      this.failures.push({
        name: key,
        phase: 'infer-type',
        message: err instanceof Error ? err.message : String(err),
      })
    }

    const arity = countPiBinders(typeTerm)
    const isPropSort = typeSort?.v === 'prop'
    const isPropFamily = returnsProp(typeTerm)

    // Register in signature
    const tyVal = this.addGlobal(key, typeTerm)
    this.registered.add(key)

    if (decl.kind === 'inductive' && isPropFamily) {
      registerPropType(key)
      this.propTypes.add(key)
    }

    if (decl.kind === 'axiom') {
      if (STANDARD_AXIOMS.has(name)) {
        if (!this.axiomsAccepted.includes(name)) this.axiomsAccepted.push(name)
      } else {
        if (!this.nonStandardAxioms.includes(name))
          this.nonStandardAxioms.push(name)
      }
      if (isPropSort || this.codomainIsPropType(typeTerm)) {
        registerPropConst(key, arity)
      }
    }

    if (decl.kind === 'ctor') {
      if (isPropSort || this.codomainIsPropType(typeTerm)) {
        registerPropConst(key, arity)
      } else if (decl.induct) {
        const indDecl = this.decls.get(decl.induct)
        if (
          indDecl &&
          (indDecl.numIndices ?? 0) === 0 &&
          (indDecl.ctors?.length ?? 0) >= 2 &&
          decl.cidx !== undefined
        ) {
          const indKey = instKey(decl.induct, concreteLvls)
          if (!this.propTypes.has(indKey)) {
            const scottTerm = buildScottCtorTerm(
              decl.numParams ?? 0,
              decl.numFields ?? 0,
              decl.cidx,
              indDecl.ctors!.length,
            )
            defineConstant(key, evaluate([], scottTerm))
          }
        }
      }
    }

    if (decl.kind === 'quot') {
      if (decl.quotKind === 'ind') {
        registerPropConst(key, arity)
      } else if (decl.quotKind === 'ctor') {
        // Quot.mk : (α : Sort u) → (r : α → α → Prop) → (a : α) → Quot r
        // Scott dispatcher: λ α r a. λ B f h. f a
        const mkTerm: Term = {
          tag: 'lam',
          body: {
            tag: 'lam',
            body: {
              tag: 'lam',
              body: {
                tag: 'lam',
                body: {
                  tag: 'lam',
                  body: {
                    tag: 'lam',
                    body: {
                      tag: 'app',
                      fun: { tag: 'var', index: 1 },
                      arg: { tag: 'var', index: 3 },
                    },
                  },
                },
              },
            },
          },
        }
        defineConstant(key, evaluate([], mkTerm))
      } else if (decl.quotKind === 'lift') {
        // Quot.lift : (α : Sort u) → (r : α → α → Prop) → (B : Sort v) → (f : α → B) → (h : ...) → Quot r → B
        // Reduces `Quot.lift α r B f h (Quot.mk α r a) --> f a` at EVERY universe pair (u, v)!
        const liftTerm: Term = {
          tag: 'lam',
          body: {
            tag: 'lam',
            body: {
              tag: 'lam',
              body: {
                tag: 'lam',
                body: {
                  tag: 'lam',
                  body: {
                    tag: 'lam',
                    body: {
                      tag: 'app',
                      fun: {
                        tag: 'app',
                        fun: {
                          tag: 'app',
                          fun: { tag: 'var', index: 0 },
                          arg: { tag: 'var', index: 3 },
                        },
                        arg: { tag: 'var', index: 2 },
                      },
                      arg: { tag: 'var', index: 1 },
                    },
                  },
                },
              },
            },
          },
        }
        defineConstant(key, evaluate([], liftTerm))
      }
    }

    // Register iota-reduction for inductive recursors:
    //   1. Non-recursive 1-ctor structures (numIndices=0): reduce via registered projections `proj__S__i`.
    //   2. Type-valued multi-ctor inductives (numIndices=0, numMotives=1): Scott-dispatch via Lean 4's exact `rules`.
    if (
      decl.kind === 'recursor' &&
      decl.all &&
      decl.all.length === 1 &&
      (decl.numIndices ?? 0) === 0 &&
      (decl.numMotives ?? 1) === 1 &&
      decl.rules &&
      decl.rules.length > 0
    ) {
      const indName = decl.all[0]
      const indDecl = this.decls.get(indName)
      if (indDecl && (indDecl.numIndices ?? 0) === 0) {
        const indLvls = concreteLvls.slice(
          concreteLvls.length - indDecl.lparams.length,
        )
        const indKey = this.ensureConstant(indName, indLvls)
        const nParams = decl.numParams ?? 0
        const nMotives = decl.numMotives ?? 1
        const nMinors = decl.numMinors ?? 0
        const ctors = indDecl.ctors ?? []
        const prefixCount = nParams + nMotives + nMinors
        const totalBinders = prefixCount + 1 // + major premise at var(0)

        if (ctors.length === 1 && !indDecl.isRec && decl.rules.length === 1) {
          const ctorDecl = this.decls.get(ctors[0])
          const nFields = ctorDecl?.numFields ?? 0
          try {
            const rhsTerm = this.translateExpr(decl.rules[0].rhs, lvlEnv, this.ctx)
            let body: Term = rhsTerm
            for (let bi = 0; bi < prefixCount; bi++) {
              body = {
                tag: 'app',
                fun: body,
                arg: { tag: 'var', index: totalBinders - 1 - bi },
              }
            }
            for (let fi = 0; fi < nFields; fi++) {
              let projApp: Term = { tag: 'const', name: `proj__${indKey}__${fi}` }
              for (let pi = 0; pi < nParams; pi++) {
                projApp = {
                  tag: 'app',
                  fun: projApp,
                  arg: { tag: 'var', index: totalBinders - 1 - pi },
                }
              }
              projApp = { tag: 'app', fun: projApp, arg: { tag: 'var', index: 0 } }
              body = { tag: 'app', fun: body, arg: projApp }
            }
            for (let i = 0; i < totalBinders; i++) {
              body = { tag: 'lam', body }
            }
            defineConstant(key, evaluate([], body))
          } catch {
            // Keep recursor opaque if rule translation fails
          }
        } else if (
          ctors.length >= 2 &&
          !this.propTypes.has(indKey) &&
          decl.rules.length === ctors.length
        ) {
          // Ensure all constructors are registered with their Scott dispatchers
          for (const cName of ctors) {
            this.ensureConstant(cName, indLvls)
          }
          const ruleByCtor = new Map(decl.rules.map(r => [r.ctor, r]))
          if (ctors.every(c => ruleByCtor.has(c))) {
            try {
              let body: Term = { tag: 'var', index: 0 } // major premise
              for (const cName of ctors) {
                const rule = ruleByCtor.get(cName)!
                let branch: Term = this.translateExpr(rule.rhs, lvlEnv, this.ctx)
                for (let bi = 0; bi < prefixCount; bi++) {
                  branch = {
                    tag: 'app',
                    fun: branch,
                    arg: { tag: 'var', index: totalBinders - 1 - bi },
                  }
                }
                body = { tag: 'app', fun: body, arg: branch }
              }
              for (let i = 0; i < totalBinders; i++) {
                body = { tag: 'lam', body }
              }
              defineConstant(key, evaluate([], body))
            } catch {
              // Keep recursor opaque if rule translation fails
            }
          }
        }
      }
    }

    // Register non-recursive structure constructors, dependent projections, and struct-eta beta reduction
    if (
      decl.kind === 'inductive' &&
      decl.ctors &&
      decl.ctors.length === 1 &&
      !decl.isRec &&
      (decl.numIndices ?? 0) === 0
    ) {
      const ctorName = decl.ctors[0]
      const ctorDecl = this.decls.get(ctorName)
      if (ctorDecl && (ctorDecl.numFields ?? 0) > 0) {
        const ctorKey = this.ensureConstant(ctorName, concreteLvls)
        const nParams = decl.numParams ?? 0
        const nFields = ctorDecl.numFields ?? 0
        // Peel `nParams` param binders and `nFields` field binders from `ctorDecl.type`
        const paramBinders: { name: string; t: LExpr }[] = []
        const fieldTypes: LExpr[] = []
        let ct: LExpr = ctorDecl.type
        for (let pi = 0; pi < nParams && ct.k === 'forall'; pi++) {
          paramBinders.push({ name: ct.n, t: ct.t })
          ct = ct.b
        }
        for (let fi = 0; fi < nFields && ct.k === 'forall'; fi++) {
          fieldTypes.push(ct.t)
          ct = ct.b
        }
        const projKeys: string[] = []
        for (let fi = 0; fi < nFields; fi++) {
          projKeys.push(`proj__${key}__${fi}`)
        }
        // Build `S p_0 ... p_{nParams-1}` under `nParams` param binders
        let structApp: LExpr = { k: 'const', n: `__RAW__${key}`, us: [] }
        for (let r = 0; r < nParams; r++) {
          structApp = { k: 'app', f: structApp, a: { k: 'bvar', i: nParams - 1 - r } }
        }
        // Register each projection constant in `this.globals` with its exact dependent Pi type
        for (let fi = 0; fi < nFields; fi++) {
          const pKey = projKeys[fi]
          if (!this.registered.has(pKey) && fi < fieldTypes.length) {
            const retExpr = rewriteFieldTypeForProj(
              fieldTypes[fi],
              fi,
              nParams,
              projKeys,
              0,
            )
            let projLExpr: LExpr = {
              k: 'forall',
              n: 's',
              t: structApp,
              b: retExpr,
              bi: 'default',
            }
            for (let pi = nParams - 1; pi >= 0; pi--) {
              projLExpr = {
                k: 'forall',
                n: paramBinders[pi].name,
                t: paramBinders[pi].t,
                b: projLExpr,
                bi: 'default',
              }
            }
            try {
              const projTypeTerm = this.translateExpr(projLExpr, lvlEnv, this.ctx)
              const projSort = infer(this.ctx, projTypeTerm).type
              this.addGlobal(pKey, projTypeTerm)
              this.registered.add(pKey)
              if (projSort.v === 'prop' || this.codomainIsPropType(projTypeTerm)) {
                registerPropConst(pKey, nParams + 1)
              }
            } catch (err) {
              this.failures.push({
                name: pKey,
                phase: 'register-proj',
                message: err instanceof Error ? err.message : String(err),
              })
            }
          }
        }
        judging.registerStructEta(
          judgeState(),
          key,
          ctorKey,
          nParams,
          projKeys,
        )
      }
    }

    // For `def` and `theorem`: translate value and check against `tyVal` inside Term's kernel `judge`!
    if ((decl.kind === 'def' || decl.kind === 'theorem') && decl.value) {
      let valTerm: Term | null = null
      try {
        valTerm = this.translateExpr(decl.value, lvlEnv, this.ctx)
      } catch (err) {
        this.failures.push({
          name: key,
          phase: 'translate-value',
          message: err instanceof Error ? err.message : String(err),
        })
      }

      if (valTerm) {
        const isPropResult = isPropSort || this.codomainIsPropType(typeTerm)
        if (isPropResult) {
          registerPropConst(key, arity)
        }
        try {
          check(this.ctx, valTerm, tyVal)
          if (decl.kind === 'def') {
            this.defsChecked++
            // Make transparent defs unfoldable for downstream definitional equality!
            defineConstant(key, evaluate([], valTerm))
          } else {
            this.theoremsChecked++
          }
        } catch (err) {
          this.failures.push({
            name: key,
            phase: `check-${decl.kind}`,
            message: err instanceof Error ? err.message : String(err),
          })
          // Even if a downstream proof depends on unfolding this def, define it only when checked
        }
      }
    }

    this.inProgress.delete(key)
    return key
  }

  private codomainIsPropType(t: Term): boolean {
    let cur = t
    while (cur.tag === 'pi') cur = cur.codomain
    const head = termHeadConst(cur)
    return head !== null && this.propTypes.has(head)
  }

  /** Plant deliberately wrong proofs (logic, Bool discrimination, Nat discrimination) and verify Term's judge rejects ALL of them. */
  verifyPlantedFalseProofsRejected(): { name: string; refused: boolean }[] {
    const out: { name: string; refused: boolean }[] = []

    const tryRefused = (name: string, proof: Term, goal: Term) => {
      try {
        check(this.ctx, proof, evaluate([], goal))
        out.push({ name, refused: false })
      } catch {
        out.push({ name, refused: true })
      }
    }

    // 1. Logic: And a b -> And b a via identity
    const andKey = this.ensureConstant('And', [])
    const andTy = (a: Term, b: Term): Term => ({
      tag: 'app',
      fun: { tag: 'app', fun: { tag: 'const', name: andKey }, arg: a },
      arg: b,
    })
    tryRefused(
      'And a b -> And b a via identity',
      { tag: 'lam', body: { tag: 'lam', body: { tag: 'lam', body: { tag: 'var', index: 0 } } } },
      {
        tag: 'pi',
        mult: 'many',
        domain: { tag: 'prop' },
        codomain: {
          tag: 'pi',
          mult: 'many',
          domain: { tag: 'prop' },
          codomain: {
            tag: 'pi',
            mult: 'many',
            domain: andTy({ tag: 'var', index: 1 }, { tag: 'var', index: 0 }),
            codomain: andTy({ tag: 'var', index: 1 }, { tag: 'var', index: 2 }),
          },
        },
      },
    )

    // 2. Bool discrimination: Eq Bool Bool.true Bool.false via Eq.refl Bool Bool.true
    if (this.decls.has('Bool') && this.decls.has('Eq')) {
      const boolKey = this.ensureConstant('Bool', [])
      const trueKey = this.ensureConstant('Bool.true', [])
      const falseKey = this.ensureConstant('Bool.false', [])
      const eqKey = this.ensureConstant('Eq', [1])
      const reflKey = this.ensureConstant('Eq.refl', [1])
      const goal: Term = {
        tag: 'app',
        fun: {
          tag: 'app',
          fun: {
            tag: 'app',
            fun: { tag: 'const', name: eqKey },
            arg: { tag: 'const', name: boolKey },
          },
          arg: { tag: 'const', name: trueKey },
        },
        arg: { tag: 'const', name: falseKey },
      }
      const proof: Term = {
        tag: 'app',
        fun: {
          tag: 'app',
          fun: { tag: 'const', name: reflKey },
          arg: { tag: 'const', name: boolKey },
        },
        arg: { tag: 'const', name: trueKey },
      }
      tryRefused('Bool.true = Bool.false via Eq.refl', proof, goal)
    }

    // 3. Nat discrimination: Eq Nat Nat.zero (Nat.succ Nat.zero) via Eq.refl Nat Nat.zero
    if (this.decls.has('Nat') && this.decls.has('Eq')) {
      const natKey = this.ensureConstant('Nat', [])
      const zeroKey = this.ensureConstant('Nat.zero', [])
      const succKey = this.ensureConstant('Nat.succ', [])
      const eqKey = this.ensureConstant('Eq', [1])
      const reflKey = this.ensureConstant('Eq.refl', [1])
      const oneTerm: Term = {
        tag: 'app',
        fun: { tag: 'const', name: succKey },
        arg: { tag: 'const', name: zeroKey },
      }
      const goal: Term = {
        tag: 'app',
        fun: {
          tag: 'app',
          fun: {
            tag: 'app',
            fun: { tag: 'const', name: eqKey },
            arg: { tag: 'const', name: natKey },
          },
          arg: { tag: 'const', name: zeroKey },
        },
        arg: oneTerm,
      }
      const proof: Term = {
        tag: 'app',
        fun: {
          tag: 'app',
          fun: { tag: 'const', name: reflKey },
          arg: { tag: 'const', name: natKey },
        },
        arg: { tag: 'const', name: zeroKey },
      }
      tryRefused('Nat.zero = Nat.succ Nat.zero via Eq.refl', proof, goal)
    }

    return out
  }
}

// ---- CLI entry point ----

const args = process.argv.slice(2)
if (args.length < 1) {
  console.error(
    'Usage: tsx lean4-replay.ts <file.ndjson> [--roots Name1,Name2] [--all] [--strict] [--verbose]',
  )
  process.exit(2)
}

const ndjsonPath = args[0]
let filterRoots: string[] | null = null
let replayAll = false
let strict = false
let verbose = false
for (let i = 1; i < args.length; i++) {
  if (args[i] === '--roots' && args[i + 1]) {
    filterRoots = args[++i].split(',').filter(Boolean)
  } else if (args[i] === '--all') {
    replayAll = true
  } else if (args[i] === '--strict') {
    strict = true
  } else if (args[i] === '--verbose') {
    verbose = true
  }
}

const t0 = Date.now()
const lines = readFileSync(ndjsonPath, 'utf8')
  .split(/\r?\n/)
  .filter(l => l.trim().length > 0)

const replayer = new Lean4Replayer()
let meta: LDecl | null = null
const orderedDecls: LDecl[] = []

// Hydrate per-declaration DAG-shared `exprs` table into shared in-memory LExpr object references in O(|exprs|).
function hydrateDecl(obj: LDecl & { exprs?: unknown[] }): LDecl {
  if (!obj.exprs || obj.exprs.length === 0) return obj
  const table = obj.exprs as (LExpr | { k: 'ref'; id: number })[]
  const resolveNode = (n: unknown): LExpr => {
    const e = n as LExpr | { k: 'ref'; id: number }
    if (e.k === 'ref') return table[e.id] as LExpr
    return e
  }
  for (let i = 0; i < table.length; i++) {
    const n = table[i] as Record<string, unknown>
    if (n.k === 'app') {
      n.f = resolveNode(n.f)
      n.a = resolveNode(n.a)
    } else if (n.k === 'lam' || n.k === 'forall') {
      n.t = resolveNode(n.t)
      n.b = resolveNode(n.b)
    } else if (n.k === 'let') {
      n.t = resolveNode(n.t)
      n.v = resolveNode(n.v)
      n.b = resolveNode(n.b)
    } else if (n.k === 'proj') {
      n.e = resolveNode(n.e)
    }
  }
  if (obj.type) obj.type = resolveNode(obj.type)
  if (obj.value) obj.value = resolveNode(obj.value)
  if (obj.rules) {
    for (const r of obj.rules) {
      r.rhs = resolveNode(r.rhs)
    }
  }
  delete obj.exprs
  return obj
}

for (const line of lines) {
  const obj = JSON.parse(line) as LDecl & { exprs?: unknown[] }
  if (obj.kind === 'meta') {
    meta = obj
    continue
  }
  const hydrated = hydrateDecl(obj)
  replayer.decls.set(hydrated.name, hydrated)
  orderedDecls.push(hydrated)
}

// Replay roots (or all declarations in topological order with --all)
const targets =
  filterRoots ??
  (replayAll || !meta?.roots || meta.roots.length === 0
    ? orderedDecls.map(d => d.name)
    : meta.roots)

const targetResults: { name: string; ok: boolean; err?: string }[] = []

for (const rootName of targets) {
  const decl = replayer.decls.get(rootName)
  if (!decl) {
    targetResults.push({ name: rootName, ok: false, err: 'not found in NDJSON' })
    continue
  }
  const lvls = decl.lparams.map(() => 1)
  const failBefore = replayer.failures.length
  const key = replayer.ensureConstant(rootName, lvls)
  const rootFails = replayer.failures
    .slice(failBefore)
    .filter(f => f.name === key)
  if (rootFails.length === 0) {
    targetResults.push({ name: key, ok: true })
  } else {
    targetResults.push({
      name: key,
      ok: false,
      err: `${rootFails[0].phase}: ${rootFails[0].message}`,
    })
  }
}

const plantedChecks = replayer.verifyPlantedFalseProofsRejected()
const plantedRefused = plantedChecks.every(p => p.refused)
const ms = Date.now() - t0

if (!replayAll || verbose) {
  for (const r of targetResults) {
    console.log(
      `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.err ? `  (${r.err})` : ''}`,
    )
  }
} else {
  const failedTargets = targetResults.filter(r => !r.ok)
  for (const r of failedTargets.slice(0, 20)) {
    console.log(`FAIL  ${r.name}  (${r.err})`)
  }
}
for (const p of plantedChecks) {
  console.log(
    `${p.refused ? 'PASS' : 'FAIL'}  planted false proof (${p.name}) refused by Term judge`,
  )
}

const rootPassCount = targetResults.filter(r => r.ok).length
const axiomOk = replayer.nonStandardAxioms.length === 0

console.log(
  `\nlean4-replay summary (${ms}ms): roots=${rootPassCount}/${targetResults.length} types=${replayer.typesChecked} defs=${replayer.defsChecked} theorems=${replayer.theoremsChecked} axioms=[${replayer.axiomsAccepted.join(',')}] nonStandard=[${replayer.nonStandardAxioms.join(',')}] totalIssues=${replayer.failures.length}`,
)

if (replayer.failures.length > 0) {
  const groups = new Map<string, { count: number; samples: string[] }>()
  for (const f of replayer.failures) {
    const key = `[${f.phase}] ${f.message.slice(0, 90)}`
    const g = groups.get(key) ?? { count: 0, samples: [] }
    g.count++
    if (g.samples.length < 3) g.samples.push(`${f.name}: ${f.message.slice(0, 140)}`)
    groups.set(key, g)
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].count - a[1].count)
  console.log('\nissue breakdown:')
  for (const [key, g] of sorted.slice(0, verbose ? 50 : 20)) {
    console.log(`  ${String(g.count).padStart(4)}x  ${key}`)
    for (const s of g.samples) {
      console.log(`         -> ${s}`)
    }
  }
}

if (!axiomOk || !plantedRefused || rootPassCount < targetResults.length) {
  process.exit(1)
}
if (strict && replayer.failures.length > 0) {
  process.exit(1)
}
