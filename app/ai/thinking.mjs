// A model's thinking, apart from its answer.
//
// The mesh sends thinking apart (reasoning), and the SDK's engines put it
// there whichever way a model wrote it (lib/think.js there). A device on an
// older PeerSky may still send it inside the answer: between <think> and
// </think> at its start, or with no opening tag at all, from a model whose
// prompt opened the block (DeepSeek R1 and its distills). This reads a whole
// answer the way the SDK's splitThinking does, as PeerSky Desktop's AI Chat
// does in its own page (markdown.js there).

/**
 * { thought, answer } for an answer's text. What stands before a </think>
 * that nothing opened is thinking once an answer follows it; until then, as
 * the answer streams, it is the answer. Such a tag starts its line or ends
 * it. A tag inside code is text, and so are tags the answer only names
 * ("between <think> and </think>"). An answer still thinking has no answer
 * yet.
 */
export function splitThink (text) {
  const value = String(text ?? '')
  if (!/<\/?think>/i.test(value)) return { thought: '', answer: value }
  const thoughts = []
  let answer = ''
  // Inside a block an opening tag began, and what it holds so far.
  let inside = false
  let block = ''
  // What stood before the last closing tag nothing opened.
  let before = null
  let found = false
  // Opening tags the answer only named, not yet closed.
  let named = 0
  // Inside a fenced code block: the mark that opened it.
  let fence = ''
  const say = (piece) => {
    if (!piece) return
    if (inside) { block += piece; return }
    if (before !== null && /\S/.test(piece)) { thoughts.push(before); before = null }
    answer += piece
  }
  for (let pos = 0; pos < value.length;) {
    const end = value.indexOf('\n', pos)
    const line = value.slice(pos, end < 0 ? value.length : end + 1)
    pos += line.length
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (mark && (!fence || (mark[1][0] === fence[0] && mark[1].length >= fence.length))) {
      fence = fence ? '' : mark[1]
      say(line)
      continue
    }
    if (fence) { say(line); continue }
    let from = 0
    // Inside a code span: how many backticks opened it. It ends with its line.
    let span = 0
    for (let i = 0; i < line.length; i++) {
      if (line[i] === '`') {
        let n = 1
        while (line[i + n] === '`') n++
        if (!span) span = n
        else if (span === n) span = 0
        i += n - 1
        continue
      }
      if (span || line[i] !== '<') continue
      const tag = /^<(\/?)think>/i.exec(line.slice(i, i + 8))
      if (!tag) continue
      say(line.slice(from, i))
      from = i + tag[0].length
      i = from - 1
      if (!tag[1]) {
        // Only at the answer's start: later it is a word of the answer.
        if (!inside && before === null && !/\S/.test(answer)) {
          inside = true
          found = true
          answer = ''
        } else {
          if (!inside) named++
          say(tag[0])
        }
      } else if (inside) {
        inside = false
        thoughts.push(block)
        block = ''
      } else if (named > 0 || (line.slice(0, i + 1 - tag[0].length).trim() && line.slice(from).trim())) {
        // The other half of a tag the answer named, or one in mid-line.
        if (named > 0) named--
        say(tag[0])
      } else {
        found = true
        if (/\S/.test(answer)) {
          if (before !== null) thoughts.push(before)
          before = answer
        }
        answer = ''
      }
    }
    say(line.slice(from))
  }
  if (!found) return { thought: '', answer: value }
  if (inside) thoughts.push(block)
  // Nothing came after the closing tag: what stood before it is the answer.
  if (before !== null) {
    if (/\S/.test(answer)) thoughts.push(before)
    else answer = before
  }
  return { thought: thoughts.map(part => part.trim()).filter(Boolean).join('\n'), answer: answer.replace(/^\s+/, '') }
}
