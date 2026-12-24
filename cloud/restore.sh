#!/usr/bin/env bash
# Copies the last published listings from the "data" branch into a folder. No such branch yet is fine; any other failure is not,
# because carrying on without the listings would publish an empty site over a full one.
set -euo pipefail
to="$1"; mkdir -p "$to"
rc=0; git ls-remote --exit-code --heads origin data > /dev/null || rc=$?
if [ "$rc" = 2 ]; then echo "No listings yet"; exit 0; fi
[ "$rc" = 0 ] || exit "$rc"
git fetch -q --depth=1 origin data
for f in housescout.db.gz meta.json; do git show "FETCH_HEAD:$f" > "$to/$f"; done
# The sealed searches, for the scraper only. The site has no use for them.
if [ "${2:-}" = plan ] && git cat-file -e FETCH_HEAD:plan.sealed 2> /dev/null; then git show FETCH_HEAD:plan.sealed > "$to/plan.sealed"; fi
ls -l "$to"
