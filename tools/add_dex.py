"""Copy an APK made by aapt2 into a fresh zip with classes.dex added.

Appending to aapt2's zip in place left local headers that disagreed with the
central directory, which zipalign warned about; a clean copy avoids that.
Each entry keeps its compression, so resources.arsc stays stored.
Usage: python -I add_dex.py in.apk classes.dex out.apk
"""
import sys
import zipfile

src, dex, out = sys.argv[1:4]
with zipfile.ZipFile(src) as zin, zipfile.ZipFile(out, "w") as zout:
    for info in zin.infolist():
        entry = zipfile.ZipInfo(info.filename, date_time=info.date_time)
        entry.compress_type = info.compress_type
        entry.external_attr = info.external_attr
        zout.writestr(entry, zin.read(info.filename))
    zout.write(dex, "classes.dex", compress_type=zipfile.ZIP_DEFLATED)

with zipfile.ZipFile(out) as z:
    for info in z.infolist():
        if info.filename == "resources.arsc" and info.compress_type != zipfile.ZIP_STORED:
            sys.exit("resources.arsc must not be compressed")
