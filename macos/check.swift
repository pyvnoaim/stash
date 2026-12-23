// The checks for the writing core; `macos/check.sh` puts the core in front of this file and runs it.
#if canImport(FoundationModels)
import FoundationModels
#endif

let t0 = Date(timeIntervalSince1970: 0)
func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }
func expect(_ ok: Bool, _ what: String, line: Int = #line) { if !ok { print("FAILED line \(line): \(what)"); exit(1) } }

// the clipboard: what is let go of, and what is a picture
func clip(_ id: String, _ kind: String, _ date: Double = 0, pinned: Bool? = nil, secret: Bool? = nil) -> Clip {
  Clip(id: id, kind: kind, text: "", app: nil, bundle: nil, date: date, pinned: pinned, secret: secret)
}
let shots = (0..<203).map { clip("p\($0)", "image", pinned: $0 == 202 ? true : nil) }
expect(ClipRules.gone(shots + [clip("t", "text")], now: 0).map(\.id) == ["p200", "p201"], "pictures push out pictures, never a text or a pinned one")
expect(ClipRules.gone((0..<1001).map { clip("t\($0)", $0 % 2 == 0 ? "text" : "link") }, now: 0).map(\.id) == ["t1000"], "a thousand texts and links")
let keys = [clip("new", "text", 3_600_000, secret: true), clip("old", "text", secret: true), clip("kept", "text", pinned: true, secret: true), clip("plain", "text")]
expect(ClipRules.gone(keys, now: 3_600_001).map(\.id) == ["old"], "a key goes after an hour, unless pinned")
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
