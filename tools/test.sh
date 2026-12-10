#!/bin/sh
# Run the engine tests in headless Edge (no Node needed) and print the report.
# Usage: sh tools/test.sh        (from the repo root, in Git Bash)
here="$(cd "$(dirname "$0")/.." && pwd -W 2>/dev/null || pwd)"
edge="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
profile="${TEMP:-/tmp}/shift-hours-test-profile"
"$edge" --headless=new --disable-gpu --no-first-run --no-default-browser-check \
  --user-data-dir="$profile" --dump-dom "file:///$here/web/tests/index.html" 2>/dev/null |
  sed -n '/<pre id="out">/,/<\/pre>/p' | sed 's/<[^>]*>//g; s/&amp;/\&/g; s/&lt;/</g; s/&gt;/>/g; s/&quot;/"/g'
