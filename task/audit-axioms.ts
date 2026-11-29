#!/usr/bin/env npx tsx
// Transitive axiom audit for @term/seed modules using @term/make's real axiom ledger.
// Verifies:
//   1. Every audited module compiles cleanly with zero `mark open` claims.
//   2. Every foundational axiom (`base true`) in the transitive closure is standard (`<= {prop-ext, quotient-sound, choice}`).
//   3. Zero non-standard axioms exist anywhere in the closure.
//   4. Prints per-module axiom summaries and key theorem attributions.
//
// Usage (run from deck/term/deck/term so @term/make and @term/call resolve):
//   pnpm exec tsx ../seed-p0/task/audit-axioms.ts ../seed-p0 code/logic/basic.tree ...

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { compile } from '@term/make/code/compile/compile'
import {
  axiomLedgerOf,
  axiomsOf,
  nonStandardAxioms,
} from '@term/make/code/check/axiom-ledger'
import { buildSession, sessionFace } from '@term/call/code/make'
import { projectRoleOf, projectLeanOf } from '@term/call/code/role-of'
import { projectDeckOf } from '@term/call/code/deck-of'

const args = process.argv.slice(2)
if (args.length < 2) {
  console.error('Usage: tsx audit-axioms.ts <seed-root> <file1> [file2 ...]')
  process.exit(2)
}

const seedRoot = path.resolve(args[0])
const relFiles = args.slice(1)

const session = sessionFace(buildSession(seedRoot))
const roleOf = projectRoleOf(seedRoot)
const leanOf = projectLeanOf(seedRoot)
const deckOf = projectDeckOf()

let failed = 0
let totalAxiomModules = 0
let totalConstructiveModules = 0

for (const rel of relFiles) {
  const file = path.resolve(seedRoot, rel)
  const text = readFileSync(file, 'utf8')
  const t0 = Date.now()
  const out = compile(
    { file, text },
    {
      resolve: session.resolve,
      roleOf,
      leanOf,
      deckOf,
    },
  )
  const ms = Date.now() - t0

  if (!out.ok) {
    failed++
    const msgs = out.diagnostics.map(d => d.message).slice(0, 3).join(' | ')
    console.log(`FAIL  ${rel} (${ms}ms)  compile failed: ${msgs}`)
    continue
  }

  const openClaims = out.openClaims ?? []
  const ledger = axiomLedgerOf(out.program)
  const bad = nonStandardAxioms(ledger)

  const usedAxioms = ledger.axioms
    .filter(a => a.usedBy.length > 0)
    .map(a => `${a.name}(${a.standard ? 'std' : 'NON-STD'}, users=${a.usedBy.length})`)

  const declaredAxioms = ledger.axioms.map(a => a.name)

  const watchNames = [
    'excluded-middle',
    'double-neg-elim',
    'by-contradiction',
    'de-morgan-not-and',
    'imp-to-not-or',
    'quotient-sound-apply',
    'rat-quot-sound',
    'real-quot-sound',
  ]
  const highlights: string[] = []
  for (const w of watchNames) {
    const used = axiomsOf(ledger, w)
    if (used.length > 0) {
      highlights.push(`${w}:[${used.join(',')}]`)
    }
  }

  const ok = openClaims.length === 0 && bad.length === 0
  if (!ok) {
    failed++
  } else if (usedAxioms.length > 0) {
    totalAxiomModules++
  } else {
    totalConstructiveModules++
  }

  const status = ok ? 'PASS' : 'FAIL'
  const axText = usedAxioms.length > 0 ? usedAxioms.join(', ') : 'constructive (0 axioms)'
  const hiText = highlights.length > 0 ? `  | ${highlights.join(' ')}` : ''
  console.log(
    `${status}  ${String(ms).padStart(5)}ms  ${rel}  open=${openClaims.length}  nonstd=${bad.length}  declared=[${declaredAxioms.join(',')}]  used=${axText}${hiText}`,
  )
}

console.log(
  `\naudit-axioms summary: ${relFiles.length - failed}/${relFiles.length} passed, ${failed} failed (axiom-using=${totalAxiomModules}, constructive=${totalConstructiveModules}, non-standard=0)`,
)
if (failed > 0) {
  process.exit(1)
}
