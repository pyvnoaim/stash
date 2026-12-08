// The checks for the writing core; `macos/check.sh` puts the core in front of this file and runs it.
#if canImport(FoundationModels)
import FoundationModels
#endif

let t0 = Date(timeIntervalSince1970: 0)
func at(_ s: Double) -> Date { t0.addingTimeInterval(s) }
func expect(_ ok: Bool, _ what: String, line: Int = #line) { if !ok { print("FAILED line \(line): \(what)"); exit(1) } }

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
expect(kept.map(\.to) == ["depends on"], "fixed by hand is kept: \(kept)")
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
h.done(now: at(1.5)); h.drop()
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
print("core ok")

// MARK: the prompt, scored (--model)

guard CommandLine.arguments.contains("--model") else { exit(0) }
#if canImport(FoundationModels)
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
if #available(macOS 26, *) {
  let model = SystemLanguageModel(guardrails: .permissiveContentTransformations)
  guard case .available = model.availability else { print("the on-device model is not available here"); exit(1) }
  var fixed = 0, missed = 0, bad = 0, alarms = 0
  for (t, ok) in wrong + right.map({ ($0, [norm($0)]) }) {
    let session = LanguageModelSession(model: model, instructions: Hints.prompt)
    // what the app would show: the model's answer through `correction`, which leaves some changes out
    let said = (try? await session.respond(to: t, options: GenerationOptions(samplingMode: .greedy)).content) ?? t
    let out = norm(Hints.correction(t, said).map { $0.typo ? t.replacingOccurrences(of: $0.from, with: $0.to) : $0.to } ?? t)
    let clean = ok == [norm(t)]
    if ok.contains(out) { if !clean { fixed += 1 } }
    else if clean { alarms += 1; print("false alarm: \(t)  =>  \(out)") }
    else if out == norm(t) { missed += 1; print("missed:      \(t)") }
    else { bad += 1; print("wrong fix:   \(t)  =>  \(out)") }
  }
  print("mistakes: \(fixed) of \(wrong.count) fixed right, \(bad) fixed wrong, \(missed) missed. Clean sentences: \(alarms) of \(right.count) changed.")
}
#endif
