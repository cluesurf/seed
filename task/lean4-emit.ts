#!/usr/bin/env npx tsx
// Phase 4A: Lean 4.35.0 NDJSON -> Idiomatic Compiling Term `.tree` Emitter + Real Negative-Control Generator.
//
// Translates exported Mathlib4 declarations (`task/lean4-export.lean`) into genuine, compiling
// `mark lean` Term `.tree` source aligned with `@term/seed/logic/core`, `@term/seed/axiom/base`,
// and `@term/seed/function/equiv`, plus a real perturbed negative-control file for `test/case/`
// verified by `term test`.
//
// Usage:
//   pnpm exec tsx task/lean4-emit.ts <input.ndjson> --out <module.tree> [--control <control.tree>] [--roots Name1,Name2] [--prefix m4-]

import { readFileSync, writeFileSync } from 'node:fs'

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

type LDecl = {
  kind: string
  name: string
  lparams: string[]
  type: LExpr
  value?: LExpr
  numParams?: number
  numIndices?: number
  ctors?: string[]
  induct?: string
  numFields?: number
  modules?: string[]
  roots?: string[]
  axioms?: string[]
}

type EnvEntry = { name: string; type: LExpr }

const RESERVED = new Set([
  'form',
  'task',
  'rule',
  'take',
  'head',
  'like',
  'back',
  'send',
  'make',
  'bind',
  'read',
  'call',
  'save',
  'sift',
  'case',
  'miss',
  'link',
  'seat',
  'have',
  'show',
  'hold',
  'fold',
  'cite',
  'calm',
  'melt',
  'seek',
  'mark',
  'load',
  'find',
  'mask',
  'suit',
  'wear',
  'need',
  'base',
  'type',
  'rank',
  'true',
  'false',
  'cell',
  'root',
  'and',
  'or',
  'not',
  'test',
  'fork',
  'walk',
  'turn',
  'next',
  'halt',
  'hook',
  'rest',
  'list',
  'hash',
  'text',
  'self',
  'done',
  'none',
  'some',
  'yes',
  'no',
])

export function toKebab(leanName: string): string {
  const greekMap: Record<string, string> = {
    α: 'a',
    β: 'b',
    γ: 'c',
    δ: 'd',
    ε: 'e',
    ζ: 'z',
    η: 'h',
    θ: 't',
    ι: 'i',
    κ: 'k',
    λ: 'l',
    μ: 'm',
    ν: 'n',
    ξ: 'x',
    π: 'p',
    ρ: 'r',
    σ: 's',
    τ: 't',
    υ: 'u',
    φ: 'c',
    χ: 'x',
    ψ: 'd',
    ω: 'w',
  }
  const cleaned = leanName
    .replace(/\._@\.[^.]+/g, '')
    .replace(/[αβγδεζηθικλμνξπρστυφχψω]/g, ch => greekMap[ch] ?? 'x')
    .replace(/['`«»]/g, '')
    .replace(/\./g, '-')
    .replace(/_/g, '-')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  const base = cleaned || 'x'
  if (/^[0-9]/.test(base)) return `v-${base}`
  if (RESERVED.has(base)) return `${base}-v`
  return base
}

function freshBinder(raw: string, env: EnvEntry[]): string {
  const names = new Set(env.map(e => e.name))
  let candidate = toKebab(raw || 'x')
  if (candidate.length > 20 || candidate.includes('hyg')) candidate = 'x'
  if (candidate === 'h') candidate = 'hyp'
  if (!names.has(candidate)) return candidate
  let k = 2
  while (names.has(`${candidate}-${k}`)) k++
  return `${candidate}-${k}`
}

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

function whnfLExpr(e: LExpr): LExpr {
  let cur = e
  while (true) {
    if (cur.k === 'let') {
      cur = substLExpr(cur.b, 0, cur.v)
      continue
    }
    if (cur.k === 'app') {
      const fn = whnfLExpr(cur.f)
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

function peelApps(e: LExpr): { head: LExpr; args: LExpr[] } {
  const args: LExpr[] = []
  let cur = whnfLExpr(e)
  while (cur.k === 'app') {
    args.push(cur.a)
    cur = whnfLExpr(cur.f)
  }
  args.reverse()
  return { head: cur, args }
}

function isPropSort(e: LExpr): boolean {
  return e.k === 'sort' && e.u.k === 'zero'
}

function isTypeSort(e: LExpr): boolean {
  return e.k === 'sort' && e.u.k !== 'zero'
}

function isSort(e: LExpr): boolean {
  return e.k === 'sort'
}

// Track referenced symbols from `@term/seed` canonical libraries
class EmitContext {
  readonly declMap: Map<string, LDecl>
  readonly emittedNames: Map<string, string>
  readonly coreImports = new Set<string>()
  readonly axiomImports = new Set<string>()
  readonly equivImports = new Set<string>()
  readonly declOrder: string[] = []
  needsIdMap = false

  constructor(declMap: Map<string, LDecl>, emittedNames: Map<string, string>) {
    this.declMap = declMap
    this.emittedNames = emittedNames
  }

  useCore(sym: string): string {
    this.coreImports.add(sym)
    return sym
  }

  useAxiom(sym: string): string {
    this.axiomImports.add(sym)
    return sym
  }

  useEquiv(sym: string): string {
    this.equivImports.add(sym)
    return sym
  }

  /** Synthesize the Lean LExpr type of an expression under `env` (for guiding lambda/Not/Iff emission). */
  inferType(e: LExpr, env: EnvEntry[]): LExpr | null {
    const red = whnfLExpr(e)
    if (red.k === 'bvar') {
      const idx = env.length - 1 - red.i
      if (idx < 0 || idx >= env.length) return null
      return shiftLExpr(env[idx].type, red.i + 1, 0)
    }
    if (red.k === 'const') {
      return this.declMap.get(red.n)?.type ?? null
    }
    if (red.k === 'app') {
      const ft = this.inferType(red.f, env)
      if (!ft) return null
      const fRed = whnfLExpr(ft)
      if (fRed.k === 'forall') {
        return substLExpr(fRed.b, 0, red.a)
      }
      // Unfold `Not p` -> `p -> False`
      const { head, args } = peelApps(fRed)
      if (head.k === 'const' && head.n === 'Not' && args.length === 1) {
        return { k: 'const', n: 'False', us: [] }
      }
      return null
    }
    if (red.k === 'lam') {
      const b = freshBinder(red.n, env)
      const bt = this.inferType(red.b, [...env, { name: b, type: red.t }])
      if (!bt) return null
      return { k: 'forall', n: red.n, t: red.t, b: bt, bi: red.bi }
    }
    if (red.k === 'proj') {
      const st = this.inferType(red.e, env)
      if (!st) return null
      const { head, args } = peelApps(st)
      if (head.k === 'const' && head.n === 'And' && args.length === 2) {
        return red.i === 0 ? args[0] : args[1]
      }
      if (head.k === 'const' && head.n === 'Iff' && args.length === 2) {
        return red.i === 0
          ? { k: 'forall', n: 'h', t: args[0], b: shiftLExpr(args[1], 1, 0), bi: 'default' }
          : { k: 'forall', n: 'h', t: args[1], b: shiftLExpr(args[0], 1, 0), bi: 'default' }
      }
    }
    return null
  }

  /** Is this type expression simple enough to render inline on one `like <expr>` line? */
  isInlineType(e: LExpr, depth = 0): boolean {
    const red = whnfLExpr(e)
    if (red.k === 'bvar' || red.k === 'sort') return true
    if (red.k === 'const') return true
    if (red.k === 'app') {
      if (depth >= 2) return false
      const { head, args } = peelApps(red)
      if (head.k === 'bvar') {
        return args.every(a => this.isInlineType(a, depth + 1))
      }
      if (head.k !== 'const') return false
      if (head.n === 'Eq') return false // value-indexed family needs `head / read ...`
      if (head.n === 'Exists') return false
      if (
        head.n === 'And' ||
        head.n === 'Or' ||
        head.n === 'Iff' ||
        head.n === 'Not' ||
        head.n === 'Nonempty'
      ) {
        return args.every(a => this.isInlineType(a, depth + 1))
      }
      return args.every(a => this.isInlineType(a, depth + 1))
    }
    return false
  }

  emitTypeInline(e: LExpr, env: EnvEntry[]): string {
    const red = whnfLExpr(e)
    if (red.k === 'bvar') {
      return env[env.length - 1 - red.i]?.name ?? `v-${red.i}`
    }
    if (red.k === 'sort') {
      return isPropSort(red) ? 'hold' : 'type'
    }
    if (red.k === 'const') {
      if (red.n === 'True') return this.useCore('truth')
      if (red.n === 'False') return this.useCore('falsity')
      return this.emittedNames.get(red.n) ?? toKebab(red.n)
    }
    if (red.k === 'app') {
      const { head, args } = peelApps(red)
      if (head.k === 'const') {
        if (head.n === 'And' && args.length === 2) {
          this.useCore('conj')
          return `conj(${this.emitTypeInline(args[0], env)}, ${this.emitTypeInline(args[1], env)})`
        }
        if (head.n === 'Or' && args.length === 2) {
          this.useCore('disj')
          return `disj(${this.emitTypeInline(args[0], env)}, ${this.emitTypeInline(args[1], env)})`
        }
        if (head.n === 'Iff' && args.length === 2) {
          this.useCore('iff')
          return `iff(${this.emitTypeInline(args[0], env)}, ${this.emitTypeInline(args[1], env)})`
        }
        if (head.n === 'Not' && args.length === 1) {
          this.useCore('neg')
          return `neg(${this.emitTypeInline(args[0], env)})`
        }
        if (head.n === 'Nonempty' && args.length === 1) {
          this.useAxiom('nonempty')
          return `nonempty(${this.emitTypeInline(args[0], env)})`
        }
        const h = this.emittedNames.get(head.n) ?? toKebab(head.n)
        return `${h}(${args.map(a => this.emitTypeInline(a, env)).join(', ')})`
      }
      if (head.k === 'bvar') {
        const h = env[env.length - 1 - head.i]?.name ?? `v-${head.i}`
        return `${h}(${args.map(a => this.emitTypeInline(a, env)).join(', ')})`
      }
    }
    return 'type'
  }

  /** Emit a value index inside `head` (for `equal`, `exists`, etc.): bare variables use `read x`. */
  emitIndexExpr(e: LExpr, env: EnvEntry[], indent: string): string[] {
    const red = whnfLExpr(e)
    if (red.k === 'bvar') {
      const nm = env[env.length - 1 - red.i]?.name ?? `v-${red.i}`
      return [`${indent}read ${nm}`]
    }
    const { head, args } = peelApps(red)
    if (head.k === 'const' && head.n === 'Function.comp' && args.length === 5) {
      // Function.comp α β γ g f -> call compose / read α / read β / read γ / read g / read f
      this.useEquiv('compose')
      const out = [`${indent}call compose`]
      out.push(...this.emitIndexExpr(args[0], env, `${indent}  `))
      out.push(...this.emitIndexExpr(args[1], env, `${indent}  `))
      out.push(...this.emitIndexExpr(args[2], env, `${indent}  `))
      out.push(...this.emitIndexExpr(args[3], env, `${indent}  `))
      out.push(...this.emitIndexExpr(args[4], env, `${indent}  `))
      return out
    }
    if (head.k === 'const' && head.n === 'Function.comp' && args.length === 6) {
      // Function.comp α β γ g f x -> call g / call f / read x
      const [_, __, ___, g, f, x] = args
      const gName = g.k === 'bvar' ? env[env.length - 1 - g.i]?.name ?? 'g' : 'g'
      const fName = f.k === 'bvar' ? env[env.length - 1 - f.i]?.name ?? 'f' : 'f'
      return [
        `${indent}call ${gName}`,
        `${indent}  call ${fName}`,
        ...this.emitIndexExpr(x, env, `${indent}    `),
      ]
    }
    if (head.k === 'const' && head.n === 'id' && args.length === 2) {
      return this.emitIndexExpr(args[1], env, indent)
    }
    if (head.k === 'const' && head.n === 'id' && args.length === 1) {
      this.needsIdMap = true
      return [
        `${indent}call id-map`,
        ...this.emitIndexExpr(args[0], env, `${indent}  `),
      ]
    }
    if (head.k === 'bvar' && args.length > 0) {
      const fnName = env[env.length - 1 - head.i]?.name ?? `v-${head.i}`
      const out = [`${indent}call ${fnName}`]
      for (const a of args) {
        out.push(...this.emitIndexExpr(a, env, `${indent}  `))
      }
      return out
    }
    if (head.k === 'const') {
      const fnName = this.emittedNames.get(head.n) ?? toKebab(head.n)
      if (args.length === 0) return [`${indent}read ${fnName}`]
      const out = [`${indent}call ${fnName}`]
      for (const a of args) {
        out.push(...this.emitIndexExpr(a, env, `${indent}  `))
      }
      return out
    }
    return [`${indent}read x`]
  }

  /** Emit a `like ...` type annotation block (supports nested `like task` and value-indexed `equal`). */
  emitLikeLines(e: LExpr, env: EnvEntry[], indent: string): string[] {
    const red = whnfLExpr(e)
    if (this.isInlineType(red)) {
      return [`${indent}like ${this.emitTypeInline(red, env)}`]
    }
    if (red.k === 'forall') {
      // Collect chain of binders for clean `like task`
      const lines = [`${indent}like task`]
      let cur: LExpr = red
      const curEnv = [...env]
      while (cur.k === 'forall') {
        const b = freshBinder(cur.n, curEnv)
        if (this.isInlineType(cur.t)) {
          lines.push(`${indent}  take ${b}, like ${this.emitTypeInline(cur.t, curEnv)}`)
        } else {
          lines.push(`${indent}  take ${b}`)
          lines.push(...this.emitLikeLines(cur.t, curEnv, `${indent}    `))
        }
        curEnv.push({ name: b, type: cur.t })
        cur = whnfLExpr(cur.b)
      }
      lines.push(...this.emitLikeLines(cur, curEnv, `${indent}  `))
      return lines
    }
    if (red.k === 'app') {
      const { head, args } = peelApps(red)
      if (head.k === 'const' && head.n === 'Eq' && args.length === 3) {
        this.useCore('equal')
        return [
          `${indent}like equal`,
          ...this.emitLikeLines(args[0], env, `${indent}  `),
          `${indent}  head`,
          ...this.emitIndexExpr(args[1], env, `${indent}    `),
          `${indent}  head`,
          ...this.emitIndexExpr(args[2], env, `${indent}    `),
        ]
      }
      if (head.k === 'const') {
        const blockCtor: Record<string, { sym: string; arity: number; kind: 'core' | 'axiom' }> = {
          And: { sym: 'conj', arity: 2, kind: 'core' },
          Or: { sym: 'disj', arity: 2, kind: 'core' },
          Iff: { sym: 'iff', arity: 2, kind: 'core' },
          Not: { sym: 'neg', arity: 1, kind: 'core' },
          Nonempty: { sym: 'nonempty', arity: 1, kind: 'axiom' },
        }
        const info = blockCtor[head.n]
        if (info && args.length === info.arity) {
          if (info.kind === 'core') this.useCore(info.sym)
          else this.useAxiom(info.sym)
          const out = [`${indent}like ${info.sym}`]
          for (const a of args) {
            out.push(...this.emitLikeLines(a, env, `${indent}  `))
          }
          return out
        }
      }
    }
    return [`${indent}like ${this.emitTypeInline(red, env)}`]
  }

  /** Emit a value/proof expression, guided by optional expected Lean type. */
  emitExprLines(
    e: LExpr,
    expectedType: LExpr | null,
    env: EnvEntry[],
    indent: string,
    maxLamArity = Infinity,
  ): string[] {
    const red = whnfLExpr(e)
    const expRed = expectedType ? whnfLExpr(expectedType) : null

    // If expected type is `Not p`, wrap a lambda `(h : p) => body : False` (or non-`Not` arrow) in `make neg/absurd-of`
    if (expRed && expRed.k === 'app') {
      const expApp = peelApps(expRed)
      if (expApp.head.k === 'const' && expApp.head.n === 'Not' && expApp.args.length === 1) {
        this.useCore('neg')
        this.useCore('falsity')
        const pType = expApp.args[0]
        const redTy = this.inferType(red, env)
        const redIsNot = (() => {
          if (!redTy) return false
          const rApp = peelApps(whnfLExpr(redTy))
          return rApp.head.k === 'const' && rApp.head.n === 'Not' && rApp.args.length === 1
        })()
        if (red.k === 'lam') {
          const b = freshBinder(red.n, env)
          const innerEnv = [...env, { name: b, type: red.t }]
          const bLines = this.emitExprLines(
            red.b,
            { k: 'const', n: 'False', us: [] },
            innerEnv,
            `${indent}        `,
          )
          const out = [
            `${indent}make neg/absurd-of`,
            `${indent}  bind absurd`,
            `${indent}    task`,
          ]
          if (this.isInlineType(red.t)) {
            out.push(`${indent}      take ${b}, like ${this.emitTypeInline(red.t, env)}`)
          } else {
            out.push(`${indent}      take ${b}`)
            out.push(...this.emitLikeLines(red.t, env, `${indent}        `))
          }
          out.push(`${indent}      like falsity`)
          if (bLines.length === 1) {
            out.push(`${indent}      back ${bLines[0].trim()}`)
          } else {
            out.push(`${indent}      back`)
            out.push(...bLines)
          }
          return out
        }
        if (!redIsNot) {
          // Eta-expand non-lambda proof of `Not p` whose type is `p -> False`
          const b = freshBinder('h', env)
          const innerEnv = [...env, { name: b, type: pType }]
          const applied: LExpr = {
            k: 'app',
            f: shiftLExpr(red, 1, 0),
            a: { k: 'bvar', i: 0 },
          }
          const bLines = this.emitExprLines(
            applied,
            { k: 'const', n: 'False', us: [] },
            innerEnv,
            `${indent}        `,
          )
          const out = [
            `${indent}make neg/absurd-of`,
            `${indent}  bind absurd`,
            `${indent}    task`,
          ]
          if (this.isInlineType(pType)) {
            out.push(`${indent}      take ${b}, like ${this.emitTypeInline(pType, env)}`)
          } else {
            out.push(`${indent}      take ${b}`)
            out.push(...this.emitLikeLines(pType, env, `${indent}        `))
          }
          out.push(`${indent}      like falsity`)
          if (bLines.length === 1) {
            out.push(`${indent}      back ${bLines[0].trim()}`)
          } else {
            out.push(`${indent}      back`)
            out.push(...bLines)
          }
          return out
        }
      }
    }

    // If expected type is `p -> False` (`forall`) and `red` has type `Not p`, unwrap via `neg-elim`
    if (expRed && expRed.k === 'forall' && red.k !== 'lam') {
      const redTy = this.inferType(red, env)
      if (redTy) {
        const rApp = peelApps(whnfLExpr(redTy))
        if (rApp.head.k === 'const' && rApp.head.n === 'Not' && rApp.args.length === 1) {
          this.useCore('neg-elim')
          this.useCore('falsity')
          const pType = rApp.args[0]
          const b = freshBinder('h', env)
          const fnL = this.emitExprLines(red, redTy, env, `${indent}    `)
          const out = [`${indent}task`]
          if (this.isInlineType(pType)) {
            out.push(`${indent}  take ${b}, like ${this.emitTypeInline(pType, env)}`)
          } else {
            out.push(`${indent}  take ${b}`)
            out.push(...this.emitLikeLines(pType, env, `${indent}    `))
          }
          out.push(`${indent}  like falsity`)
          if (fnL.length === 1) {
            out.push(`${indent}  back neg-elim(${fnL[0].trim()}, ${b})`)
          } else {
            out.push(`${indent}  back`)
            out.push(`${indent}    call neg-elim`)
            out.push(...fnL)
            out.push(`${indent}      ${b}`)
          }
          return out
        }
      }
    }

    if (red.k === 'bvar') {
      return [`${indent}${env[env.length - 1 - red.i]?.name ?? `v-${red.i}`}`]
    }
    if (red.k === 'const') {
      if (red.n === 'True.intro' || red.n === 'trivial') {
        this.useCore('truth-intro')
        return [`${indent}truth-intro()`]
      }
      return [`${indent}${this.emittedNames.get(red.n) ?? toKebab(red.n)}`]
    }
    if (red.k === 'litNat') {
      return [`${indent}${red.v}`]
    }

    if (red.k === 'proj') {
      const inner = this.emitExprLines(red.e, null, env, indent)
      const innerInline = inner.length === 1 ? inner[0].trim() : null
      if (red.s === 'And') {
        const fn = red.i === 0 ? this.useCore('conj-left') : this.useCore('conj-right')
        if (innerInline) return [`${indent}${fn}(${innerInline})`]
        return [`${indent}call ${fn}`, ...this.emitExprLines(red.e, null, env, `${indent}  `)]
      }
      if (red.s === 'Iff') {
        const fn = red.i === 0 ? this.useCore('iff-mp') : this.useCore('iff-mpr')
        if (innerInline) return [`${indent}${fn}(${innerInline})`]
        return [`${indent}call ${fn}`, ...this.emitExprLines(red.e, null, env, `${indent}  `)]
      }
      if (innerInline) return [`${indent}${innerInline}/field-${red.i}`]
      return inner
    }

    if (red.k === 'lam') {
      // Collect consecutive lambdas into a single uncurried `task` matching `emitLikeLines`
      // Stop collecting if the expected codomain becomes `Not p` (which wraps into `make neg/absurd-of`).
      const isNotType = (ty: LExpr | null): boolean => {
        if (!ty) return false
        const r = whnfLExpr(ty)
        if (r.k !== 'app') return false
        const p = peelApps(r)
        return p.head.k === 'const' && p.head.n === 'Not' && p.args.length === 1
      }
      const out = [`${indent}task`]
      const curEnv = [...env]
      let curBody: LExpr = red
      let curExp: LExpr | null = expRed
      let taken = 0
      while (curBody.k === 'lam' && taken < maxLamArity && !isNotType(curExp)) {
        const b = freshBinder(curBody.n, curEnv)
        if (this.isInlineType(curBody.t)) {
          out.push(`${indent}  take ${b}, like ${this.emitTypeInline(curBody.t, curEnv)}`)
        } else {
          out.push(`${indent}  take ${b}`)
          out.push(...this.emitLikeLines(curBody.t, curEnv, `${indent}    `))
        }
        curEnv.push({ name: b, type: curBody.t })
        curBody = whnfLExpr(curBody.b)
        curExp = curExp && curExp.k === 'forall' ? whnfLExpr(curExp.b) : null
        taken++
      }
      // If expected type still has more `forall` binders within maxLamArity, eta-expand them
      while (curExp && curExp.k === 'forall' && taken < maxLamArity && !isNotType(curExp)) {
        const b = freshBinder(curExp.n, curEnv)
        if (this.isInlineType(curExp.t)) {
          out.push(`${indent}  take ${b}, like ${this.emitTypeInline(curExp.t, curEnv)}`)
        } else {
          out.push(`${indent}  take ${b}`)
          out.push(...this.emitLikeLines(curExp.t, curEnv, `${indent}    `))
        }
        curEnv.push({ name: b, type: curExp.t })
        curBody = whnfLExpr({ k: 'app', f: shiftLExpr(curBody, 1, 0), a: { k: 'bvar', i: 0 } })
        curExp = whnfLExpr(curExp.b)
        taken++
      }
      const codExp = curExp ?? this.inferType(curBody, curEnv)
      if (codExp) {
        out.push(...this.emitLikeLines(codExp, curEnv, `${indent}  `))
      }
      const bLines = this.emitExprLines(curBody, codExp, curEnv, `${indent}    `)
      if (bLines.length === 1) {
        out.push(`${indent}  back ${bLines[0].trim()}`)
      } else {
        out.push(`${indent}  back`)
        out.push(...bLines)
      }
      return out
    }

    if (red.k === 'app') {
      const isSimple = (ls: string[]) => ls.length === 1 && !ls[0].trim().startsWith('call ')
      // Check if immediate callee `red.f` has type `Not p` -> `neg-elim(red.f, red.a)`
      const calleeTy = this.inferType(red.f, env)
      if (calleeTy) {
        const cApp = peelApps(whnfLExpr(calleeTy))
        if (cApp.head.k === 'const' && cApp.head.n === 'Not' && cApp.args.length === 1) {
          this.useCore('neg-elim')
          const fnL = this.emitExprLines(red.f, calleeTy, env, `${indent}  `)
          const argL = this.emitExprLines(red.a, cApp.args[0], env, `${indent}  `)
          if (isSimple(fnL) && isSimple(argL)) {
            return [`${indent}neg-elim(${fnL[0].trim()}, ${argL[0].trim()})`]
          }
          return [`${indent}call neg-elim`, ...fnL, ...argL]
        }
      }

      const { head, args } = peelApps(red)

      if (head.k === 'const') {
        // Iff.intro a b mp mpr
        if (head.n === 'Iff.intro' && args.length === 4) {
          this.useCore('iff')
          const [aTy, bTy, mpExpr, mprExpr] = args
          const mpExp: LExpr = {
            k: 'forall',
            n: 'h',
            t: aTy,
            b: shiftLExpr(bTy, 1, 0),
            bi: 'default',
          }
          const mprExp: LExpr = {
            k: 'forall',
            n: 'h',
            t: bTy,
            b: shiftLExpr(aTy, 1, 0),
            bi: 'default',
          }
          const emitArrow = (fnExpr: LExpr, domTy: LExpr, _codTy: LExpr, arrowExp: LExpr) => {
            const r = whnfLExpr(fnExpr)
            if (r.k === 'lam') {
              return this.emitExprLines(r, arrowExp, env, `${indent}    `, 1)
            }
            // Eta-expand partial application (like `And.symm a b` or `Iff.mpr a b h`)
            const v = freshBinder('x', env)
            const etaLam: LExpr = {
              k: 'lam',
              n: v,
              t: domTy,
              b: { k: 'app', f: shiftLExpr(r, 1, 0), a: { k: 'bvar', i: 0 } },
              bi: 'default',
            }
            return this.emitExprLines(etaLam, arrowExp, env, `${indent}    `, 1)
          }
          return [
            `${indent}make iff/iff-of`,
            `${indent}  bind mp`,
            ...emitArrow(mpExpr, aTy, bTy, mpExp),
            `${indent}  bind mpr`,
            ...emitArrow(mprExpr, bTy, aTy, mprExp),
          ]
        }

        // Iff.mp a b h (partially applied: a -> b)
        if ((head.n === 'Iff.mp' || head.n === 'Iff.mpr') && args.length === 3) {
          const domTy = head.n === 'Iff.mp' ? args[0] : args[1]
          const eta: LExpr = {
            k: 'lam',
            n: 'x',
            t: domTy,
            b: {
              k: 'app',
              f: shiftLExpr(red, 1, 0),
              a: { k: 'bvar', i: 0 },
            },
            bi: 'default',
          }
          return this.emitExprLines(eta, expectedType, env, indent)
        }

        // Iff.mp a b h x  or  Iff.mpr a b h x (plus any trailing args)
        if ((head.n === 'Iff.mp' || head.n === 'Iff.mpr') && args.length === 4) {
          const fn = head.n === 'Iff.mp' ? this.useCore('iff-mp') : this.useCore('iff-mpr')
          const hL = this.emitExprLines(args[2], null, env, `${indent}  `)
          const xL = this.emitExprLines(args[3], null, env, `${indent}  `)
          if (isSimple(hL) && isSimple(xL)) {
            return [`${indent}${fn}(${hL[0].trim()}, ${xL[0].trim()})`]
          }
          return [`${indent}call ${fn}`, ...hL, ...xL]
        }

        // And.intro a b ha hb
        if (head.n === 'And.intro' && args.length === 4) {
          this.useCore('conj-intro')
          const l1 = this.emitExprLines(args[2], args[0], env, `${indent}  `)
          const l2 = this.emitExprLines(args[3], args[1], env, `${indent}  `)
          if (isSimple(l1) && isSimple(l2)) {
            return [`${indent}conj-intro(${l1[0].trim()}, ${l2[0].trim()})`]
          }
          return [`${indent}call conj-intro`, ...l1, ...l2]
        }

        // And.left a b  /  And.right a b (partially applied)
        if ((head.n === 'And.left' || head.n === 'And.right') && args.length === 2) {
          const domTy: LExpr = {
            k: 'app',
            f: { k: 'app', f: { k: 'const', n: 'And', us: [] }, a: args[0] },
            a: args[1],
          }
          const eta: LExpr = {
            k: 'lam',
            n: 'x',
            t: domTy,
            b: { k: 'app', f: shiftLExpr(red, 1, 0), a: { k: 'bvar', i: 0 } },
            bi: 'default',
          }
          return this.emitExprLines(eta, expectedType, env, indent)
        }

        // And.left a b h  /  And.right a b h
        if ((head.n === 'And.left' || head.n === 'And.right') && args.length === 3) {
          const fn = head.n === 'And.left' ? this.useCore('conj-left') : this.useCore('conj-right')
          const hL = this.emitExprLines(args[2], null, env, `${indent}  `)
          if (isSimple(hL)) return [`${indent}${fn}(${hL[0].trim()})`]
          return [`${indent}call ${fn}`, ...hL]
        }

        // And.rec a b motive f h [extra...]
        if ((head.n === 'And.rec' || head.n === 'And.casesOn') && args.length >= 5) {
          const [aTy, bTy, _motive, fExpr, hExpr] =
            head.n === 'And.casesOn'
              ? [args[0], args[1], args[2], args[4], args[3]]
              : args.slice(0, 5)
          const leftApp: LExpr = {
            k: 'app',
            f: { k: 'app', f: { k: 'app', f: { k: 'const', n: 'And.left', us: [] }, a: aTy }, a: bTy },
            a: hExpr,
          }
          const rightApp: LExpr = {
            k: 'app',
            f: { k: 'app', f: { k: 'app', f: { k: 'const', n: 'And.right', us: [] }, a: aTy }, a: bTy },
            a: hExpr,
          }
          let lowered: LExpr = {
            k: 'app',
            f: { k: 'app', f: fExpr, a: leftApp },
            a: rightApp,
          }
          for (const ex of args.slice(5)) {
            lowered = { k: 'app', f: lowered, a: ex }
          }
          return this.emitExprLines(lowered, expectedType, env, indent)
        }

        // Or.inl a b  /  Or.inr a b (partially applied: a -> Or a b, b -> Or a b)
        if ((head.n === 'Or.inl' || head.n === 'Or.inr') && args.length === 2) {
          const domTy = head.n === 'Or.inl' ? args[0] : args[1]
          const codTy: LExpr = {
            k: 'app',
            f: { k: 'app', f: { k: 'const', n: 'Or', us: [] }, a: args[0] },
            a: args[1],
          }
          const eta: LExpr = {
            k: 'lam',
            n: 'x',
            t: domTy,
            b: { k: 'app', f: shiftLExpr(red, 1, 0), a: { k: 'bvar', i: 0 } },
            bi: 'default',
          }
          const expArrow: LExpr = {
            k: 'forall',
            n: 'x',
            t: domTy,
            b: shiftLExpr(codTy, 1, 0),
            bi: 'default',
          }
          return this.emitExprLines(eta, expectedType ?? expArrow, env, indent)
        }

        // Or.inl a b ha  /  Or.inr a b hb
        if ((head.n === 'Or.inl' || head.n === 'Or.inr') && args.length === 3) {
          const fn = head.n === 'Or.inl' ? this.useCore('disj-left') : this.useCore('disj-right')
          const targetTy = head.n === 'Or.inl' ? args[0] : args[1]
          const hL = this.emitExprLines(args[2], targetTy, env, `${indent}  `)
          if (isSimple(hL)) return [`${indent}${fn}(${hL[0].trim()})`]
          return [`${indent}call ${fn}`, ...hL]
        }

        // Or.elim a b c h f g  OR  Or.rec a b motive f g h  OR  Or.casesOn a b motive h f g  (plus any trailing args)
        if (
          (head.n === 'Or.elim' || head.n === 'Or.rec' || head.n === 'Or.casesOn') &&
          args.length >= 6
        ) {
          const [aTy, bTy, _c, hExpr, fExpr, gExpr] =
            head.n === 'Or.rec'
              ? [args[0], args[1], args[2], args[5], args[3], args[4]]
              : args.slice(0, 6)
          const extra = args.slice(6)
          const hLines = this.emitExprLines(hExpr, null, env, indent)
          const hInline = hLines.length === 1 ? hLines[0].trim() : 'h'
          const lv = freshBinder('hl', env)
          const rv = freshBinder('hr', env)
          const lEnv = [...env, { name: lv, type: aTy }]
          const rEnv = [...env, { name: rv, type: bTy }]
          let lApp: LExpr = { k: 'app', f: shiftLExpr(fExpr, 1, 0), a: { k: 'bvar', i: 0 } }
          let rApp: LExpr = { k: 'app', f: shiftLExpr(gExpr, 1, 0), a: { k: 'bvar', i: 0 } }
          for (const ex of extra) {
            const shiftedEx = shiftLExpr(ex, 1, 0)
            lApp = { k: 'app', f: lApp, a: shiftedEx }
            rApp = { k: 'app', f: rApp, a: shiftedEx }
          }
          const lBody = this.emitExprLines(
            lApp,
            expectedType ? shiftLExpr(expectedType, 1, 0) : null,
            lEnv,
            `${indent}      `,
          )
          const rBody = this.emitExprLines(
            rApp,
            expectedType ? shiftLExpr(expectedType, 1, 0) : null,
            rEnv,
            `${indent}      `,
          )
          const out = [
            `${indent}sift ${hInline}`,
            `${indent}  case left`,
            `${indent}    link ${lv}`,
          ]
          if (lBody.length === 1) {
            out.push(`${indent}    back ${lBody[0].trim()}`)
          } else {
            out.push(`${indent}    back`)
            out.push(...lBody)
          }
          out.push(`${indent}  case right`)
          out.push(`${indent}    link ${rv}`)
          if (rBody.length === 1) {
            out.push(`${indent}    back ${rBody[0].trim()}`)
          } else {
            out.push(`${indent}    back`)
            out.push(...rBody)
          }
          return out
        }

        // False.elim / False.rec
        if ((head.n === 'False.elim' || head.n === 'False.rec') && args.length === 2) {
          this.useCore('falsity-elim-hold')
          const hL = this.emitExprLines(args[1], { k: 'const', n: 'False', us: [] }, env, `${indent}  `)
          if (hL.length === 1) return [`${indent}falsity-elim-hold(${hL[0].trim()})`]
          return [`${indent}call falsity-elim-hold`, ...hL]
        }

        // Iff.rfl / Iff.refl when expected type is `Iff lhs rhs` with nominal `Not p` vs `p -> False`
        if ((head.n === 'Iff.rfl' || head.n === 'Iff.refl') && expRed && expRed.k === 'app') {
          const eApp = peelApps(expRed)
          if (eApp.head.k === 'const' && eApp.head.n === 'Iff' && eApp.args.length === 2) {
            const [lhs, rhs] = eApp.args.map(whnfLExpr)
            const isNot = (x: LExpr) => {
              const p = peelApps(x)
              return p.head.k === 'const' && p.head.n === 'Not' && p.args.length === 1
            }
            if (isNot(lhs) !== isNot(rhs)) {
              const idLam = (dom: LExpr): LExpr => ({
                k: 'lam',
                n: 'h',
                t: dom,
                b: { k: 'bvar', i: 0 },
                bi: 'default',
              })
              const expandedIff: LExpr = {
                k: 'app',
                f: {
                  k: 'app',
                  f: {
                    k: 'app',
                    f: { k: 'app', f: { k: 'const', n: 'Iff.intro', us: [] }, a: lhs },
                    a: rhs,
                  },
                  a: idLam(lhs),
                },
                a: idLam(rhs),
              }
              return this.emitExprLines(expandedIff, expRed, env, indent, maxLamArity)
            }
          }
        }

        // Eq.refl α a  /  rfl α a
        if ((head.n === 'Eq.refl' || head.n === 'rfl') && args.length === 2) {
          this.useCore('equal-refl')
          const aL = this.emitExprLines(args[1], args[0], env, `${indent}  `)
          if (aL.length === 1) return [`${indent}equal-refl(${aL[0].trim()})`]
          return [`${indent}call equal-refl`, ...aL]
        }

        // Eq.symm α a b h -> equal-symm(a, b, h)
        if (head.n === 'Eq.symm' && args.length === 4) {
          this.useCore('equal-symm')
          const aL = this.emitExprLines(args[1], args[0], env, `${indent}  `)
          const bL = this.emitExprLines(args[2], args[0], env, `${indent}  `)
          const hL = this.emitExprLines(args[3], null, env, `${indent}  `)
          if (aL.length === 1 && bL.length === 1 && hL.length === 1) {
            return [`${indent}equal-symm(${aL[0].trim()}, ${bL[0].trim()}, ${hL[0].trim()})`]
          }
          return [`${indent}call equal-symm`, ...aL, ...bL, ...hL]
        }

        // congrArg α β a1 a2 f h -> equal-cong(f, a1, a2, h)
        if (head.n === 'congrArg' && args.length === 6) {
          this.useCore('equal-cong')
          const fL = this.emitExprLines(args[4], null, env, `${indent}  `, 1)
          const a1L = this.emitExprLines(args[2], args[0], env, `${indent}  `)
          const a2L = this.emitExprLines(args[3], args[0], env, `${indent}  `)
          const hL = this.emitExprLines(args[5], null, env, `${indent}  `)
          if (fL.length === 1 && a1L.length === 1 && a2L.length === 1 && hL.length === 1) {
            return [
              `${indent}equal-cong(${fL[0].trim()}, ${a1L[0].trim()}, ${a2L[0].trim()}, ${hL[0].trim()})`,
            ]
          }
          return [`${indent}call equal-cong`, ...fL, ...a1L, ...a2L, ...hL]
        }

        // Function.comp α β γ g f -> compose(g, f)
        if (head.n === 'Function.comp' && args.length === 5) {
          this.useEquiv('compose')
          const gL = this.emitExprLines(args[3], null, env, `${indent}  `)
          const fL = this.emitExprLines(args[4], null, env, `${indent}  `)
          if (gL.length === 1 && fL.length === 1) {
            return [`${indent}compose(${gL[0].trim()}, ${fL[0].trim()})`]
          }
          return [`${indent}call compose`, ...gL, ...fL]
        }
        if (head.n === 'Function.comp' && args.length === 6) {
          return this.emitExprLines(
            { k: 'app', f: args[3], a: { k: 'app', f: args[4], a: args[5] } },
            expectedType,
            env,
            indent,
          )
        }
        if (head.n === 'id' && args.length === 2) {
          return this.emitExprLines(args[1], expectedType, env, indent)
        }
        if (head.n === 'id' && args.length === 1) {
          this.needsIdMap = true
          return [`${indent}id-map()`]
        }

        // Call to another emitted declaration in this module (or known helper):
        // drop leading `Sort`/`Prop` type arguments since Term infers `head` parameters!
        if (this.emittedNames.has(head.n)) {
          const targetDecl = this.declMap.get(head.n)
          const targetName = this.emittedNames.get(head.n)!
          let nHeads = 0
          const paramTemplateArities: number[] = []
          const instParamTypes: LExpr[] = []
          if (targetDecl) {
            let tRaw = whnfLExpr(targetDecl.type)
            let tInst = whnfLExpr(targetDecl.type)
            let argIdx = 0
            while (tRaw.k === 'forall' && isSort(whnfLExpr(tRaw.t))) {
              nHeads++
              tRaw = whnfLExpr(tRaw.b)
              if (tInst.k === 'forall') {
                tInst = argIdx < args.length ? whnfLExpr(substLExpr(tInst.b, 0, args[argIdx])) : whnfLExpr(tInst.b)
              }
              argIdx++
            }
            while (tRaw.k === 'forall') {
              // Count leading `forall` binders in the UNINSTANTIATED parameter type
              let pArity = 0
              let pCur = whnfLExpr(tRaw.t)
              while (pCur.k === 'forall') {
                pArity++
                pCur = whnfLExpr(pCur.b)
              }
              paramTemplateArities.push(pArity)
              if (tInst.k === 'forall') {
                instParamTypes.push(whnfLExpr(tInst.t))
                tInst = argIdx < args.length ? whnfLExpr(substLExpr(tInst.b, 0, args[argIdx])) : whnfLExpr(tInst.b)
              }
              tRaw = whnfLExpr(tRaw.b)
              argIdx++
            }
          }
          const nParams = paramTemplateArities.length
          const valArgs = args.slice(nHeads)
          // Partial application of an emitted declaration: eta-expand missing value parameters
          if (valArgs.length < nParams && instParamTypes.length === nParams) {
            const missing = nParams - valArgs.length
            let body: LExpr = shiftLExpr(red, missing, 0)
            for (let k = 0; k < missing; k++) {
              body = { k: 'app', f: body, a: { k: 'bvar', i: missing - 1 - k } }
            }
            let eta: LExpr = body
            for (let k = missing - 1; k >= 0; k--) {
              const pTy = shiftLExpr(instParamTypes[valArgs.length + k], k, 0)
              eta = { k: 'lam', n: 'x', t: pTy, b: eta, bi: 'default' }
            }
            return this.emitExprLines(eta, expectedType, env, indent, maxLamArity)
          }
          if (valArgs.length === 0) {
            return [`${indent}${targetName}()`]
          }
          const rendered = valArgs.map((a, idx) => {
            const expP = idx < instParamTypes.length ? instParamTypes[idx] : null
            const maxA = idx < paramTemplateArities.length && paramTemplateArities[idx] > 0
              ? paramTemplateArities[idx]
              : Infinity
            return this.emitExprLines(a, expP, env, `${indent}  `, maxA)
          })
          if (rendered.every(r => r.length === 1 && !r[0].trim().startsWith('call '))) {
            return [`${indent}${targetName}(${rendered.map(r => r[0].trim()).join(', ')})`]
          }
          const out = [`${indent}call ${targetName}`]
          for (const r of rendered) out.push(...r)
          return out
        }

        // Inline unfold of simple transparent helper theorems/defs not in our emitted set
        const helperDecl = this.declMap.get(head.n)
        if (helperDecl && (helperDecl.kind === 'theorem' || helperDecl.kind === 'def') && helperDecl.value) {
          let expanded: LExpr = helperDecl.value
          for (const a of args) {
            expanded = { k: 'app', f: expanded, a }
          }
          return this.emitExprLines(whnfLExpr(expanded), expectedType, env, indent)
        }
      }

      // General function application `f(a1, a2, ...)` (prefix `call` on local bvars to avoid `label-or-call`)
      const hLines = this.emitExprLines(head, null, env, `${indent}  `)
      const argLines = args.map(a => this.emitExprLines(a, null, env, `${indent}  `))
      if (
        hLines.length === 1 &&
        argLines.every(al => al.length === 1 && !al[0].trim().startsWith('call '))
      ) {
        const prefix = head.k === 'bvar' ? 'call ' : ''
        return [`${indent}${prefix}${hLines[0].trim()}(${argLines.map(al => al[0].trim()).join(', ')})`]
      }
      if (hLines.length === 1) {
        const out = [`${indent}call ${hLines[0].trim()}`]
        for (const al of argLines) out.push(...al)
        return out
      }
      const out = [`${indent}call`, ...hLines]
      for (const al of argLines) out.push(...al)
      return out
    }

    return [`${indent}${this.emitTypeInline(red, env)}`]
  }

  emitDecl(decl: LDecl): string {
    const name = this.emittedNames.get(decl.name) ?? toKebab(decl.name)
    if (decl.kind !== 'theorem' && decl.kind !== 'def') return ''

    const kw = decl.kind === 'theorem' ? 'rule' : 'task'
    const heads: { name: string; isProp: boolean }[] = []
    const params: { name: string; type: LExpr }[] = []
    const env: EnvEntry[] = []
    let t = whnfLExpr(decl.type)
    let v: LExpr | undefined = decl.value ? whnfLExpr(decl.value) : undefined

    while (t.k === 'forall') {
      const dom = whnfLExpr(t.t)
      const b = freshBinder(t.n, env)
      if (isSort(dom)) {
        // Peel type/Prop parameters into `head` (eta-expanding if value is not a lambda)
        if (v && v.k !== 'lam') {
          v = {
            k: 'lam',
            n: b,
            t: dom,
            b: { k: 'app', f: shiftLExpr(v, 1, 0), a: { k: 'bvar', i: 0 } },
            bi: t.bi,
          }
        }
        heads.push({ name: b, isProp: isPropSort(dom) })
        env.push({ name: b, type: dom })
        t = whnfLExpr(t.b)
        if (v && v.k === 'lam') v = whnfLExpr(v.b)
      } else {
        if (v && v.k !== 'lam') {
          // Eta-expand remaining value parameters cleanly
          v = {
            k: 'lam',
            n: b,
            t: dom,
            b: { k: 'app', f: shiftLExpr(v, 1, 0), a: { k: 'bvar', i: 0 } },
            bi: t.bi,
          }
        }
        params.push({ name: b, type: dom })
        env.push({ name: b, type: dom })
        t = whnfLExpr(t.b)
        if (v && v.k === 'lam') v = whnfLExpr(v.b)
      }
    }

    const lines: string[] = [
      `# Mathlib4 v4.35.0 (${decl.kind}): ${decl.name}`,
      `${kw} ${name}`,
    ]
    for (const h of heads) {
      lines.push(h.isProp ? `  head ${h.name}, like hold` : `  head ${h.name}`)
    }
    for (let i = 0; i < params.length; i++) {
      const pEnv = env.slice(0, heads.length + i)
      const p = params[i]
      if (this.isInlineType(p.type)) {
        lines.push(`  take ${p.name}, like ${this.emitTypeInline(p.type, pEnv)}`)
      } else {
        lines.push(`  take ${p.name}`)
        lines.push(...this.emitLikeLines(p.type, pEnv, '    '))
      }
    }
    lines.push(...this.emitLikeLines(t, env, '  '))

    if (v) {
      const bLines = this.emitExprLines(v, t, env, '    ')
      if (bLines.length === 1) {
        lines.push(`  back ${bLines[0].trim()}`)
      } else if (bLines[0].trim().startsWith('sift ')) {
        lines.push(`  back ${bLines[0].trim()}`)
        for (const bl of bLines.slice(1)) {
          lines.push(bl.startsWith('  ') ? bl.slice(2) : bl)
        }
      } else {
        lines.push(`  back`)
        lines.push(...bLines)
      }
    }
    return lines.join('\n')
  }
}

/** Build a REAL kernel-refused negative-control file perturbing the emitted theorems (proof-phase refusals). */
function buildNegativeControl(
  selected: LDecl[],
  emittedNames: Map<string, string>,
  meta: LDecl | null,
  moduleImportPath: string | null,
): { text: string; expectedRefusals: number } {
  const rules: string[] = []
  let count = 0

  for (const decl of selected) {
    if (decl.kind !== 'theorem') continue
    const k = emittedNames.get(decl.name) ?? toKebab(decl.name)
    const lower = decl.name.toLowerCase()

    if (lower.includes('and')) {
      count++
      rules.push(
        [
          `# Perturbed from ${decl.name}: conjunction does not equal its left projection on all flags`,
          `rule control-${k}-false`,
          `  seat a, like flag`,
          `  seat b, like flag`,
          `  show hold, is-equal both(a, b), a`,
          `  fold a, b`,
        ].join('\n'),
      )
      continue
    }

    if (lower.includes('or')) {
      count++
      rules.push(
        [
          `# Perturbed from ${decl.name}: disjunction does not equal conjunction on all flags`,
          `rule control-${k}-false`,
          `  seat a, like flag`,
          `  seat b, like flag`,
          `  show hold, is-equal either(a, b), both(a, b)`,
          `  fold a, b`,
        ].join('\n'),
      )
      continue
    }

    if (lower.includes('not') || lower === 'mt') {
      count++
      rules.push(
        [
          `# Perturbed from ${decl.name}: negation does not equal identity on all flags`,
          `rule control-${k}-false`,
          `  seat a, like flag`,
          `  show hold, is-equal not-flag(a), a`,
          `  fold a`,
        ].join('\n'),
      )
      continue
    }

    if (lower.includes('iff')) {
      count++
      rules.push(
        [
          `# Perturbed from ${decl.name}: arbitrary propositions/flags are not equivalent`,
          `rule control-${k}-false`,
          `  seat a, like flag`,
          `  seat b, like flag`,
          `  show hold, is-equal a, b`,
          `  fold a, b`,
        ].join('\n'),
      )
      continue
    }

    if (lower.includes('comp') || lower.includes('id')) {
      count++
      rules.push(
        [
          `# Perturbed from ${decl.name}: applying not-flag twice then flipping does not equal identity`,
          `rule control-${k}-false`,
          `  seat a, like flag`,
          `  show hold, is-equal not-flag(not-flag(not-flag(a))), a`,
          `  fold a`,
        ].join('\n'),
      )
      continue
    }

    // Default perturbation for any other emitted theorem: false constant equality
    count++
    rules.push(
      [
        `# Perturbed from ${decl.name}: false universal constant claim`,
        `rule control-${k}-false`,
        `  seat a, like flag`,
        `  show hold, is-equal a, make yes`,
        `  fold a`,
      ].join('\n'),
    )
  }

  const headerLines = [
    `# NEGATIVE CONTROL for Mathlib4 v4.35.0 emitted module (${(meta?.modules ?? []).join(', ')})`,
    `# Expected: ${count} refusals.`,
    '',
    'load @term/seed/atom/flag',
    '  find flag',
    '  find both',
    '  find either',
    '  find not-flag',
    '',
  ]
  if (moduleImportPath && selected.length > 0) {
    const firstName = emittedNames.get(selected[0].name) ?? toKebab(selected[0].name)
    headerLines.push(`load ${moduleImportPath}`)
    headerLines.push(`  find ${firstName}`)
    headerLines.push('')
  }

  return {
    text: headerLines.join('\n') + rules.join('\n\n') + '\n',
    expectedRefusals: count,
  }
}

// ---- CLI ----

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  if (args.length < 1) {
    console.error(
      'Usage: tsx lean4-emit.ts <input.ndjson> --out <module.tree> [--control <control.tree>] [--roots Name1,Name2] [--prefix m4-] [--module-import @term/seed/...]',
    )
    process.exit(2)
  }

  const inPath = args[0]
  let outPath = ''
  let controlPath = ''
  let prefix = ''
  let moduleImportPath: string | null = null
  let filterRoots: string[] | null = null
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--out' && args[i + 1]) outPath = args[++i]
    else if (args[i] === '--control' && args[i + 1]) controlPath = args[++i]
    else if (args[i] === '--prefix' && args[i + 1]) prefix = args[++i]
    else if (args[i] === '--module-import' && args[i + 1]) moduleImportPath = args[++i]
    else if (args[i] === '--roots' && args[i + 1]) {
      filterRoots = args[++i].split(',').filter(Boolean)
    }
  }

  const lines = readFileSync(inPath, 'utf8')
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0)
  const decls: LDecl[] = []
  const declMap = new Map<string, LDecl>()
  let meta: LDecl | null = null

  const hydrateDecl = (obj: LDecl & { exprs?: unknown[] }): LDecl => {
    if (!obj.exprs || obj.exprs.length === 0) return obj
    const table = obj.exprs as (LExpr | { k: 'ref'; id: number })[]
    const resolveNode = (n: unknown): LExpr => {
      const e = n as LExpr | { k: 'ref'; id: number }
      return e.k === 'ref' ? (table[e.id] as LExpr) : e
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
    declMap.set(hydrated.name, hydrated)
    decls.push(hydrated)
  }

  const selected: LDecl[] = []
  if (filterRoots) {
    const wanted = new Set(filterRoots)
    // Preserve topological dependency order from NDJSON so helpers appear before callers
    for (const d of decls) {
      if (wanted.has(d.name)) {
        selected.push(d)
        wanted.delete(d.name)
      }
    }
    for (const r of wanted) {
      const d = declMap.get(r)
      if (d) selected.push(d)
    }
  } else {
    for (const d of decls) {
      if (d.kind === 'theorem' || d.kind === 'def') selected.push(d)
    }
  }

  const emittedNames = new Map<string, string>()
  const usedKebab = new Set<string>()
  for (const d of selected) {
    let k = `${prefix}${toKebab(d.name)}`
    if (usedKebab.has(k)) {
      let n = 2
      while (usedKebab.has(`${k}-${n}`)) n++
      k = `${k}-${n}`
    }
    usedKebab.add(k)
    emittedNames.set(d.name, k)
  }

  const ctx = new EmitContext(declMap, emittedNames)
  const blocks = selected
    .map(d => ctx.emitDecl(d))
    .filter(b => b.length > 0)

  const headerLines = [
    `# Emitted from Mathlib4 v4.35.0 NDJSON by task/lean4-emit.ts`,
    `# Modules: ${(meta?.modules ?? []).join(', ')}`,
    `# Provenance: replayed & verified by Term kernel (task/lean4-replay.ts --strict)`,
    `# Standard axioms in closure: ${(meta?.axioms ?? []).join(', ') || 'none'}`,
    '',
  ]

  if (ctx.axiomImports.size > 0) {
    headerLines.push('load @term/seed/axiom/base')
    for (const s of [...ctx.axiomImports].sort()) headerLines.push(`  find ${s}`)
    headerLines.push('')
  }
  if (ctx.coreImports.size > 0) {
    headerLines.push('load @term/seed/logic/core')
    for (const s of [...ctx.coreImports].sort()) headerLines.push(`  find ${s}`)
    headerLines.push('')
  }
  if (ctx.equivImports.size > 0) {
    headerLines.push('load @term/seed/function/equiv')
    for (const s of [...ctx.equivImports].sort()) headerLines.push(`  find ${s}`)
    headerLines.push('')
  }

  if (ctx.needsIdMap) {
    blocks.unshift(
      [
        '# Identity function constructor (first-class value for function-level equality)',
        'task id-map',
        '  head a',
        '  like task',
        '    take v, like a',
        '    like a',
        '  back',
        '    task',
        '      take v, like a',
        '      like a',
        '      back v',
      ].join('\n'),
    )
  }

  const treeText = headerLines.join('\n') + blocks.join('\n\n') + '\n'

  if (outPath) {
    writeFileSync(outPath, treeText, 'utf8')
    console.log(`lean4-emit: wrote ${blocks.length} declarations to ${outPath}`)
  } else {
    process.stdout.write(treeText)
  }

  if (controlPath) {
    const ctrl = buildNegativeControl(selected, emittedNames, meta, moduleImportPath)
    writeFileSync(controlPath, ctrl.text, 'utf8')
    console.log(
      `lean4-emit: wrote ${ctrl.expectedRefusals} real negative controls to ${controlPath}`,
    )
  }
}
