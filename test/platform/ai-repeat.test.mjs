import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { AI_REPEAT_CHECK_CHARS, createAIAnswerMessage, stopAIRepeat } from '../../app/ai/ai-chat.mjs'
import { repeatCut } from '../../app/ai/repeat.mjs'

// AI Chat stops an answer that writes the same thing over and over
// (app/ai/repeat.mjs), as PeerSky Desktop's AI Chat does. Qwen3.5 0.8B,
// asked to explain in Marathi, wrote the same line until it was stopped by
// hand. The loops here are what it wrote, shortened.

// Where AI Chat stops it: looked at every AI_REPEAT_CHECK_CHARS characters
// as it comes, never only once it is whole.
function stopsAt (text) {
  for (let n = AI_REPEAT_CHECK_CHARS; n < text.length + AI_REPEAT_CHECK_CHARS; n += AI_REPEAT_CHECK_CHARS) {
    const cut = repeatCut(text.slice(0, Math.min(n, text.length)))
    if (cut) return { ...cut, kept: text.slice(0, cut.at).trimEnd() }
  }
  return null
}

const numbered = (count, line) => Array.from({ length: count }, (_, i) => line(i + 1)).join('\n') + '\n'
const devanagari = (n) => String(n).replace(/\d/g, (d) => '०१२३४५६७८९'[d])

describe('an answer that keeps repeating itself', () => {
  test('is cut after the first copy: an emoji, a line, a sentence, a paragraph', () => {
    const cases = [
      ['Sure! Here you go: ' + '😂'.repeat(60), 'Sure! Here you go: 😂'],
      ['Here is a list:\n' + 'I am a helpful assistant.\n'.repeat(8), 'Here is a list:\nI am a helpful assistant.'],
      ['Steps:\n' + numbered(8, (i) => `${i}. Click the button.`), 'Steps:\n1. Click the button.'],
      ['The answer is yes. ' + 'I hope this helps! '.repeat(10), 'The answer is yes. I hope this helps!'],
      ['Intro.\n\n' + 'This is a longer paragraph that the model keeps writing again and again without end. '.repeat(5), 'Intro.\n\nThis is a longer paragraph that the model keeps writing again and again without end.']
    ]
    for (const [text, kept] of cases) {
      const cut = repeatCut(text)
      assert.ok(cut, kept)
      assert.equal(text.slice(0, cut.at).trimEnd(), kept)
    }
  })

  test('in Marathi and Hindi, as Qwen3.5 0.8B wrote them', () => {
    // The same few words, no line breaks.
    const marathi = '**प्रासाद (Photosynthesis)** हे एक प्रकृतिगत प्रक्रिया आहे, ज्यामध्ये हिरव्या पौप्यांचे वातावरणामुळे तयार होणारा' + ' जेव्हा-जवळच्या'.repeat(40)
    let cut = stopsAt(marathi)
    assert.equal(cut.kind, 'run')
    assert.ok(cut.kept.endsWith('तयार होणारा जेव्हा-जवळच्या'))
    assert.ok(cut.at < 260)
    const hindi = 'प्रकाश संश्लेषण में पौधे' + ' (जैसे जलवायु) की जगह गैस'.repeat(30)
    cut = stopsAt(hindi)
    assert.equal(cut.kept, 'प्रकाश संश्लेषण में पौधे (जैसे जलवायु) की जगह गैस')
  })

  test('the same few lines, only their number going up, in any script and as headings', () => {
    // A bold number in Devanagari, a line under it, three points.
    const block = (n) => `**${devanagari(n)}. टॅक्सी (Taxi) आणि ऑनलाइन वेब:**\nमी एक व्हिडिओ किंवा फोटो काढले आहे.\n\n*   **ज्याने?** (Who are they?) - हे जेव्हा व्हिडिओत आहेत.\n*   **ज्याने?** (Where are they?) - हे व्हिडिओत आहेत.\n*   **ज्याने?** (What are they?) - हे व्हिडिओत आहेत.\n\n`
    const intro = 'इंटरनेट म्हणजे काय:\n\n'
    const marathi = intro + [3, 4, 5, 6, 7, 8, 9].map(block).join('')
    let cut = stopsAt(marathi)
    assert.equal(cut.kind, 'block')
    assert.equal(cut.kept, (intro + block(3)).trimEnd())
    // A heading with its number, and its points.
    const heading = (n) => `### ${n}. **تخزين البيانات في قواعد البيانات (Database)**\n*   **المنصات:** يتم استخدام قواعد بيانات مصممة خصيصاً للغة العربية.\n*   **التحقق:** يتم التحقق من صحة البيانات قبل إرسالها.\n\n`
    const arabic = 'كيف يعمل الإنترنت:\n\n' + [18, 19, 20, 21, 22, 23].map(heading).join('')
    cut = stopsAt(arabic)
    assert.equal(cut.kind, 'block')
    assert.equal(cut.kept, ('كيف يعمل الإنترنت:\n\n' + heading(18)).trimEnd())
    // The same line under a number that goes up.
    const russian = 'Как это работает:\n' + numbered(9, (i) => `${i}. Ваш телефон отправляет данные на **мобильный телефон**, который подключается к сети.`)
    assert.equal(stopsAt(russian).kept, 'Как это работает:\n1. Ваш телефон отправляет данные на **мобильный телефон**, который подключается к сети.')
  })

  test('never stops tables, lists, rules, code, refrains, counting or normal writing', () => {
    const fine = [
      '| Name | Age |\n| --- | --- |\n' + numbered(20, (i) => `| Person ${i} | ${20 + i} |`),
      '| Planet | Moons |\n| --- | --- |\n' + '| - | - |\n'.repeat(12),
      'Title\n' + '-'.repeat(200),
      numbered(30, (i) => `- item ${i}`),
      '```js\n' + '  foo();\n'.repeat(40) + '```\nDone.',
      'Code:\n```\n' + 'x = x + 1\n'.repeat(40),
      '```python\nfor row in range(5):\n    print("* * * * *")\n```\n\nIt prints:\n\n```\n' + '* * * * *\n'.repeat(5) + '```',
      'Paris is the capital of France. It is known for the Eiffel Tower, the Louvre, and its cafes. Many people visit every year.',
      'Funny: ' + 'ha'.repeat(20),
      'Wait' + '.'.repeat(100),
      '}\n'.repeat(30),
      '',
      // Counting and times tables.
      numbered(12, (i) => `7 x ${i} = ${7 * i}`),
      numbered(12, (i) => `${devanagari(7)} x ${devanagari(i)} = ${devanagari(7 * i)}`),
      numbered(20, (i) => `${i}. ${['एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस'][i - 1]}`),
      // A song whose chorus comes back after each verse, and twice at the end.
      ['Verse 1:\nThe waves roll in at dawn,\nThe gulls call out their song,', 'Verse 2:\nThe boats go out to sea,\nThe nets are hauled with glee,', 'Verse 3:\nThe sun goes down in gold,\nThe stories still are told,']
        .map((verse) => `${verse}\n\nChorus:\nOh the sea, the deep blue sea,\nYou call my name, you set me free,\nOh the sea, the deep blue sea,\nForever you will be with me.\n\n`).join('') + 'Oh the sea, the deep blue sea,\nYou call my name, you set me free,\n',
      // A refrain at the end of every stanza.
      numbered(4, (i) => `Stanza ${i} speaks of something new, a different thing each time.\nAnd still the river runs to the sea.\n`),
      // Steps, and rounds of the same exercises under their own names.
      numbered(8, (i) => `${i}. ${['Boil a cup of water.', 'Add the ginger and cardamom.', 'Add a spoon of tea leaves.', 'Let it boil for two minutes.', 'Pour in half a cup of milk.', 'Add sugar to taste.', 'Bring it to a boil again.', 'Strain it into a cup.'][i - 1]}`),
      numbered(4, (i) => `**Round ${i}**\n- 15 jumping jacks to warm the whole body up\n- 10 push-ups with your back kept straight\n- 20 squats, slow on the way down\n- 30 seconds of plank, then rest for a minute\n`)
    ]
    for (const text of fine) assert.equal(stopsAt(text), null, text.slice(0, 40))
  })

  test('stops a code block that writes one short stretch hundreds of times', () => {
    const start = 'Here:\n```js\nfunction calculateE() {\n  const mass = 0.'
    for (const run of ['0'.repeat(700), '00 '.repeat(300), 'ab'.repeat(400)]) {
      const text = start + run
      const cut = repeatCut(text)
      assert.ok(cut, run.slice(0, 6))
      assert.ok(text.slice(0, cut.at).length < start.length + 9)
    }
    for (const text of [start + '0'.repeat(500), '```\n' + '='.repeat(120) + '\n' + 'row = [0, 0, 0, 0]\n'.repeat(60), '```\n' + ' '.repeat(2000)]) {
      assert.equal(repeatCut(text), null, text.slice(0, 30))
    }
  })

  // A long number in a sentence is written out, not looped, wherever the
  // answer is checked.
  test('never stops a long number written out, only digits that run on', () => {
    for (const text of ['A googol is 1' + '0'.repeat(100) + '.', '2^64 in binary is 1' + '0'.repeat(64) + '.', '1/3 to 70 places is 0.' + '3'.repeat(70) + '...']) {
      for (let n = 1; n <= text.length; n++) assert.equal(repeatCut(text.slice(0, n)), null, text.slice(0, n))
    }
    assert.equal(stopsAt('The mass is 0.' + '0'.repeat(700)).kept, 'The mass is 0.0')
  })

  test('looks only at the end, quickly, however long the answer', () => {
    const started = Date.now()
    for (let i = 0; i < 50; i++) repeatCut('word '.repeat(4000) + i)
    for (let i = 0; i < 50; i++) repeatCut(numbered(400, (n) => `${n}. A line that says something new each time, number ${n * 7}.`))
    assert.ok(Date.now() - started < 1500)
  })
})

describe('AI Chat stopping it', () => {
  const answer = (fields) => ({ ...createAIAnswerMessage(), status: 'streaming', ...fields })

  test('keeps the first copy, ends the answer and says why', () => {
    const stopped = stopAIRepeat(answer({ content: 'Here is a list:\n' + 'I am a helpful assistant.\n'.repeat(8), waiting: { reason: 'silent' } }))
    assert.equal(stopped.content, 'Here is a list:\nI am a helpful assistant.')
    assert.equal(stopped.status, 'done')
    assert.equal(stopped.finish, 'repeat')
    assert.equal(stopped.waiting, null)
    assert.equal(stopAIRepeat(answer({ content: 'Paris is the capital of France.' })), null)
  })

  test('cuts thinking that loops before any words, never once they began', () => {
    const thought = 'Let me think. ' + 'The user wants Marathi. '.repeat(12)
    const stopped = stopAIRepeat(answer({ reasoning: thought }))
    assert.equal(stopped.reasoning, 'Let me think. The user wants Marathi.')
    assert.equal(stopped.content, '')
    assert.equal(stopped.finish, 'repeat')
    assert.equal(stopAIRepeat(answer({ reasoning: thought, content: 'प्रकाशसंश्लेषण म्हणजे वनस्पती अन्न तयार करतात.' })), null)
  })

  test('puts thinking a device sent inside the answer with the thinking', () => {
    const stopped = stopAIRepeat(answer({ content: '<think>Short.</think>\n\nThe answer: ' + 'again and '.repeat(30) }))
    assert.equal(stopped.content.includes('<think>'), false)
    assert.equal(stopped.reasoning, 'Short.')
    assert.equal(stopped.content, 'The answer: again and')
  })
})
