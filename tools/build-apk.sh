#!/bin/sh
# Build the Android app straight from the SDK's tools (no Gradle):
# aapt2 (resources and manifest) -> javac -> d8 (dex) -> zipalign -> apksigner.
# The web app in web/ is copied in as assets.
#
# Usage, in Git Bash from the repo root:   sh tools/build-apk.sh
# Signing: with android/keystore.properties (never committed) it signs for
# release; without it, with Android's standard debug key. An installed app can
# only be updated by an APK signed with the same key.
set -e

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
SDK="$(cd "$SDK" && pwd)"
BT="$SDK/build-tools/$(ls "$SDK/build-tools" | sort -V | tail -1)"
PLATFORM="$SDK/platforms/$(ls "$SDK/platforms" | sort -V | tail -1)"
JBR="/c/Program Files/Android/Android Studio/jbr"
export JAVA_HOME="${JAVA_HOME:-C:/Program Files/Android/Android Studio/jbr}"
export PATH="$JBR/bin:$PATH"

VERSION="$(sed -n "s/.*SA.VERSION = '\([0-9.]*\)'.*/\1/p" "$ROOT/web/js/platform.js")"
[ -n "$VERSION" ] || { echo "No SA.VERSION in web/js/platform.js"; exit 1; }
CODE="$(echo "$VERSION" | awk -F. '{ print $1 * 10000 + $2 * 100 + $3 }')"
OUT="$ROOT/android/build"

echo "Building Shift Hours $VERSION (version code $CODE)"
echo "  build tools: $BT"
echo "  platform:    $PLATFORM"
rm -rf "$OUT"
mkdir -p "$OUT/compiled" "$OUT/classes" "$OUT/dex" "$OUT/assets/www"

# Web app as assets (tests and tools stay out).
cp "$ROOT/web/index.html" "$ROOT/web/app.css" "$ROOT/web/icon.svg" "$OUT/assets/www/"
cp -r "$ROOT/web/js" "$OUT/assets/www/js"

# Resources and manifest.
"$BT/aapt2" compile --dir "$ROOT/android/res" -o "$OUT/compiled/res.zip"
"$BT/aapt2" link -o "$OUT/unaligned.apk" -I "$PLATFORM/android.jar" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  --min-sdk-version 26 --target-sdk-version 35 \
  --version-code "$CODE" --version-name "$VERSION" \
  -A "$OUT/assets" "$OUT/compiled/res.zip"

# Code.
javac --release 17 -nowarn -encoding UTF-8 -classpath "$PLATFORM/android.jar" -d "$OUT/classes" \
  $(find "$ROOT/android/src" -name '*.java')
"$BT/d8.bat" --release --min-api 26 --lib "$PLATFORM/android.jar" --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')
# Rewrite the archive with the dex added, keeping each entry's compression
# (resources.arsc must stay stored for Android 11+), then align it.
python -I "$ROOT/tools/add_dex.py" "$OUT/unaligned.apk" "$OUT/dex/classes.dex" "$OUT/with-dex.apk"
"$BT/zipalign" -p -f 4 "$OUT/with-dex.apk" "$OUT/aligned.apk"

# Sign.
PROPS="$ROOT/android/keystore.properties"
if [ -f "$PROPS" ]; then
  prop() { sed -n "s/^$1=//p" "$PROPS" | tr -d '\r'; }
  APK="$OUT/shift-hours-$VERSION.apk"
  KS_PASS="$(prop storePassword)" KEY_PASS="$(prop keyPassword)" \
    "$BT/apksigner.bat" sign --ks "$(prop storeFile)" --ks-key-alias "$(prop keyAlias)" \
    --ks-pass env:KS_PASS --key-pass env:KEY_PASS --out "$APK" "$OUT/aligned.apk"
  echo "Signed for release."
else
  DEBUG_KS="$HOME/.android/debug.keystore"
  if [ ! -f "$DEBUG_KS" ]; then
    mkdir -p "$HOME/.android"
    keytool -genkeypair -keystore "$DEBUG_KS" -storepass android -alias androiddebugkey -keypass android \
      -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
    echo "Made Android's standard debug key at $DEBUG_KS"
  fi
  APK="$OUT/shift-hours-$VERSION-debug.apk"
  "$BT/apksigner.bat" sign --ks "$DEBUG_KS" --ks-key-alias androiddebugkey \
    --ks-pass pass:android --key-pass pass:android --out "$APK" "$OUT/aligned.apk"
  echo "Signed with the debug key (fine for testing; a release needs its own key)."
fi
"$BT/apksigner.bat" verify "$APK"
ls -l "$APK"
