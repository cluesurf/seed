import Lean

open Lean

/-- Lightweight Mathlib4 v4.35.0 .olean kernel probe:
    imports one or more modules from the current Lake environment and emits NDJSON
    summarizing every constant declared in those modules (name, kind, level params,
    direct constant dependencies, and transitive axioms). -/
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

def collectTransitiveAxioms (env : Environment) (root : Name) : Array Name := Id.run do
  let mut visited : NameSet := {}
  let mut axioms : NameSet := {}
  let mut stack : Array Name := #[root]
  while !stack.isEmpty do
    let c := stack.back!
    stack := stack.pop
    if visited.contains c then continue
    visited := visited.insert c
    match env.find? c with
    | none => pure ()
    | some ci =>
      match ci with
      | .axiomInfo _ => axioms := axioms.insert c
      | _ =>
        for dep in ci.type.getUsedConstants do
          if !visited.contains dep then stack := stack.push dep
        if let some val := ci.value? then
          for dep in val.getUsedConstants do
            if !visited.contains dep then stack := stack.push dep
  return axioms.toArray.qsort (fun a b => a.toString < b.toString)

def main (args : List String) : IO Unit := do
  initSearchPath (← findSysroot)
  if args.isEmpty then
    IO.eprintln "usage: lake env lean --run lean4-probe.lean <ModuleName>..."
    return
  let modNames := args.toArray.map fun s => Syntax.decodeNameLit ("`" ++ s) |>.get!
  let imports := modNames.map fun m => { module := m : Import }
  let env ← importModules imports {}
  let mut total := 0
  let mut allAxioms : NameSet := {}
  let mut counts : Std.HashMap String Nat := {}
  for m in modNames do
    match env.getModuleIdx? m with
    | none =>
      IO.eprintln s!"module not found in env: {m}"
    | some idx =>
      let modData := env.header.moduleData[idx.toNat]!
      for c in modData.constNames do
        if c.isInternal then continue
        match env.find? c with
        | none => pure ()
        | some ci =>
          total := total + 1
          let k := constKind ci
          counts := counts.insert k ((counts.getD k 0) + 1)
          let axs := collectTransitiveAxioms env c
          for a in axs do
            allAxioms := allAxioms.insert a
          let deps := ci.type.getUsedConstants.toList ++ (ci.value?.map Expr.getUsedConstants |>.getD #[]).toList
          let depSet := deps.foldl (fun (acc : NameSet) d => acc.insert d) {}
          let axList := axs.toList.map (fun a => s!"\"{a}\"")
          IO.println s!"\{\"module\":\"{m}\",\"name\":\"{c}\",\"kind\":\"{k}\",\"lparams\":{ci.levelParams.length},\"deps\":{depSet.size},\"axioms\":[{String.intercalate "," axList}]}"
  let axSummary := allAxioms.toArray.qsort (fun a b => a.toString < b.toString) |>.toList.map Name.toString
  IO.eprintln s!"summary: modules={modNames.size} decls={total} axioms=[{String.intercalate ", " axSummary}]"
