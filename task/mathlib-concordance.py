#!/usr/bin/env python3
"""
Generate the Mathlib4 v4.35.0 Module & Declaration Concordance for @term/seed.

Scans all .lean files under Mathlib/ (fast, read-only, < 100 MB RAM):
  - Extracts import graph and computes exact topological layers (Kahn's algorithm)
  - Extracts declarations (inductive, structure, class, def, abbrev, theorem, lemma, instance, axiom)
  - Counts metaprogramming attributes (@[to_additive], @[to_dual], @[simp], @[ext], @[gcongr])
  - Maps foundational layers to their target @term/seed modules
  - Writes:
      1. note/mathlib4-concordance.md   (human-readable summary + Layer 0..10 porting table)
      2. tmp/mathlib4-concordance.json  (full machine-readable module & declaration concordance)

Usage:
  python3 /Users/lancepollard/base/crew/cluesurf/deck/term/deck/seed.tree/task/mathlib-concordance.py
"""

from __future__ import annotations

import json
import os
import re
import time
from collections import Counter, defaultdict, deque
from pathlib import Path

MATHLIB_ROOT = Path(
    "/Users/lancepollard/base/crew/cluesurf/deck/vibe/code/proof/.lake/packages/mathlib/Mathlib"
)
SEED_ROOT = Path("/Users/lancepollard/base/crew/cluesurf/deck/term/deck/seed.tree")
OUT_MD = SEED_ROOT / "note" / "mathlib4-concordance.md"
OUT_JSON = SEED_ROOT / "tmp" / "mathlib4-concordance.json"

IMPORT_RE = re.compile(r"^(?:public\s+|meta\s+)*import\s+(?:all\s+)?(Mathlib\.[A-Za-z0-9_.']+)")
DECL_RE = re.compile(
    r"^(?:(?:private|protected|noncomputable|unsafe|partial|scoped|local|meta)\s+)*"
    r"(inductive|structure|class|def|abbrev|theorem|lemma|instance|axiom)\s+"
    r"([A-Za-z_'][A-Za-z0-9_.']*)"
)
ATTR_RE = re.compile(r"@\[([^\]]+)\]")

# Known @term/seed target mapping for Tier-1 & Tier-2 foundational Mathlib4 modules
SEED_MAP: dict[str, tuple[str, str]] = {
    # Phase 3 (Tier-1 Core Foundations)
    "Mathlib.Basic.Logic.Basic": ("code/logic/basic.tree, code/logic/mathlib-emitted.tree", "ported + emitted"),
    "Mathlib.Logic.Basic": ("code/logic/basic.tree, code/logic/mathlib-emitted.tree", "ported + emitted"),
    "Mathlib.Data.Quot": ("code/quotient/basic.tree", "ported"),
    "Mathlib.Logic.Function.Basic": ("code/function/equiv.tree", "ported"),
    "Mathlib.Logic.Function.Defs": ("code/function/property.tree, code/logic/mathlib-emitted.tree", "existing + emitted"),
    "Mathlib.Logic.Equiv.Defs": ("code/function/equiv.tree", "ported"),
    "Mathlib.Logic.Relation": ("code/relation/base.tree", "existing"),
    "Mathlib.Data.Nat.Basic": ("code/number/nat-basic.tree", "ported"),
    "Mathlib.Data.Nat.Defs": ("code/number/peano.tree", "existing"),
    "Mathlib.Data.Int.Defs": ("code/number/int-basic.tree", "ported"),
    "Mathlib.Data.Int.Basic": ("code/number/int-basic.tree", "ported"),
    "Mathlib.Order.Defs.PartialOrder": ("code/order/defs.tree", "ported"),
    "Mathlib.Order.Defs.LinearOrder": ("code/order/defs.tree", "ported"),
    "Mathlib.Order.Defs.Lattice": ("code/order/defs.tree", "ported"),
    "Mathlib.Order.Defs.Unbundled": ("code/order/defs.tree", "ported"),
    "Mathlib.Algebra.Group.Defs": ("code/algebra/hierarchy.tree", "ported"),
    "Mathlib.Algebra.Group.Basic": ("code/algebra/hierarchy.tree", "ported"),
    "Mathlib.Algebra.Ring.Defs": ("code/algebra/hierarchy.tree", "ported"),
    "Mathlib.Algebra.Ring.Basic": ("code/algebra/hierarchy.tree", "ported"),
    "Mathlib.Algebra.Field.Defs": ("code/algebra/hierarchy.tree", "ported"),
    "Mathlib.Data.Set.Defs": ("code/set/finset.tree", "ported"),
    "Mathlib.Data.Set.Basic": ("code/set/finset.tree", "ported"),
    "Mathlib.Data.Multiset.Defs": ("code/set/finset.tree", "ported"),
    "Mathlib.Data.Finset.Defs": ("code/set/finset.tree", "ported"),
    "Mathlib.Basic.Real.Basic": ("code/number/real-cauchy.tree", "ported"),
    "Mathlib.Data.Rat.Defs": ("code/number/rational-field.tree, code/number/real-cauchy.tree", "ported"),
    "Mathlib.Data.Rat.Lemmas": ("code/number/rational-field.tree", "ported"),
    "Mathlib.Data.Rat.Cast.Order": ("code/number/rational-field.tree", "ported"),
    "Mathlib.Data.Rat.Denumerable": ("code/set/countable.tree", "ported"),
    # Phase 4B (Tier-2 Homomorphisms, Linear Algebra, Category Theory, Topology, Modular Number Theory)
    "Mathlib.Algebra.Group.Hom.Defs": ("code/algebra/hom.tree", "ported"),
    "Mathlib.Algebra.Ring.Hom.Defs": ("code/algebra/hom.tree", "ported"),
    "Mathlib.Algebra.Group.Submonoid.Defs": ("code/algebra/hom.tree", "ported"),
    "Mathlib.Algebra.Group.Subgroup.Defs": ("code/algebra/hom.tree", "ported"),
    "Mathlib.RingTheory.Ideal.Defs": ("code/algebra/hom.tree", "ported"),
    "Mathlib.Algebra.Module.Defs": ("code/algebra/linear.tree", "ported"),
    "Mathlib.Algebra.Module.LinearMap.Defs": ("code/algebra/linear.tree", "ported"),
    "Mathlib.Algebra.Module.Submodule.Defs": ("code/algebra/linear.tree", "ported"),
    "Mathlib.CategoryTheory.Category.Basic": ("code/category/basic.tree", "ported"),
    "Mathlib.CategoryTheory.Functor.Basic": ("code/category/basic.tree", "ported"),
    "Mathlib.CategoryTheory.NatTrans": ("code/category/basic.tree", "ported"),
    "Mathlib.Topology.Defs.Basic": ("code/topology/metric.tree", "ported"),
    "Mathlib.Topology.Continuous": ("code/topology/metric.tree", "ported"),
    "Mathlib.Topology.ContinuousMap.Defs": ("code/topology/metric.tree", "ported"),
    "Mathlib.Topology.MetricSpace.Defs": ("code/topology/metric.tree", "ported"),
    "Mathlib.Topology.MetricSpace.Pseudo.Defs": ("code/topology/metric.tree", "ported"),
    "Mathlib.Data.ZMod.Defs": ("code/number/modular.tree", "ported"),
    "Mathlib.Data.ZMod.Basic": ("code/number/modular.tree", "ported"),
    "Mathlib.FieldTheory.Finite.Basic": ("code/number/modular.tree", "ported"),
    "Mathlib.NumberTheory.Wilson": ("code/number/modular.tree", "ported"),
    # Wave 1 (Math Foundations: Countability, Number Theory, Fields, Polynomials, Combinatorics, Graphs, Probability, Fixed Points, Monads, Analysis)
    "Mathlib.Data.Countable.Defs": ("code/set/countable.tree", "ported"),
    "Mathlib.Data.Countable.Basic": ("code/set/countable.tree", "ported"),
    "Mathlib.Data.Nat.Pairing": ("code/set/countable.tree", "ported"),
    "Mathlib.Data.Int.GCD": ("code/number/division.tree", "ported"),
    "Mathlib.Data.Nat.GCD.Basic": ("code/number/division.tree", "ported"),
    "Mathlib.Data.Nat.Prime.Defs": ("code/number/division.tree, code/number/prime.tree", "ported"),
    "Mathlib.Data.Nat.Prime.Basic": ("code/number/division.tree", "ported"),
    "Mathlib.Data.Nat.Prime.Infinite": ("code/number/division.tree", "ported"),
    "Mathlib.Data.Complex.Basic": ("code/number/complex-field.tree", "ported"),
    "Mathlib.Algebra.Polynomial.Basic": ("code/polynomial/base.tree", "ported"),
    "Mathlib.Algebra.Polynomial.Eval.Defs": ("code/polynomial/base.tree", "ported"),
    "Mathlib.Algebra.Polynomial.Derivative": ("code/polynomial/base.tree", "ported"),
    "Mathlib.Algebra.Polynomial.Div": ("code/polynomial/base.tree", "ported"),
    "Mathlib.Data.Nat.Factorial.Basic": ("code/number/count.tree", "ported"),
    "Mathlib.Data.Nat.Choose.Basic": ("code/number/count.tree", "ported"),
    "Mathlib.Data.Nat.Choose.Sum": ("code/number/count.tree", "ported"),
    "Mathlib.Combinatorics.Pigeonhole": ("code/number/count.tree", "ported"),
    "Mathlib.Combinatorics.SimpleGraph.Basic": ("code/graph/base.tree", "ported"),
    "Mathlib.Combinatorics.SimpleGraph.DegreeSum": ("code/graph/base.tree", "ported"),
    "Mathlib.Combinatorics.SimpleGraph.Connectivity.Connected": ("code/graph/base.tree", "ported"),
    "Mathlib.Combinatorics.SimpleGraph.Acyclic": ("code/graph/base.tree", "ported"),
    "Mathlib.Probability.ProbabilityMassFunction.Basic": ("code/probability/finite.tree", "ported"),
    "Mathlib.Probability.Moments.Variance": ("code/probability/finite.tree", "ported"),
    "Mathlib.Order.FixedPoints": ("code/order/fixed-point.tree", "ported"),
    "Mathlib.Control.Lawful": ("code/category/monad.tree", "ported"),
    "Mathlib.Analysis.SpecificLimits.Basic": ("code/analysis/limit.tree", "ported"),
    "Mathlib.Topology.MetricSpace.CauSeqFilter": ("code/analysis/limit.tree, code/number/real-cauchy.tree", "ported"),
    "Mathlib.Algebra.BigOperators.Group.Finset.Basic": ("code/number/total.tree", "ported"),
    "Mathlib.Data.Fintype.Card": ("code/set/cardinal.tree", "ported"),
    "Mathlib.SetTheory.Cardinal.Basic": ("code/set/cardinal.tree", "ported"),
    # Algebra, Real Analysis, Topology, Calculus, and Transcendentals
    "Mathlib.GroupTheory.Coset.Card": ("code/algebra/group-theory.tree, code/algebra/finite-group.tree", "ported"),
    "Mathlib.GroupTheory.GroupAction.Basic": ("code/algebra/finite-group.tree", "ported"),
    "Mathlib.GroupTheory.QuotientGroup.Defs": ("code/algebra/quotient.tree", "ported"),
    "Mathlib.GroupTheory.QuotientGroup.Basic": ("code/algebra/quotient.tree", "ported"),
    "Mathlib.RingTheory.Ideal.Quotient.Defs": ("code/algebra/quotient.tree", "ported"),
    "Mathlib.RingTheory.Ideal.Quotient.Basic": ("code/algebra/quotient.tree", "ported"),
    "Mathlib.RingTheory.Ideal.Prime": ("code/algebra/ring-theory.tree, code/algebra/quotient.tree", "ported"),
    "Mathlib.LinearAlgebra.Dimension.RankNullity": ("code/algebra/linear-dim.tree", "ported"),
    "Mathlib.LinearAlgebra.Dimension.Finrank": ("code/algebra/linear-dim.tree", "ported"),
    "Mathlib.LinearAlgebra.Matrix.Determinant.Basic": ("code/algebra/linear-dim.tree", "ported"),
    "Mathlib.Data.Real.Basic": ("code/number/real-cauchy.tree, code/number/real-complete.tree", "ported"),
    "Mathlib.Data.Real.Sqrt": ("code/number/real-complete.tree, code/analysis/transcendental.tree", "ported"),
    "Mathlib.Data.Real.Archimedean": ("code/number/real-complete.tree", "ported"),
    "Mathlib.Analysis.SpecificLimits.Normed": ("code/analysis/series.tree", "ported"),
    "Mathlib.Analysis.Normed.Group.InfiniteSum": ("code/analysis/series.tree", "ported"),
    "Mathlib.Topology.Compactness.Compact": ("code/topology/compact.tree", "ported"),
    "Mathlib.Topology.Connected.Basic": ("code/topology/compact.tree", "ported"),
    "Mathlib.Topology.MetricSpace.Basic": ("code/topology/metric.tree, code/topology/compact.tree", "ported"),
    "Mathlib.Analysis.Calculus.MeanValue": ("code/analysis/calculus.tree", "ported"),
    "Mathlib.Analysis.Calculus.FDeriv.Basic": ("code/analysis/calculus.tree", "ported"),
    "Mathlib.Analysis.Calculus.Deriv.Basic": ("code/analysis/calculus.tree, code/analysis/real-restatement.tree", "ported"),
    "Mathlib.Analysis.Calculus.Taylor": ("code/analysis/calculus.tree", "ported"),
    "Mathlib.MeasureTheory.Integral.IntervalIntegral.FundThmCalculus": ("code/analysis/calculus.tree, code/analysis/real-restatement.tree", "ported"),
    "Mathlib.Analysis.SpecialFunctions.Exp": ("code/analysis/transcendental.tree", "ported"),
    "Mathlib.Analysis.SpecialFunctions.Log.Basic": ("code/analysis/transcendental.tree", "ported"),
    "Mathlib.Analysis.SpecialFunctions.Trigonometric.Basic": ("code/analysis/transcendental.tree", "ported"),
    "Mathlib.Analysis.SpecialFunctions.Trigonometric.Bounds": ("code/analysis/transcendental.tree", "ported"),
}


def module_name_of(path: Path) -> str:
    rel = path.relative_to(MATHLIB_ROOT.parent).with_suffix("")
    return ".".join(rel.parts)


def scan_file(path: Path) -> dict:
    mod = module_name_of(path)
    imports: list[str] = []
    decls: list[dict] = []
    attr_counts: Counter[str] = Counter()
    pending_attrs: list[str] = []
    line_count = 0
    in_header = True
    block_depth = 0

    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for lineno, raw in enumerate(fh, 1):
            line_count = lineno
            # Strip nested Lean block comments /- ... -/ and line comments --
            cleaned_chars: list[str] = []
            i = 0
            n = len(raw)
            while i < n:
                if block_depth == 0 and raw[i : i + 2] == "--":
                    break
                if raw[i : i + 2] == "/-":
                    block_depth += 1
                    i += 2
                    continue
                if block_depth > 0 and raw[i : i + 2] == "-/":
                    block_depth -= 1
                    i += 2
                    continue
                if block_depth == 0:
                    cleaned_chars.append(raw[i])
                i += 1

            s = "".join(cleaned_chars).strip()
            if not s:
                continue

            if in_header:
                if s == "module" or s.startswith("module ") or s.startswith("prelude"):
                    continue
                m_imp = IMPORT_RE.match(s)
                if m_imp:
                    imports.append(m_imp.group(1))
                    continue
                if re.match(r"^(?:public\s+|meta\s+)*import\s+", s):
                    # non-Mathlib import (Batteries, Init, Std, Lean, etc.)
                    continue
                in_header = False

            if s.startswith("@["):
                for m_attr in ATTR_RE.finditer(s):
                    body = m_attr.group(1)
                    for tag in ("to_additive", "to_dual", "simp", "ext", "gcongr", "simps"):
                        if re.search(rf"\b{tag}\b", body):
                            attr_counts[tag] += 1
                            pending_attrs.append(tag)

            m_decl = DECL_RE.match(s)
            if m_decl:
                kind, name = m_decl.group(1), m_decl.group(2)
                decls.append(
                    {
                        "kind": kind,
                        "name": name,
                        "line": lineno,
                        "attrs": sorted(set(pending_attrs)),
                    }
                )
                pending_attrs = []
            elif not s.startswith("@[") and not s.startswith("|") and not s.startswith("where"):
                pending_attrs = []

    return {
        "module": mod,
        "file": str(path.relative_to(MATHLIB_ROOT.parent)),
        "lines": line_count,
        "imports": sorted(set(imports)),
        "decl_count": len(decls),
        "decl_kinds": dict(Counter(d["kind"] for d in decls)),
        "attr_counts": dict(attr_counts),
        "decls": decls,
    }


def compute_layers(modules: dict[str, dict]) -> tuple[dict[str, int], dict[str, int]]:
    in_deg: dict[str, int] = {}
    dependents: dict[str, list[str]] = defaultdict(list)

    for mod, info in modules.items():
        deps = [d for d in info["imports"] if d in modules]
        in_deg[mod] = len(deps)
        for d in deps:
            dependents[d].append(mod)

    layer: dict[str, int] = {}
    q = deque(sorted(m for m, deg in in_deg.items() if deg == 0))
    for m in q:
        layer[m] = 0

    while q:
        cur = q.popleft()
        cur_layer = layer[cur]
        for nxt in dependents[cur]:
            layer[nxt] = max(layer.get(nxt, 0), cur_layer + 1)
            in_deg[nxt] -= 1
            if in_deg[nxt] == 0:
                q.append(nxt)

    # Reverse-dependency fan-out (direct dependents count)
    fan_out = {m: len(dependents[m]) for m in modules}
    return layer, fan_out


def main() -> None:
    t0 = time.time()
    lean_files = sorted(MATHLIB_ROOT.rglob("*.lean"))
    modules: dict[str, dict] = {}
    for p in lean_files:
        info = scan_file(p)
        modules[info["module"]] = info

    layers, fan_out = compute_layers(modules)
    max_layer = max(layers.values()) if layers else 0

    total_lines = 0
    total_decls = 0
    kind_totals: Counter[str] = Counter()
    attr_totals: Counter[str] = Counter()
    axioms_found: list[tuple[str, str, int]] = []
    by_layer: dict[int, list[str]] = defaultdict(list)
    top_area: Counter[str] = Counter()

    for mod, info in modules.items():
        l = layers.get(mod, -1)
        info["layer"] = l
        info["direct_dependents"] = fan_out.get(mod, 0)
        if mod in SEED_MAP:
            info["seed_target"], info["seed_status"] = SEED_MAP[mod]
        by_layer[l].append(mod)
        total_lines += info["lines"]
        total_decls += info["decl_count"]
        kind_totals.update(info["decl_kinds"])
        attr_totals.update(info["attr_counts"])
        parts = mod.split(".")
        if len(parts) >= 2:
            top_area[parts[1]] += 1
        for d in info["decls"]:
            if d["kind"] == "axiom":
                axioms_found.append((mod, d["name"], d["line"]))

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_MD.parent.mkdir(parents=True, exist_ok=True)

    summary = {
        "mathlib_version": "v4.35.0",
        "source_root": str(MATHLIB_ROOT),
        "module_count": len(modules),
        "total_lines": total_lines,
        "total_decls": total_decls,
        "max_layer": max_layer,
        "decl_kinds": dict(kind_totals),
        "attr_counts": dict(attr_totals),
        "custom_axioms": [
            {"module": m, "name": n, "line": ln} for m, n, ln in axioms_found
        ],
        "layer_sizes": {str(k): len(v) for k, v in sorted(by_layer.items())},
        "top_areas": dict(top_area.most_common(25)),
        "modules": {
            mod: {
                "file": info["file"],
                "layer": info["layer"],
                "lines": info["lines"],
                "imports": [d for d in info["imports"] if d in modules],
                "direct_dependents": info["direct_dependents"],
                "decl_count": info["decl_count"],
                "decl_kinds": info["decl_kinds"],
                "attr_counts": info["attr_counts"],
                "seed_target": info.get("seed_target", ""),
                "seed_status": info.get("seed_status", ""),
                "decls": info["decls"],
            }
            for mod, info in sorted(modules.items())
        },
    }

    with OUT_JSON.open("w", encoding="utf-8") as fh:
        json.dump(summary, fh)

    md: list[str] = [
        "# Mathlib4 v4.35.0 to `@term/seed` Declaration-DAG Concordance",
        "",
        f"Generated in {time.time() - t0:.2f}s from `{MATHLIB_ROOT}` (`v4.35.0`, `{len(modules):,}` modules, `{total_lines:,}` lines, `{total_decls:,}` top-level declarations, `{max_layer + 1}` topological layers, `{len(axioms_found)}` custom `axiom` declarations).",
        "",
        "## Corpus Totals",
        "",
        "| Metric | Count |",
        "| --- | ---: |",
        f"| Mathlib `.lean` modules | {len(modules):,} |",
        f"| Total source lines | {total_lines:,} |",
        f"| Topological DAG depth (layers `0..{max_layer}`) | {max_layer + 1} |",
        f"| `theorem` + `lemma` | {kind_totals['theorem'] + kind_totals['lemma']:,} |",
        f"| `def` + `abbrev` | {kind_totals['def'] + kind_totals['abbrev']:,} |",
        f"| `instance` | {kind_totals['instance']:,} |",
        f"| `class` / `structure` / `inductive` | {kind_totals['class']:,} / {kind_totals['structure']:,} / {kind_totals['inductive']:,} |",
        f"| `@[to_additive]` / `@[to_dual]` | {attr_totals['to_additive']:,} / {attr_totals['to_dual']:,} |",
        f"| `@[simp]` / `@[simps]` / `@[ext]` / `@[gcongr]` | {attr_totals['simp']:,} / {attr_totals['simps']:,} / {attr_totals['ext']:,} / {attr_totals['gcongr']:,} |",
        f"| Custom `axiom` declarations | {len(axioms_found)} |",
        "",
        "## Foundational Concordance (`@term/seed` Phase 3 & Phase 4 Targets)",
        "",
        "| Layer | Mathlib4 Module | Decls | Direct Dependents | `@term/seed` Target | Status |",
        "| ---: | --- | ---: | ---: | --- | --- |",
    ]

    tier1_rows = []
    for mod, (target, status) in SEED_MAP.items():
        if mod in modules:
            info = modules[mod]
            tier1_rows.append((info["layer"], -info["direct_dependents"], mod, info["decl_count"], info["direct_dependents"], target, status))
    for l, _, mod, dc, dep, target, status in sorted(tier1_rows):
        md.append(f"| {l} | `{mod}` | {dc} | {dep} | `{target}` | {status} |")

    md.extend(
        [
            "",
            "## True Leaf Modules (Layers 0 to 4, Top by Fan-Out)",
            "",
            "| Layer | Mathlib4 Module | Decls | Direct Dependents | Classes/Structs |",
            "| ---: | --- | ---: | ---: | ---: |",
        ]
    )

    for l in range(0, min(5, max_layer + 1)):
        mods_in_l = sorted(
            by_layer[l],
            key=lambda m: (-modules[m]["direct_dependents"], -modules[m]["decl_count"], m),
        )[:15]
        for mod in mods_in_l:
            info = modules[mod]
            cs = info["decl_kinds"].get("class", 0) + info["decl_kinds"].get("structure", 0)
            md.append(
                f"| {l} | `{mod}` | {info['decl_count']} | {info['direct_dependents']} | {cs} |"
            )

    md.extend(
        [
            "",
            "## Layer Distribution (Layers 0 to 15)",
            "",
            "| Layer | Module Count |",
            "| ---: | ---: |",
        ]
    )
    for l in range(0, min(16, max_layer + 1)):
        md.append(f"| {l} | {len(by_layer[l])} |")

    OUT_MD.write_text("\n".join(md) + "\n", encoding="utf-8")
    print(
        f"concordance: {len(modules)} modules, {total_decls} decls, {max_layer + 1} layers, "
        f"{len(axioms_found)} custom axioms in {time.time() - t0:.2f}s"
    )
    print(f"wrote {OUT_MD}")
    print(f"wrote {OUT_JSON} ({OUT_JSON.stat().st_size / 1_048_576:.1f} MB)")


if __name__ == "__main__":
    main()
