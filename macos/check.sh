#!/bin/sh
# Runs the writing core (Stash.swift between its "writing core" marks) on its own, against check.swift:
# when a hint shows and goes, with no app and no model. With --model, the prompt is also scored on
# sentences with known answers, by Apple's on-device model; run that after any change to the prompt.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{ echo 'import AppKit'; echo 'import NaturalLanguage'
  sed -n '/^\/\/ MARK: writing core$/,/^\/\/ MARK: writing core end$/p' Stash.swift; cat check.swift; } > "$tmp/main.swift"
swiftc -suppress-warnings -swift-version 5 "$tmp/main.swift" -o "$tmp/check"
"$tmp/check" "$@"
