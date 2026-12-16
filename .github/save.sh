#!/bin/sh
# Commits a prize check's output files (prizes.yml): "sh .github/save.sh <file.enc> <state.json>".
# Rebases onto the latest main first and retries, so the owner's and the friend's jobs (or a manual run meeting a
# scheduled one) never clash. If the same files changed on both sides, this run's copy wins (-X theirs, in a rebase
# "theirs" is the commit being replayed: ours), so its win-notification marker is kept and nobody is notified twice.
# A failed rebase is always aborted before the next try, so the repository is never left half-rebased.
set -e
git config user.name "stash-bot"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
[ -f "$1" ] || { echo "Nothing to save"; exit 0; }
git add "$1" "$2"
if git diff --cached --quiet; then echo "No change"; exit 0; fi
git commit -q -m "Update"
for i in 1 2 3 4 5; do
  if git pull -q --rebase -X theirs origin main; then
    git push -q && { echo "Saved"; exit 0; }
  else
    git rebase --abort >/dev/null 2>&1 || true
  fi
  sleep $((i * 5))
done
echo "::error::Could not save the results"; exit 1
