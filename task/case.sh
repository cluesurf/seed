#!/bin/sh
# Negative controls for code/vibe. Each file under test/case/vibe perturbs true theorems (a wrong table, a wrong sign, a
# wrong constant) and every one of its rules must be REFUSED by the kernel. A control that compiles means a law in the
# library is vacuous.
#
# Expected refusals: law 17, eisenstein 5, coin 2, algebra 4, group 7, geometry 8, dynamics 6, boost 1.
#
# usage: sh task/case.sh
root=$(cd "$(dirname "$0")/.." && pwd)
line=$root/../term/host/line.js

node "$line" test "$root/test/case/vibe" --plain
