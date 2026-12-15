#!/bin/sh
# Commits a prize check's output files (prizes.yml): "sh .github/save.sh <file.enc> <state.json>".
# Rebases onto the latest main first and retries, so the owner's and the friend's jobs never clash.
set -e
git config user.name "stash-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
[ -f "$1" ] || { echo "Nothing to save"; exit 0; }
git add "$1" "$2"
if git diff --cached --quiet; then echo "No change"; exit 0; fi
git commit -q -m "Update"
for i in 1 2 3 4; do
  git pull -q --rebase origin main && git push -q && { echo "Saved"; exit 0; }
  sleep $((i * 5))
done
echo "::error::Could not save the results"; exit 1
