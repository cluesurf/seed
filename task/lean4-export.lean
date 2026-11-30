import Lean

open Lean

/-- Full Lean 4.35.0 `.olean` kernel exporter to NDJSON for Term kernel replay (`task/lean4-replay.ts`)
    and idiomatic `.tree` emission (`task/lean4-emit.ts`).

    Usage (from `deck/vibe/code/proof` via `lake --dir ... env lean --run`):
      lean --run task/lean4-export.lean --module Mathlib.Order.Defs.PartialOrder [--roots Name1,Name2] [--max-decls 500] [--out file.ndjson]

    Output: one compact JSON object per line in topological dependency order:
      - First line:  `{"kind":"meta","leanVersion":"4.35.0","modules":[...],"roots":[...],"count":N,"axioms":[...]}`
      - Subsequent lines: one per kernel constant (`axiom`, `def`, `theorem`, `opaque`, `quot`, `inductive`, `ctor`, `recursor`)
        with full `levelParams`, `type` Expr AST, optional `value` Expr AST, and inductive/ctor/recursor metadata. -/

partial def levelToJson (l : Level) : Json :=
  match l with
  | .zero => Json.mkObj [("k", "zero")]
  | .succ inner => Json.mkObj [("k", "succ"), ("u", levelToJson inner)]
  | .max a b => Json.mkObj [("k", "max"), ("a", levelToJson a), ("b", levelToJson b)]
  | .imax a b => Json.mkObj [("k", "imax"), ("a", levelToJson a), ("b", levelToJson b)]
  | .param n => Json.mkObj [("k", "param"), ("n", Json.str n.toString)]
  | .mvar id => Json.mkObj [("k", "mvar"), ("n", Json.str id.name.toString)]

def binderInfoStr (bi : BinderInfo) : String :=
  match bi with
  | .default => "default"
  | .implicit => "implicit"
  | .strictImplicit => "strictImplicit"
  | .instImplicit => "instImplicit"

partial def exprToJson (e : Expr) : Json :=
  match e with
  | .bvar idx => Json.mkObj [("k", "bvar"), ("i", Json.num idx)]
  | .fvar id => Json.mkObj [("k", "fvar"), ("n", Json.str id.name.toString)]
  | .mvar id => Json.mkObj [("k", "mvar"), ("n", Json.str id.name.toString)]
  | .sort lvl => Json.mkObj [("k", "sort"), ("u", levelToJson lvl)]
  | .const name lvls =>
      Json.mkObj [
        ("k", "const"),
        ("n", Json.str name.toString),
        ("us", Json.arr (lvls.toArray.map levelToJson))
      ]
  | .app fn arg =>
      Json.mkObj [("k", "app"), ("f", exprToJson fn), ("a", exprToJson arg)]
  | .lam name dom body bi =>
      Json.mkObj [
        ("k", "lam"),
        ("n", Json.str name.toString),
        ("t", exprToJson dom),
        ("b", exprToJson body),
        ("bi", Json.str (binderInfoStr bi))
      ]
  | .forallE name dom body bi =>
      Json.mkObj [
        ("k", "forall"),
        ("n", Json.str name.toString),
        ("t", exprToJson dom),
        ("b", exprToJson body),
        ("bi", Json.str (binderInfoStr bi))
      ]
  | .letE name ty val body nonDep =>
      Json.mkObj [
        ("k", "let"),
        ("n", Json.str name.toString),
        ("t", exprToJson ty),
        ("v", exprToJson val),
        ("b", exprToJson body),
        ("nd", Json.bool nonDep)
      ]
  | .lit (.natVal n) =>
      Json.mkObj [("k", "litNat"), ("v", Json.str (toString n))]
  | .lit (.strVal s) =>
      Json.mkObj [("k", "litStr"), ("v", Json.str s)]
  | .mdata _ inner =>
      exprToJson inner
  | .proj typeName idx struct =>
      Json.mkObj [
        ("k", "proj"),
        ("s", Json.str typeName.toString),
        ("i", Json.num idx),
        ("e", exprToJson struct)
      ]

def constKind (ci : ConstantInfo) : String :=
  match ci with
  | .axiomInfo _  => "axiom"
  | .defnInfo _   => "def"
  | .thmInfo _    => "theorem"
  | .opaqueInfo _ => "opaque"
  | .quotInfo _   => "quot"
  | .inductInfo _ => "inductive"
  | .ctorInfo _   => "ctor"
  | .recInfo _    => "recursor"

def constValue? (ci : ConstantInfo) : Option Expr :=
  match ci with
  | .defnInfo v => some v.value
  | .thmInfo v => some v.value
  | .opaqueInfo v => some v.value
  | _ => none

def directDeps (ci : ConstantInfo) : Array Name := Id.run do
  let mut seen : NameSet := {}
  let mut out : Array Name := #[]
  let pushUnique := fun (n : Name) (s : NameSet) (a : Array Name) =>
    if s.contains n then (s, a) else (s.insert n, a.push n)
  for dep in ci.type.getUsedConstants do
    let (s, a) := pushUnique dep seen out
    seen := s; out := a
  if let some val := constValue? ci then
    for dep in val.getUsedConstants do
      let (s, a) := pushUnique dep seen out
      seen := s; out := a
  match ci with
  | .inductInfo val =>
      for c in val.ctors do
        let (s, a) := pushUnique c seen out
        seen := s; out := a
  | .ctorInfo val =>
      let (s, a) := pushUnique val.induct seen out
      seen := s; out := a
  | .recInfo val =>
      for ind in val.all do
        let (s, a) := pushUnique ind seen out
        seen := s; out := a
      for rule in val.rules do
        let (s, a) := pushUnique rule.ctor seen out
        seen := s; out := a
        for dep in rule.rhs.getUsedConstants do
          let (s2, a2) := pushUnique dep seen out
          seen := s2; out := a2
  | _ => pure ()
  return out

abbrev DagState := Std.HashMap Expr Nat × Array Json

partial def internExpr (e : Expr) : StateM DagState Json := do
  match e with
  | .mdata _ inner => internExpr inner
  | .bvar idx => pure (Json.mkObj [("k", "bvar"), ("i", Json.num idx)])
  | .fvar id => pure (Json.mkObj [("k", "fvar"), ("n", Json.str id.name.toString)])
  | .mvar id => pure (Json.mkObj [("k", "mvar"), ("n", Json.str id.name.toString)])
  | .sort lvl => pure (Json.mkObj [("k", "sort"), ("u", levelToJson lvl)])
  | .lit (.natVal n) => pure (Json.mkObj [("k", "litNat"), ("v", Json.str (toString n))])
  | .lit (.strVal s) => pure (Json.mkObj [("k", "litStr"), ("v", Json.str s)])
  | _ =>
      let (tbl, _) ← get
      if let some idx := tbl.get? e then
        return Json.mkObj [("k", "ref"), ("id", Json.num idx)]
      let node ← match e with
        | .const name lvls =>
            pure (Json.mkObj [
              ("k", "const"),
              ("n", Json.str name.toString),
              ("us", Json.arr (lvls.toArray.map levelToJson))
            ])
        | .app fn arg => do
            let fj ← internExpr fn
            let aj ← internExpr arg
            pure (Json.mkObj [("k", "app"), ("f", fj), ("a", aj)])
        | .lam name dom body bi => do
            let tj ← internExpr dom
            let bj ← internExpr body
            pure (Json.mkObj [
              ("k", "lam"),
              ("n", Json.str name.toString),
              ("t", tj),
              ("b", bj),
              ("bi", Json.str (binderInfoStr bi))
            ])
        | .forallE name dom body bi => do
            let tj ← internExpr dom
            let bj ← internExpr body
            pure (Json.mkObj [
              ("k", "forall"),
              ("n", Json.str name.toString),
              ("t", tj),
              ("b", bj),
              ("bi", Json.str (binderInfoStr bi))
            ])
        | .letE name ty val body nonDep => do
            let tj ← internExpr ty
            let vj ← internExpr val
            let bj ← internExpr body
            pure (Json.mkObj [
              ("k", "let"),
              ("n", Json.str name.toString),
              ("t", tj),
              ("v", vj),
              ("b", bj),
              ("nd", Json.bool nonDep)
            ])
        | .proj typeName idx struct => do
            let ej ← internExpr struct
            pure (Json.mkObj [
              ("k", "proj"),
              ("s", Json.str typeName.toString),
              ("i", Json.num idx),
              ("e", ej)
            ])
        | _ => pure Json.null
      let (tbl2, arr2) ← get
      let idx := arr2.size
      set (tbl2.insert e idx, arr2.push node)
      return Json.mkObj [("k", "ref"), ("id", Json.num idx)]

def declToJsonDag (ci : ConstantInfo) : Json :=
  let (fields, (_, exprs)) := (do
    let tyJ ← internExpr ci.type
    let base : List (String × Json) := [
      ("kind", Json.str (constKind ci)),
      ("name", Json.str ci.name.toString),
      ("lparams", Json.arr (ci.levelParams.toArray.map (fun (n : Name) => Json.str n.toString))),
      ("type", tyJ)
    ]
    let extra : List (String × Json) ← match ci with
      | .axiomInfo val =>
          pure [("isUnsafe", Json.bool val.isUnsafe)]
      | .defnInfo val => do
          let vj ← internExpr val.value
          pure [("value", vj)]
      | .thmInfo val => do
          let vj ← internExpr val.value
          pure [("value", vj)]
      | .opaqueInfo val => do
          let vj ← internExpr val.value
          pure [("value", vj)]
      | .quotInfo val =>
          let qk := match val.kind with
            | .type => "type"
            | .ctor => "ctor"
            | .lift => "lift"
            | .ind  => "ind"
          pure [("quotKind", Json.str qk)]
      | .inductInfo val =>
          pure [
            ("numParams", Json.num val.numParams),
            ("numIndices", Json.num val.numIndices),
            ("all", Json.arr (val.all.toArray.map (fun (n : Name) => Json.str n.toString))),
            ("ctors", Json.arr (val.ctors.toArray.map (fun (n : Name) => Json.str n.toString))),
            ("isRec", Json.bool val.isRec),
            ("isReflexive", Json.bool val.isReflexive),
            ("isNested", Json.bool val.isNested)
          ]
      | .ctorInfo val =>
          pure [
            ("induct", Json.str val.induct.toString),
            ("cidx", Json.num val.cidx),
            ("numParams", Json.num val.numParams),
            ("numFields", Json.num val.numFields)
          ]
      | .recInfo val => do
          let mut rulesJson : Array Json := #[]
          for r in val.rules do
            let rj ← internExpr r.rhs
            rulesJson := rulesJson.push (Json.mkObj [
              ("ctor", Json.str r.ctor.toString),
              ("nfields", Json.num r.nfields),
              ("rhs", rj)
            ])
          pure [
            ("all", Json.arr (val.all.toArray.map (fun (n : Name) => Json.str n.toString))),
            ("numParams", Json.num val.numParams),
            ("numIndices", Json.num val.numIndices),
            ("numMotives", Json.num val.numMotives),
            ("numMinors", Json.num val.numMinors),
            ("k", Json.bool val.k),
            ("rules", Json.arr rulesJson)
          ]
    pure (base ++ extra)
  ).run ({}, #[])
  Json.mkObj (fields ++ [("exprs", Json.arr exprs)])

def hasSubstr (s sub : String) : Bool :=
  (s.splitOn sub).length > 1

def isMetaOrCompilerRoot (env : Environment) (n : Name) : Bool :=
  let s := n.toString
  if n.isInternal || s.startsWith "Lean." || s.startsWith "Lake." || s.startsWith "Mathlib.Tactic." || s.startsWith "Mathlib.Lean." || s.startsWith "Std.Tactic." then
    true
  else if hasSubstr s "._cstage" || hasSubstr s "._closed" || hasSubstr s "._sunfold" || hasSubstr s ".eq_def" then
    true
  else
    match env.find? n with
    | none => true
    | some ci =>
        if ci.isUnsafe then true
        else match ci with
          | .defnInfo v =>
              let used := v.type.getUsedConstants ++ v.value.getUsedConstants
              used.any (fun u =>
                let us := u.toString
                us == "lcProof" || us.startsWith "Lean.Expr" || us.startsWith "Lean.Meta." || us.startsWith "Lean.Elab." || us.startsWith "Lean.Syntax")
          | .thmInfo v =>
              let used := v.type.getUsedConstants ++ v.value.getUsedConstants
              used.any (fun u => u.toString == "lcProof")
          | _ => false

def declToJson (ci : ConstantInfo) : Json :=
  let base : List (String × Json) := [
    ("kind", Json.str (constKind ci)),
    ("name", Json.str ci.name.toString),
    ("lparams", Json.arr (ci.levelParams.toArray.map (fun n => Json.str n.toString))),
    ("type", exprToJson ci.type)
  ]
  let extra : List (String × Json) :=
    match ci with
    | .axiomInfo val =>
        [("isUnsafe", Json.bool val.isUnsafe)]
    | .defnInfo val =>
        [("value", exprToJson val.value)]
    | .thmInfo val =>
        [("value", exprToJson val.value)]
    | .opaqueInfo val =>
        [("value", exprToJson val.value)]
    | .quotInfo val =>
        let qk := match val.kind with
          | .type => "type"
          | .ctor => "ctor"
          | .lift => "lift"
          | .ind  => "ind"
        [("quotKind", Json.str qk)]
    | .inductInfo val =>
        [
          ("numParams", Json.num val.numParams),
          ("numIndices", Json.num val.numIndices),
          ("all", Json.arr (val.all.toArray.map (fun n => Json.str n.toString))),
          ("ctors", Json.arr (val.ctors.toArray.map (fun n => Json.str n.toString))),
          ("isRec", Json.bool val.isRec),
          ("isReflexive", Json.bool val.isReflexive),
          ("isNested", Json.bool val.isNested)
        ]
    | .ctorInfo val =>
        [
          ("induct", Json.str val.induct.toString),
          ("cidx", Json.num val.cidx),
          ("numParams", Json.num val.numParams),
          ("numFields", Json.num val.numFields)
        ]
    | .recInfo val =>
        let rulesJson := val.rules.toArray.map fun r =>
          Json.mkObj [
            ("ctor", Json.str r.ctor.toString),
            ("nfields", Json.num r.nfields),
            ("rhs", exprToJson r.rhs)
          ]
        [
          ("all", Json.arr (val.all.toArray.map (fun n => Json.str n.toString))),
          ("numParams", Json.num val.numParams),
          ("numIndices", Json.num val.numIndices),
          ("numMotives", Json.num val.numMotives),
          ("numMinors", Json.num val.numMinors),
          ("k", Json.bool val.k),
          ("rules", Json.arr rulesJson)
        ]
  Json.mkObj (base ++ extra)

/-- Post-order DFS collecting transitive dependency closure in topological order (deps before users). -/
partial def collectTopo (env : Environment) (roots : Array Name) (maxDecls : Nat) : (Array Name × Array Name) := Id.run do
  let mut state : Std.HashMap Name Nat := {} -- 1 = visiting, 2 = visited
  let mut order : Array Name := #[]
  let mut axioms : NameSet := {}
  let mut stack : Array (Name × Bool) := #[]
  for r in roots.reverse do
    stack := stack.push (r, false)
  while !stack.isEmpty do
    if maxDecls > 0 && order.size >= maxDecls then break
    let (n, expanded) := stack.back!
    stack := stack.pop
    let st := state.getD n 0
    if expanded then
      if st != 2 then
        state := state.insert n 2
        order := order.push n
    else
      if st != 0 then continue
      match env.find? n with
      | none => continue
      | some ci =>
          state := state.insert n 1
          stack := stack.push (n, true)
          match ci with
          | .axiomInfo _ => axioms := axioms.insert n
          | _ => pure ()
          let deps := directDeps ci
          for d in deps.reverse do
            if state.getD d 0 == 0 then
              stack := stack.push (d, false)
  return (order, axioms.toArray.qsort (fun a b => a.toString < b.toString))

def parseName (s : String) : Name :=
  Syntax.decodeNameLit ("`" ++ s) |>.getD (Name.mkSimple s)

def splitComma (s : String) : Array String :=
  (s.splitOn ",").toArray.filter (fun x => !x.isEmpty)

def main (args : List String) : IO Unit := do
  initSearchPath (← findSysroot)
  let mut modStrs : Array String := #[]
  let mut rootStrs : Array String := #[]
  let mut outPath : Option String := none
  let mut maxDecls : Nat := 0
  let mut useDag : Bool := true
  let mut mathOnly : Bool := false
  let mut i := 0
  let argv := args.toArray
  while i < argv.size do
    let a := argv[i]!
    if a == "--module" && i + 1 < argv.size then
      modStrs := modStrs ++ splitComma argv[i + 1]!
      i := i + 2
    else if a == "--roots" && i + 1 < argv.size then
      rootStrs := rootStrs ++ splitComma argv[i + 1]!
      i := i + 2
    else if a == "--out" && i + 1 < argv.size then
      outPath := some argv[i + 1]!
      i := i + 2
    else if a == "--max-decls" && i + 1 < argv.size then
      maxDecls := argv[i + 1]!.toNat?.getD 0
      i := i + 2
    else if a == "--tree" then
      useDag := false
      i := i + 1
    else if a == "--dag" then
      useDag := true
      i := i + 1
    else if a == "--math-only" then
      mathOnly := true
      i := i + 1
    else
      modStrs := modStrs.push a
      i := i + 1
  if modStrs.isEmpty then
    IO.eprintln "usage: lean --run lean4-export.lean --module Mod1[,Mod2] [--roots Name1,Name2] [--max-decls N] [--math-only] [--dag|--tree] [--out file.ndjson]"
    IO.Process.exit 2
  let modNames := modStrs.map parseName
  let imports := modNames.map fun m => { module := m : Import }
  let env ← importModules imports {}
  let mut roots : Array Name := #[]
  if !rootStrs.isEmpty then
    roots := rootStrs.map parseName
  else
    for m in modNames do
      match env.getModuleIdx? m with
      | none => IO.eprintln s!"warning: module not found: {m}"
      | some idx =>
          let modData := env.header.moduleData[idx.toNat]!
          for c in modData.constNames do
            if !c.isInternal && (!mathOnly || !isMetaOrCompilerRoot env c) then
              roots := roots.push c
  let (order, axioms) := collectTopo env roots maxDecls
  let metaJson := Json.mkObj [
    ("kind", Json.str "meta"),
    ("leanVersion", Json.str "4.35.0"),
    ("format", Json.str (if useDag then "dag" else "tree")),
    ("modules", Json.arr (modStrs.map Json.str)),
    ("roots", Json.arr (roots.map (fun n => Json.str n.toString))),
    ("count", Json.num order.size),
    ("axioms", Json.arr (axioms.map (fun n => Json.str n.toString)))
  ]
  let mut lines : Array String := #[metaJson.compress]
  for n in order do
    if let some ci := env.find? n then
      let j := if useDag then declToJsonDag ci else declToJson ci
      lines := lines.push j.compress
  let payload := String.intercalate "\n" lines.toList ++ "\n"
  match outPath with
  | some p => IO.FS.writeFile p payload
  | none => IO.print payload
  IO.eprintln s!"lean4-export: modules={modNames.size} roots={roots.size} exported={order.size} axioms=[{String.intercalate ", " (axioms.toList.map Name.toString)}]"
