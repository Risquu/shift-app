#!/bin/sh
# Run the engine tests and the interface tests in a headless browser (no Node
# needed): Edge on Windows (Git Bash), Chrome or Chromium elsewhere (GitHub
# Actions). Prints each page's report and exits non-zero if anything failed.
# Usage, from the repo root:   sh tools/test.sh
root="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))"
edge="/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
if [ -x "$edge" ]; then
  browser="$edge"; extra=""
else
  browser="$(command -v google-chrome || command -v chromium || command -v chromium-browser)"; extra="--no-sandbox"
fi
[ -n "$browser" ] || { echo "No Edge, Chrome or Chromium found"; exit 2; }
profile="${TEMP:-${TMPDIR:-/tmp}}/shift-hours-test-profile"
status=0
for page in index.html ui.html; do
  case "$root" in /*) url="file://$root/web/tests/$page" ;; *) url="file:///$root/web/tests/$page" ;; esac
  echo "== $page"
  report="$("$browser" --headless=new --disable-gpu --no-first-run --no-default-browser-check $extra \
    --user-data-dir="$profile" --dump-dom "$url" 2>/dev/null |
    sed -n '/<pre id="out">/,/<\/pre>/p' | sed 's/<[^>]*>//g; s/&amp;/\&/g; s/&lt;/</g; s/&gt;/>/g; s/&quot;/"/g')"
  echo "$report"
  echo "$report" | grep -q "RESULT: [0-9]* passed, 0 failed" || status=1
done
exit $status
