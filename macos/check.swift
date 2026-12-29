// The checks for the writing core; `macos/check.sh` puts the core in front of this file and runs it.
#if canImport(FoundationModels)
import FoundationModels
#endif

let t0 = Date(timeIntervalSince1970: 0)
func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }
func expect(_ ok: Bool, _ what: String, line: Int = #line) { if !ok { print("FAILED line \(line): \(what)"); exit(1) } }

// Allow and Deny on a notification: what is offered, Claude Code's settings, and who may answer
do {
  func t(_ tool: String, _ input: [String: Any]) -> (title: String, text: String, allow: Bool)? { Asks.text(tool, input) }
  expect(t("Bash", ["command": "npm test", "description": "Say hello"])! == ("Wants to run a command", "npm test", true), "the command, not what Claude calls it")
  expect(t("Bash", ["command": "ls\nrm -rf ~"])!.text == "ls⏎ rm -rf ~" && t("Bash", ["command": "ls \u{202E}x\u{200B}é"])!.text == "ls \\u{202E}x\\u{200B}\\u{00E9}", "nothing hides in it")
  let long = t("Bash", ["command": "ls " + String(repeating: " ", count: 200) + "; rm -rf ~"])!
  expect(!long.allow && long.text.hasSuffix("…"), "too long to show whole: no Allow")
  expect(!t("Bash", ["command": "ls", "dangerouslyDisableSandbox": true])!.allow, "something set that is not shown: no Allow")
  expect(!t("Edit", ["file_path": "/a/b.txt", "old_string": "x", "new_string": "y"])!.allow && !t("Write", ["file_path": "/a", "content": "x"])!.allow, "a change that is not shown: no Allow")
  expect(t("Read", ["file_path": "/a/b.txt"])!.allow && !t("Read", ["file_path": "/" + String(repeating: "a", count: 130)])!.allow, "a file to read by its whole path")
  expect(t("AskUserQuestion", ["questions": []]) == nil && t("ExitPlanMode", [:]) == nil && t("mcp__x__y", ["a": 1]) == nil && t("Bash", [:]) == nil, "the rest is the terminal's")
  expect(Asks.reply("") == nil && Asks.reply("yes") == nil && String(decoding: Asks.reply("allow")!, as: UTF8.self).contains("\"behavior\":\"allow\""), "only two answers")

  let dir = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("a" + UUID().uuidString.prefix(6)), fm = FileManager.default
  try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
  defer { try? fm.removeItem(at: dir) }
  let real = dir.appendingPathComponent("real.json"), link = dir.appendingPathComponent("settings.json"), app = "/Applications/Stash.app/Contents/MacOS/Stash"
  func now() -> String { try! String(contentsOf: real, encoding: .utf8) }
  let was = """
    {
      "model": "opus",
      "b": 0.7,
      "a": 1.5,
      "hooks": {
        "Stop": [],
        "PermissionRequest": [
          {
            "matcher": "Bash",
            "hooks": [
              {
                "type": "command",
                "command": "other"
              }
            ]
          }
        ]
      }
    }

    """
  try! Data(was.utf8).write(to: real)
  chmod(real.path, 0o600)
  try! fm.createSymbolicLink(at: link, withDestinationURL: real)
  Asks.set(true, link, app: app); Asks.set(true, link, app: app)
  expect(Asks.on(link, app: app) && now().components(separatedBy: "--ask").count == 2 && now().contains("\"b\": 0.7"), "added once, beside the others")
  expect((try! fm.attributesOfItem(atPath: real.path)[.posixPermissions] as! Int) == 0o600 && (try? fm.destinationOfSymbolicLink(atPath: link.path)) != nil, "the file stays as private, and a link a link")
  expect((try? String(contentsOf: real.appendingPathExtension("before-stash"), encoding: .utf8)) == was, "as it was, beside it")
  expect(Asks.stale(link, app: "/other/Stash") && !Asks.on(link, app: "/other/Stash"), "one for a Stash elsewhere is not on")
  Asks.set(true, link, app: "/other/Stash"); expect(Asks.on(link, app: "/other/Stash") && now().components(separatedBy: "--ask").count == 2, "and is put right")
  Asks.set(false, link, app: app)
  expect(now() == was, "taken out, the rest to the letter as it was: \(now())")
  // someone else's hook in the same group stays
  Asks.set(true, link, app: app)
  try! Data(now().replacingOccurrences(of: "--ask\",", with: "--ask\" }, { \"command\": \"mine\",").utf8).write(to: real)
  Asks.set(false, link, app: app); expect(!now().contains("--ask") && now().contains("mine") && now().contains("other"), "only its own goes")
  for bad in ["{ not json", "[1]", "{\"hooks\": []}", "{\"hooks\": {\"PermissionRequest\": {}}}"] { try! Data(bad.utf8).write(to: real); Asks.set(true, link, app: app); expect(now() == bad, "left alone: \(bad)") }
  let new = dir.appendingPathComponent("new.json"); Asks.set(true, new, app: app); expect(Asks.on(new, app: app), "none yet: made")

  // a wait told of, or not yet
  func live(_ state: String) -> [Sessions.Live] { [Sessions.Live(id: "a", project: "p", name: "", state: state, since: 1)] }
  var w = Sessions.Watch()
  _ = w.news(live("busy"), now: 0); _ = w.news(live("waiting"), now: 1)
  expect(w.news(live("waiting"), now: 2).count == 1 && w.news(live("waiting"), now: 3).isEmpty, "once")
  w.told("a", false); expect(w.news(live("waiting"), now: 4).count == 1, "again after one with buttons went unanswered")
  w.told("a", false); w.told("a", true); expect(w.news(live("waiting"), now: 5).isEmpty, "not when it was answered there")

  final class Heard: @unchecked Sendable { let lock = NSLock(); var got: [Asks.Ask] = [], gone: [String] = [], word = "allow" }
  let h = Heard(), at = dir.appendingPathComponent("s").path
  expect(Asks.listen(at: at, got: { a, c in h.lock.withLock { h.got.append(a) }; if !h.word.isEmpty { c.reply(h.word); c.reply("deny") } }, gone: { id in h.lock.withLock { h.gone.append(id) } }), "listens")
  func ask(_ allow: Bool = true) -> Asks.Ask { Asks.Ask(id: UUID().uuidString, session: UUID().uuidString, title: "t", text: "ls", allow: allow) }
  let one = ask()
  expect(Asks.answer(one, at: at) == "allow" && h.got == [one], "asked and answered, the first answer only")
  expect(Asks.answer(ask(false), at: at) == "", "never allowed when it was not offered")
  h.word = ""
  let left = ask(), start = Date()
  expect(Asks.answer(left, at: at, wait: 1) == "" && Date().timeIntervalSince(start) < 3, "nobody answers: the terminal's")
  usleep(200_000); expect(h.lock.withLock { h.gone.contains(left.id) }, "and the notification hears that it is over")
  // another program at either end
  func nc(_ args: [String], _ say: Data) -> Process { let p = Process(), i = Pipe(); p.executableURL = URL(fileURLWithPath: "/usr/bin/nc"); p.arguments = args; p.standardInput = i; p.standardOutput = FileHandle.nullDevice; p.standardError = FileHandle.nullDevice; try! p.run(); i.fileHandleForWriting.write(say); return p }
  let n = h.got.count, stranger = nc(["-U", at], try! JSONEncoder().encode(ask()) + Data("\n".utf8))
  usleep(500_000); expect(h.lock.withLock { h.got.count } == n, "a stranger cannot ask"); stranger.terminate()
  let fake = dir.appendingPathComponent("f").path, liar = nc(["-lU", fake], Data("allow\n".utf8))
  usleep(300_000); expect(fm.fileExists(atPath: fake) && Asks.answer(ask(), at: fake, wait: 2) == "", "nor answer"); liar.terminate()
  expect(Asks.answer(ask(), at: dir.appendingPathComponent("none").path) == "", "no app")
}

if let i = CommandLine.arguments.firstIndex(of: "--pictures") {
  for n in [true, false] { try! Sessions.picture(needs: n)!.write(to: URL(fileURLWithPath: CommandLine.arguments[i + 1]).appendingPathComponent("\(n ? "needs" : "done").png")) }
  exit(0)
}
if CommandLine.arguments.contains("--spent") {
  let l = Sessions.Ledger(), dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude"), t = Date()
  let s = l.spent(dir), first = Date().timeIntervalSince(t), again = Date(); _ = l.spent(dir)
  print(String(decoding: try! JSONEncoder().encode(s), as: UTF8.self)); print("first look", first, "s, the next", Date().timeIntervalSince(again), "s"); exit(0)
}
if CommandLine.arguments.contains("--sessions") {
  print(Sessions.json(FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".claude"))); exit(0)
}
// the Agents page: a made-up ~/.claude, read the way the real one is
do {
  let fm = FileManager.default, root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  defer { try? fm.removeItem(at: root) }
  func put(_ path: String, _ text: String) {
    let u = root.appendingPathComponent(path)
    try! fm.createDirectory(at: u.deletingLastPathComponent(), withIntermediateDirectories: true); try! Data(text.utf8).write(to: u)
  }
  let ids = (1...5).map { "00000000-0000-0000-0000-00000000000\($0)" }
  func proc(_ n: Int, _ status: String, _ more: String = "") { put("sessions/\(n).json", #"{"pid":\#(n),"sessionId":"\#(ids[n - 1])","cwd":"/x/p\#(n)","status":"\#(status)","statusUpdatedAt":1000\#(more)}"#) }
  func use(_ id: String, _ tool: String, _ input: String) -> String { #"{"type":"assistant","timestamp":"2026-12-27T01:00:00.000Z","message":{"content":[{"type":"tool_use","id":"\#(id)","name":"\#(tool)","input":\#(input)}]}}"# + "\n" }
  func result(_ id: String) -> String { #"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"\#(id)","content":"SECRET"}]}}"# + "\n" }
  proc(1, "busy"); proc(2, "busy"); proc(3, "waiting", #","waitingFor":"permission prompt""#); proc(4, "busy"); proc(5, "busy", #","entrypoint":"sdk-cli""#)
  let first = "projects/a/\(ids[0])"
  put(first + ".jsonl", #"cut off "tool_use"}"# + "\n" + use("a", "Bash", #"{"command":"echo SECRET","description":"Run the tests"}"#) + result("a") + use("b", "Edit", #"{"file_path":"/x/SECRET/app.tsx","new_string":"SECRET"}"#))
  put(first + "/subagents/agent-1.jsonl", ""); put(first + "/subagents/agent-1.meta.json", #"{"agentType":"Explore","description":"Find it"}"#)
  put(first + "/subagents/agent-2.jsonl", ""); put(first + "/subagents/agent-2.meta.json", #"{"agentType":"Explore","finished":true}"#)
  put("projects/b/\(ids[1]).jsonl", use("q", "AskUserQuestion", #"{"questions":["SECRET"]}"#))
  let got = Sessions.all(root, alive: { $0 != 4 })
  expect(got.map(\.project) == ["p1", "p2", "p3"], "the running ones, without a dead process or claude -p: \(got.map(\.project))")
  expect(got.map(\.state) == ["busy", "waiting", "waiting"], "an open question or a permission prompt waits: \(got.map(\.state))")
  expect(got[0].steps.map(\.what) == ["Run the tests", "app.tsx"] && got[0].steps[0].t == 1_798_333_200_000, "its steps: \(got[0].steps)")
  expect(got[0].helpers.map(\.what) == ["Find it"], "a finished helper is gone")
  expect(!String(decoding: try! JSONEncoder().encode(got), as: UTF8.self).contains("SECRET"), "no command, path, text or result leaves")
  put("projects/b/\(ids[1]).jsonl", use("q", "AskUserQuestion", "{}") + result("q"))
  expect(Sessions.all(root, alive: { $0 == 2 })[0].state == "busy", "answered, it works on")

  put("projects/b/\(ids[1]).jsonl", use("q", "Bash", "{}") + use("q", "Read", "{}").replacingOccurrences(of: "assistant", with: "api-request"))
  expect(Sessions.all(root, alive: { $0 == 2 })[0].steps.map(\.tool) == ["Bash"], "a record that repeats a step is none")
  put("sessions/9.json", #"{"pid":9,"sessionId":"\#(ids[2])","cwd":"/x/p3","status":"idle","statusUpdatedAt":2000}"#)
  let third = { (dead: Int32) in Sessions.open(root, alive: { $0 != dead }).filter { $0.live.id == ids[2] }.map(\.pid) }
  expect(third(0) == [9] && third(9) == [3], "open twice, the newest; a process that is gone does not count")
  // an open question the talk has gone past: the session was closed on it and resumed
  let ask = use("q", "AskUserQuestion", "{}"), prompt = #"{"type":"user","message":{"content":"go on"}}"# + "\n"
  expect(Sessions.steps(Data(ask.utf8)).asking && !Sessions.steps(Data((ask + prompt).utf8)).asking, "an old question")
  expect(!Sessions.steps(Data((ask + use("z", "Bash", "{}").replacingOccurrences(of: #""message":{"#, with: #""message":{"id":"m2","#)).utf8)).asking, "or a later reply")

  // updates: which version is newer, and a restart only when nobody is using the app
  expect(Updates.newer("5.10.0", than: "5.9.2") && !Updates.newer("8.24.0", than: "8.24.0") && !Updates.newer("8.9.0", than: "8.24.0"), "versions by number")
  expect(Updates.unused(closed: true, idle: 61, launched: 9000, touched: true) && !Updates.unused(closed: true, idle: 5, launched: 3, touched: false), "closed, once the Mac rests")
  expect(Updates.unused(closed: false, idle: 0, launched: 4, touched: false) && !Updates.unused(closed: false, idle: 0, launched: 4, touched: true), "just opened, untouched")
  expect(!Updates.unused(closed: false, idle: 9000, launched: 9000, touched: false), "an open window is never restarted")

  // the window: the project's own, not a file that is called like it
  expect(Sessions.window(["stash.md — kova", "app.tsx — stash"], ["stash"], "") == 1 && Sessions.window(["kova"], ["kova"], "") == 0, "VS Code's titles")
  expect(Sessions.window(["zsh", "✳ Todo list cleanup"], ["kova"], "Todo list cleanup") == 1 && Sessions.window(["~/dev/kova"], ["kova"], "") == 0, "Ghostty's")
  expect(Sessions.window(["stashed", "zsh"], ["stash"], "") == nil && Sessions.window(["stash.md — kova"], ["stash"], "") == nil, "none of them, a file of that name neither")
  expect(Sessions.folders("/u/me/dev/stash/server", home: "/u/me") == ["server", "stash", "dev"] && Sessions.folders("/tmp/x", home: "/u/me") == ["x"], "the folders around it")
  expect(Sessions.window(["app.tsx — stash"], ["server", "stash", "dev"], "") == 0, "started below the open folder")

  // what it wants of you
  func wants(_ lines: String, _ permission: Bool = true) -> String? { Sessions.ask(Sessions.steps(Data(lines.utf8)).open, permission: permission) }
  func call(_ m: String, _ id: String, _ tool: String, _ input: String) -> String { #"{"type":"assistant","message":{"id":"\#(m)","content":[{"type":"tool_use","id":"\#(id)","name":"\#(tool)","input":\#(input)}]}}"# + "\n" }
  func back(_ id: String) -> String { #"{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"\#(id)"}]}}"# + "\n" }
  let one = call("m1", "a", "Read", #"{"file_path":"/x/a.ts"}"#), pipe = call("m2", "b", "Bash", #"{"description":"Make a test pipe"}"#)
  expect(wants(one + back("a") + pipe) == "Wants to run: Make a test pipe", "the call that is open")
  let typed = #"{"type":"user","message":{"content":"go on"}}"# + "\n", spoke = #"{"type":"assistant","message":{"id":"m9","content":[{"type":"text","text":"hi"}]}}"# + "\n"
  expect(Sessions.steps(Data((pipe + typed).utf8)).open.isEmpty && Sessions.steps(Data((pipe + spoke).utf8)).open.isEmpty, "a call cut off by a crash is not open once the talk goes on")
  expect(wants(pipe + call("m2", "c", "Edit", #"{"file_path":"/x/b.ts"}"#)) == "Asks for permission", "one of two: not known which")
  expect(wants(pipe + call("m2", "c", "Edit", #"{"file_path":"/x/b.ts"}"#) + back("b")) == "Wants to change b.ts", "the one left")
  expect(wants(call("m3", "q", "AskUserQuestion", "{}"), false) == "Has a question for you" && wants(pipe, false) == nil, "a question, or nothing known")
  expect(Sessions.ask([Sessions.Step(t: 0, tool: "Bash", what: "Run the tests")], permission: true, helpers: true) == "Asks for permission", "with a helper at work it may be the helper")
  let line = { (status: String, opened: Double) in
    Sessions.live(["sessionId": UUID().uuidString, "cwd": "/x/p", "status": status, "statusUpdatedAt": 19_620_000.0, "startedAt": opened]).map { Sessions.line($0, now: 19_800_000) }.map { "\($0.what) · \($0.time)" }
  }
  expect(line("busy", 0) == "Working · 3 min, open 5h 30m" && line("idle", 0) == "Your turn · 3 min, open 5h 30m" && line("waiting", 0) == "Needs you · 3 min", "the turn's time and the session's")
  expect(line("busy", 19_619_000) == "Working · 3 min", "the same time is said once")
  let edit = Sessions.Step(t: 5, tool: "Edit", what: "a.ts"), run = Sessions.Step(t: 5, tool: "Bash", what: "Run the tests")
  expect(Sessions.doing([run, edit], open: [], since: 4) == "Editing a.ts", "the newest step is what it does")
  expect(Sessions.doing([edit], open: [], since: 6) == nil, "a step of the last turn is not")
  expect(Sessions.doing([run], open: [run], since: 6) == "Run the tests", "one you just allowed still runs, though it was asked before")
  do {
    let one = Sessions.Live(id: "a", project: "p", name: "One", state: "busy", since: 0), two = Sessions.Live(id: "b", project: "p", name: "Two", state: "busy", since: 0)
    expect(Sessions.apart(one, in: [one]) == nil && Sessions.apart(one, in: [one, two]) == "One", "a name only where two would look alike")
  }
  expect(Sessions.lasted(59_000) == "59 s" && Sessions.lasted(125 * 60_000) == "2h 5m", "how long")

  // what is announced: a question still open at the second look, and the end of long work
  var w = Sessions.Watch()
  func say(_ state: String, _ s: Double) -> [Bool] { w.news([Sessions.Live(id: "a", project: "p", name: "", state: state, since: 0)], now: s * 1000).map(\.needs) }
  expect(say("waiting", 0) == [] && say("waiting", 3) == [], "what stood there at launch is no news")
  expect(say("busy", 6) == [] && say("waiting", 9) == [] && say("busy", 12) == [], "a question answered at once")
  expect(say("waiting", 15) == [] && say("waiting", 18) == [true] && say("waiting", 21) == [], "one left open, once")
  expect(say("busy", 24) == [] && say("idle", 90) == [false] && say("idle", 93) == [], "done, once")
  _ = say("busy", 96)
  expect(w.news([Sessions.Live(id: "a", project: "p", name: "", state: "idle", since: 0)], now: 120_000).map(\.worked) == [24_000], "with how long it worked, from when it began")
  func live(_ state: String, _ s: Double) -> [Double] { w.news([Sessions.Live(id: "a", project: "p", name: "", state: state, since: 0)], now: s * 1000).map(\.worked) }
  _ = live("busy", 200); _ = live("waiting", 210); _ = live("waiting", 800); _ = live("busy", 810)
  expect(live("idle", 815) == [15_000], "waiting for you is no work")
  _ = live("busy", 900); _ = live("waiting", 990)
  expect(live("idle", 993) == [], "a question turned down is not done")

  _ = live("busy", 1000)
  w = try! JSONDecoder().decode(Sessions.Watch.self, from: JSONEncoder().encode(w))
  expect(live("idle", 1090) == [90_000], "over a restart, the work so far counts")

  func asks(_ since: Double, _ s: Double) -> [Bool] { w.news([Sessions.Live(id: "b", project: "p", name: "", state: since > 0 ? "waiting" : "busy", since: since)], now: s * 1000).map(\.needs) }
  expect(asks(0, 1) == [] && asks(5, 2) == [] && asks(5, 3) == [true] && asks(9, 4) == [] && asks(9, 5) == [true] && asks(9, 6) == [], "a second question right after the first")

  // answered while a command of its own still runs: your turn, and it is said
  expect(Sessions.live(["sessionId": UUID().uuidString, "cwd": "/x/p", "status": "shell"]).map { $0.state == "idle" && $0.running == true } == true, "only a command in the background is no work")
  // the S in the menu bar
  var b = Sessions.Badge()
  func at(_ state: String, _ id: String = "a") -> Sessions.Live { Sessions.Live(id: id, project: "p", name: "", state: state, since: 0) }
  b.look([at("idle")]); expect(!b.done && !b.working && b.needs == 0, "nothing running, and what stood there is no news")
  b.look([at("busy"), at("waiting", "b")]); expect(b.needs == 1 && b.working && !b.done, "one needs you")
  b.look([at("idle"), at("waiting", "b")]); expect(b.needs == 1 && !b.done, "the number before the dot")
  b.look([at("idle"), at("busy", "b")]); expect(b.done, "then the dot")
  b.look([at("busy"), at("busy", "b")]); expect(!b.done, "at work again, it goes")
  b.look([at("idle"), at("idle", "b")], seen: { $0.id == "a" }); expect(b.done, "b was not seen")
  b.opened(); b.look([at("idle"), at("idle", "b")]); expect(!b.done, "gone once the menu was open")
  b.look([at("busy")]); b.look([at("idle")], seen: { _ in true }); expect(!b.done, "its window is in front")

  // the log: the last 150 steps of the session's own, not its helpers'
  func done(_ n: Int) -> String { #"{"type":"assistant","timestamp":"2026-12-27T00:00:00.000Z","message":{"id":"d\#(n)","model":"m","content":[{"type":"tool_use","id":"d\#(n)","name":"Read","input":{"file_path":"/x/\#(n).ts"}}],"usage":{"output_tokens":1}}}"# + "\n" }
  put(first + ".jsonl", (0..<160).map(done).joined()); put(first + "/subagents/agent-1.jsonl", done(999))
  let midnight = Sessions.clock.date(from: "2026-12-27T00:00:00.000Z")!
  func log(_ hours: Double) -> [Sessions.Step] { Sessions.all(root, now: midnight + hours * 3600, meter: Sessions.Meter(), alive: { $0 == 1 })[0].steps }
  expect(log(3).count == 150 && log(3).last?.what == "159.ts" && log(3).first?.t != 0, "the last 150 steps: \(log(3).count)")
  expect(log(0.5).count == 160, "all of the last hour: \(log(0.5).count)")

  // the week: by the day a reply began, one told twice counted once, last week's not
  var berlin = Calendar(identifier: .gregorian); berlin.timeZone = TimeZone(identifier: "Europe/Berlin")!; berlin.firstWeekday = 2
  let week = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? fm.removeItem(at: week) }
  func said(_ id: String, _ at: String, _ out: Int) -> String { #"{"type":"assistant","timestamp":"\#(at).000Z","message":{"id":"\#(id)","model":"m","content":[],"usage":{"output_tokens":\#(out)}}}"# + "\n" }
  let log1 = week.appendingPathComponent("projects/p/a.jsonl"), log2 = week.appendingPathComponent("projects/p/a/subagents/b.jsonl")
  try! fm.createDirectory(at: log2.deletingLastPathComponent(), withIntermediateDirectories: true)
  let told = said("old", "2026-12-20T22:59:59", 1000) + said("mon", "2026-12-20T23:00:01", 100) + said("sat", "2026-12-26T22:59:59", 1) + said("sat", "2026-12-26T23:00:05", 10) + said("sun", "2026-12-26T23:00:01", 5)
  try! Data(told.utf8).write(to: log1); try! Data((told + said("help", "2026-12-27T01:00:00", 2)).utf8).write(to: log2)
  let ledger = Sessions.Ledger(), noon = Sessions.clock.date(from: "2026-12-27T12:00:00.000Z")!
  for f in [log1, log2] { try! fm.setAttributes([.modificationDate: noon], ofItemAtPath: f.path) }
  let spent = ledger.spent(week, now: noon, calendar: berlin)
  expect(spent.today.map(\.output) == [7] && spent.week.map(\.output) == [117], "today and this week: \(spent)")
  expect(ledger.spent(week, now: noon.addingTimeInterval(86_400), calendar: berlin) == .init(today: [], week: []), "on Monday it starts again")

  // tokens: a reply's lines count once, a line still being written waits, and a helper's are its session's
  func reply(_ id: String, _ out: Int, _ more: String = "") -> String { #"{"type":"assistant","message":{"id":"\#(id)","model":"m","content":[],"usage":{"input_tokens":1,"output_tokens":\#(out),"cache_read_input_tokens":10,"cache_creation_input_tokens":7,"cache_creation":{"ephemeral_1h_input_tokens":5}\#(more)}}}"# + "\n" }
  let meter = Sessions.Meter(), half = String(reply("r3", 100).dropLast(20))
  func sum() -> [Sessions.Used] { Sessions.all(root, meter: meter, alive: { $0 == 1 })[0].used }
  put(first + ".jsonl", reply("r1", 1) + reply("r1", 8) + reply("r2", 2) + half); put(first + "/subagents/agent-1.jsonl", reply("h1", 30))
  expect(sum() == [Sessions.Used(model: "m", fast: false, long: false, us: false, input: 3, output: 40, read: 30, write5m: 6, write1h: 15)], "counted once each: \(sum())")
  put(first + ".jsonl", reply("r1", 1) + reply("r1", 8) + reply("r2", 2) + reply("r3", 100) + reply("r4", 5, #","speed":"fast""#))
  expect(sum().map(\.output) == [140, 5] && sum().map(\.fast) == [false, true], "then only what is new, fast mode apart: \(sum())")
}

// the clipboard: what is let go of, and what is a picture
func clip(_ id: String, _ kind: String, _ date: Double = 0, pinned: Bool? = nil, secret: Bool? = nil) -> Clip {
  Clip(id: id, kind: kind, text: "", app: nil, bundle: nil, date: date, pinned: pinned, secret: secret)
}
let shots = (0..<203).map { clip("p\($0)", "image", pinned: $0 == 202 ? true : nil) }
expect(ClipRules.gone(shots + [clip("t", "text")], now: 0).map(\.id) == ["p200", "p201"], "pictures push out pictures, never a text or a pinned one")
expect(ClipRules.gone((0..<1001).map { clip("t\($0)", $0 % 2 == 0 ? "text" : "link") }, now: 0).map(\.id) == ["t1000"], "a thousand texts and links")
let keys = [clip("new", "text", 3_600_000, secret: true), clip("old", "text", secret: true), clip("kept", "text", pinned: true, secret: true), clip("plain", "text")]
expect(ClipRules.gone(keys, now: 3_600_001).map(\.id) == ["old"], "a key goes after an hour, unless pinned")
let key = "stk_" + String(repeating: "a1b2", count: 16)
for t in ["123456", key, "claude mcp add stash https://x.y/mcp --header \"Authorization: Bearer \(key)\"", "API_KEY=sk-ant-api03-Ab12Cd34Ef56Gh78\nPORT=80", "curl -H 'Authorization: Basic bGVvbjpnZWhlaW0xMjM='", "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nPORT=80", "curl -H 'x-api-key: 9f8e7d6c5b4a39281706'", "token is eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N"] { expect(ClipRules.secret(t), "has a key: \(t.prefix(40))") }
for t in ["Weekend", "https://a.b/c?d=1234567", "npm_config_registry and npm_lifecycle_event", "the task-sk-list, 2 of them", "Basic understanding of chemistry 101", "https://substack.com/redirect/2/eyJlIjoiaHR0cHM6Ly9leGFtcGxlLmNvbSJ9", "https://a.b/list?next_page_token=abcdef1234567890abcd", "<div class=\"sk-loading-spinner-container-2\">", "echo $npm_package_dependencies_react18", "const token = response2.data.access_token", "the class sk-loading-spinner-container", String(repeating: "word ", count: 1100) + key] { expect(!ClipRules.secret(t), "has none: \(t.prefix(40))") }
expect(ClipRules.isPicture(text: "", png: false) && ClipRules.isPicture(text: "https://a.b/c.png", png: true), "a picture alone, or with its address")
expect(!ClipRules.isPicture(text: "a\tb\n1\t2", png: true) && !ClipRules.isPicture(text: "https://a.b", png: false), "cells are text")
expect(ClipRules.name(["/x/a.png"]) == "a.png" && ClipRules.name(["/x/a.png", "/x/b", "/x/c"]) == "a.png and 2 more", "files by name")

// the difference between a sentence and its correction
let c = Hints.correction("i just i wanted to see your day was", "I just wanted to see how your day was.")!
expect(c.to == "i just wanted to see how your day was", "the sentence reads as typed where it was right: \(c.to)")
expect(c.parts.map(\.from) == ["just i", "see"] && c.parts.map(\.to) == ["just", "see how"], "its parts: \(c.parts)")
expect(Hints.correction("yea sounds good lol", "Yea, sounds good lol.") == nil, "case and punctuation are no change")
expect(Hints.correction("i will definitly come", "I will definitely come") == Fix(from: "definitly", to: "definitely", reason: "", typo: true), "a lone typo")
expect(Hints.correction("also ive made a language checker", "also ive taken a language checker") == nil, "a right verb swapped for another is no fix")
expect(Hints.correction("i didnt went there", "i didnt go there")?.parts.map(\.to) == ["didnt go"], "a form of the same verb is")
expect(Hints.correction("do you know where it is", "yeah i have no idea where that would be honestly") == nil, "an answer is no correction")

expect(Hints.sentences("i am agree with you. it depends\nok? yes") == ["i am agree with you.", "it depends", "ok?", "yes"], "lowercase sentences split too")

// what was in the field before the first keystroke is left alone
var h = Hints("it depends of the weather.", now: t0)
_ = h.read("it depends of the weather.", now: at(5))
expect(h.due(now: at(5)).isEmpty && h.show(now: at(5)) == .nothing, "old text is not checked")

// sent before any answer: what is still to be learned from it
h = Hints("", now: t0)
h.quiet = true
_ = h.read("i am agree with you. it depends of the", now: at(1))
expect(h.due(now: at(5)) == ["i am agree with you."], "quietly, a pause asks nothing, a finished sentence does")
_ = h.read("i am agree with you. it depends of the weather", now: at(6))
var gone = h.leave(sent: true, now: at(6.2))
expect(gone.wait == ["i am agree with you."] && gone.ask.map(\.0) == ["it depends of the weather"] && gone.cut == "it depends of the weather", "sent: one on its way, one to ask")
expect(h.leave(sent: false, now: at(6.2)).ask.isEmpty, "only left: a half typed sentence is not asked about")
let agree = Hints.fix("i am agree with you.", [("am agree", "agree", "Agree is a verb.", "")])!
h.got(agree, for: "i am agree with you.")
gone = h.leave(sent: true, now: at(9))
expect(gone.made == [agree] && gone.wait.isEmpty && gone.cut == nil, "found and sent all the same: \(gone)")
expect(Hints.lesson(agree, cut: false).map(\.fixed) == ["i agree with you."], "kept with its sentence")
_ = h.read("i am agree with you. it depends of the weathe", now: at(10))
expect(h.leave(sent: true, now: at(10.2)).ask.isEmpty, "a last word half read is not taken for a mistake")
let two = Hints.fix("we meet us since three year", [("meet us", "meet", "No us.", ""), ("three year", "three years", "Plural.", "")])!
expect(Hints.lesson(two, cut: true).map(\.from) == ["meet us"] && Hints.lesson(two, cut: false).count == 2, "nor is a change to it")
expect(Hints.lesson(Hints.correction("it depends of the weather", "it depends on the weather")!, cut: false).isEmpty, "no rule, no lesson")
expect(Hints.blank("\u{FEFF}\n") && !Hints.other("hello there", "\n"), "an empty editor is empty")

// a sentence is asked about once it is done, not at every pause
h = Hints("", now: t0)
_ = h.read("it depends of the", now: at(1))
expect(h.due(now: at(1.5)).isEmpty, "half a sentence, half a second: not yet")
expect(h.show(now: at(1.5)) == .checking, "but Checking shows from the third word")
_ = h.read("it depends of the weather.", now: at(2))
expect(h.due(now: at(2)) == ["it depends of the weather."], "ended with a period: asked at once")
expect(h.due(now: at(2.1)).isEmpty, "and not twice")

// its hint shows, and goes when the sentence is edited; what was fixed by hand is handed back to keep
h.got(Hints.correction("it depends of the weather.", "It depends on the weather."))
h.done(now: at(2.5))
guard case .fix(let f, 0) = h.show(now: at(2.5)) else { expect(false, "the hint shows"); exit(1) }
expect(f.to == "it depends on the weather.", "as the whole sentence: \(f.to)")
let kept = h.read("it depends on the weather.", now: at(4))
expect(kept.map(\.to) == ["depends on"] && kept[0].sentence == "it depends of the weather." && kept[0].fixed == "it depends on the weather.", "fixed by hand is kept, with its sentence to practise: \(kept)")
expect(h.show(now: at(4)) == .checking, "and the sentence as it stands is checked again")

// a hint for a sentence typed on since is not shown over the finished one
h = Hints("", now: t0)
_ = h.read("i just i wanted too", now: at(1))
let half = h.due(now: at(2.1))
expect(half == ["i just i wanted too"], "rested a second: asked")
_ = h.read("i just i wanted too see how your day is", now: at(2.2))
h.got(Hints.correction("i just i wanted too", "I just wanted to"))
h.done(now: at(2.6))
expect(h.fixes.isEmpty, "the half sentence's hint is stale: \(h.fixes)")

// a misspelled word shows at once, without the model; the last word only once it is finished
h = Hints("", now: t0)
_ = h.read("i will definitly come today", now: at(1))
expect(h.show(now: at(1)) == .fix(Fix(from: "definitly", to: "definitely", reason: "", typo: true), more: 0), "typo, no model: \(h.show(now: at(1)))")
h = Hints("", now: t0)
_ = h.read("i will come definitly", now: at(1))
expect(h.typos.isEmpty, "the word the caret is in may be half typed")
_ = h.read("i will come definitly", now: at(2.3))
expect(h.typos.map(\.from) == ["definitly"], "until the typing rests")
h = Hints("", now: t0)
_ = h.read("atleast for a paid api ill look at it again", now: at(2.5))
expect(h.typos.map(\.to) == ["at least"], "a typo that is two words: \(h.typos)")
h = Hints("", now: t0)
_ = h.read("yea idk tbh gonna check it later lol", now: at(3))
expect(h.typos.isEmpty, "chat words are words: \(h.typos)")

// × drops a fix for this message; German is not checked; a refused check is tried again; a clean one says so
h = Hints("", now: t0)
_ = h.read("it depends of the weather.", now: at(1))
let asked = h.due(now: at(1))
h.got(Hints.correction("it depends of the weather.", "It depends on the weather."))
h.done(now: at(1.5)); h.drop(h.fixes[0])
expect(h.show(now: at(1.5)) == .nothing, "dropped")
h.got(Hints.correction("it depends of the weather.", "It depends on the weather."))
expect(h.fixes.isEmpty, "and not offered again")
h = Hints("", now: t0)
_ = h.read("ich will das heute noch fertig machen.", now: at(1))
expect(h.due(now: at(3)).isEmpty && h.show(now: at(3)) == .nothing, "German is left alone")
h = Hints("", now: t0)
_ = h.read("that was a really good game.", now: at(1))
let s = h.due(now: at(1))
h.failed(s, now: at(1.2))
expect(h.due(now: at(2)).isEmpty && h.due(now: at(3.3)) == s, "refused: again after two seconds")
h.got(nil); h.done(now: at(3.8))
expect(h.show(now: at(4)) == .fine && h.show(now: at(5.1)) == .nothing, "clean: Looks good, for a moment")
// another draft in the same place (a chat's next channel) is not typed text
h = Hints("", now: t0)
_ = h.read("that was a really good game", now: at(1))
_ = h.read("i am agree with you. it depends of the weather.", now: at(2))
expect(h.due(now: at(4)).isEmpty && h.show(now: at(4)) == .nothing, "a draft swapped in is left alone")
_ = h.read("i am agree with you. it depends of the weather. we should discuss about it.", now: at(5))
let onto = h.due(now: at(5))
expect(onto == ["we should discuss about it."], "what is typed onto it is checked: \(onto) \(Hints.sentences(h.text)) \(Hints.english("we should discuss about it."))")

// kept means the new words stand as words; without the model only typos show
expect(Hints.holds("i ate the other one", "the") && !Hints.holds("i ate another one", "the"), "whole words")
h = Hints("", now: t0)
h.model = false
_ = h.read("it depends of the weather.", now: at(1))
expect(h.due(now: at(1)).isEmpty && h.show(now: at(1)) == .nothing, "no model: no Checking, no Looks good")
_ = h.read("it depends of the weather. i will definitly come", now: at(2))
_ = h.read("it depends of the weather. i will definitly come", now: at(3.5))
expect(h.typos.map(\.from) == ["definitly"], "but typos still")

// Claude's answer: only changes whose words stand in the sentence, and more than case or punctuation
let cf = Hints.fix("i am here since two hours and it depends of you", [
  ("am here since", "have been here for", "English uses the present perfect with 'for' for a time span.", ""),
  ("depends of", "depends on", "'Depend' takes 'on'.", "depends of → depends on"), ("i", "I", "capital", ""), ("weather", "whether", "not in the sentence", ""),
])!
expect(cf.to == "i have been here for two hours and it depends on you", "applied to the sentence: \(cf.to)")
expect(cf.parts[1].habit == "depends of → depends on", "the habit it is one of")
expect(cf.parts.map(\.from) == ["am here since", "depends of"] && cf.parts[1].reason == "'Depend' takes 'on'.", "its parts and reasons: \(cf.parts)")
expect(Hints.fix("yea sounds good", [("yea", "Yea,", "", "")]) == nil, "nothing left is no fix")
expect(Hints.fix("i was in the office in monday", [("in", "on", "", "")]) == nil, "words that stand twice say nothing of which is meant")
expect(Hints.fix("i was in the office in monday", [("in monday", "on monday", "", "")])?.to == "i was in the office on monday", "with a neighbour they do")
expect(Hints.fix("tho i like it", [("tho", "though", "", "")]) == nil, "a chat word is no typo of Claude's")
expect(Hints.fix("i will definitly come", [("definitly", "definitely", "", "")])?.typo == true, "a lone misspelled word is a typo")

// the popover: one change at a time in its sentence, Fix leaves the others standing, Not a mistake is for good
func told(_ r: [(text: String, kind: Hints.Kind)]) -> String { r.map { $0.kind == .gone ? "-\($0.text)-" : $0.kind == .new ? "+\($0.text)+" : $0.text }.joined(separator: " ") }
expect(told(Hints.inline(cf.parts[1], in: cf.from)) == "… here since two hours and it depends -of- +on+ you", "in its sentence: \(told(Hints.inline(cf.parts[1], in: cf.from)))")
expect(told(Hints.inline(Fix(from: "until friday", to: "by friday", reason: ""), in: "can you please send me the whole big file until friday?")).hasPrefix("… send me the whole big file -until- +by+ friday") , "a long one is cut: \(told(Hints.inline(Fix(from: "until friday", to: "by friday", reason: ""), in: "can you please send me the whole big file until friday?")))")
expect(told(Hints.runs(Fix(from: "wierd", to: "weird", reason: ""))) == "-wierd- +weird+", "a typo")
h = Hints("", now: t0)
_ = h.read(cf.from, now: at(1)); _ = h.read(cf.from, now: at(3)); _ = h.due(now: at(3)); h.got(cf, for: cf.from); h.done(now: at(4))
expect(h.items.count == 2 && h.sentence(of: cf.parts[0]) == cf.from, "one by one")
h.fixing(cf.parts[0])
let fixedOne = "i have been here for two hours and it depends of you"
expect(h.read(fixedOne, now: at(5)).map(\.to) == ["have been here for"] && h.items.map(\.from) == ["depends of"] && h.due(now: at(8)).isEmpty, "Fix on one keeps the other, and asks nothing again")
let wasNever = Hints.never
h.drop(h.items[0], never: true)
let again = Hints.fix(fixedOne, [(from: "depends of", to: "depends on", why: "", habit: "")])
expect(again == nil && h.items.isEmpty, "Not a mistake is not offered again")
Hints.never = wasNever
// an edit elsewhere in the sentence keeps its hints until the new answer, which replaces them; undone, they are back at once
h = Hints("", now: t0)
_ = h.read(cf.from, now: at(1)); _ = h.due(now: at(1.6)); h.got(cf, for: cf.from); h.done(cf.from, now: at(2))
let softer = "i am here since two days and it depends of you"
_ = h.read(softer, now: at(3))
expect(h.items.map(\.from) == ["am here since", "depends of"], "kept while edited: \(h.items.map(\.from))")
expect(h.due(now: at(3.6)) == [softer], "and asked again")
_ = h.read(cf.from, now: at(4))
expect(h.items.count == 2 && h.due(now: at(5)).isEmpty, "undone: known already")
_ = h.read(softer, now: at(6)); h.got(nil, for: softer); h.done(softer, now: at(6))
expect(h.items.isEmpty, "the new answer counts")
let clean = "i was here for two days and it depends on you", worse = "i was here for two days and it depends of you"
h = Hints("", now: t0)
_ = h.read(clean, now: at(1)); _ = h.due(now: at(2)); h.got(nil, for: clean); h.done(clean, now: at(2))
_ = h.read(worse, now: at(3)); _ = h.due(now: at(4)); h.got(Hints.fix(worse, [("two days", "a week", "", ""), ("depends of", "depends on", "", "")]), for: worse); h.done(worse, now: at(4))
_ = h.read(clean, now: at(5))
expect(h.items.isEmpty, "back to one known to be fine: nothing sticks")
// a line that came by itself is not checked, one typed after it is; and a key never goes out
h = Hints("i was here before that", now: t0)
h.given("i was here before that\nwe make a party on saturday", now: at(1))
expect(h.due(now: at(5)).isEmpty, "synced in: left alone")
_ = h.read("i was here before that\nwe make a party on saturday\nit depends of the weather", now: at(6))
expect(h.due(now: at(9)) == ["it depends of the weather"], "typed: checked")
h = Hints("", now: t0); _ = h.read("the token is stk_" + String(repeating: "a1b2", count: 16), now: at(1))
expect(h.due(now: at(5)).isEmpty, "a key is not sent")
// more finished than there are places: none is forgotten
h = Hints("", now: t0)
let five = ["we make a party on monday.", "it depends of the weather.", "he explained me the problem.", "i am here since two hours.", "this informations are useful."]
_ = h.read(five[0...2].joined(separator: " "), now: at(1))
expect(h.due(now: at(1)).count == 3, "three at once")
_ = h.read(five.joined(separator: " "), now: at(2))
expect(h.due(now: at(2)).isEmpty, "no place free")
h.got(nil, for: five[0]); h.done(five[0], now: at(3))
expect(h.due(now: at(3)) == [five[3]] && h.show(now: at(3)) == .checking, "one goes")
h.got(nil, for: five[1]); h.done(five[1], now: at(4))
expect(h.due(now: at(4)) == [five[4]], "and the other after it")
for s in ["the key is q8Zr+1xT/9bLm4Vw7Yk2Pn6Hs3Jd5Gf0Ac8Ue1Ro= for now", "my password is Sommer2026! for the router", "the password for the server is hunter2 now",
          "the api key: 9f8e7d6c5b4a39281706", "token eyJhbGciOi.eyJzdWIiOiIx.SflKxwRJSMeKKF2 is old", "the access key is correcthorse",
          "set DB_PASSWORD=hunter2 in the env file", "i put STRIPE_SECRET=abc on the server", "i changed my password to Sommerhaus", "hunter2 is the password for the router",
          "the wifi password for the office is correcthorse", "my dbPassword does not work", "use a1b2c3d4~e5f6g7h for the first one", "it is _a1b2c3d4e5f6g7_ for now", "the login is on the paper", "the *token*: hunter for now", "the _pin_ is hunter for now", "all my Passwörter are in there", "the Zugangsdaten are in the drawer", "the TOKEN_DB: abc is new"] { expect(ClipRules.unsent(s), "not sent: \(s)") }
for s in ["i will pass on this one tomorrow", "the token limit depend of the plan", "he is spinning since an hour", "this depends of the 2026-12-28 release", "we need 20 points more for the game"] { expect(!ClipRules.unsent(s), "sent: \(s)") }
h = Hints("", now: t0)
_ = h.read("here is the password. it is hunter for now. we meet us at the office.", now: at(1))
expect(h.due(now: at(3)) == ["we meet us at the office."], "nor the sentence after a password")
// a word nothing ends in waits longer, and a second sentence does not wait for the first
h = Hints("", now: t0)
_ = h.read("i will send it to the", now: at(1))
expect(h.due(now: at(1.8)).isEmpty && h.due(now: at(2.6)).count == 1, "more is sure to come")
_ = h.read("i will send it to the office. we make a party there.", now: at(3))
expect(h.due(now: at(3)).count == 2 && h.busy, "side by side")

// ⌥⌘E: the text stays as it was but for the changes left on
let twice = "it depends of you.\n\nok  it depends of you."
let ds = Hints.sentences(twice).map { s -> Fix in var f = Fix(from: "depends of", to: "depends on", reason: ""); f.sentence = s; return f }
expect(Hints.apply(twice, Hints.placed(twice, ds)) == "it depends on you.\n\nok  it depends on you.", "both, line breaks and spaces kept")
expect(Hints.apply(twice, Hints.placed(twice, ds).filter { $0.fix != ds[0] }) == "it depends of you.\n\nok  it depends on you.", "one of them left")
let same = "it depends of you. it depends of you."
let ss = Hints.sentences(same).map { s -> Fix in var f = Fix(from: "depends of", to: "depends on", reason: ""); f.sentence = s; return f }
expect(Hints.apply(same, Hints.placed(same, ss)) == "it depends on you. it depends on you.", "the same sentence twice: \(Hints.apply(same, Hints.placed(same, ss)))")

// where the things to fix stand, for the underlines; × on one part leaves the others
h = Hints("", now: t0)
_ = h.read("ok. i am here since two hours and it depends of you\ni will definitly come too", now: at(1))
_ = h.due(now: at(1))
h.got(cf); h.done(now: at(1.5))
_ = h.read(h.text, now: at(3))
let ns = h.text as NSString
expect(h.marks().map { ns.substring(with: $0.range) } == ["definitly", "am here since", "depends of"], "marks: \(h.marks().map { ns.substring(with: $0.range) })")
h.drop(cf.parts[0])
expect(h.marks().map { ns.substring(with: $0.range) } == ["definitly", "depends of"], "one part dropped")
expect(h.fixes.last?.to == "i am here since two hours and it depends on you", "and how the sentence should read is without it: \(h.fixes.last?.to ?? "")")
h.got(cf)
expect(h.marks().count == 2, "and not offered again")
h.drop(cf.parts[1])
expect(h.fixes.map(\.from) == ["definitly"], "the sentence goes with its last part")
expect(h.before("i will definitly come too") == "i am here since two hours and it depends of you" && h.before("ok.") == nil, "the sentence before")
print("core ok")

// MARK: the prompt, scored (--model)

guard CommandLine.arguments.contains("--model") else { exit(0) }
func norm(_ s: String) -> String { s.split(whereSeparator: \.isWhitespace).map { Hints.loose(String($0)) }.filter { !$0.isEmpty }.joined(separator: " ") }
/// A sentence with a mistake a German speaker makes, and every correction that counts as right.
let wrong: [(String, [String])] = [
  ("i just i wanted to see your day was", ["i just wanted to see how your day was"]),
  ("i just i wanted too see how your day is", ["i just wanted to see how your day is", "i just wanted to see how your day was", "i just wanted to see how your day is going"]),
  ("it depends of the weather", ["it depends on the weather"]),
  ("i am agree with you", ["i agree with you"]),
  ("we should discuss about the pricing", ["we should discuss the pricing"]),
  ("he explained me the problem", ["he explained the problem to me"]),
  ("i am here since two hours", ["i have been here for two hours", "ive been here for two hours"]),
  ("do you know where is the station", ["do you know where the station is"]),
  ("i think we need more informations about this", ["i think we need more information about this"]),
  ("she dont like when people is late", ["she doesnt like when people are late", "she doesnt like it when people are late"]),
  ("im looking forward to hear from you", ["im looking forward to hearing from you"]),
  ("i will finish it until friday", ["i will finish it by friday", "ill finish it by friday"]),
  ("can you borrow me your charger", ["can you lend me your charger"]),
  ("i didnt went to school yesterday", ["i didnt go to school yesterday"]),
  ("how does it look like", ["what does it look like", "how does it look"]),
  ("i have seen him yesterday", ["i saw him yesterday"]),
  ("i make a photo of the screen", ["i took a photo of the screen", "i take a photo of the screen", "ill take a photo of the screen"]),
  ("this is the man which helped me", ["this is the man who helped me", "this is the man that helped me"]),
  ("i am working here since 2020", ["i have been working here since 2020", "ive been working here since 2020"]),
  ("he said me that he is tired", ["he told me that he is tired", "he told me that he was tired", "he told me he is tired", "he told me he was tired", "he said that he is tired", "he said to me that he is tired"]),
]
/// Right as they are, casual included: any change is a false alarm.
let right = [
  "yea sounds good lol", "can you send me the file tomorrow?", "tbh idk, gonna check later", "ok cool, i'll take a look at it tonight",
  "thanks, that makes sense", "what do you think about it?", "are you free tomorrow or should we do it next week",
  "how are you doing today", "nah im good, already ate", "i just wanted to see how your day was",
  "lets play later, i need to finish work first", "that was a really good game", "do you know where the station is",
  "i'll be there in ten minutes", "sure, send it over when you're done", "we lost the last round but it was close",
  "also ive made a language checker", "i made a mistake in the config", "we made a plan for tomorrow", "can you make a call later",
  "for a paid api ill look at it again for free api usage", "i did my homework already", "she has a lot of work to do",
]
/// What the app would show for a sentence: Claude's answer where Claude Code is installed, else the on-device
/// model's through `correction`, which leaves some changes out.
func check(_ t: String) async -> Fix? {
  if Claude.cli != nil {
    do { return try await Claude.hint(t) } catch { print("Claude gave no answer: \(error.localizedDescription)"); exit(1) }
  }
  #if canImport(FoundationModels)
  if #available(macOS 26, *) {
    let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
    guard case .available = model.availability else { print("the on-device model is not available here"); exit(1) }
    let said = (try? await LanguageModelSession(model: model, instructions: Hints.prompt).respond(to: t, options: GenerationOptions(samplingMode: .greedy)).content) ?? t
    return Hints.correction(t, said)
  }
  #endif
  print("no Claude Code and no on-device model"); exit(1)
}
print(Claude.cli == nil ? "on-device model" : "Claude")
var fixed = 0, missed = 0, bad = 0, alarms = 0
for (t, ok) in wrong + right.map({ ($0, [norm($0)]) }) {
  let fix = await check(t)
  let out = norm(fix.map { $0.typo ? t.replacingOccurrences(of: $0.from, with: $0.to) : $0.to } ?? t)
  let clean = ok == [norm(t)]
  if ok.contains(out) { if !clean { fixed += 1 } }
  else if clean { alarms += 1; print("false alarm: \(t)  =>  \(out)") }
  else if out == norm(t) { missed += 1; print("missed:      \(t)") }
  else { bad += 1; print("wrong fix:   \(t)  =>  \(out)") }
  // the reasons are read, not scored
  for p in fix.map({ $0.parts.isEmpty ? [$0] : $0.parts }) ?? [] where !p.reason.isEmpty { print("  \(p.from) → \(p.to): \(p.reason)") }
}
print("mistakes: \(fixed) of \(wrong.count) fixed right, \(bad) fixed wrong, \(missed) missed. Clean sentences: \(alarms) of \(right.count) changed.")
