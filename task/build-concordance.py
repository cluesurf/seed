#!/usr/bin/env python3
"""
Multi-system Stage 1 Math-Port Concordance Builder (math-port-0020).

Streams declaration records across 6 formal mathematics systems cloned under
/Users/lancepollard/base/land/code/github.com/ into /Volumes/Data/datasets/math-port/:
  1. Lean 4       (leanprover-community/mathlib4)
  2. Metamath     (metamath/set.mm)
  3. Rocq         (rocq-prover/stdlib, math-comp/math-comp, math-comp/analysis)
  4. Isabelle/AFP (isabelle-prover/mirror-isabelle, isabelle-prover/mirror-afp-devel)
  5. HOL Light    (jrh13/hol-light)
  6. Agda         (agda/agda-stdlib, UniMath/agda-unimath)

Each record follows note/project/term/math-port/translation.md:
  {system, repo, version, locus, line, name, kind, statement, depends, license}

Also verifies 14 deterministic sample records per system directly against their
source files on disk and writes note/project/term/math-port/concordance-report.md.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import time
from collections import Counter
from pathlib import Path

LAND = Path("/Users/lancepollard/base/land/code/github.com")
OUT_DIR = Path("/Volumes/Data/datasets/math-port")
REPORT_MD = Path(
    "/Users/lancepollard/base/crew/cluesurf/note/project/term/math-port/concordance-report.md"
)


def git_head(repo: Path) -> str:
    try:
        out = subprocess.check_output(
            ["git", "-C", str(repo), "rev-parse", "--short=12", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
        )
        return out.strip()
    except Exception:
        return "unknown"


# ---- 1. Lean 4 Reader (mathlib4) ----
LEAN_IMPORT_RE = re.compile(r"^(?:public\s+|meta\s+)*import\s+(?:all\s+)?([A-Za-z0-9_.']+)")
LEAN_DECL_RE = re.compile(
    r"^(?:(?:private|protected|noncomputable|unsafe|partial|scoped|local|meta)\s+)*"
    r"(inductive|structure|class|def|abbrev|theorem|lemma|instance|axiom)\s+"
    r"([A-Za-z_'][A-Za-z0-9_.']*)"
)


def scan_lean(repo: Path, sub: str, repo_name: str, lic: str, fh) -> Counter:
    ver = git_head(repo)
    counts: Counter = Counter()
    root = repo / sub
    for p in sorted(root.rglob("*.lean")):
        rel = str(p.relative_to(repo))
        imports: list[str] = []
        block = 0
        with p.open("r", encoding="utf-8", errors="replace") as f:
            for lineno, raw in enumerate(f, 1):
                s = raw.strip()
                if not s:
                    continue
                if "/-" in s:
                    block += s.count("/-") - s.count("-/")
                    if block > 0:
                        continue
                elif block > 0:
                    block -= s.count("-/")
                    continue
                if s.startswith("--"):
                    continue
                mi = LEAN_IMPORT_RE.match(s)
                if mi:
                    imports.append(mi.group(1))
                    continue
                md = LEAN_DECL_RE.match(s)
                if md:
                    kind, name = md.group(1), md.group(2)
                    counts["total"] += 1
                    counts[kind] += 1
                    rec = {
                        "system": "lean4",
                        "repo": repo_name,
                        "version": ver,
                        "locus": rel,
                        "line": lineno,
                        "name": name,
                        "kind": kind,
                        "statement": s[:240],
                        "depends": imports[:16],
                        "license": lic,
                    }
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


# ---- 2. Metamath Reader (set.mm) ----
MM_STMT_RE = re.compile(r"^\s*([A-Za-z0-9._-]+)\s+\$([ap])\s+(.*)$")


def scan_metamath(repo: Path, repo_name: str, lic: str, fh) -> Counter:
    ver = git_head(repo)
    counts: Counter = Counter()
    mm = repo / "set.mm"
    in_comment = False
    with mm.open("r", encoding="utf-8", errors="replace") as f:
        for lineno, raw in enumerate(f, 1):
            if "$(" in raw:
                in_comment = True
            if in_comment:
                if "$)" in raw:
                    in_comment = False
                continue
            m = MM_STMT_RE.match(raw)
            if m:
                label, tag, rest = m.group(1), m.group(2), m.group(3).strip()
                kind = "axiom" if tag == "a" else "theorem"
                stmt = rest.split("$=")[0].split("$.")[0].strip()
                counts["total"] += 1
                counts[kind] += 1
                rec = {
                    "system": "metamath",
                    "repo": repo_name,
                    "version": ver,
                    "locus": "set.mm",
                    "line": lineno,
                    "name": label,
                    "kind": kind,
                    "statement": stmt[:240],
                    "depends": [],
                    "license": lic,
                }
                fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


# ---- 3. Rocq Reader (stdlib, math-comp, analysis) ----
ROCQ_DECL_RE = re.compile(
    r"^(?:(?:Local|Global|Program|Polymorphic|Monomorphic|Cumulative|NonCumulative|Variant)\s+)*"
    r"(Theorem|Lemma|Proposition|Corollary|Fact|Remark|Definition|Fixpoint|CoFixpoint|"
    r"Inductive|CoInductive|Record|Structure|Class|Instance|Axiom|Parameter|Conjecture)\s+"
    r"([A-Za-z_][A-Za-z0-9_']*)"
)
ROCQ_REQ_RE = re.compile(r"^(?:From\s+\S+\s+)?Require\s+(?:Import|Export)?\s*([^.]+)")


def scan_rocq(repos: list[tuple[Path, str, str]], fh) -> Counter:
    counts: Counter = Counter()
    for repo, repo_name, lic in repos:
        ver = git_head(repo)
        for p in sorted(repo.rglob("*.v")):
            rel = str(p.relative_to(repo))
            if "/test-suite/" in f"/{rel}/" or rel.startswith("test-suite/"):
                continue
            imports: list[str] = []
            in_comment = 0
            with p.open("r", encoding="utf-8", errors="replace") as f:
                for lineno, raw in enumerate(f, 1):
                    if "(*" in raw:
                        in_comment += raw.count("(*") - raw.count("*)")
                        if in_comment > 0:
                            continue
                    elif in_comment > 0:
                        in_comment -= raw.count("*)")
                        continue
                    s = raw.strip()
                    if not s:
                        continue
                    mr = ROCQ_REQ_RE.match(s)
                    if mr:
                        imports.extend(mr.group(1).strip().split()[:4])
                        continue
                    md = ROCQ_DECL_RE.match(s)
                    if md:
                        raw_k, name = md.group(1), md.group(2)
                        kind = (
                            "theorem"
                            if raw_k in ("Theorem", "Lemma", "Proposition", "Corollary", "Fact", "Remark")
                            else "axiom"
                            if raw_k in ("Axiom", "Parameter", "Conjecture")
                            else "definition"
                        )
                        counts["total"] += 1
                        counts[kind] += 1
                        rec = {
                            "system": "rocq",
                            "repo": repo_name,
                            "version": ver,
                            "locus": rel,
                            "line": lineno,
                            "name": name,
                            "kind": kind,
                            "statement": s[:240],
                            "depends": imports[:16],
                            "license": lic,
                        }
                        fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


# ---- 4. Isabelle & AFP Reader ----
ISA_DECL_RE = re.compile(
    r"^(?:private\s+|qualified\s+)?"
    r"(theorem|lemma|corollary|proposition|definition|fun|primrec|function|datatype|"
    r"codatatype|inductive|coinductive|locale|class|axiomatization|abbreviation)\s+"
    r"(?:\([^)]*\)\s+)?([A-Za-z_][A-Za-z0-9_']*)\s*(?::|\[|=|where|fixes|assumes|$)"
)
ISA_IMP_RE = re.compile(r"^\s*imports\s+(.*)$")


def scan_isabelle(repos: list[tuple[Path, str, str]], fh) -> Counter:
    counts: Counter = Counter()
    for repo, repo_name, lic in repos:
        ver = git_head(repo)
        for p in sorted(repo.rglob("*.thy")):
            rel = str(p.relative_to(repo))
            imports: list[str] = []
            with p.open("r", encoding="utf-8", errors="replace") as f:
                for lineno, raw in enumerate(f, 1):
                    s = raw.strip()
                    if not s:
                        continue
                    mi = ISA_IMP_RE.match(s)
                    if mi and not imports:
                        imports = [t.strip('"') for t in mi.group(1).split()[:12]]
                        continue
                    md = ISA_DECL_RE.match(s)
                    if md:
                        raw_k, name = md.group(1), md.group(2)
                        if name in ("shows", "assumes", "fixes", "obtains", "if", "for", "and", "in"):
                            continue
                        kind = (
                            "theorem"
                            if raw_k in ("theorem", "lemma", "corollary", "proposition")
                            else "axiom"
                            if raw_k == "axiomatization"
                            else "definition"
                        )
                        counts["total"] += 1
                        counts[kind] += 1
                        rec = {
                            "system": "isabelle",
                            "repo": repo_name,
                            "version": ver,
                            "locus": rel,
                            "line": lineno,
                            "name": name,
                            "kind": kind,
                            "statement": s[:240],
                            "depends": imports[:16],
                            "license": lic,
                        }
                        fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


# ---- 5. HOL Light Reader ----
HOL_THM_RE = re.compile(
    r"^\s*let\s+([A-Za-z][A-Za-z0-9_']*)\s*=\s*"
    r"(prove|prove_by_refinement|TAUT|ARITH_RULE|INT_ARITH|REAL_ARITH|COMPLEX_ARITH|"
    r"MESON|METIS|new_definition|new_basic_definition|new_recursive_definition|"
    r"new_inductive_definition|define|define_type|new_axiom|new_specification)\b"
)


def scan_hol_light(repo: Path, repo_name: str, lic: str, fh) -> Counter:
    ver = git_head(repo)
    counts: Counter = Counter()
    for p in sorted(repo.rglob("*.ml")):
        rel = str(p.relative_to(repo))
        with p.open("r", encoding="utf-8", errors="replace") as f:
            for lineno, raw in enumerate(f, 1):
                m = HOL_THM_RE.match(raw)
                if m:
                    name, ctor = m.group(1), m.group(2)
                    kind = (
                        "axiom"
                        if ctor == "new_axiom"
                        else "definition"
                        if "def" in ctor or ctor == "define_type" or ctor == "new_specification"
                        else "theorem"
                    )
                    counts["total"] += 1
                    counts[kind] += 1
                    rec = {
                        "system": "hol-light",
                        "repo": repo_name,
                        "version": ver,
                        "locus": rel,
                        "line": lineno,
                        "name": name,
                        "kind": kind,
                        "statement": raw.strip()[:240],
                        "depends": [],
                        "license": lic,
                    }
                    fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


# ---- 6. Agda Reader (agda-stdlib, agda-unimath) ----
AGDA_DATA_RE = re.compile(r"^(?:abstract\s+|private\s+)?(data|record)\s+([^\s:({]+)")
AGDA_SIG_RE = re.compile(r"^([A-Za-z_][A-Za-z0-9_'-]*)\s+:\s+(.*)$")
AGDA_IMP_RE = re.compile(r"^(?:open\s+)?import\s+([A-Za-z0-9._-]+)")


def scan_agda(repos: list[tuple[Path, str, str]], fh) -> Counter:
    counts: Counter = Counter()
    for repo, repo_name, lic in repos:
        ver = git_head(repo)
        src = repo / "src"
        root = src if src.exists() else repo
        agda_files = sorted(set(list(root.rglob("*.agda")) + list(root.rglob("*.lagda.md"))))
        for p in agda_files:
            rel = str(p.relative_to(repo))
            is_literate = p.name.endswith(".lagda.md")
            in_code = not is_literate
            imports: list[str] = []
            with p.open("r", encoding="utf-8", errors="replace") as f:
                for lineno, raw in enumerate(f, 1):
                    if is_literate:
                        st = raw.strip()
                        if st.startswith("```agda"):
                            in_code = True
                            continue
                        if st.startswith("```") and in_code:
                            in_code = False
                            continue
                        if not in_code:
                            continue
                    if not raw or raw[0].isspace() or raw.startswith("--"):
                        continue
                    s = raw.strip()
                    mi = AGDA_IMP_RE.match(s)
                    if mi:
                        imports.append(mi.group(1))
                        continue
                    md = AGDA_DATA_RE.match(s)
                    if md:
                        kind, name = md.group(1), md.group(2)
                        counts["total"] += 1
                        counts["definition"] += 1
                        rec = {
                            "system": "agda",
                            "repo": repo_name,
                            "version": ver,
                            "locus": rel,
                            "line": lineno,
                            "name": name,
                            "kind": kind,
                            "statement": s[:240],
                            "depends": imports[:16],
                            "license": lic,
                        }
                        fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
                        continue
                    ms = AGDA_SIG_RE.match(s)
                    if ms:
                        name = ms.group(1)
                        if name in ("module", "open", "import", "private", "abstract", "postulate", "where", "field"):
                            continue
                        counts["total"] += 1
                        counts["declaration"] += 1
                        rec = {
                            "system": "agda",
                            "repo": repo_name,
                            "version": ver,
                            "locus": rel,
                            "line": lineno,
                            "name": name,
                            "kind": "declaration",
                            "statement": s[:240],
                            "depends": imports[:16],
                            "license": lic,
                        }
                        fh.write(json.dumps(rec, ensure_ascii=False) + "\n")
    return counts


def verify_14_samples(ndjson_path: Path, total: int) -> tuple[int, int, list[dict]]:
    """Deterministically sample 14 spread-out records and verify name appears at exact locus:line on disk."""
    if total == 0:
        return 0, 0, []
    step = max(1, total // 14)
    targets = {min(total - 1, k * step) for k in range(14)}
    samples: list[dict] = []
    with ndjson_path.open("r", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            if idx in targets:
                samples.append(json.loads(line))
            if len(samples) >= len(targets):
                break
    verified = 0
    for rec in samples:
        src_file = LAND / rec["repo"] / rec["locus"]
        ok = False
        if src_file.exists():
            with src_file.open("r", encoding="utf-8", errors="replace") as sf:
                for lno, ltxt in enumerate(sf, 1):
                    if lno == rec["line"]:
                        ok = rec["name"] in ltxt
                        break
        rec["_verified"] = ok
        if ok:
            verified += 1
    return verified, len(samples), samples


def main() -> None:
    t0 = time.time()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    summary: dict[str, dict] = {}
    all_samples: dict[str, list[dict]] = {}

    jobs = [
        (
            "lean4",
            lambda fh: scan_lean(
                LAND / "leanprover-community/mathlib4",
                "Mathlib",
                "leanprover-community/mathlib4",
                "Apache-2.0",
                fh,
            ),
        ),
        (
            "metamath",
            lambda fh: scan_metamath(
                LAND / "metamath/set.mm",
                "metamath/set.mm",
                "CC0-1.0",
                fh,
            ),
        ),
        (
            "rocq",
            lambda fh: scan_rocq(
                [
                    (LAND / "rocq-prover/stdlib", "rocq-prover/stdlib", "LGPL-2.1"),
                    (LAND / "math-comp/math-comp", "math-comp/math-comp", "CeCILL-B"),
                    (LAND / "math-comp/analysis", "math-comp/analysis", "CeCILL-C"),
                ],
                fh,
            ),
        ),
        (
            "isabelle",
            lambda fh: scan_isabelle(
                [
                    (LAND / "isabelle-prover/mirror-isabelle", "isabelle-prover/mirror-isabelle", "BSD-3-Clause"),
                    (LAND / "isabelle-prover/mirror-afp-devel", "isabelle-prover/mirror-afp-devel", "BSD-3-Clause"),
                ],
                fh,
            ),
        ),
        (
            "hol-light",
            lambda fh: scan_hol_light(
                LAND / "jrh13/hol-light",
                "jrh13/hol-light",
                "BSD-2-Clause",
                fh,
            ),
        ),
        (
            "agda",
            lambda fh: scan_agda(
                [
                    (LAND / "agda/agda-stdlib", "agda/agda-stdlib", "MIT"),
                    (LAND / "UniMath/agda-unimath", "UniMath/agda-unimath", "MIT"),
                ],
                fh,
            ),
        ),
    ]

    grand_total = 0
    for sys_name, fn in jobs:
        st = time.time()
        out_file = OUT_DIR / f"{sys_name}.ndjson"
        with out_file.open("w", encoding="utf-8") as fh:
            counts = fn(fh)
        total = counts["total"]
        grand_total += total
        v_ok, v_tot, samples = verify_14_samples(out_file, total)
        all_samples[sys_name] = samples
        summary[sys_name] = {
            "file": str(out_file),
            "total": total,
            "kinds": {k: v for k, v in counts.items() if k != "total"},
            "sample_verified": v_ok,
            "sample_total": v_tot,
            "elapsed_s": round(time.time() - st, 2),
        }
        print(
            f"  {sys_name:10s}: {total:8d} decls  (samples {v_ok}/{v_tot} verified)  [{summary[sys_name]['elapsed_s']}s]"
        )

    summary_path = OUT_DIR / "summary.json"
    summary_path.write_text(
        json.dumps(
            {
                "generated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "grand_total": grand_total,
                "elapsed_s": round(time.time() - t0, 2),
                "systems": summary,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )

    lines = [
        "# Multi-System Math-Port Concordance Report",
        "",
        f"Generated {time.strftime('%Y-%m-%d', time.gmtime())} by `deck/term/deck/seed.tree/task/build-concordance.py` into `/Volumes/Data/datasets/math-port/`.",
        "",
        f"Total declarations indexed across 6 formal mathematics systems: **{grand_total:,}** (elapsed {round(time.time() - t0, 2)}s).",
        "",
        "## System Counts and 14-Record Sampling Audit",
        "",
        "| System | Declarations | Breakdown | 14-Record Source Check | NDJSON File |",
        "| --- | ---: | --- | :---: | --- |",
    ]
    for sys_name, info in summary.items():
        bd = ", ".join(f"{k}={v:,}" for k, v in sorted(info["kinds"].items()))
        lines.append(
            f"| `{sys_name}` | {info['total']:,} | {bd} | {info['sample_verified']}/{info['sample_total']} | `{info['file']}` |"
        )

    lines.extend(["", "## Sampled Records (14 per System, Verified Against Source Line)", ""])
    for sys_name, samples in all_samples.items():
        lines.append(f"### {sys_name}")
        lines.append("")
        lines.append("| # | Repo | Locus:Line | Name | Kind | Verified |")
        lines.append("| ---: | --- | --- | --- | --- | :---: |")
        for idx, rec in enumerate(samples, 1):
            mark = "OK" if rec["_verified"] else "FAIL"
            lines.append(
                f"| {idx} | `{rec['repo']}` | `{rec['locus']}:{rec['line']}` | `{rec['name']}` | `{rec['kind']}` | {mark} |"
            )
        lines.append("")

    REPORT_MD.parent.mkdir(parents=True, exist_ok=True)
    REPORT_MD.write_text("\n".join(lines), encoding="utf-8")
    print(f"concordance complete: {grand_total:,} declarations written to {OUT_DIR} and {REPORT_MD}")


if __name__ == "__main__":
    main()
