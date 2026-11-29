#!/usr/bin/env node
// Batch proof checker for @term/seed .tree files on M3 Pro.
// Usage:
//   node task/check-files.mjs [--cli ../mathlib-p0/host/line.js] [--concurrency 3] [--audit-open] <file1> <file2> ...

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
let cli = '../mathlib-p0/host/line.js'
let concurrency = 3
let auditOpen = false
const files = []

for (let i = 0; i < args.length; i++) {
  const a = args[i]
  if (a === '--cli' && args[i + 1]) {
    cli = args[++i]
  } else if (a === '--concurrency' && args[i + 1]) {
    concurrency = Math.max(1, Number(args[++i]) || 1)
  } else if (a === '--audit-open') {
    auditOpen = true
  } else if (a === '--list' && args[i + 1]) {
    const raw = readFileSync(args[++i], 'utf8')
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (trimmed && !trimmed.startsWith('#')) files.push(trimmed)
    }
  } else {
    files.push(a)
  }
}

if (files.length === 0) {
  console.error('Usage: node task/check-files.mjs [--cli <path>] [--concurrency N] [--audit-open] <files...>')
  process.exit(2)
}

function runOne(file) {
  return new Promise(resolve => {
    const t0 = Date.now()
    if (auditOpen) {
      const src = readFileSync(file, 'utf8')
      const openMatch = src.match(/^\s*mark\s+open\b/m)
      if (openMatch) {
        resolve({
          file,
          ok: false,
          ms: Date.now() - t0,
          out: 'AUDIT FAIL: contains `mark open` claim',
        })
        return
      }
    }
    const child = spawn(process.execPath, [cli, 'test', file, '--plain'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    child.stdout.on('data', d => {
      out += d.toString()
    })
    child.stderr.on('data', d => {
      out += d.toString()
    })
    child.on('close', code => {
      resolve({
        file,
        ok: code === 0,
        ms: Date.now() - t0,
        out: out.trim(),
      })
    })
  })
}

const results = new Array(files.length)
let next = 0

async function worker() {
  while (true) {
    const idx = next++
    if (idx >= files.length) break
    const res = await runOne(files[idx])
    results[idx] = res
    const tag = res.ok ? 'PASS' : 'FAIL'
    console.log(`${tag}  ${String(res.ms).padStart(5)}ms  ${res.file}`)
    if (!res.ok) {
      console.log('--- output ---')
      console.log(res.out)
      console.log('--------------')
    }
  }
}

const tStart = Date.now()
await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, () => worker()))

const passed = results.filter(r => r.ok).length
const failed = results.length - passed
const totalMs = Date.now() - tStart
console.log(`\nsummary: ${passed}/${results.length} passed, ${failed} failed in ${totalMs}ms`)
if (failed > 0) {
  process.exit(1)
}
