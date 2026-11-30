# Mathlib4 v4.35.0 to `@term/seed` Declaration-DAG Concordance

Generated in 16.00s from `/Users/lancepollard/base/crew/cluesurf/deck/vibe/code/proof/.lake/packages/mathlib/Mathlib` (`v4.35.0`, `8,624` modules, `2,340,927` lines, `231,183` top-level declarations, `176` topological layers, `0` custom `axiom` declarations).

## Corpus Totals

| Metric | Count |
| --- | ---: |
| Mathlib `.lean` modules | 8,624 |
| Total source lines | 2,340,927 |
| Topological DAG depth (layers `0..175`) | 176 |
| `theorem` + `lemma` | 180,192 |
| `def` + `abbrev` | 36,006 |
| `instance` | 11,019 |
| `class` / `structure` / `inductive` | 1,953 / 1,682 / 331 |
| `@[to_additive]` / `@[to_dual]` | 14,215 / 5,134 |
| `@[simp]` / `@[simps]` / `@[ext]` / `@[gcongr]` | 49,808 / 7,904 / 1,294 / 930 |
| Custom `axiom` declarations | 0 |

## Foundational Concordance (`@term/seed` Phase 3 & Phase 4 Targets)

| Layer | Mathlib4 Module | Decls | Direct Dependents | `@term/seed` Target | Status |
| ---: | --- | ---: | ---: | --- | --- |
| 8 | `Mathlib.Control.Lawful` | 2 | 2 | `code/category/monad.tree` | ported |
| 9 | `Mathlib.Basic.Logic.Basic` | 206 | 17 | `code/logic/basic.tree, code/logic/mathlib-emitted.tree` | ported + emitted |
| 9 | `Mathlib.Logic.Function.Defs` | 32 | 4 | `code/function/property.tree, code/logic/mathlib-emitted.tree` | existing + emitted |
| 15 | `Mathlib.Data.Set.Defs` | 19 | 5 | `code/set/finset.tree` | ported |
| 15 | `Mathlib.Order.Defs.PartialOrder` | 38 | 4 | `code/order/defs.tree` | ported |
| 16 | `Mathlib.Order.Defs.LinearOrder` | 38 | 7 | `code/order/defs.tree` | ported |
| 16 | `Mathlib.Order.Defs.Unbundled` | 81 | 6 | `code/order/defs.tree` | ported |
| 17 | `Mathlib.Logic.Function.Basic` | 223 | 14 | `code/function/equiv.tree` | ported |
| 17 | `Mathlib.Logic.Relation` | 153 | 4 | `code/relation/base.tree` | existing |
| 18 | `Mathlib.Algebra.Group.Defs` | 15 | 16 | `code/algebra/hierarchy.tree` | ported |
| 19 | `Mathlib.Data.Nat.Basic` | 17 | 20 | `code/number/nat-basic.tree` | ported |
| 19 | `Mathlib.Data.Quot` | 119 | 2 | `code/quotient/basic.tree` | ported |
| 20 | `Mathlib.Algebra.Group.Basic` | 211 | 33 | `code/algebra/hierarchy.tree` | ported |
| 20 | `Mathlib.Algebra.Ring.Defs` | 62 | 29 | `code/algebra/hierarchy.tree` | ported |
| 20 | `Mathlib.Algebra.Group.Hom.Defs` | 144 | 20 | `code/algebra/hom.tree` | ported |
| 20 | `Mathlib.Data.Int.Basic` | 10 | 5 | `code/number/int-basic.tree` | ported |
| 21 | `Mathlib.Algebra.Field.Defs` | 13 | 34 | `code/algebra/hierarchy.tree` | ported |
| 21 | `Mathlib.Topology.Defs.Basic` | 23 | 2 | `code/topology/metric.tree` | ported |
| 21 | `Mathlib.Order.Defs.Lattice` | 50 | 1 | `code/order/defs.tree` | ported |
| 22 | `Mathlib.Logic.Equiv.Defs` | 164 | 19 | `code/function/equiv.tree` | ported |
| 22 | `Mathlib.Topology.ContinuousMap.Defs` | 18 | 2 | `code/topology/metric.tree` | ported |
| 24 | `Mathlib.Algebra.Ring.Basic` | 42 | 4 | `code/algebra/hierarchy.tree` | ported |
| 25 | `Mathlib.Algebra.Ring.Hom.Defs` | 95 | 8 | `code/algebra/hom.tree` | ported |
| 25 | `Mathlib.Data.Countable.Defs` | 0 | 0 | `code/set/countable.tree` | ported |
| 27 | `Mathlib.Algebra.Module.Defs` | 16 | 20 | `code/algebra/linear.tree` | ported |
| 28 | `Mathlib.Data.Nat.Factorial.Basic` | 72 | 9 | `code/number/count.tree` | ported |
| 28 | `Mathlib.CategoryTheory.Category.Basic` | 23 | 7 | `code/category/basic.tree` | ported |
| 28 | `Mathlib.Data.Rat.Defs` | 52 | 3 | `code/number/rational-field.tree, code/number/real-cauchy.tree` | ported |
| 29 | `Mathlib.Data.Nat.Choose.Basic` | 60 | 6 | `code/number/count.tree` | ported |
| 29 | `Mathlib.Data.Int.GCD` | 40 | 5 | `code/number/division.tree` | ported |
| 29 | `Mathlib.CategoryTheory.Functor.Basic` | 14 | 3 | `code/category/basic.tree` | ported |
| 30 | `Mathlib.Data.Set.Basic` | 272 | 11 | `code/set/finset.tree` | ported |
| 31 | `Mathlib.Data.Multiset.Defs` | 57 | 5 | `code/set/finset.tree` | ported |
| 31 | `Mathlib.Data.Nat.GCD.Basic` | 53 | 5 | `code/number/division.tree` | ported |
| 31 | `Mathlib.CategoryTheory.NatTrans` | 6 | 1 | `code/category/basic.tree` | ported |
| 32 | `Mathlib.Data.Nat.Prime.Defs` | 71 | 12 | `code/number/division.tree, code/number/prime.tree` | ported |
| 33 | `Mathlib.Algebra.Group.Submonoid.Defs` | 66 | 14 | `code/algebra/hom.tree` | ported |
| 33 | `Mathlib.Data.Rat.Lemmas` | 58 | 4 | `code/number/rational-field.tree` | ported |
| 34 | `Mathlib.Algebra.Group.Subgroup.Defs` | 102 | 11 | `code/algebra/hom.tree` | ported |
| 34 | `Mathlib.Data.Nat.Prime.Basic` | 48 | 10 | `code/number/division.tree` | ported |
| 38 | `Mathlib.Data.Nat.Prime.Infinite` | 2 | 1 | `code/number/division.tree` | ported |
| 39 | `Mathlib.Data.Finset.Defs` | 68 | 8 | `code/set/finset.tree` | ported |
| 41 | `Mathlib.Algebra.Module.LinearMap.Defs` | 134 | 10 | `code/algebra/linear.tree` | ported |
| 47 | `Mathlib.Data.Nat.Pairing` | 24 | 4 | `code/set/countable.tree` | ported |
| 47 | `Mathlib.Order.FixedPoints` | 42 | 1 | `code/order/fixed-point.tree` | ported |
| 48 | `Mathlib.Algebra.BigOperators.Group.Finset.Basic` | 150 | 40 | `code/number/total.tree` | ported |
| 48 | `Mathlib.Basic.Real.Basic` | 78 | 17 | `code/number/real-cauchy.tree` | ported |
| 48 | `Mathlib.Data.Fintype.Card` | 90 | 12 | `code/set/cardinal.tree` | ported |
| 49 | `Mathlib.Data.Real.Basic` | 0 | 0 | `code/number/real-cauchy.tree, code/number/real-complete.tree` | ported |
| 50 | `Mathlib.Data.ZMod.Defs` | 16 | 9 | `code/number/modular.tree` | ported |
| 50 | `Mathlib.Data.Complex.Basic` | 0 | 0 | `code/number/complex-field.tree` | ported |
| 50 | `Mathlib.Data.Countable.Basic` | 0 | 0 | `code/set/countable.tree` | ported |
| 51 | `Mathlib.Data.Rat.Cast.Order` | 44 | 5 | `code/number/rational-field.tree` | ported |
| 51 | `Mathlib.Data.Rat.Denumerable` | 1 | 0 | `code/set/countable.tree` | ported |
| 53 | `Mathlib.GroupTheory.QuotientGroup.Defs` | 57 | 15 | `code/algebra/quotient.tree` | ported |
| 53 | `Mathlib.Combinatorics.SimpleGraph.Basic` | 189 | 7 | `code/graph/base.tree` | ported |
| 55 | `Mathlib.SetTheory.Cardinal.Basic` | 203 | 10 | `code/set/cardinal.tree` | ported |
| 56 | `Mathlib.GroupTheory.GroupAction.Basic` | 35 | 4 | `code/algebra/finite-group.tree` | ported |
| 56 | `Mathlib.Topology.Continuous` | 63 | 4 | `code/topology/metric.tree` | ported |
| 57 | `Mathlib.Algebra.Module.Submodule.Defs` | 63 | 9 | `code/algebra/linear.tree` | ported |
| 58 | `Mathlib.RingTheory.Ideal.Defs` | 20 | 7 | `code/algebra/hom.tree` | ported |
| 58 | `Mathlib.Combinatorics.Pigeonhole` | 30 | 4 | `code/number/count.tree` | ported |
| 59 | `Mathlib.RingTheory.Ideal.Quotient.Defs` | 32 | 17 | `code/algebra/quotient.tree` | ported |
| 59 | `Mathlib.GroupTheory.Coset.Card` | 10 | 5 | `code/algebra/group-theory.tree, code/algebra/finite-group.tree` | ported |
| 59 | `Mathlib.Data.Real.Archimedean` | 0 | 0 | `code/number/real-complete.tree` | ported |
| 60 | `Mathlib.Data.Nat.Choose.Sum` | 22 | 10 | `code/number/count.tree` | ported |
| 60 | `Mathlib.RingTheory.Ideal.Prime` | 21 | 4 | `code/algebra/ring-theory.tree, code/algebra/quotient.tree` | ported |
| 62 | `Mathlib.GroupTheory.QuotientGroup.Basic` | 51 | 5 | `code/algebra/quotient.tree` | ported |
| 65 | `Mathlib.Data.ZMod.Basic` | 196 | 22 | `code/number/modular.tree` | ported |
| 65 | `Mathlib.Topology.Compactness.Compact` | 160 | 7 | `code/topology/compact.tree` | ported |
| 66 | `Mathlib.Algebra.Polynomial.Basic` | 231 | 8 | `code/polynomial/base.tree` | ported |
| 66 | `Mathlib.Combinatorics.SimpleGraph.Connectivity.Connected` | 145 | 7 | `code/graph/base.tree` | ported |
| 66 | `Mathlib.Combinatorics.SimpleGraph.DegreeSum` | 12 | 5 | `code/graph/base.tree` | ported |
| 67 | `Mathlib.Algebra.Polynomial.Eval.Defs` | 150 | 12 | `code/polynomial/base.tree` | ported |
| 67 | `Mathlib.Topology.MetricSpace.Pseudo.Defs` | 216 | 8 | `code/topology/metric.tree` | ported |
| 68 | `Mathlib.Topology.MetricSpace.Defs` | 21 | 4 | `code/topology/metric.tree` | ported |
| 68 | `Mathlib.RingTheory.Ideal.Quotient.Basic` | 24 | 3 | `code/algebra/quotient.tree` | ported |
| 68 | `Mathlib.LinearAlgebra.Dimension.Finrank` | 16 | 2 | `code/algebra/linear-dim.tree` | ported |
| 71 | `Mathlib.Algebra.Polynomial.Derivative` | 100 | 12 | `code/polynomial/base.tree` | ported |
| 72 | `Mathlib.Combinatorics.SimpleGraph.Acyclic` | 82 | 2 | `code/graph/base.tree` | ported |
| 72 | `Mathlib.Topology.Connected.Basic` | 103 | 1 | `code/topology/compact.tree` | ported |
| 77 | `Mathlib.Algebra.Polynomial.Div` | 97 | 4 | `code/polynomial/base.tree` | ported |
| 80 | `Mathlib.LinearAlgebra.Matrix.Determinant.Basic` | 88 | 12 | `code/algebra/linear-dim.tree` | ported |
| 81 | `Mathlib.LinearAlgebra.Dimension.RankNullity` | 25 | 2 | `code/algebra/linear-dim.tree` | ported |
| 86 | `Mathlib.Topology.MetricSpace.Basic` | 36 | 6 | `code/topology/metric.tree, code/topology/compact.tree` | ported |
| 92 | `Mathlib.Data.Real.Sqrt` | 0 | 0 | `code/number/real-complete.tree, code/analysis/transcendental.tree` | ported |
| 94 | `Mathlib.Analysis.Normed.Group.InfiniteSum` | 25 | 8 | `code/analysis/series.tree` | ported |
| 95 | `Mathlib.Analysis.SpecificLimits.Basic` | 87 | 19 | `code/analysis/limit.tree` | ported |
| 96 | `Mathlib.FieldTheory.Finite.Basic` | 73 | 19 | `code/number/modular.tree` | ported |
| 96 | `Mathlib.Topology.MetricSpace.CauSeqFilter` | 4 | 2 | `code/analysis/limit.tree, code/number/real-cauchy.tree` | ported |
| 97 | `Mathlib.NumberTheory.Wilson` | 6 | 0 | `code/number/modular.tree` | ported |
| 99 | `Mathlib.Analysis.SpecificLimits.Normed` | 113 | 17 | `code/analysis/series.tree` | ported |
| 103 | `Mathlib.Analysis.SpecialFunctions.Exp` | 80 | 4 | `code/analysis/transcendental.tree` | ported |
| 104 | `Mathlib.Analysis.SpecialFunctions.Log.Basic` | 110 | 9 | `code/analysis/transcendental.tree` | ported |
| 104 | `Mathlib.Analysis.SpecialFunctions.Trigonometric.Basic` | 296 | 8 | `code/analysis/transcendental.tree` | ported |
| 107 | `Mathlib.Analysis.Calculus.FDeriv.Basic` | 138 | 6 | `code/analysis/calculus.tree` | ported |
| 110 | `Mathlib.Analysis.Calculus.Deriv.Basic` | 178 | 15 | `code/analysis/calculus.tree, code/analysis/real-restatement.tree` | ported |
| 112 | `Mathlib.Probability.ProbabilityMassFunction.Basic` | 55 | 3 | `code/probability/finite.tree` | ported |
| 121 | `Mathlib.Analysis.Calculus.MeanValue` | 59 | 10 | `code/analysis/calculus.tree` | ported |
| 129 | `Mathlib.Analysis.SpecialFunctions.Trigonometric.Bounds` | 40 | 3 | `code/analysis/transcendental.tree` | ported |
| 150 | `Mathlib.MeasureTheory.Integral.IntervalIntegral.FundThmCalculus` | 72 | 7 | `code/analysis/calculus.tree, code/analysis/real-restatement.tree` | ported |
| 156 | `Mathlib.Probability.Moments.Variance` | 57 | 3 | `code/probability/finite.tree` | ported |
| 157 | `Mathlib.Analysis.Calculus.Taylor` | 28 | 2 | `code/analysis/calculus.tree` | ported |

## True Leaf Modules (Layers 0 to 4, Top by Fan-Out)

| Layer | Mathlib4 Module | Decls | Direct Dependents | Classes/Structs |
| ---: | --- | ---: | ---: | ---: |
| 0 | `Mathlib.Tactic.Linter.DirectoryDependency` | 19 | 3 | 0 |
| 0 | `Mathlib.MeasureTheory.Measure.Typeclasses.NoAtoms` | 0 | 0 | 0 |
| 1 | `Mathlib.Tactic.Linter.Header` | 14 | 33 | 1 |
| 2 | `Mathlib.Tactic.AdaptationNote` | 2 | 20 | 0 |
| 2 | `Mathlib.Lean.Expr.Basic` | 43 | 8 | 0 |
| 2 | `Mathlib.Tactic.MinImports` | 13 | 4 | 0 |
| 2 | `Mathlib.Tactic.DeclarationNames` | 3 | 3 | 0 |
| 2 | `Mathlib.Tactic.Linter.OldObtain` | 2 | 3 | 0 |
| 2 | `Mathlib.Tactic.TypeStar` | 2 | 3 | 0 |
| 2 | `Mathlib.Tactic.Linter.PrivateModule` | 1 | 3 | 0 |
| 2 | `Mathlib.Tactic.Linter.UnusedTacticExtension` | 1 | 3 | 0 |
| 2 | `Mathlib.Tactic.Linter.FlexibleLinter` | 19 | 2 | 2 |
| 2 | `Mathlib.Tactic.Linter.DocString` | 8 | 2 | 0 |
| 2 | `Mathlib.Tactic.Linter.EmptyLine` | 7 | 2 | 0 |
| 2 | `Mathlib.Tactic.Linter.Whitespace` | 5 | 2 | 1 |
| 2 | `Mathlib.Tactic.Linter.DeprecatedSyntaxLinter` | 4 | 2 | 0 |
| 2 | `Mathlib.Tactic.Linter.Multigoal` | 4 | 2 | 0 |
| 2 | `Mathlib.Lean.Environment` | 3 | 2 | 0 |
| 3 | `Mathlib.Tactic.Lift` | 9 | 9 | 1 |
| 3 | `Mathlib.Lean.Elab.InfoTree` | 9 | 3 | 0 |
| 3 | `Mathlib.Data.Ineq` | 6 | 3 | 0 |
| 3 | `Mathlib.Tactic.ExtractGoal` | 1 | 3 | 0 |
| 3 | `Mathlib.Tactic.Linter.Lint` | 1 | 3 | 0 |
| 3 | `Mathlib.Tactic.Linter.Style` | 16 | 2 | 0 |
| 3 | `Mathlib.Tactic.Linter.UnusedTactic` | 4 | 2 | 0 |
| 3 | `Mathlib.Tactic.Linter.MinImports` | 3 | 2 | 1 |
| 3 | `Mathlib.Lean.ContextInfo` | 8 | 1 | 0 |
| 3 | `Mathlib.Util.CodeActions` | 0 | 1 | 0 |
| 4 | `Mathlib.Tactic.Linter.UnusedInstancesInType` | 8 | 4 | 2 |
| 4 | `Mathlib.Tactic.TacticAnalysis` | 17 | 2 | 5 |

## Layer Distribution (Layers 0 to 15)

| Layer | Module Count |
| ---: | ---: |
| 0 | 2 |
| 1 | 1 |
| 2 | 26 |
| 3 | 10 |
| 4 | 2 |
| 5 | 2 |
| 6 | 1 |
| 7 | 1 |
| 8 | 189 |
| 9 | 62 |
| 10 | 28 |
| 11 | 13 |
| 12 | 6 |
| 13 | 4 |
| 14 | 5 |
| 15 | 7 |
