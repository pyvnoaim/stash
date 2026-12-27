#!/bin/sh
# Builds macos/build.noindex/Stash.app from Stash.swift and icon.png, and zips it into public/Stash.zip,
# which is what the website's "Get the Mac app" downloads and what installed apps update themselves
# from — commit the zip, its .sig and mac.json with any Swift change.
# `--install` also copies the app to /Applications.
set -e
cd "$(dirname "$0")"
# built where Spotlight never looks: a folder ending in .noindex is skipped, so the build is not a
# second "Stash" beside the installed one every time you search for it
mkdir -p build.noindex
app=build.noindex/Stash.app
version=$(node -p "require('../package.json').version")
pub=$(swift sign.swift pub)   # the update key's public half, which every update must verify against

rm -rf "$app" Stash.iconset Stash.app   # Stash.app: where builds used to land, which Spotlight did list
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" Stash.iconset

# universal, so the download runs on Intel Macs as well
for arch in arm64 x86_64; do
  swiftc -O -swift-version 5 -target $arch-apple-macos14 Stash.swift -o Stash-$arch
done
lipo -create Stash-arm64 Stash-x86_64 -output "$app/Contents/MacOS/Stash"
rm Stash-arm64 Stash-x86_64

# icon.png: public/favicon.svg with the margin the Dock expects
for s in 16 32 128 256 512; do
  sips -z $s $s icon.png --out Stash.iconset/icon_${s}x${s}.png >/dev/null
  d=$((s * 2)); sips -z $d $d icon.png --out Stash.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns Stash.iconset -o "$app/Contents/Resources/Stash.icns"
rm -rf Stash.iconset

cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Stash</string>
  <key>CFBundleIdentifier</key><string>xyz.pyvno.stash</string>
  <key>CFBundleExecutable</key><string>Stash</string>
  <key>CFBundleIconFile</key><string>Stash</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
  <key>NSAppleEventsUsageDescription</key><string>To go to the Ghostty tab a Claude Code session runs in.</string>
  <key>StashUpdateKey</key><string>$pub</string>
</dict></plist>
EOF

# Signed by a self-signed certificate kept in the login keychain (a copy in ~/.config/stash/signing.p12,
# its password beside it), not ad-hoc: an ad-hoc signature changes with every build, and macOS ties the
# Accessibility permission (Writing reads text fields with it) to the signature, so each update quietly
# lost it. This one names the certificate, which stays. No certificate on this Mac: ad-hoc, as before.
# Restore it with: security import ~/.config/stash/signing.p12 -P "$(cat ~/.config/stash/signing.pass)" -T /usr/bin/codesign
# By its SHA-1, pinned: macOS ties the permission to exactly this certificate, so another one, even of
# the same name, would reset it all the same (and the name alone is ambiguous after a second import).
# Self-signed, so `find-identity -v` hides it as untrusted; codesign signs with it regardless.
# Hardened (--options runtime): no other code can be loaded into it, since Stash's signature is what lets it answer
# Claude's permission requests (Asks). The one entitlement is for going to a Ghostty tab.
# No certificate here: stop, since an ad-hoc zip would go out to every Mac and reset Accessibility on
# each; STASH_ADHOC=1 builds one anyway, for a local try only.
id=3977AC172FC305BD67F03E17021B75F9A8F9C5F2
if security find-identity -p codesigning | grep -q "$id"; then
  codesign --force --options runtime --entitlements Stash.entitlements --sign "$id" "$app"
elif [ "$STASH_ADHOC" = 1 ]; then
  echo "no Stash Local Signing certificate: signing ad-hoc, do not ship this zip"
  codesign --force --sign - "$app"
else
  echo "no Stash Local Signing certificate in the keychain (restore it with the line above, or STASH_ADHOC=1 for a local try)" >&2
  exit 1
fi
echo "built macos/$app"
rm -f ../public/Stash.zip && ditto -c -k --keepParent "$app" ../public/Stash.zip && echo "zipped public/Stash.zip"
swift sign.swift sign ../public/Stash.zip > ../public/Stash.zip.sig
# which app the zip holds: an installed app on another version updates to it (Updater in Stash.swift)
printf '{"version":"%s"}\n' "$version" > ../public/mac.json

if [ "$1" = --install ]; then
  rm -rf /Applications/Stash.app && cp -R "$app" /Applications/ && echo "installed /Applications/Stash.app"
fi
