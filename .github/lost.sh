#!/usr/bin/env bash
# Runs a workflow run again when only GitHub got in its way: no machine was free, a machine disappeared, or a download failed.
# A check that found a fault stays red. Usage: lost.sh <run id>   DRY=1 only says what it would do. Needs GH_REPO and gh.
set -euo pipefail
run=$1
# A step that only downloads has a name that starts with "Get ".
jobs=$(gh api --paginate "repos/$GH_REPO/actions/runs/$run/jobs?filter=latest&per_page=100" --jq '.jobs[]
  | select(.conclusion == "failure" or .conclusion == "cancelled" or .conclusion == "timed_out")
  | [.id, any(.steps[]; (.conclusion == "failure" or .conclusion == "cancelled") and (.name | startswith("Get "))), .name] | @tsv')
[ -n "$jobs" ] || { echo "Nothing failed."; exit 0; }
while IFS=$'\t' read -r id download name; do
  why=$(gh api "repos/$GH_REPO/check-runs/$id/annotations" --jq '.[].message')
  if grep -qE "not acquired by Runner|lost communication with the server" <<< "$why"; then
    echo "$name: no machine"
  elif [ "$download" = true ] && grep -qE "timed out after|maximum execution time|exit code" <<< "$why"; then
    echo "$name: a download failed"
  else
    echo "$name: a real failure, nothing is run again"
    exit 0
  fi
done <<< "$jobs"
[ -n "${DRY:-}" ] || gh run rerun "$run" --failed
