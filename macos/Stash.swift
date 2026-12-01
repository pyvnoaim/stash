// Stash for macOS: one window, one WKWebView on the deployed app. Everything the app is lives on
// the server and in this web view's own localStorage; this file only supplies what a browser tab
// would have — a menu bar, file pickers, downloads, and links that leave in the default browser —
// plus updating itself.
// The page's half is src/lib/mac.ts.
// ponytail: no Xcode project, `macos/build.sh` compiles this with swiftc.
import AppKit
import CryptoKit
import UserNotifications
import WebKit

// `defaults write xyz.pyvno.stash url http://localhost:5173` points it at a dev server.
let home = URL(string: UserDefaults.standard.string(forKey: "url") ?? "https://stash.pyvno.xyz")!

@MainActor
final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate,
  WKScriptMessageHandlerWithReply, NSWindowDelegate {
  var window: NSWindow!
  var web: WKWebView!
  var side: DragStrip!
  var clipboard: Clipboard!

  func applicationDidFinishLaunching(_ note: Notification) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()   // persistent: localStorage and the session cookie survive a quit
    // its presence is also how the page knows it is in the app
    config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "stash")
    // the clipboard's pictures, loaded by the page straight from disk (Clipboard.Files)
    clipboard = Clipboard()
    config.setURLSchemeHandler(Clipboard.Files(dir: clipboard.dir), forURLScheme: "stash-clip")
    web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    web.isInspectable = true
    // the page's own sheet colour behind it until it paints, so a dark launch does not flash white
    let sheet = NSColor(name: nil) { look in
      look.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        ? NSColor(srgbRed: 0x1a / 255, green: 0x1b / 255, blue: 0x1e / 255, alpha: 1) : .white
    }
    web.setValue(false, forKey: "drawsBackground")
    web.underPageBackgroundColor = sheet

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    window.title = "Stash"
    /* No title bar: the page runs to the top edge and the three buttons sit in the sidebar's first
       row, beside the wordmark (the page makes room — see `mac` in src/lib/mac.ts). The window still
       moves by its top edge: a thin native strip over the page does what a title bar would. */
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .hidden
    /* The buttons sit inset and lower, as in Notes or Mail, rather than tight in the corner of a
       28-point bar — placed by hand (`placeButtons`), not by an empty toolbar: with a toolbar on the
       window, Rectangle could no longer find it. */
    window.delegate = self
    // light or dark follows the page's own theme (the "theme" op from src/lib/mac.ts), not the Mac's
    window.backgroundColor = sheet
    window.isReleasedWhenClosed = false
    let frame = NSView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800))   // the window's size, so the parts resize from it
    /* Under everything, the Mac's own sidebar material, blurring what is behind the window: Stash 8's
       page leaves its sidebar and list clear (`html.mac` in src/app8/app.css) and paints only its
       sheets. It follows the window: dimmed when another app is in front, solid under Reduce
       Transparency. A page with its own background, like Stash 7's, simply covers it. */
    let glass = NSVisualEffectView(frame: frame.bounds)
    glass.material = .sidebar
    glass.blendingMode = .behindWindow
    glass.state = .followsWindowActiveState
    glass.autoresizingMask = [.width, .height]
    frame.addSubview(glass)
    web.frame = frame.bounds
    web.autoresizingMask = [.width, .height]
    frame.addSubview(web)
    // the margin above the page, across the whole window
    let margin = DragStrip(frame: NSRect(x: 0, y: frame.bounds.height - 8, width: frame.bounds.width, height: 8))
    margin.autoresizingMask = [.width, .minYMargin]
    frame.addSubview(margin)
    // the sidebar's first row, beside the buttons — as wide as the page says the sidebar is ("chrome")
    side = DragStrip(frame: NSRect(x: 0, y: frame.bounds.height - DragStrip.height, width: 0, height: DragStrip.height))
    side.autoresizingMask = [.minYMargin]
    frame.addSubview(side)
    window.contentView = frame
    window.center()
    window.setFrameAutosaveName("main")
    window.makeKeyAndOrderFront(nil)
    placeButtons()
    watchButtons()

    NSApp.mainMenu = menu()
    // the system's own Window menu: Move & Resize, tiling, the open-window list
    NSApp.windowsMenu = NSApp.mainMenu?.items.last?.submenu
    /* Due-date reminders came out in 6.4.0, but what an older build handed macOS is still
       scheduled there and would fire for tasks long finished. Cleared on every launch; costs
       nothing when there is none. */
    let center = UNUserNotificationCenter.current()
    center.removeAllPendingNotificationRequests()
    center.removeAllDeliveredNotifications()
    web.load(URLRequest(url: home))
    clipboard.changed = { [weak self] change in self?.send("stash:clips", change) }
    Task { await update() }
    Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { _ in Task { @MainActor in await self.update() } }
  }

  // MARK: updates

  /// Installed over this copy and waiting for a restart, so a later check does not fetch it again.
  var updated: String?

  /// What the site serves (`mac.json`, written by build.sh) against this copy's version. A newer
  /// one is downloaded, checked against the key this app shipped with, and put in place of this
  /// bundle; the page offers the restart. A zip that does not verify is never unpacked.
  func update() async {
    let info = Bundle.main.infoDictionary ?? [:]
    guard updated == nil,
          let raw = (info["StashUpdateKey"] as? String).flatMap({ Data(base64Encoded: $0) }),
          let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) else { return }
    func get(_ path: String) async throws -> Data {
      let (data, res) = try await URLSession.shared.data(for: URLRequest(url: home.appending(path: path), cachePolicy: .reloadIgnoringLocalCacheData))
      guard (res as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
      return data
    }
    let fm = FileManager.default
    let tmp = fm.temporaryDirectory.appending(path: "stash-update-\(UUID().uuidString)")
    defer { try? fm.removeItem(at: tmp) }
    do {
      let served = try JSONDecoder().decode([String: String].self, from: try await get("mac.json"))
      let current = info["CFBundleShortVersionString"] as? String ?? "0"
      guard let version = served["version"], newer(version, than: current) else { return }
      let zip = try await get("Stash.zip")
      let sig = String(decoding: try await get("Stash.zip.sig"), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
      guard let signature = Data(base64Encoded: sig), key.isValidSignature(signature, for: zip) else { return }
      try fm.createDirectory(at: tmp, withIntermediateDirectories: true)
      try zip.write(to: tmp.appending(path: "Stash.zip"))
      let unzip = try Process.run(URL(fileURLWithPath: "/usr/bin/ditto"),
                                  arguments: ["-x", "-k", tmp.appending(path: "Stash.zip").path, tmp.path])
      await Task.detached { unzip.waitUntilExit() }.value
      let fresh = tmp.appending(path: "Stash.app")
      // the version that counts is the one inside the signed app, not mac.json's word for it: an old
      // zip signed long ago must not roll this one back to whatever was wrong with it
      guard unzip.terminationStatus == 0, let bundle = Bundle(url: fresh),
            bundle.bundleIdentifier == Bundle.main.bundleIdentifier,
            let inside = bundle.infoDictionary?["CFBundleShortVersionString"] as? String,
            inside == version, newer(inside, than: current) else { return }
      do {
        _ = try fm.replaceItemAt(Bundle.main.bundleURL, withItemAt: fresh)
      } catch {
        // run from somewhere read-only — still in Downloads, so macOS moved it to a private copy
        send("stash:update-failed", version)
        return
      }
      updated = version
      send("stash:updated", version)
    } catch {
      return   // offline, or the server did not answer: the next check tries again
    }
  }

  /// 5.10.0 after 5.9.2: compared number by number, not as text.
  func newer(_ a: String, than b: String) -> Bool { a.compare(b, options: .numeric) == .orderedDescending }

  /// Quit, and open the same path again once this process is gone — which is now the new version.
  func relaunch() {
    let wait = Process()
    wait.executableURL = URL(fileURLWithPath: "/bin/sh")
    wait.arguments = ["-c", "while kill -0 $1 2>/dev/null; do sleep 0.2; done; open \"$0\"",
                      Bundle.main.bundleURL.path, String(ProcessInfo.processInfo.processIdentifier)]
    try? wait.run()
    NSApp.terminate(nil)
  }

  /// An event on the page's window (see src/lib/mac.ts). Arguments, not interpolation, so a detail
  /// cannot break out of the string it is in.
  func send(_ name: String, _ detail: String) {
    // only to the app's own page: the same origin test the page's requests have to pass
    guard let u = web.url, u.scheme == home.scheme, u.host == home.host, u.port == home.port else { return }
    web.callAsyncJavaScript("dispatchEvent(new CustomEvent(name, { detail }))",
                           arguments: ["name": name, "detail": detail], in: nil, in: .page, completionHandler: nil)
  }

  /// Where the three buttons go: centred in a 52-point band, 20 points in. macOS lays them out again
  /// whenever it likes — on every resize, leaving full screen, and once more after the window first
  /// appears, which is why they sat in the corner at launch until the window was dragged. So each
  /// button is watched, and put back the moment macOS moves it (`watchButtons`).
  func placeButtons() {
    // in full screen the title area is macOS's own, drawn apart from the window: leave it be
    guard !window.styleMask.contains(.fullScreen),
          let close = window.standardWindowButton(.closeButton), let band = close.superview?.superview else { return }
    var f = band.frame
    f.size.height = DragStrip.height
    f.origin.y = window.frame.height - DragStrip.height
    band.frame = f
    for (i, kind) in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton].enumerated() {
      guard let b = window.standardWindowButton(kind) else { continue }
      b.setFrameOrigin(NSPoint(x: 20 + CGFloat(i) * 20, y: (DragStrip.height - b.frame.height) / 2))
    }
  }
  func watchButtons() {
    /* The band they sit in, first: a moment after launch macOS shrinks it back to its own 32 points
       without touching the buttons, which leaves them pressed against the top — measured, not
       guessed: the buttons stayed at (20, 19) while the band went from 52 to 32. */
    if let band = window.standardWindowButton(.closeButton)?.superview?.superview {
      band.postsFrameChangedNotifications = true
      NotificationCenter.default.addObserver(forName: NSView.frameDidChangeNotification, object: band, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          guard let self, band.frame.height != DragStrip.height else { return }
          self.placeButtons()
        }
      }
    }
    for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
      guard let b = window.standardWindowButton(kind) else { continue }
      b.postsFrameChangedNotifications = true
      NotificationCenter.default.addObserver(forName: NSView.frameDidChangeNotification, object: b, queue: .main) { [weak self] _ in
        MainActor.assumeIsolated {
          // only when it is not where it belongs — the band shrunk back, or the button moved —
          // or placing it would set this off again for ever
          guard let self else { return }
          let at = NSPoint(x: 20 + CGFloat(kind.rawValue) * 20, y: (DragStrip.height - b.frame.height) / 2)
          if b.frame.origin != at || b.superview?.superview?.frame.height != DragStrip.height { self.placeButtons() }
        }
      }
    }
  }
  func windowDidResize(_ note: Notification) { if (note.object as? NSWindow) === window { placeButtons() } }
  func windowDidExitFullScreen(_ note: Notification) { if (note.object as? NSWindow) === window { placeButtons() } }
  func windowDidBecomeKey(_ note: Notification) { if (note.object as? NSWindow) === window { placeButtons() } }

  // Closing the window keeps the app; clicking the Dock icon brings it back, as Mail does.
  func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool {
    window.makeKeyAndOrderFront(nil)
    return true
  }

  // MARK: navigation

  func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
    if action.shouldPerformDownload { return .download }
    if let url = action.request.url, action.navigationType == .linkActivated, url.host != home.host {
      openOutside(url)
      return .cancel
    }
    return .allow
  }

  /// nil under the page's `auto`: the window, and so the web view's prefers-color-scheme, follow the Mac
  static func appearance(_ dark: Bool?) -> NSAppearance? {
    dark.flatMap { NSAppearance(named: $0 ? .darkAqua : .aqua) }
  }

  /// The site could not be reached and nothing was cached to open instead — first launch offline,
  /// the server down, a captive portal. A blank window says nothing; this says what happened, and
  /// tries again by itself as well as on the button.
  func webView(_ web: WKWebView, didFailProvisionalNavigation nav: WKNavigation!, withError error: Error) {
    // only the network failing: a download, a redirect or a cancelled load ends here too, under
    // WebKit's own error domain or as a cancel, and must not swap the running app for this page
    let e = error as NSError
    guard e.domain == NSURLErrorDomain, e.code != NSURLErrorCancelled else { return }
    let target = home.absoluteString.replacingOccurrences(of: "'", with: "%27")
    let why = e.localizedDescription.replacingOccurrences(of: "<", with: "&lt;")
    web.loadHTMLString("""
      <!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark">
      <style>
        :root { --bg: #fff; --fg: #17181b; --muted: #62656d; --line: #e6e6e2 }
        @media (prefers-color-scheme: dark) { :root { --bg: #1a1b1e; --fg: #edede9; --muted: #9a9da5; --line: #2a2c31 } }
        html, body { height: 100%; margin: 0; background: var(--bg); color: var(--fg);
          font: 14px/1.5 -apple-system, system-ui, sans-serif; -webkit-user-select: none }
        body { display: grid; place-items: center }
        main { max-width: 320px; text-align: center }
        h1 { font-size: 17px; font-weight: 600; margin: 0 0 4px }
        p { color: var(--muted); margin: 0 0 16px }
        button { font: inherit; color: var(--fg); background: transparent; border: 1px solid var(--line);
          border-radius: 8px; padding: 6px 14px; cursor: pointer }
      </style>
      <main>
        <h1>Can’t reach Stash</h1>
        <p>\(why)<br>Trying again by itself.</p>
        <button onclick="location.href='\(target)'">Try again</button>
      </main>
      <script>setTimeout(() => location.href = '\(target)', 15000)</script>
      """, baseURL: nil)
  }

  func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse) async -> WKNavigationResponsePolicy {
    response.canShowMIMEType ? .allow : .download
  }

  func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
    download.delegate = self
  }

  // target="_blank" — a link out of a note or the inspector — opens in the default browser.
  func webView(_ web: WKWebView, createWebViewWith config: WKWebViewConfiguration,
               for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url { openOutside(url) }
    return nil
  }

  // Note text comes from synced data, so a link in it must not reach file:// or a custom scheme's app.
  func openOutside(_ url: URL) {
    guard ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") else { return }
    NSWorkspace.shared.open(url)
  }

  // MARK: files

  func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
               initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = parameters.allowsDirectories
    return panel.runModal() == .OK ? panel.urls : nil
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                suggestedFilename: String) async -> URL? {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
    guard panel.runModal() == .OK, let url = panel.url else { return nil }
    try? FileManager.default.removeItem(at: url)   // the panel already asked about replacing it
    return url
  }

  // MARK: the page's requests

  func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
    // the whole origin, not just the host: an http:// page or another port on the same name is not the app
    let origin = message.frameInfo.securityOrigin
    guard message.frameInfo.isMainFrame, origin.protocol == home.scheme, origin.host == home.host,
          origin.port == (home.port ?? 0),
          let body = message.body as? [String: Any] else { return (nil, "refused") }
    switch body["op"] as? String {
    case "chrome":
      // how wide the sidebar is now (0 when it is folded away), for the strip that drags the window
      let w = CGFloat(body["sidebar"] as? Double ?? 0)
      side.frame = NSRect(x: 0, y: side.superview!.bounds.height - DragStrip.height, width: w, height: DragStrip.height)
      return (true, nil)
    case "theme":
      // the page's light or dark, for the window's own chrome: title bar, traffic lights, menus
      window.appearance = Self.appearance(body["dark"] as? Bool)
      return (true, nil)
    case "relaunch":
      relaunch()
      return (true, nil)
    case "clips":
      // as JSON text: the page parses it, and a Codable round-trip keeps the shapes exact
      let json = (try? JSONEncoder().encode(clipboard.clips)).map { String(decoding: $0, as: UTF8.self) } ?? "[]"
      return (json, nil)
    case "copyClip":
      return (clipboard.copy(body["id"] as? String ?? ""), nil)
    case "removeClip":
      clipboard.remove(body["id"] as? String ?? "")
      return (true, nil)
    case "clearClips":
      clipboard.clear()
      return (true, nil)
    case "pinClip":
      clipboard.pin(body["id"] as? String ?? "", body["on"] as? Bool ?? false)
      return (true, nil)
    case "clipImage":
      return (await clipboard.fullImage(body["id"] as? String ?? ""), nil)
    case "appIcon":
      return (Clipboard.icon(body["bundle"] as? String ?? ""), nil)
    default:
      return (nil, "unknown op")
    }
  }

  // MARK: menu

  @objc func reload() { web.load(URLRequest(url: home)) }
  // menu items take their keys before the page does, so they hand the page an event instead
  @objc func palette() { tell("palette") }
  @objc func search() { tell("search") }
  @objc func settings() { tell("settings") }
  func tell(_ what: String) { send("stash:menu", what) }

  func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [NSMenuItem]) {
      let top = NSMenuItem()
      top.submenu = NSMenu(title: title)
      items.forEach(top.submenu!.addItem)
      bar.addItem(top)
    }
    func mine(_ i: NSMenuItem) -> NSMenuItem { i.target = self; return i }
    func item(_ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      return i
    }
    add("Stash", [
      item("About Stash", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      mine(item("Settings…", #selector(settings), ",")),
      .separator(),
      item("Hide Stash", #selector(NSApplication.hide(_:)), "h"),
      item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Show All", #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item("Quit Stash", #selector(NSApplication.terminate(_:)), "q"),
    ])
    // Without these, ⌘C / ⌘V / ⌘Z never reach the web view.
    add("Edit", [
      item("Undo", Selector(("undo:")), "z"),
      item("Redo", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Cut", #selector(NSText.cut(_:)), "x"),
      item("Copy", #selector(NSText.copy(_:)), "c"),
      item("Paste", #selector(NSText.paste(_:)), "v"),
      item("Select All", #selector(NSText.selectAll(_:)), "a"),
    ])
    add("View", [
      mine(item("Search Notes", #selector(search), "f")),
      mine(item("Reload", #selector(reload), "r")),
      item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    add("Window", [
      item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Close", #selector(NSWindow.performClose(_:)), "w"),
    ])
    return bar
  }
}

/// Where a title bar would be: drag the window by it, double-click to zoom it, as the system would.
/// Over the page, which keeps nothing clickable beneath one — the sidebar's first row, and the margin
/// above the sheet. `height` is the band the window's buttons are centred in (`placeButtons`).
final class DragStrip: NSView {
  static let height: CGFloat = 52
  override func mouseDown(with event: NSEvent) {
    if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
  }
}

MainActor.assumeIsolated {
  let delegate = App()
  NSApplication.shared.delegate = delegate
  NSApplication.shared.setActivationPolicy(.regular)
  NSApplication.shared.run()
}

// MARK: clipboard

/// One thing that was copied, as the page lists it. Kept on this Mac only: it never syncs.
/// Pictures, previews and rich text live in files beside the index, never inside it.
struct Clip: Codable {
  let id: String
  let kind: String          // text | link | image | file
  var text: String          // the text, the link, or the file's name; empty for a picture
  let app: String?          // what was in front when it was copied
  let bundle: String?       // that app's bundle id, for its icon
  let date: Double          // ms since 1970, the way the page counts
  var image: String? = nil  // the full picture, `<sha256>.png`
  var thumb: String? = nil  // a small preview, `<name>.jpg`, served as stash-clip://thumb/<name>
  var path: String? = nil   // a copied file's path
  var pinned: Bool? = nil   // pinned ones stay on top and are never pushed out
  var title: String? = nil  // a link's page title, fetched once
  var source: String? = nil // the page a text was copied from, when the browser says
  var rich: [String]? = nil // "html", "rtf": the formatted copy kept beside the text, `<id>.html` / `<id>.rtf`
  var secret: Bool? = nil   // looks like a one-time code or a key: the page hides it until asked
  var cut: Bool? = nil      // the text was longer than kept, and was cut
}

/**
 * The clipboard, watched: macOS has no change notification, so `changeCount` is polled, as every
 * clipboard app does (0.7s, with slack so the system can batch it, and not at all while the screen
 * is locked or asleep). Newest first, 300 kept plus whatever is pinned; the same text copied again
 * moves to the top. Nothing is kept from what a password manager marks as concealed, or while a
 * password manager is in front; what looks like a code or a key is kept but flagged secret.
 *
 * On disk, in Application Support/Stash/clips: `index.json` (the list, small: no picture data),
 * and one file per picture, preview and rich copy. The page is told each change as it happens
 * (`stash:clips` with the change), and loads pictures straight from disk through stash-clip://.
 */
@MainActor
final class Clipboard {
  static let keep = 300
  static let maxText = 50_000, maxRich = 2_000_000, maxImage = 30_000_000
  /// Password managers and the like: nothing is recorded while one of them is in front.
  static let shy: Set<String> = [
    "com.1password.1password", "com.agilebits.onepassword7", "com.agilebits.onepassword-osx", "com.bitwarden.desktop",
    "com.apple.keychainaccess", "com.apple.Passwords", "com.lastpass.LastPass", "com.dashlane.Dashlane",
    "org.keepassxc.keepassxc", "com.callpod.keepermac", "in.sinew.Enpass-Desktop", "com.nordpass.macos.NordPass",
  ]
  private(set) var clips: [Clip] = []
  private var seen = NSPasteboard.general.changeCount
  private var paused = false
  let dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appending(path: "Stash/clips")
  private var index: URL { dir.appending(path: "index.json") }
  /// Told each change, as JSON the page applies: {"added": clip} {"updated": clip} {"removed": id} or {} for "reload".
  var changed: (String) -> Void = { _ in }

  init() {
    let fm = FileManager.default
    try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
    if fm.fileExists(atPath: index.path) {
      if let list = try? JSONDecoder().decode([Clip].self, from: Data(contentsOf: index)) { clips = list }
      else {
        // unreadable (cut short, or from a newer build): set aside whole, never written over
        try? fm.removeItem(at: dir.appending(path: "index.json.bad"))
        try? fm.moveItem(at: index, to: dir.appending(path: "index.json.bad"))
      }
    } else { clips = migrate() }
    let timer = Timer(timeInterval: 0.7, repeats: true) { _ in Task { @MainActor in self.look() } }
    timer.tolerance = 0.3
    RunLoop.main.add(timer, forMode: .common)
    // asleep or locked: nobody is copying, so nothing is asked
    let ws = NSWorkspace.shared.notificationCenter, dn = DistributedNotificationCenter.default()
    for (center, off, on) in [(ws, NSWorkspace.screensDidSleepNotification.rawValue, NSWorkspace.screensDidWakeNotification.rawValue),
                              (dn, "com.apple.screenIsLocked", "com.apple.screenIsUnlocked")] as [(NotificationCenter, String, String)] {
      center.addObserver(forName: .init(off), object: nil, queue: .main) { _ in MainActor.assumeIsolated { self.paused = true } }
      center.addObserver(forName: .init(on), object: nil, queue: .main) { _ in MainActor.assumeIsolated { self.paused = false } }
    }
  }

  /// The first version kept everything in one clips.json, previews inside it as base64: split it out once.
  private func migrate() -> [Clip] {
    struct Old: Codable { let id: String; let kind: String; let text: String; let thumb: String?; let app: String?; let date: Double
      var image: String?; var path: String?; var bundle: String?; var pinned: Bool?; var title: String? }
    let old = dir.appending(path: "clips.json")
    guard let data = try? Data(contentsOf: old), let list = try? JSONDecoder().decode([Old].self, from: data) else { return [] }
    let out = list.map { o -> Clip in
      var c = Clip(id: o.id, kind: o.kind, text: o.text, app: o.app, bundle: o.bundle, date: o.date, image: o.image, path: o.path, pinned: o.pinned, title: o.title)
      if let t = o.thumb, let comma = t.firstIndex(of: ","), let jpg = Data(base64Encoded: String(t[t.index(after: comma)...])) {
        try? jpg.write(to: dir.appending(path: o.id + ".jpg")); c.thumb = o.id + ".jpg"
      }
      return c
    }
    clips = out
    // the old file goes only once the new index is safely written
    if save() { try? FileManager.default.removeItem(at: old) }
    return out
  }

  @discardableResult private func save() -> Bool { (try? JSONEncoder().encode(clips).write(to: index, options: .atomic)) != nil }
  private func json(_ c: Clip) -> String { (try? JSONEncoder().encode(c)).map { String(decoding: $0, as: UTF8.self) } ?? "null" }
  private func tell(_ key: String, _ value: String) { changed("{\"\(key)\":\(value)}") }
  /// A clip as a change for the page; a secret's text is never pushed, the page asks for the list instead.
  private func tell(_ key: String, _ c: Clip) { if c.secret == true { changed("{}") } else { tell(key, json(c)) } }

  private func look() {
    let pb = NSPasteboard.general
    guard !paused, pb.changeCount != seen else { return }
    seen = pb.changeCount
    let types = pb.types ?? []
    // password managers and one-time codes say so: nspasteboard.org's markers
    if types.contains(where: { ["org.nspasteboard.ConcealedType", "org.nspasteboard.TransientType", "org.nspasteboard.AutoGeneratedType"].contains($0.rawValue) }) { return }
    let front = NSWorkspace.shared.frontmostApplication
    if let b = front?.bundleIdentifier, Self.shy.contains(b) { return }
    let app = front?.localizedName, bundle = front?.bundleIdentifier
    let now = Date().timeIntervalSince1970 * 1000
    let id = UUID().uuidString

    if let url = (pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL])?.first {
      add(Clip(id: id, kind: "file", text: url.lastPathComponent, app: app, bundle: bundle, date: now, path: url.path))
      // only a picture under 50 MB gets a preview, made off the main thread: a video, a folder or a
      // file on a slow share is never read
      if Self.isPicture(url) {
        let dest = dir.appending(path: id + ".jpg")
        Task {
          let ok = await Task.detached { Self.previewFile(url, to: dest, max: 480) }.value
          guard ok, let i = clips.firstIndex(where: { $0.id == id }) else { return }
          clips[i].thumb = id + ".jpg"; save(); tell("updated", clips[i])
        }
      }
    } else if types.contains(where: { [.png, .tiff].contains($0) }), !types.contains(.string) || types.contains(.png),
              let raw = pb.data(forType: .png) ?? pb.data(forType: .tiff), raw.count <= Self.maxImage,
              let rep = NSBitmapImageRep(data: raw), let png = rep.representation(using: .png, properties: [:]) {
      let name = SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined() + ".png"
      let dest = dir.appending(path: name)
      if !FileManager.default.fileExists(atPath: dest.path) { try? png.write(to: dest) }
      // the same picture again: to the top, one row
      let was = clips.first(where: { $0.image == name })
      if let w = was { drop(w.id, keepFiles: true) }
      var c = Clip(id: id, kind: "image", text: "", app: app, bundle: bundle, date: now, image: name, pinned: was?.pinned)
      if let img = NSImage(data: png) { c.thumb = writeThumb(img, String(name.dropLast(4))) }
      add(c)
    } else if var s = pb.string(forType: .string)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty {
      var cut: Bool? = nil
      if s.count > Self.maxText { s = String(s.prefix(Self.maxText)); cut = true }
      let link = !s.contains(where: \.isWhitespace) && (s.hasPrefix("http://") || s.hasPrefix("https://"))
      let was = clips.first { $0.text == s && $0.kind != "file" }
      if let w = was { drop(w.id, keepFiles: false) }
      var c = Clip(id: id, kind: link ? "link" : "text", text: s, app: app, bundle: bundle, date: now, pinned: was?.pinned, title: was?.title)
      c.cut = cut
      c.secret = Self.secret(s) ? true : nil
      // the page it came from, where the browser says (Chromium-family browsers do)
      c.source = pb.string(forType: .init("org.chromium.source-url")).flatMap { $0.hasPrefix("http") ? $0 : nil }
      // the formatted copy, kept beside the text so copying it back pastes formatted
      var rich: [String] = []
      if let h = pb.string(forType: .html), h.utf8.count <= Self.maxRich { try? h.write(to: dir.appending(path: id + ".html"), atomically: true, encoding: .utf8); rich.append("html") }
      if let r = pb.data(forType: .rtf), r.count <= Self.maxRich { try? r.write(to: dir.appending(path: id + ".rtf")); rich.append("rtf") }
      c.rich = rich.isEmpty ? nil : rich
      add(c)
      if link && c.title == nil && c.secret == nil { title(for: c.id, s) }
    }
  }

  /// A local picture file, not too big to read: decided from its type and size, never by opening it.
  nonisolated static func isPicture(_ url: URL) -> Bool {
    guard let v = try? url.resourceValues(forKeys: [.contentTypeKey, .fileSizeKey, .isUbiquitousItemKey, .volumeIsLocalKey]),
          v.contentType?.conforms(to: .image) == true, (v.fileSize ?? .max) < 50_000_000, v.volumeIsLocal != false else { return false }
    return true
  }
  /// A JPEG preview of an image file, at most `max` points, by ImageIO (which reads only what it needs).
  nonisolated static func previewFile(_ url: URL, to dest: URL, max: Int) -> Bool {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let img = CGImageSourceCreateThumbnailAtIndex(src, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceThumbnailMaxPixelSize: max, kCGImageSourceCreateThumbnailWithTransform: true] as CFDictionary),
          let out = CGImageDestinationCreateWithURL(dest as CFURL, "public.jpeg" as CFString, 1, nil) else { return false }
    CGImageDestinationAddImage(out, img, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    return CGImageDestinationFinalize(out)
  }

  /// Looks like something not to show on screen: a one-time code, an API key or token, a private key.
  static func secret(_ s: String) -> Bool {
    let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
    if t.range(of: "^\\d{6,8}$", options: .regularExpression) != nil { return true }
    if t.contains("PRIVATE KEY-----") { return true }
    let prefixes = ["sk-", "sk_live_", "sk_test_", "rk_live_", "ghp_", "gho_", "ghs_", "github_pat_", "glpat-", "xoxb-", "xoxp-", "xoxa-", "AKIA", "AIza", "stk_", "npm_", "pypi-", "eyJ"]
    if !t.contains(where: \.isWhitespace) && t.count >= 20 && prefixes.contains(where: { t.hasPrefix($0) }) { return true }
    // one long run of letters and digits mixed, no spaces: a key or token by its look
    if !t.contains(where: \.isWhitespace), t.count >= 32, t.count <= 512, !t.hasPrefix("http"),
       t.range(of: "^[A-Za-z0-9_\\-+/=.]+$", options: .regularExpression) != nil,
       t.contains(where: \.isNumber), t.contains(where: \.isLetter) { return true }
    return false
  }

  private func add(_ c: Clip) {
    clips.insert(c, at: 0)
    // the newest 300 unpinned, and every pinned one whatever its age
    var unpinned = 0
    var gone: [Clip] = []
    clips = clips.filter { x in
      if x.pinned == true { return true }
      unpinned += 1
      if unpinned <= Self.keep { return true }
      gone.append(x); return false
    }
    for g in gone { deleteFiles(g) }
    save()
    tell("added", c)
    for g in gone { tell("removed", "\"\(g.id)\"") }
  }

  /// A picture, shrunk to fit 240 points, written as `<name>.jpg` for the list and the preview.
  private func writeThumb(_ img: NSImage, _ name: String) -> String? {
    let s = img.size
    guard s.width > 0, s.height > 0 else { return nil }
    let k = min(1, 480 / max(s.width, s.height))
    let out = NSImage(size: NSSize(width: s.width * k, height: s.height * k))
    out.lockFocus(); img.draw(in: NSRect(origin: .zero, size: out.size)); out.unlockFocus()
    guard let tiff = out.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
          let jpg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.8]) else { return nil }
    let file = name + ".jpg"
    try? jpg.write(to: dir.appending(path: file))
    return file
  }

  /// A file this index no longer mentions goes; one another clip still points at stays.
  private func deleteFiles(_ c: Clip) {
    let others = clips.filter { $0.id != c.id }
    if let i = c.image, !others.contains(where: { $0.image == i }) { try? FileManager.default.removeItem(at: dir.appending(path: i)) }
    if let th = c.thumb, !others.contains(where: { $0.thumb == th }) { try? FileManager.default.removeItem(at: dir.appending(path: th)) }
    for r in c.rich ?? [] { try? FileManager.default.removeItem(at: dir.appending(path: c.id + "." + r)) }
  }

  /// Out of the list (and its files, unless the new copy of it reuses them).
  private func drop(_ id: String, keepFiles: Bool) {
    guard let c = clips.first(where: { $0.id == id }) else { return }
    clips.removeAll { $0.id == id }
    if !keepFiles { deleteFiles(c) } else { for r in c.rich ?? [] { try? FileManager.default.removeItem(at: dir.appending(path: c.id + "." + r)) } }
    tell("removed", "\"\(id)\"")
  }

  /// A link's page title: one GET, at most 512 KB read, five seconds, then never again for that clip.
  /// Only for an ordinary public page: never a host on this Mac or its network (by name, and by
  /// every address it resolves to), never a link that looks like it does something when opened
  /// (a sign-in, confirm or unsubscribe link would be used up by the fetch), no redirects followed,
  /// no cookies sent.
  private func title(for id: String, _ link: String) {
    // https only: if the name is rebound to a device here between the check and the request, that
    // device cannot show a certificate for it, so the connection ends before a request is sent
    guard let url = URL(string: link), url.scheme == "https",
          let host = url.host(percentEncoded: false)?.lowercased(), Self.publicName(host), !Self.acts(url) else { return }
    var req = URLRequest(url: url, timeoutInterval: 5)
    req.setValue("bytes=0-524287", forHTTPHeaderField: "Range")
    Task {
      guard await Self.resolvesPublic(host) else { return }
      let watch = Connected()
      guard let (data, res) = try? await Self.session.data(for: req, delegate: watch), (res as? HTTPURLResponse).map({ (200..<300).contains($0.statusCode) }) == true,
            // a name that answered with a public address for the check and a private one for the request (DNS rebinding) gets nothing kept
            let peer = watch.address, Self.publicAddress(peer) else { return }
      let html = String(decoding: data.prefix(524_288), as: UTF8.self)
      guard let r = html.range(of: "<title[^>]*>([^<]{1,300})</title>", options: [.regularExpression, .caseInsensitive]) else { return }
      let raw = String(html[r]).replacingOccurrences(of: "<[^>]+>", with: "", options: .regularExpression)
      let decoded = Self.entities(raw).trimmingCharacters(in: .whitespacesAndNewlines)
      guard !decoded.isEmpty, let i = clips.firstIndex(where: { $0.id == id }) else { return }
      clips[i].title = decoded
      save(); tell("updated", clips[i])
    }
  }

  /// HTML entities in a title: named ones, &#NNN; and &#xHH;, with &amp; last so "&amp;lt;" stays "&lt;".
  static func entities(_ s: String) -> String {
    var out = s
    let named = ["&quot;": "\"", "&#39;": "'", "&apos;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&ndash;": "–", "&mdash;": "—", "&hellip;": "…", "&middot;": "·"]
    for (k, v) in named { out = out.replacingOccurrences(of: k, with: v) }
    while let r = out.range(of: "&#(x[0-9a-fA-F]{1,6}|[0-9]{1,7});", options: .regularExpression) {
      let code = String(out[r].dropFirst(2).dropLast())
      let n = code.hasPrefix("x") ? UInt32(code.dropFirst(), radix: 16) : UInt32(code)
      out.replaceSubrange(r, with: n.flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? "")
    }
    return out.replacingOccurrences(of: "&amp;", with: "&")
  }

  /// No cookies, no cache, and a redirect is not followed (it could point anywhere, this Mac included).
  private static let session = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)
  /// Which address a request really went to, read off the task's metrics.
  final class Connected: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    var address: String?
    func urlSession(_ s: URLSession, task: URLSessionTask, didFinishCollecting m: URLSessionTaskMetrics) {
      address = m.transactionMetrics.last?.remoteAddress
    }
    func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest) async -> URLRequest? { nil }
  }
  /// An address as text, public or not, by the same rules as `resolvesPublic`.
  nonisolated static func publicAddress(_ a: String) -> Bool {
    var v4 = in_addr(), v6 = in6_addr()
    if inet_pton(AF_INET, a, &v4) == 1 { return publicV4(UInt32(bigEndian: v4.s_addr)) }
    if inet_pton(AF_INET6, a, &v6) == 1 { return publicV6(withUnsafeBytes(of: v6) { Array($0) }) }
    return false
  }
  nonisolated static func publicV4(_ a: UInt32) -> Bool {
    let b0 = a >> 24, b1 = (a >> 16) & 0xff, b2 = (a >> 8) & 0xff
    return !(b0 == 0 || b0 == 10 || b0 == 127 || (b0 == 169 && b1 == 254) || (b0 == 172 && (16...31).contains(b1)) || (b0 == 192 && b1 == 168)
      || (b0 == 100 && (64...127).contains(b1)) || (b0 == 198 && (18...19).contains(b1)) || (b0 == 192 && b1 == 0 && b2 == 0) || b0 >= 224)
  }
  nonisolated static func publicV6(_ b: [UInt8]) -> Bool {
    let zeros = b[0..<10].allSatisfy { $0 == 0 }
    if zeros && b[10] == 0xff && b[11] == 0xff { return publicV4(UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15])) } // ::ffff:a.b.c.d
    if zeros && b[10] == 0 && b[11] == 0 { return false }                                   // ::, ::1 and the old ::a.b.c.d
    if b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b { return false }        // NAT64 64:ff9b::/96
    if b[0] == 0x20 && b[1] == 0x02 { return false }                                        // 6to4 2002::/16
    return !((b[0] & 0xfe) == 0xfc || (b[0] == 0xfe && (b[1] & 0xc0) == 0x80) || b[0] == 0xff)
  }
  final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ s: URLSession, task: URLSessionTask, willPerformHTTPRedirection r: HTTPURLResponse, newRequest: URLRequest) async -> URLRequest? { nil }
  }

  /// A name that cannot be this Mac or its network: not localhost, not .local / .lan / .home / .internal, not a bare word.
  static func publicName(_ host: String) -> Bool {
    if host == "localhost" || !host.contains(".") && !host.contains(":") { return false }
    for end in [".localhost", ".local", ".lan", ".home", ".internal", ".intranet", ".corp", ".home.arpa"] where host.hasSuffix(end) { return false }
    return true
  }

  /// A link that does something when it is opened: signing in, confirming, resetting, unsubscribing.
  static func acts(_ url: URL) -> Bool {
    let s = (url.path + "?" + (url.query ?? "")).lowercased()
    return ["token", "login", "signin", "sign-in", "magic", "verify", "confirm", "reset", "unsubscribe", "auth", "otp", "code=", "key=", "invite", "activate", "logout"].contains { s.contains($0) }
  }

  /// Every address the name resolves to is a public one (so a public-looking name pointed at this
  /// network is refused too).
  static func resolvesPublic(_ host: String) async -> Bool {
    await Task.detached {
      var hints = addrinfo(ai_flags: 0, ai_family: AF_UNSPEC, ai_socktype: SOCK_STREAM, ai_protocol: 0, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
      var res: UnsafeMutablePointer<addrinfo>?
      guard getaddrinfo(host.trimmingCharacters(in: CharacterSet(charactersIn: "[]")), nil, &hints, &res) == 0, let first = res else { return false }
      defer { freeaddrinfo(first) }
      var any = false
      for p in sequence(first: first, next: { $0.pointee.ai_next }) {
        any = true
        if p.pointee.ai_family == AF_INET {
          let a = p.pointee.ai_addr.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
          if !publicV4(a) { return false }
        } else if p.pointee.ai_family == AF_INET6 {
          let bytes = p.pointee.ai_addr.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { s in withUnsafeBytes(of: s.pointee.sin6_addr) { Array($0) } }
          if !publicV6(bytes) { return false }
        } else { return false }
      }
      return any
    }.value
  }

  func pin(_ id: String, _ on: Bool) {
    guard let i = clips.firstIndex(where: { $0.id == id }) else { return }
    clips[i].pinned = on ? true : nil
    save(); tell("updated", clips[i])
  }

  /// A copied image file's whole picture for the preview, at most 2000 points, made off the main thread.
  func fullImage(_ id: String) async -> String? {
    guard let c = clips.first(where: { $0.id == id }), let p = c.path else { return nil }
    let url = URL(fileURLWithPath: p), tmp = FileManager.default.temporaryDirectory.appending(path: "stash-preview-\(id).jpg")
    guard Self.isPicture(url) else { return nil }
    return await Task.detached { () -> String? in
      defer { try? FileManager.default.removeItem(at: tmp) }
      guard Self.previewFile(url, to: tmp, max: 2000), let data = try? Data(contentsOf: tmp) else { return nil }
      return "data:image/jpeg;base64," + data.base64EncodedString()
    }.value
  }

  /// An app's icon by bundle id, 64 points, as a PNG data URL; asked once per app by the page.
  static func icon(_ bundle: String) -> String? {
    guard let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) else { return nil }
    let img = NSWorkspace.shared.icon(forFile: url.path)
    let out = NSImage(size: NSSize(width: 64, height: 64))
    out.lockFocus(); img.draw(in: NSRect(x: 0, y: 0, width: 64, height: 64)); out.unlockFocus()
    guard let tiff = out.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff), let png = rep.representation(using: .png, properties: [:]) else { return nil }
    return "data:image/png;base64," + png.base64EncodedString()
  }

  /// Put one back on the clipboard, formatting and all, without listing it again as a new copy.
  func copy(_ id: String) -> Bool {
    guard let c = clips.first(where: { $0.id == id }) else { return false }
    let pb = NSPasteboard.general
    pb.clearContents()
    switch c.kind {
    case "image": if let i = c.image, let img = NSImage(contentsOf: dir.appending(path: i)) { pb.writeObjects([img]) }
    case "file": if let p = c.path { pb.writeObjects([URL(fileURLWithPath: p) as NSURL]) }
    default:
      pb.setString(c.text, forType: .string)
      if c.rich?.contains("html") == true, let h = try? String(contentsOf: dir.appending(path: c.id + ".html"), encoding: .utf8) { pb.setString(h, forType: .html) }
      if c.rich?.contains("rtf") == true, let r = try? Data(contentsOf: dir.appending(path: c.id + ".rtf")) { pb.setData(r, forType: .rtf) }
    }
    seen = pb.changeCount
    // and to the top, as the thing most recently copied
    if let i = clips.firstIndex(where: { $0.id == id }), i > 0 {
      let x = clips.remove(at: i); clips.insert(x, at: 0); save()
      tell("removed", "\"\(id)\""); tell("added", x)
    }
    return true
  }

  func remove(_ id: String) {
    guard let c = clips.first(where: { $0.id == id }) else { return }
    clips.removeAll { $0.id == id }
    deleteFiles(c)
    save(); tell("removed", "\"\(id)\"")
  }

  /// Everything but what is pinned.
  func clear() {
    let gone = clips.filter { $0.pinned != true }
    clips = clips.filter { $0.pinned == true }
    for c in gone { deleteFiles(c) }
    save(); changed("{}")
  }

  /// The page's `<img src="stash-clip://thumb/x.jpg">` and `stash-clip://image/<sha>.png`, served
  /// from the clips folder and nowhere else: a name is letters, digits, dashes and one dot.
  final class Files: NSObject, WKURLSchemeHandler {
    let dir: URL
    init(dir: URL) { self.dir = dir }
    func webView(_ w: WKWebView, start task: WKURLSchemeTask) {
      let name = task.request.url?.lastPathComponent ?? ""
      guard name.range(of: "^[A-Za-z0-9-]+\\.(jpg|png)$", options: .regularExpression) != nil,
            let data = try? Data(contentsOf: dir.appending(path: name)) else {
        task.didFailWithError(URLError(.fileDoesNotExist)); return
      }
      task.didReceive(URLResponse(url: task.request.url!, mimeType: name.hasSuffix(".png") ? "image/png" : "image/jpeg", expectedContentLength: data.count, textEncodingName: nil))
      task.didReceive(data)
      task.didFinish()
    }
    func webView(_ w: WKWebView, stop task: WKURLSchemeTask) {}
  }
}
