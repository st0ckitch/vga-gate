#!/usr/bin/env bash
# Commits only when type check, lint, tests and the secrets scan all pass: scripts/dev/ship.sh "message"
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm -s typecheck
pnpm -s lint
if ! pnpm -s test > /tmp/ship-test.log 2>&1; then grep -E 'Test Files|Tests |×|FAIL|Error' /tmp/ship-test.log | cut -c1-240 | head -30; echo 'TESTS FAILED: nothing committed'; exit 1; fi
grep -E 'Test Files|Tests ' /tmp/ship-test.log
pnpm -s secrets:scan
git add -A
git commit -q -m "$1"
git log --oneline | head -1
