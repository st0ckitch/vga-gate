#!/usr/bin/env bash
# Commits only when type check, lint, tests and the secrets scan all pass: scripts/dev/ship.sh "message"
set -euo pipefail
cd "$(dirname "$0")/../.."
pnpm -s typecheck
pnpm -s lint
pnpm -s test 2>&1 | grep -E 'Test Files|Tests |×|FAIL|Error' | cut -c1-240 | head -30
pnpm -s secrets:scan
git add -A
git commit -q -m "$1"
git log --oneline | head -1
