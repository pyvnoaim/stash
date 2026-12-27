#!/bin/sh
# Runs the rules for updates, the Agents page's reading of sessions, Allow and Deny, the clipboard's rules and the writing core (Stash.swift between its "core" marks) on their own, against check.swift:
# when a hint shows and goes, with no app and no model. With --model, the prompt is also scored on
# sentences with known answers, by Apple's on-device model; run that after any change to the prompt.
# --sessions prints what the Agents page would get on this Mac now, --spent its cost today and this week and how long that took,
# --pictures <folder> draws the creatures beside the notifications.
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
{ echo 'import AppKit'; echo 'import JavaScriptCore'; echo 'import NaturalLanguage'
  sed -n '/^\/\/ MARK: update core$/,/^\/\/ MARK: update core end$/p' Stash.swift
  sed -n '/^\/\/ MARK: sessions core$/,/^\/\/ MARK: sessions core end$/p' Stash.swift
  sed -n '/^\/\/ MARK: asks core$/,/^\/\/ MARK: asks core end$/p' Stash.swift
  sed -n '/^\/\/ MARK: clipboard core$/,/^\/\/ MARK: clipboard core end$/p' Stash.swift
  sed -n '/^\/\/ MARK: writing core$/,/^\/\/ MARK: writing core end$/p' Stash.swift; cat check.swift; } > "$tmp/main.swift"
swiftc -suppress-warnings -swift-version 5 "$tmp/main.swift" -o "$tmp/check"
"$tmp/check" "$@"
