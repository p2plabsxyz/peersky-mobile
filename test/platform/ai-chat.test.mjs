import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, test } from 'node:test'
import { textTokens } from '../../app/ai/attachments.mjs'

import {
  AI_AUTOMATIC,
  AI_MAX_PROMPT_CHARS,
  AI_MAX_REQUEST_BYTES,
  AI_MAX_REQUEST_CHARS,
  AI_MAX_REQUEST_MESSAGES,
  AI_MAX_REQUEST_TOKENS,
  AI_READ_WAIT_MS,
  applyAIChatRead,
  buildAIChatMessages,
  createAIAnswerMessage,
  createAIChatStore,
  createAIUserMessage,
  describeAISearchNote,
  describeAISearchStep,
  describeAIStatus,
  describeAIStep,
  describeAIVoiceStatus,
  aiStatusFileName,
  aiStatusWords,
  failAIAnswer,
  isAIAnswerOpen,
  jsonByteLength,
  pickAIModel,
  setAIAnswerModel,
  shapeAISearch,
  splitAICitations,
  stopAIAnswer,
  AI_ANSWER_NOW,
  AI_ASK_FIRST,
  AI_SUGGESTIONS,
  aiIconHosts,
  aiNeedsDetails,
  aiSystemText,
  aiMapApps,
  aiMapLink,
  aiSourceHue,
  aiStartTitle,
  aiThinkingLabel,
  aiTrustLine,
  describeAIGenerate,
  openAIMap,
  pickAISuggestions,
  shapeAIMap,
  AI_ACTIONS,
  AI_MAPS_NOTE,
  AI_PRIVACY,
  AI_PRIVACY_PUBLIC,
  AI_SERVICES_NOTE,
  AI_VOICE,
  AI_VOICE_ACTIONS,
  aiAnswerNote,
  aiAsksAction,
  aiAsksPrivacy,
  aiChatStaysOwn,
  aiPrivacyAnswer,
  aiRetryWithoutMemory,
  aiPrivateMapLink,
  aiVoiceActionAnswer,
  AI_PRINCIPLES,
  AI_READ_FOR_MEANING,
  aiExchanges,
  aiQuestionOf,
  AI_ANSWER_RULES
} from '../../app/ai/ai-chat.mjs'
import { splitThink } from '../../app/ai/thinking.mjs'
import { citationParts, parseBlocks, parseInline, streamingMarkdown, tableColumnWidths } from '../../app/ai/markdown.mjs'
import { describeAIError, describeAIRecovery } from '../../app/settings/ai-state.mjs'
import { aiMemoryAbout } from '../../app/ai/ai-memory.mjs'
import { restoreAIMessages, savedAIMessage } from '../../app/ai/ai-chats.mjs'

const user = (content) => createAIUserMessage(content)
const answer = (content, status = 'done') => ({ ...createAIAnswerMessage(), content, status })

describe('what a chat sends', () => {
  test('the conversation as questions and answers, with the empty answer left out', () => {
    const messages = [user('Hi'), answer('Hello! How can I help?'), user('What is P2P?'), answer('', 'waiting')]
    assert.deepEqual(buildAIChatMessages(messages), [
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello! How can I help?' },
      { role: 'user', content: 'What is P2P?' }
    ])
  })

  test('a question whose answer never came is asked with the one sent after it', () => {
    // A model's template wants a question and an answer in turn, and both are still to answer.
    const messages = [user('First try'), { ...answer('', 'error'), error: 'ERR_TIMEOUT' }, user('Second try'), answer('', 'waiting')]
    assert.deepEqual(buildAIChatMessages(messages), [{ role: 'user', content: 'First try\n\nSecond try' }])
    const earlier = [user('hi'), answer('Hello!'), user('whats the capital of australia'), answer('', 'stopped'), user('and how far is it from sydney')]
    assert.deepEqual(buildAIChatMessages(earlier), [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'Hello!' }, { role: 'user', content: 'whats the capital of australia\n\nand how far is it from sydney' }])
    // What the answer is for, as the screen asks it: the same messages.
    assert.equal(aiQuestionOf(earlier), 'whats the capital of australia\n\nand how far is it from sydney')
    assert.equal(aiQuestionOf([...earlier.slice(0, 2), user('next')]), 'next')
    assert.equal(aiQuestionOf([]), '')
    // An answer stopped part way is still what was said.
    const stopped = [user('Tell me a story'), answer('Once upon', 'stopped'), user('Go on')]
    assert.deepEqual(buildAIChatMessages(stopped).map((message) => message.role), ['user', 'assistant', 'user'])
  })

  test('memory keeps each answer with all it answered, and forgets the same', () => {
    const messages = [user('whats the capital of australia'), answer('', 'stopped'), user('and how far from sydney'), { ...answer('Canberra, about 280 km away.'), model: 'Qwen3.5 4B' }, user('thanks'), answer('Glad to help!'), user('more'), answer('', 'error')]
    assert.deepEqual(aiExchanges(messages), [
      { at: 3, prompt: 'whats the capital of australia\n\nand how far from sydney', answer: 'Canberra, about 280 km away.', model: 'Qwen3.5 4B' },
      { at: 5, prompt: 'thanks', answer: 'Glad to help!', model: '' }
    ])
    // A picture made is kept as its words, with the model that made it.
    assert.deepEqual(aiExchanges([user('draw a cat'), { ...answer(''), picture: { prompt: 'a cat', model: 'SD Turbo' } }]), [{ at: 1, prompt: 'draw a cat', answer: 'Picture: a cat', model: 'SD Turbo' }])
    assert.deepEqual(aiExchanges(null), [])
  })

  test('a long chat sends its newest messages, and always starts with a question', () => {
    const messages = []
    for (let i = 0; i < 60; i++) messages.push(user(`q${i}`), answer(`a${i}`))
    messages.push(user('last'))
    const sent = buildAIChatMessages(messages)
    assert.ok(sent.length <= AI_MAX_REQUEST_MESSAGES)
    assert.equal(sent[0].role, 'user')
    assert.deepEqual(sent[sent.length - 1], { role: 'user', content: 'last' })

    const big = 'x'.repeat(50000)
    const long = [user(big), answer(big), user(big), answer('short'), user('now')]
    const fitted = buildAIChatMessages(long, { maxChars: 60000, maxTokens: Infinity })
    assert.deepEqual(fitted.map((message) => message.content.length), [50000, 5, 3])
    // The question itself always goes, however long.
    assert.deepEqual(buildAIChatMessages([user(big)], { maxChars: 10 }), [{ role: 'user', content: big }])
  })

  test('a long chat keeps to about what a small model reads', () => {
    assert.equal(AI_MAX_REQUEST_CHARS, 16000)
    const page = 'x'.repeat(6000)
    const messages = [user(page), answer(page), user(page), answer(page), user('and now?')]
    assert.deepEqual(buildAIChatMessages(messages).map((message) => message.content.length), [6000, 6000, 8])
  })

  // A chat of long answers in Marathi: 16,000 of its characters are about
  // 7,600 tokens for Qwen3.5, more than the model reads beside the system
  // message and the answer. Counted from bytes, the newest answers that fit go.
  test('a chat in Marathi keeps to what the model reads, in tokens', () => {
    assert.equal(AI_MAX_REQUEST_TOKENS, 4600)
    const marathi = 'आपण काहीही करू शकता, फक्त योग्य वेळी आणि योग्य पद्धतीने. '.repeat(100)
    const messages = [user('suvichar'), answer(marathi), user('more'), answer(marathi), user('can you create simple daily positive marathi suvichar site here?')]
    const sent = buildAIChatMessages(messages)
    assert.ok(sent.reduce((sum, message) => sum + textTokens(message.content), 0) <= AI_MAX_REQUEST_TOKENS)
    assert.equal(sent[0].role, 'user')
    assert.equal(sent[sent.length - 1].content, messages[4].content)
    assert.ok(sent.length < messages.length)
    // The same chat in English characters still goes as it did.
    const english = 'x'.repeat(marathi.length)
    assert.equal(buildAIChatMessages([user('a'), answer(english), user('b')]).length, 3)
  })

  test('the history is held to the frame the backend sends it in, in bytes', () => {
    // Most Chinese or Japanese characters take 3 bytes in UTF-8.
    const page = '漢'.repeat(30000)
    const messages = [user(page), answer(page), user(page), answer(page), user('次は？')]
    const sent = buildAIChatMessages(messages, { maxChars: 1000000, maxTokens: Infinity })
    assert.deepEqual(sent.map((message) => message.content.length), [30000, 30000, 3])
    const bytes = Buffer.byteLength(JSON.stringify(sent))
    assert.ok(bytes <= AI_MAX_REQUEST_BYTES, String(bytes))
    // The backend's own limit, less its 2 KiB for the rest of the request.
    assert.ok(bytes <= 256 * 1024 - 2 * 1024)
  })

  test('the backend takes what is built, even the longest question there can be', async (t) => {
    const backend = await import('../../backend/ai/chat.mjs').catch(() => null)
    if (typeof backend?.cleanMessages !== 'function') {
      t.skip('backend/ai/chat.mjs has no cleanMessages')
      return
    }
    const history = []
    for (let i = 0; i < 30; i++) history.push(user('漢'.repeat(3000) + '\n"'.repeat(500)), answer('字'.repeat(3000)))
    // Control characters are the worst case: each is written as \uXXXX.
    const question = user('\u0001'.repeat(AI_MAX_PROMPT_CHARS))
    for (const messages of [[...history, user('ok')], [...history, question]]) {
      const sent = buildAIChatMessages(messages, { maxChars: 1000000, maxTokens: Infinity })
      assert.doesNotThrow(() => backend.cleanMessages(sent))
      assert.equal(sent[sent.length - 1].content, messages[messages.length - 1].content)
    }
  })

  test('counts bytes the way JSON.stringify writes them', () => {
    for (const text of ['plain', 'line\nbreak', 'a "quote"', 'back\\slash', 'tab\t', 'é', '漢字', '😀 emoji', 'ctrl\u0001', '']) {
      assert.equal(jsonByteLength(text), Buffer.byteLength(JSON.stringify(text)) - 2, JSON.stringify(text))
    }
    // A lone surrogate is written as \uXXXX.
    assert.equal(jsonByteLength('\ud800'), 6)
  })

  test('only questions and answers with text go', () => {
    assert.deepEqual(buildAIChatMessages([null, { role: 'system', content: 'x' }, { role: 'user', content: 7 }, user('  '), user('ok')]), [{ role: 'user', content: 'ok' }])
    assert.deepEqual(buildAIChatMessages(undefined), [])
  })
})

describe('thinking a device sent inside its answer', () => {
  // DeepSeek R1 and its distills think in a block their prompt opened: the
  // thinking has no opening tag, only "</think>" where it ends. The mesh
  // sends thinking apart; a device on an older PeerSky may not.
  const thought = 'Alright, the user just sent "hola," which is Spanish for "hello."\nThat should do it.'
  const answer = 'Hello! How can I assist you?'

  test('is told from the answer, with or without its opening tag', () => {
    assert.deepEqual(splitThink(`<think>${thought}</think>\n\n${answer}`), { thought, answer })
    assert.deepEqual(splitThink(`${thought}\n</think>\n\n${answer}`), { thought, answer })
    assert.deepEqual(splitThink(`\n</think>\n\n${thought}\n</think>\n\n${answer}`), { thought, answer })
    assert.deepEqual(splitThink(`</think>\n\n${answer}`), { thought: '', answer })
    assert.deepEqual(splitThink('<think>still going'), { thought: 'still going', answer: '' })
    assert.deepEqual(splitThink(answer), { thought: '', answer })
    // Until an answer follows the closing tag, what was written stays.
    assert.deepEqual(splitThink(`${thought}\n</think>`), { thought: '', answer: `${thought}\n` })
    // A tag in code, or one the answer only names, is part of the answer.
    for (const text of ['Close the block with `</think>` and go on.', '```\n<think>\nplan\n</think>\n```\ndone', 'DeepSeek R1 thinks between <think> and </think> tags.', 'Its thinking ends with </think> and the answer follows.']) {
      assert.deepEqual(splitThink(text), { thought: '', answer: text })
    }
  })

  test('is kept out of the answer once it is over, and goes with the thinking', () => {
    let message = createAIAnswerMessage()
    let result = applyAIChatRead(message, { ok: true, text: `${thought}\n`, reasoning: '', next: 10, done: false }, 0)
    message = result.message
    result = applyAIChatRead(message, { ok: true, text: `</think>\n\n${answer}`, reasoning: '', next: 20, done: true, error: null }, 10)
    assert.equal(result.message.status, 'done')
    assert.equal(result.message.content, answer)
    assert.equal(result.message.reasoning, thought)
    // With thinking the mesh sent apart, both are kept.
    message = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: '', reasoning: 'First.', next: 6, done: false }, 0).message
    result = applyAIChatRead(message, { ok: true, text: `<think>Then this.</think>${answer}`, reasoning: '', next: 40, done: true, error: null }, 6)
    assert.equal(result.message.content, answer)
    assert.equal(result.message.reasoning, 'First.\nThen this.')
    // An answer with no thinking is as it came.
    result = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: ' Use `</think>` to close.\n', reasoning: '', next: 9, done: true, error: null }, 0)
    assert.equal(result.message.content, ' Use `</think>` to close.\n')
    assert.equal(result.message.reasoning, '')
  })
})

describe('reading an answer', () => {
  test('pieces add up, in order, and the offset moves on', () => {
    let message = createAIAnswerMessage()
    assert.equal(message.status, 'waiting')
    assert.equal(isAIAnswerOpen(message), true)

    const route = { mode: 'delegate', executor: 'a'.repeat(64), executorName: 'Studio Mac', stages: [] }
    let result = applyAIChatRead(message, { ok: true, text: '', reasoning: '', next: 0, done: false, route }, 0)
    assert.deepEqual(result.message.route, route)
    assert.equal(result.message.status, 'waiting')
    assert.equal(result.next, 0)
    message = result.message

    result = applyAIChatRead(message, { ok: true, text: '', reasoning: 'Thinking about it', next: 17, done: false, route }, 0)
    assert.equal(result.message.status, 'streaming')
    assert.equal(result.message.reasoning, 'Thinking about it')
    assert.equal(result.next, 17)
    assert.equal(result.progressed, true)
    message = result.message

    result = applyAIChatRead(message, { ok: true, text: 'Peer to peer', reasoning: '', next: 29, done: false, route: null }, 17)
    // A read with no route keeps the one already known.
    assert.deepEqual(result.message.route, route)
    message = result.message

    const final = { ...route, served: { mode: 'pipeline', stages: 2 } }
    result = applyAIChatRead(message, { ok: true, text: ' means...', reasoning: '', next: 38, done: true, route: final, error: null }, 29)
    assert.equal(result.done, true)
    assert.equal(result.message.status, 'done')
    assert.equal(result.message.finish, '')
    assert.equal(result.message.content, 'Peer to peer means...')
    assert.equal(result.message.reasoning, 'Thinking about it')
    assert.deepEqual(result.message.route, final)
    assert.equal(isAIAnswerOpen(result.message), false)
  })

  test('a split another device ran says, once it ends, the layers each device ran', () => {
    const route = { mode: 'delegate', executor: 'a'.repeat(64), executorName: 'MacBook Air', stages: [] }
    let message = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: 'Big', next: 3, done: false, route }, 0).message
    assert.deepEqual(message.split, [])
    const served = { mode: 'pipeline', stages: 2, devices: [{ name: 'MacBook Air', bytes: 30e9, layers: 60, modelBytes: 28e9 }, { name: 'Mac mini', bytes: 7e9, layers: 20, modelBytes: 6e9 }] }
    message = applyAIChatRead(message, { ok: true, text: ' answer.', next: 11, done: true, route: { ...route, served }, error: null }, 3).message
    assert.deepEqual(message.split, [{ name: 'MacBook Air', layers: 60, modelBytes: 28e9 }, { name: 'Mac mini', layers: 20, modelBytes: 6e9 }])
    // A later read without it keeps it.
    assert.deepEqual(applyAIChatRead(message, { ok: true, text: '', next: 11, done: true, route: null }, 11).message.split, message.split)
  })

  test('an answer cut at the model\'s limit says so', () => {
    const message = { ...createAIAnswerMessage(), content: 'Once upon a', status: 'streaming' }
    const result = applyAIChatRead(message, { ok: true, text: ' time', next: 16, done: true, finish: 'length', error: null }, 11)
    assert.equal(result.message.status, 'done')
    assert.equal(result.message.finish, 'length')
    assert.equal(applyAIChatRead(message, { ok: true, text: '', next: 11, done: true, finish: 'stop' }, 11).message.finish, 'stop')
    assert.equal(applyAIChatRead(message, { ok: true, text: '', next: 11, done: true, finish: 'Not A Reason!' }, 11).message.finish, '')
    // A failure is not a finish.
    assert.equal(applyAIChatRead(message, { ok: true, done: true, finish: 'length', error: { code: 'ERR_TIMEOUT' } }, 11).message.finish, '')
  })

  test('a long poll that ran out says there was nothing new', () => {
    const message = { ...createAIAnswerMessage(), content: 'abc', status: 'streaming' }
    const result = applyAIChatRead(message, { ok: true, text: '', reasoning: '', next: 3, done: false }, 3)
    assert.equal(result.progressed, false)
    assert.equal(result.done, false)
    assert.equal(result.next, 3)
    assert.equal(result.message.content, 'abc')
    // An offset that goes backwards is not believed.
    assert.equal(applyAIChatRead(message, { ok: true, text: '', next: 1 }, 3).next, 3)
    assert.equal(applyAIChatRead(message, { ok: true, text: '', next: 'x' }, 3).next, 3)
  })

  test('a failed answer keeps what came and says why', () => {
    const message = { ...createAIAnswerMessage(), content: 'Half an', status: 'streaming' }
    const failed = applyAIChatRead(message, { ok: true, text: '', reasoning: '', next: 7, done: true, error: { code: 'ERR_PEER_GONE', message: 'The other device went away' } }, 7)
    assert.equal(failed.done, true)
    assert.equal(failed.message.status, 'error')
    assert.equal(failed.message.error, 'ERR_PEER_GONE')
    assert.equal(failed.message.content, 'Half an')

    // Stopped, here or because nobody read it, is not a failure.
    const stopped = applyAIChatRead(message, { ok: true, text: '', next: 7, done: true, error: { code: 'ERR_ABORTED', message: 'Stopped' } }, 7)
    assert.equal(stopped.message.status, 'stopped')
    assert.equal(stopped.message.error, '')

    // An error with done left out still ends it.
    assert.equal(applyAIChatRead(message, { ok: true, error: { code: 'ERR_TIMEOUT' } }, 7).done, true)

    // The router's failure envelope: the reply is gone, or AI went off.
    const gone = applyAIChatRead(message, { ok: false, code: 'ERR_NOT_FOUND', error: 'That reply is gone' }, 7)
    assert.equal(gone.done, true)
    assert.equal(gone.message.status, 'error')
    assert.equal(gone.message.error, 'ERR_NOT_FOUND')
    const noRoute = applyAIChatRead(message, { ok: false, code: 'ERR_NO_ROUTE', reason: 'not-enough-memory' }, 7)
    assert.equal(noRoute.message.reason, 'not-enough-memory')
    // The mesh's finer cause, when the backend sends one, is kept instead.
    const tooFar = applyAIChatRead(message, { ok: false, code: 'ERR_NO_ROUTE', reason: 'not-enough-memory', cause: 'stage-latency', bound: 25 }, 7)
    assert.equal(tooFar.message.reason, 'stage-latency')
    assert.equal(applyAIChatRead(message, { ok: false }, 7).message.error, 'FAILED')
    assert.equal(applyAIChatRead(message, { ok: false, code: 'not a code!' }, 7).message.error, 'FAILED')
  })

  // Leaving PeerSky stops the phone's run at once and the mesh's 10 s
  // later, and the backend may let go of the answer before the person is
  // back: "The answer was cut off" showed in red for their own act.
  test('an answer cut off because the person left PeerSky is stopped, as Stop leaves it', () => {
    const message = { ...createAIAnswerMessage(), content: 'Half an', status: 'streaming' }
    const left = { left: true }
    const closed = applyAIChatRead(message, { ok: true, text: '', next: 7, done: true, error: { code: 'ERR_CLOSED', message: 'PeerSky went to the background' } }, 7, left)
    assert.deepEqual([closed.done, closed.message.status, closed.message.error, closed.message.content], [true, 'stopped', '', 'Half an'])
    const gone = applyAIChatRead(message, { ok: false, code: 'ERR_NOT_FOUND', error: 'That reply is gone' }, 7, left)
    assert.deepEqual([gone.message.status, gone.message.error], ['stopped', ''])
    // Not left: the same end is still an error. Left, a device gone or a
    // crash still says why.
    assert.equal(applyAIChatRead(message, { ok: true, done: true, error: { code: 'ERR_CLOSED' } }, 7).message.status, 'error')
    for (const code of ['ERR_PEER_GONE', 'ERR_ENGINE_CRASHED']) {
      const broke = applyAIChatRead(message, { ok: true, done: true, error: { code } }, 7, left)
      assert.deepEqual([broke.message.status, broke.message.error], ['error', code])
    }
    // An answer that finished while the person was away is done.
    assert.equal(applyAIChatRead(message, { ok: true, text: '.', next: 8, done: true }, 7, left).message.status, 'done')
  })

  test('an answer the backend stopped for its size says it got too long', async (t) => {
    // At the start, ERR_TOO_LARGE is a chat too long to send; in a reply it
    // is the answer that grew past what the backend keeps.
    const message = { ...createAIAnswerMessage(), content: 'Very long', status: 'streaming' }
    const stopped = applyAIChatRead(message, { ok: true, text: '', next: 9, done: true, error: { code: 'ERR_TOO_LARGE', message: 'The reply is too long' } }, 9)
    assert.equal(stopped.message.status, 'error')
    assert.equal(stopped.message.error, 'ERR_TOO_LONG')
    assert.equal(stopped.message.content, 'Very long')
    assert.equal(describeAIError(stopped.message.error), 'The answer got too long, so it was stopped.')
    assert.equal(applyAIChatRead(message, { ok: true, done: true, error: { code: 'ERR_TOO_LONG' } }, 9).message.error, 'ERR_TOO_LONG')
    const waiting = createAIAnswerMessage()
    assert.match(describeAIError(failAIAnswer([waiting], waiting.id, 'ERR_TOO_LARGE')[0].error), /too long for the model/)

    // The backend's own reply buffer, past its bound.
    const backend = await import('../../backend/ai/chat.mjs').catch(() => null)
    if (typeof backend?.ChatStream !== 'function' || !Number.isSafeInteger(backend.MAX_REPLY_CHARS)) {
      t.skip('backend/ai/chat.mjs has no ChatStream')
      return
    }
    const stream = new backend.ChatStream('1'.repeat(32))
    stream.append('text', 'x'.repeat(backend.MAX_REPLY_CHARS - 10))
    const first = applyAIChatRead(createAIAnswerMessage(), { ok: true, ...stream.read(0) }, 0)
    assert.equal(first.message.status, 'streaming')
    stream.append('text', 'y'.repeat(20))
    const last = applyAIChatRead(first.message, { ok: true, ...stream.read(first.next) }, first.next)
    assert.equal(last.done, true)
    assert.equal(last.message.status, 'error')
    assert.equal(describeAIError(last.message.error), 'The answer got too long, so it was stopped.')
  })

  test('an answer stops growing at a bound', () => {
    const message = { ...createAIAnswerMessage(), content: 'x'.repeat(199990), status: 'streaming' }
    const result = applyAIChatRead(message, { ok: true, text: 'y'.repeat(100), next: 200090 }, 199990)
    assert.equal(result.message.content.length, 200000)
  })

  test('the screen waits at most as long as the backend allows', () => {
    assert.equal(AI_READ_WAIT_MS, 10000)
  })

  test('the same reads as the backend\'s reply buffer, read again or not', async (t) => {
    const backend = await import('../../backend/ai/chat.mjs').catch(() => null)
    if (typeof backend?.ChatStream !== 'function') {
      t.skip('backend/ai/chat.mjs has no ChatStream')
      return
    }
    const stream = new backend.ChatStream('0'.repeat(32))
    stream.setRoute({ mode: 'delegate', executor: 'a'.repeat(64), executorName: 'Studio Mac', stages: [] })
    const pieces = [['reasoning', 'Hmm, '], ['reasoning', 'let me think.'], ['text', 'Here '], ['text', 'it is.'], ['reasoning', ' Checked.'], ['text', ' Done.']]

    let message = createAIAnswerMessage()
    let from = 0
    for (const [kind, text] of pieces) {
      stream.append(kind, text)
      const reply = { ok: true, ...stream.read(from) }
      // A read sent again after a lost reply adds nothing twice.
      const again = { ok: true, ...stream.read(from) }
      assert.deepEqual(again, reply)
      const result = applyAIChatRead(message, reply, from)
      message = result.message
      from = result.next
    }
    stream.end({ finish_reason: 'stop', route: { mode: 'delegate', executor: 'a'.repeat(64), executorName: 'Studio Mac', stages: [], served: { mode: 'pipeline', stages: 2 } } })
    const result = applyAIChatRead(message, { ok: true, ...stream.read(from) }, from)

    assert.equal(result.done, true)
    assert.equal(result.message.status, 'done')
    assert.equal(result.message.finish, 'stop')
    assert.equal(result.message.reasoning, 'Hmm, let me think. Checked.')
    assert.equal(result.message.content, 'Here it is. Done.')
    assert.equal(result.message.route.served.stages, 2)
    // Read from the start, it is the whole reply at once.
    const whole = applyAIChatRead(createAIAnswerMessage(), { ok: true, ...stream.read(0) }, 0).message
    assert.equal(whole.content, result.message.content)
    assert.equal(whole.reasoning, result.message.reasoning)
  })
})

describe('answers that end early', () => {
  test('a stop closes only an answer still coming', () => {
    const open = { ...createAIAnswerMessage(), content: 'Partly', status: 'streaming' }
    const done = answer('Whole')
    const question = user('Q')
    const stopped = stopAIAnswer([question, done, open], open.id)
    assert.equal(stopped[2].status, 'stopped')
    assert.equal(stopped[2].content, 'Partly')
    assert.equal(stopAIAnswer([done], done.id)[0].status, 'done')
    assert.equal(stopAIAnswer([question], question.id)[0].status, 'done')
  })

  // The device writing an answer went quiet in the middle of it: the words
  // already shown stay, a line under them says it is still trying, and it
  // goes when the words come again.
  test('a device that goes quiet mid-answer keeps its words and says it is still trying', () => {
    const answer = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: 'Bread is old.', reasoning: '', next: 13, done: false }, 0).message
    assert.equal(answer.status, 'streaming')
    const quiet = applyAIChatRead(answer, { ok: true, text: '', reasoning: '', next: 13, done: false, waiting: { reason: 'silent', ahead: 0, devices: [{ name: 'Laptop' }] } }, 13).message
    assert.deepEqual([quiet.status, quiet.content, quiet.waiting], ['streaming', 'Bread is old.', { reason: 'silent', devices: [{ name: 'Laptop' }] }])
    // Any other wait is for before the first words only, as it was.
    const other = applyAIChatRead(answer, { ok: true, text: '', reasoning: '', next: 13, done: false, waiting: { reason: 'busy', ahead: 1 } }, 13).message
    assert.equal(other.waiting, null)
    const back = applyAIChatRead(quiet, { ok: true, text: ' Very old.', reasoning: '', next: 23, done: false }, 13).message
    assert.deepEqual([back.content, back.waiting], ['Bread is old. Very old.', null])
  })

  test('while it waits it says which device and why, and a wait for memory that ended names where', () => {
    const waiting = createAIAnswerMessage()
    const waits = applyAIChatRead(waiting, { ok: true, text: '', reasoning: '', next: 0, done: false, waiting: { reason: 'busy', why: 'memory', devices: [{ name: 'Studio', why: 'memory' }] } }, 0).message
    assert.equal(waits.status, 'waiting')
    assert.deepEqual(waits.waiting, { reason: 'busy', why: 'memory', devices: [{ name: 'Studio', why: 'memory' }] })
    // The answer starts: no wait.
    const started = applyAIChatRead(waits, { ok: true, text: 'Hi', reasoning: '', next: 2, done: false }, 0).message
    assert.equal(started.waiting, null)
    // The mesh stopped waiting for memory: the error says where.
    const ended = applyAIChatRead(waits, { ok: true, text: '', reasoning: '', next: 0, done: true, error: { code: 'ERR_BUSY', message: 'x', why: 'memory', devices: ['Studio'] } }, 0).message
    assert.equal(ended.status, 'error')
    assert.equal(describeAIError(ended.error, ended.reason, ended), 'Studio is short of memory. Close some apps there, or pick a smaller model.')
  })

  test('one that never started says why', () => {
    const waiting = createAIAnswerMessage()
    const [failed] = failAIAnswer([waiting], waiting.id, 'ERR_NO_ROUTE', 'not-enough-memory')
    assert.equal(failed.status, 'error')
    assert.equal(failed.error, 'ERR_NO_ROUTE')
    assert.equal(failed.reason, 'not-enough-memory')
    const [unknown] = failAIAnswer([waiting], waiting.id, undefined, 'Not A Reason!')
    assert.equal(unknown.error, 'FAILED')
    assert.equal(unknown.reason, '')
    // A device that has a model but lends nothing now: which, and why, on
    // one line.
    const [idle] = failAIAnswer([waiting], waiting.id, 'ERR_NO_ROUTE', 'not-lending', { device: 'Studio\nMac', why: 'battery' })
    assert.equal(idle.device, 'Studio Mac')
    assert.equal(idle.why, 'battery')
    assert.equal(describeAIError(idle.error, idle.reason, idle), 'Studio Mac has a model but does not lend it on battery.')
    const [plain] = failAIAnswer([waiting], waiting.id, 'ERR_NO_ROUTE', 'no-model', { device: 7, why: 'On Fire' })
    assert.equal('device' in plain, false)
    assert.equal('why' in plain, false)
  })
})

describe('the model', () => {
  test('the one picked while the mesh has it, or else Automatic', () => {
    const models = [{ id: 'one' }, { id: 'two' }]
    assert.equal(pickAIModel(models, 'two'), 'two')
    // Automatic names no model, and the backend asks the mesh for 'auto'.
    assert.equal(AI_AUTOMATIC, '')
    assert.equal(pickAIModel(models, 'gone'), AI_AUTOMATIC)
    assert.equal(pickAIModel(models, ''), AI_AUTOMATIC)
    assert.equal(pickAIModel([], 'two'), AI_AUTOMATIC)
    assert.equal(pickAIModel(undefined, 'two'), AI_AUTOMATIC)
  })

  test('an answer names the model it was planned on, then the one Automatic says it picked', () => {
    const waiting = createAIAnswerMessage()
    assert.equal(waiting.model, '')
    assert.deepEqual(waiting.recovered, [])
    const other = answer('Before')
    const [started, untouched] = setAIAnswerModel([waiting, other], waiting.id, { id: 'a'.repeat(64), name: 'Qwen3.5-0.8B', alias: 'qwen3.5-0.8b:q4_0' })
    // Named as the phone names its own models, wherever it runs.
    assert.equal(started.model, 'Qwen3.5 0.8B')
    assert.equal(untouched, other)
    // An alias when it has no name; nothing for no model at all.
    assert.equal(setAIAnswerModel([waiting], waiting.id, { alias: 'gemma3:4b' })[0].model, 'gemma3:4b')
    const none = [waiting]
    assert.equal(setAIAnswerModel(none, waiting.id, null), none)
    assert.equal(setAIAnswerModel(none, waiting.id, { name: 7 }), none)

    // The route's choice is what ran.
    const choice = { model: { id: 'b'.repeat(64), name: 'Qwen3-8B', alias: 'qwen3-8b:q4_k_m' }, tier: 2, level: 3, reasons: ['code'] }
    const route = { mode: 'delegate', executor: 'c'.repeat(64), executorName: 'Studio Mac', stages: [], choice }
    let result = applyAIChatRead(started, { ok: true, text: 'Hi', next: 2, done: false, route }, 0)
    assert.equal(result.message.model, 'Qwen3 8B')
    // A read without a route keeps it; a route without a choice keeps the one planned on.
    result = applyAIChatRead(result.message, { ok: true, text: '!', next: 3, done: false }, 2)
    assert.equal(result.message.model, 'Qwen3 8B')
    assert.equal(applyAIChatRead(started, { ok: true, text: 'Hi', next: 2, route: { ...route, choice: undefined } }, 0).message.model, 'Qwen3.5 0.8B')
    // Names from the mesh are one line.
    const odd = { ...route, choice: { model: { name: 'Bad\u202e\nname' } } }
    assert.equal(applyAIChatRead(waiting, { ok: true, text: '', next: 0, route: odd }, 0).message.model, 'Bad name')
  })
})

describe('an answer another device carried on', () => {
  const moved = { from: 'a'.repeat(64), fromName: 'Studio Mac', to: 'b'.repeat(64), toName: 'Laptop', afterTokens: 3, code: 'ERR_PEER_GONE' }

  test('keeps its text whole and says where it went on', () => {
    const message = { ...createAIAnswerMessage(), content: 'One, two,', status: 'streaming' }
    const result = applyAIChatRead(message, { ok: true, text: ' three.', reasoning: '', next: 16, done: false, recovered: [moved] }, 9)
    assert.equal(result.message.content, 'One, two, three.')
    assert.deepEqual(result.message.recovered, [{ to: 'b'.repeat(64), toName: 'Laptop' }])
    assert.equal(describeAIRecovery(result.message.recovered), 'Continued on Laptop')
    // A device the phone knows goes by the name it knows.
    assert.equal(describeAIRecovery(result.message.recovered, [{ id: 'b'.repeat(64), name: 'Work laptop' }]), 'Continued on Work laptop')
    // Later reads without the list keep it; a failed read changes nothing.
    assert.deepEqual(applyAIChatRead(result.message, { ok: true, text: '', next: 16, done: true }, 16).message.recovered, result.message.recovered)
    assert.deepEqual(applyAIChatRead(result.message, { ok: false, code: 'ERR_NOT_FOUND', recovered: [] }, 16).message.recovered, result.message.recovered)
  })

  test('says only the last move, and nothing for none', () => {
    const twice = [moved, { ...moved, to: 'c'.repeat(64), toName: 'Device c0ffee' }]
    const message = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: 'x', next: 1, recovered: twice }, 0).message
    assert.equal(message.recovered.length, 2)
    // The mesh's name for an unnamed device, in the language picked.
    assert.equal(describeAIRecovery(message.recovered), 'Continued on Device c0ffee')
    assert.equal(describeAIRecovery([]), '')
    assert.equal(describeAIRecovery(undefined), '')
    // A move with neither name nor id says nothing it does not know.
    assert.equal(describeAIRecovery([{ to: '', toName: '' }]), '')
    assert.equal(describeAIRecovery([{ to: 'd'.repeat(64), toName: '' }]), 'Continued on Device dddddd')
  })

  test('takes from the backend only who carried it on, within bounds', () => {
    const many = new Array(10).fill(moved)
    const read = applyAIChatRead(createAIAnswerMessage(), { ok: true, next: 0, recovered: [...many, null, 'x'] }, 0).message.recovered
    assert.equal(read.length, 4)
    assert.deepEqual(Object.keys(read[0]).sort(), ['to', 'toName'])
    const odd = applyAIChatRead(createAIAnswerMessage(), { ok: true, next: 0, recovered: [{ to: '../x', toName: 'Laptop\u200b\u202eevil' }, 5] }, 0).message.recovered
    assert.deepEqual(odd, [{ to: '', toName: 'Laptop evil' }])
    // Not a list: the answer keeps what it had.
    assert.deepEqual(applyAIChatRead(createAIAnswerMessage(), { ok: true, next: 0, recovered: 'Laptop' }, 0).message.recovered, [])
  })
})

describe('conversations in memory', () => {
  test('each tab keeps its own, and the oldest go first', () => {
    const store = createAIChatStore({ maxConversations: 2 })
    assert.equal(store.read('tab-1'), null)
    const first = [user('one')]
    store.write('tab-1', { messages: first, modelId: 'm', chatId: 'c1' })
    store.write('tab-2', { messages: [user('two')], modelId: '' })
    assert.deepEqual(store.read('tab-1'), { messages: first, modelId: 'm', chatId: 'c1', incognito: false })
    // Written to last is kept longest.
    store.write('tab-1', { messages: first, modelId: 'm' })
    store.write('tab-3', { messages: [user('three')], modelId: '' })
    assert.equal(store.read('tab-2'), null)
    assert.equal(store.read('tab-1').messages.length, 1)
    assert.equal(store.read('tab-3').messages.length, 1)
    // An empty chat is not kept at all, unless it is an incognito one.
    store.write('tab-3', { messages: [], modelId: '' })
    assert.equal(store.read('tab-3'), null)
    store.write('tab-3', { messages: [], chatId: 'incognito-x', incognito: true })
    assert.equal(store.read('tab-3').incognito, true)
    // A tab that closed takes its chat with it, and only its own.
    store.forget('tab-3')
    assert.equal(store.read('tab-3'), null)
    assert.equal(store.read('tab-1').messages.length, 1)
    store.clear()
    assert.equal(store.read('tab-1'), null)
  })

  test('a conversation keeps its newest messages', () => {
    const store = createAIChatStore()
    const messages = []
    for (let i = 0; i < 250; i++) messages.push(user(`q${i}`))
    store.write('tab', { messages })
    const kept = store.read('tab').messages
    assert.equal(kept.length, 200)
    assert.equal(kept[0].content, 'q50')
    assert.equal(kept[199].content, 'q249')
  })

  test('messages get ids of their own', () => {
    const ids = new Set()
    for (let i = 0; i < 100; i++) ids.add(createAIUserMessage('x').id).add(createAIAnswerMessage().id)
    assert.equal(ids.size, 200)
  })
})

describe('an answer from the web', () => {
  const sources = [
    { n: 1, title: 'Fastest animals', url: 'https://animals.example.com/fastest' },
    { n: 2, title: '', url: 'http://www.example.org/falcon' }
  ]

  test('carries the search as the backend tells it, held to what the screen shows', () => {
    const search = shapeAISearch({
      step: 'done',
      version: 7,
      searched: true,
      reason: null,
      queries: ['fastest\u202e animal', '', 5, 'falcon'],
      sources: [...sources, { n: 3, title: 'x', url: 'javascript:alert(1)' }, { n: 1, title: 'again', url: 'https://example.net/' }, { n: 0, url: 'https://example.net/' }]
    })
    assert.deepEqual(search, {
      step: 'done',
      queries: ['fastest animal', 'falcon'],
      sources: [
        { n: 1, url: 'https://animals.example.com/fastest', host: 'animals.example.com', title: 'Fastest animals' },
        { n: 2, url: 'http://www.example.org/falcon', host: 'example.org', title: 'example.org' }
      ],
      searched: true,
      reason: '',
      version: 7
    })
    assert.equal(shapeAISearch({ step: 'thinking' }), null)
    assert.equal(shapeAISearch(null), null)
    assert.equal(shapeAISearch({ step: 'done', reason: 'blocked' }).reason, 'blocked')
  })

  test('says each step in plain words while it searches: the words, then the site it reads', () => {
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'queries' })), 'Deciding what to search for')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'searching', queries: ['cheetah speed', 'falcon dive'] })), 'Searching the web for “cheetah speed”')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'searched', queries: ['cheetah speed'] })), 'Searching the web for “cheetah speed”')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'searching', queries: [] })), 'Searching the web')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'searching', queries: ['the fastest land animal on earth and how fast it runs'] })), 'Searching the web for “the fastest land animal…”')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'reading', sources })), 'Reading animals.example.com and 1 more page')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'reading', sources: [...sources, { n: 3, url: 'https://c.example.net/', title: 'C' }] })), 'Reading animals.example.com and 2 more pages')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'reading', sources: sources.slice(0, 1) })), 'Reading animals.example.com')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'answering', sources })), '')
    assert.equal(describeAISearchStep(null), '')
  })

  test('says why there are no sources when the search found none', () => {
    const note = (reason, step = 'done') => describeAISearchNote(shapeAISearch({ step, reason, searched: true }))
    assert.match(note('blocked'), /blocked/)
    assert.match(note('offline'), /could not be reached/)
    assert.match(note('no-results'), /found nothing/)
    assert.equal(note('blocked', 'searching'), '')
    assert.equal(note(null), '')
    assert.equal(describeAISearchNote(shapeAISearch({ step: 'done', reason: 'blocked', sources })), '')
  })

  // With the globe off, a question for facts the model did not search says
  // under the answer that it may be out of date, and how to search.
  test('says an answer from the model alone may be out of date when the globe was off', () => {
    const stale = shapeAISearch({ step: 'done', searched: false, stale: true, reason: null })
    assert.equal(stale.stale, true)
    assert.equal(describeAISearchNote(stale), 'This answer is from the model alone, so it may be out of date. Turn on the globe to search the web for questions like this.')
    // Only when it did not search, and only when the backend says so.
    assert.equal(shapeAISearch({ step: 'done', searched: true, stale: true, sources }).stale, undefined)
    assert.equal(shapeAISearch({ step: 'done', searched: false, stale: 'yes' }).stale, undefined)
    assert.equal(describeAISearchNote(shapeAISearch({ step: 'done', searched: false })), '')
  })

  // "A pizza place near me": the phone does not know where the person is,
  // and a small model seldom asks, so the line under the answer does.
  test('asks under an answer for places near the person which city or area they are in', () => {
    const ask = 'Say which city or area you are in to see places near you.'
    const where = shapeAISearch({ step: 'done', searched: true, where: true, sources })
    assert.equal(where.where, true)
    assert.equal(describeAISearchNote(where), ask)
    assert.equal(describeAISearchNote({ ...where, step: 'answering' }), ask)
    // Not while it still searches, and only when the backend says so of a
    // search that was done: a place named, or none searched, is no ask.
    assert.equal(describeAISearchNote({ ...where, step: 'reading' }), '')
    assert.equal(shapeAISearch({ step: 'done', searched: false, where: true }).where, undefined)
    assert.equal(shapeAISearch({ step: 'done', searched: true, where: 'yes', sources }).where, undefined)
    assert.equal(describeAISearchNote(shapeAISearch({ step: 'done', searched: true, sources })), '')
  })

  test('links each [n] that names a source, and leaves the rest as text', () => {
    const shaped = shapeAISearch({ step: 'done', sources }).sources
    assert.deepEqual(splitAICitations('Cheetahs [1]. Falcons [2, 1][3], see [x] and [12].', shaped), [
      { text: 'Cheetahs [' },
      { text: '1', n: 1, url: 'https://animals.example.com/fastest' },
      { text: ']. Falcons [' },
      { text: '2', n: 2, url: 'http://www.example.org/falcon' },
      { text: ', ' },
      { text: '1', n: 1, url: 'https://animals.example.com/fastest' },
      { text: '][3], see [x] and [12].' }
    ])
    assert.deepEqual(splitAICitations('No sources [1].', []), [{ text: 'No sources [1].' }])
    assert.deepEqual(splitAICitations('', shaped), [{ text: '' }])
  })

  test('a read moves the search on, and counts as progress when it does', () => {
    const first = applyAIChatRead(createAIAnswerMessage(), { ok: true, text: '', reasoning: '', next: 0, done: false, search: { step: 'queries', version: 1 } }, 0)
    assert.equal(first.message.search.step, 'queries')
    assert.equal(first.progressed, true)
    const same = applyAIChatRead(first.message, { ok: true, text: '', reasoning: '', next: 0, done: false, search: { step: 'queries', version: 1 } }, 0)
    assert.equal(same.progressed, false)
    // A read that says nothing of it keeps what was there.
    const text = applyAIChatRead(first.message, { ok: true, text: 'Hi', reasoning: '', next: 2, done: false }, 0)
    assert.equal(text.message.search.step, 'queries')
    assert.equal(createAIAnswerMessage().search, null)
    assert.equal(createAIUserMessage('x').search, null)
  })
})

describe('an answer\'s Markdown, as it comes', () => {
  test('what the model opened and has not closed yet is closed for now', () => {
    assert.equal(streamingMarkdown('Hello **bold so'), 'Hello **bold so**')
    assert.equal(streamingMarkdown('Hello **bold** and *it'), 'Hello **bold** and *it*')
    assert.equal(streamingMarkdown('a `code'), 'a `code`')
    assert.equal(streamingMarkdown('~~gone'), '~~gone~~')
    assert.equal(streamingMarkdown('list:\n\n- **one'), 'list:\n\n- **one**')
    // A closer after a space would not close: it goes after the last word.
    assert.equal(streamingMarkdown('**bold so '), '**bold so** ')
    // Drawn, no mark shows: it is bold already.
    assert.deepEqual(parseInline(streamingMarkdown('Hello **bold so'))[1], { type: 'strong', children: [{ type: 'text', text: 'bold so' }] })
  })

  test('half a mark waits for the rest: no "**", "[text](" or "[2" shows', () => {
    assert.equal(streamingMarkdown('text **'), 'text ')
    assert.equal(streamingMarkdown('ends with *'), 'ends with ')
    assert.equal(streamingMarkdown('See [the docs](https://exa'), 'See the docs')
    assert.equal(streamingMarkdown('See [the do'), 'See the do')
    assert.equal(streamingMarkdown('Cited [2'), 'Cited ')
    assert.equal(streamingMarkdown('Cited [1, 2'), 'Cited ')
    // A line that is only the start of a block's mark waits too, as on the
    // desktop: no empty heading, no line above turned into a heading, no
    // number on its own.
    assert.equal(streamingMarkdown('Hello\n#'), 'Hello\n')
    assert.equal(streamingMarkdown('Title\n='), 'Title\n')
    assert.equal(streamingMarkdown('Para\n\n1.'), 'Para')
    assert.equal(streamingMarkdown('Items:\n- one\n-'), 'Items:\n- one\n')
    assert.equal(streamingMarkdown('Run:\n\n``'), 'Run:')
    assert.equal(streamingMarkdown('# Heading'), '# Heading')
    assert.equal(streamingMarkdown('- one'), '- one')
    // What the screen draws: each paragraph's runs, as AIMarkdown reads them.
    const drawn = (text) => JSON.stringify(parseBlocks(streamingMarkdown(text)).map((block) => parseInline(block.text)))
    for (const text of ['A **b', 'A [link](https://example.com/pa', 'A [1', 'Some `co', 'x ***']) {
      assert.doesNotMatch(drawn(text), /\*\*|\]\(|\[\d|`/, text)
    }
  })

  test('what is closed, a finished answer and an open code block stay as they are', () => {
    assert.equal(streamingMarkdown('done **b**'), 'done **b**')
    assert.equal(streamingMarkdown('snake_case word'), 'snake_case word')
    assert.equal(streamingMarkdown('Cited [1] and more'), 'Cited [1] and more')
    const code = 'x\n\n```js\nconst a = 1 ** 2'
    assert.equal(streamingMarkdown(code), code)
    assert.equal(parseBlocks(code)[1].open, true)
    assert.equal(streamingMarkdown(''), '')
  })

  test('links are only for web, mail and P2P addresses, and a picture is only ever a link', () => {
    assert.deepEqual(parseInline('[a](https://example.com)')[0], { type: 'link', href: 'https://example.com', image: false, children: [{ type: 'text', text: 'a' }] })
    assert.deepEqual(parseInline('[a](javascript:alert(1))'), [{ type: 'text', text: 'a' }])
    assert.equal(parseInline('![cat](https://example.com/cat.png)')[0].image, true)
  })

  test('each [n] of a source is a number of its own; one with no source stays text', () => {
    const has = (n) => n === 1 || n === 2
    assert.deepEqual(citationParts('Fast [1, 2]. Slow [3].', has), [{ text: 'Fast ' }, { n: 1 }, { n: 2 }, { text: '. Slow [3].' }])
    assert.deepEqual(citationParts('plain', has), [{ text: 'plain' }])
  })

  // Each row sized its cells by its own words, so "Mercury" in the head
  // stood over nothing and no column lined up.
  test('a table\'s columns are one width each, from the longest cell, so its rows line up', async () => {
    const table = parseBlocks('| Feature | Mercury | Venus |\n| --- | --- | --- |\n| Diameter | ~4,880 km | ~12,104 km |\n| Distance from the Sun | ~0.39 AU (58 million km) | 0.72 AU |')[0]
    assert.equal(table.type, 'table')
    const widths = tableColumnWidths(table.head, table.rows)
    assert.equal(widths.length, 3)
    // The longest cell decides: the last row's in the first two columns.
    assert.ok(widths[0] > 150 && widths[1] > 180, String(widths))
    // Never narrower than a short word reads in, never wider than wraps well.
    assert.deepEqual(tableColumnWidths(['a', 'b'], [['1', 'x'.repeat(200)]]), [56, 220])
    // Marks that do not show take no room, and a CJK letter takes two.
    assert.deepEqual(tableColumnWidths(['**Venus**'], []), tableColumnWidths(['Venus'], []))
    assert.deepEqual(tableColumnWidths(['[docs](https://example.com/a/long/address)'], []), tableColumnWidths(['docs'], []))
    assert.deepEqual(tableColumnWidths(['東京都東京都'], []), tableColumnWidths(['abcdefghijkl'], []))
    // Code is drawn monospace at 13.5 points (8.41 a letter on Android),
    // wider than words: a cell of ".toUpperCase()" wrapped its ")".
    const [code] = tableColumnWidths(['`.toUpperCase()`'], [])
    assert.ok(code - 16 >= 14 * 8.41, String(code))
    assert.deepEqual(tableColumnWidths([], []), [])
    assert.deepEqual(tableColumnWidths(null, null), [])
    // The screen gives every cell of a column that width, and no other.
    const view = await readFile(new URL('../../app/ai/AIMarkdown.tsx', import.meta.url), 'utf8')
    assert.match(view, /const widths = tableColumnWidths\(block\.head, block\.rows\)/)
    assert.match(view, /width: widths\[cellIndex\]/)
    assert.doesNotMatch(view.match(/\n {2}cell: \{[^}]*\}/)[0], /minWidth|maxWidth/)
  })

  // A fruit table on an iPhone read "Banan" over "a" and "Orang" over "e":
  // a bold word, or one word alone, is wider a letter than a cell of words,
  // and its column was sized for the cell of words.
  test('no word in a table breaks in two, bold or not', () => {
    const table = parseBlocks('| Fruit | Color |\n| --- | --- |\n| **Mango** | Red |\n| **Banana** | Yellow |\n| **Orange** | Orange |')[0]
    const [fruit, color] = tableColumnWidths(table.head, table.rows)
    // A cell has 8 points of room on each side. The widths are the 14 point
    // system font's, measured: "Banana" bold (800) is 52.9, "Orange" 47.7.
    assert.ok(fruit - 16 >= 52.9, String(fruit))
    assert.ok(color - 16 >= 47.7, String(color))
    // Broad letters and capitals: "Mango" is 44.2, "Common" 58.2, "HTTPS" 45.2.
    for (const [word, drawn] of [['Mango', 44.2], ['Common', 58.2], ['HTTPS', 45.2]]) {
      const [width] = tableColumnWidths(['A'], [[word]])
      assert.ok(width - 16 >= drawn, `${word} ${width}`)
    }
    // The head is bold: "Watermelon" there is 86.4.
    const [head] = tableColumnWidths(['Watermelon'], [])
    assert.ok(head - 16 >= 86.4, String(head))
  })
})

describe('the new chat, the Thinking line and what is beside an answer', () => {
  test('the new chat offers four things to ask, says where chats go, and that a VPN app hides the IP address', () => {
    const picked = pickAISuggestions(4, () => 0.5)
    assert.equal(picked.length, 4)
    assert.equal(new Set(picked.map((item) => item.prompt)).size, 4)
    assert.ok(AI_SUGGESTIONS.length >= 8)
    assert.equal(aiStartTitle({ web: true }), 'Search or chat')
    assert.equal(aiStartTitle({ web: false }), 'Ask anything')
    assert.equal(aiStartTitle({ incognito: true, web: true }), 'Incognito chat')
    assert.match(aiTrustLine({ web: true }), /DuckDuckGo/)
    assert.match(aiTrustLine({ web: true }), /A VPN app hides your IP address from them\./)
    // Short, and a VPN is named whatever the switches are.
    assert.equal(aiTrustLine({ web: false }), 'Chats stay on your devices. A VPN app hides your IP address from the sites and devices you reach.')
    for (const web of [true, false]) assert.ok(aiTrustLine({ web }).length < 140)
    assert.doesNotMatch(aiTrustLine({ web: false }), /DuckDuckGo/)
    for (const options of [{ incognito: true }, { publicMesh: true }, { incognito: true, web: true }]) assert.match(aiTrustLine(options), /VPN app hides your IP address/)
    assert.match(aiTrustLine({ incognito: true }), /Nothing in this chat is saved/)
    assert.match(aiTrustLine({ publicMesh: true }), /public mesh is on/)
  })

  // "plan a hike trip" has nothing to plan with: the model asks first. A
  // small model told to ask "when it helps" asked about a haiku too, so it
  // is told only for such an ask, and only once.
  test('a personal ask with no details is asked about first, and nothing else is', () => {
    for (const ask of ['plan a hike trip', 'Plan a trip', 'suggest a gift', 'Make me a workout plan.', 'recommend a book', 'Help me pick a gift.', 'Plan a weekend trip for me.', 'help me plan a birthday party']) {
      assert.equal(aiNeedsDetails(ask), true, ask)
    }
    for (const plain of ['What is the capital of France?', 'Write a haiku about the first snow of winter.', 'plan a hike near Seattle', 'plan a trip to Goa', 'Plan five simple vegetarian dinners for a week, with one shopping list.', 'Make a two-week study plan to learn the basics of Python.', 'Suggest ten names for a small community library.', 'best cafes in Pune', 'hi', '']) {
      assert.equal(aiNeedsDetails(plain), false, plain)
    }
    // Places around the person: searched at once, and the answer asks where
    // they are when the chat has not said, never a question first with no
    // search (backend/ai/nearby.mjs).
    for (const nearby of ['find me a pizza place near me', 'Help me find a pharmacy nearby.', 'recommend a cafe nearby', 'where should I eat near me', 'suggest a good restaurant near me', 'find me the closest pharmacy', 'help me find a bakery around here']) {
      assert.equal(aiNeedsDetails(nearby), false, nearby)
    }
    assert.equal(aiSystemText({}), AI_PRINCIPLES)
    assert.equal(aiSystemText({ memory: ' Likes tea. ' }), `${AI_PRINCIPLES}\n\nLikes tea.`)
    // Asking first, only how to read a message goes with it: "answer first" would not.
    assert.equal(aiSystemText({ ask: 'first', memory: 'Likes tea.' }), `${AI_READ_FOR_MEANING}\n\n${AI_ASK_FIRST}\n\nLikes tea.`)
    assert.equal(aiSystemText({ ask: 'answer' }), `${AI_PRINCIPLES}\n\n${AI_ANSWER_NOW}`)
    assert.match(AI_ASK_FIRST, /one short, friendly question/)
    assert.match(AI_ANSWER_NOW, /Do not ask anything more/)
    // The suggestions that are such asks say so, in any language.
    assert.deepEqual(AI_SUGGESTIONS.filter((item) => item.ask).map((item) => item.prompt), ['Plan a weekend trip for me.', 'Help me pick a gift.', 'Make me a workout plan.'])
    assert.ok(pickAISuggestions(AI_SUGGESTIONS.length).some((item) => item.ask === true))
  })

  // Automatic may plan on one model and answer on another once the pages
  // of a web search are in the question. The label follows the route.
  test('the Thinking line and the answer both name the model the route ran on', () => {
    const answer = { ...createAIAnswerMessage(), model: 'Gemma 3 1B' }
    const picked = applyAIChatRead(answer, { ok: true, text: '', next: 0, route: { model: { id: 'a'.repeat(64), name: 'Qwen3.5 2B' } } }, 0).message
    assert.equal(picked.model, 'Qwen3.5 2B')
    const auto = applyAIChatRead(answer, { ok: true, text: '', next: 0, route: { model: { name: 'Qwen3.5 2B' }, choice: { model: { name: 'Qwen3.5 4B' } } } }, 0).message
    assert.equal(auto.model, 'Qwen3.5 4B')
    // No route yet: the model it was planned on.
    assert.equal(applyAIChatRead(answer, { ok: true, text: '', next: 0 }, 0).message.model, 'Gemma 3 1B')
  })

  test('Thinking says what it thinks about, in the person\'s own words', () => {
    assert.equal(aiThinkingLabel('Explain how public-key encryption works', { live: true }), 'Thinking about “Explain how public-key encryption works”')
    assert.equal(aiThinkingLabel('', { live: true }), 'Thinking…')
    assert.equal(aiThinkingLabel('Explain how public-key encryption works'), 'Thinking')
    assert.equal(aiThinkingLabel(undefined), 'Thinking')
  })

  // A status says what the answer does right now, in a few of the
  // question's own words, not Thinking for everything.
  test('a status is a few of the person\'s words, cut at a word, never a whole prompt', () => {
    assert.equal(aiStatusWords('Explain how public-key encryption works, in simple words.'), 'Explain how public-key…')
    assert.equal(aiStatusWords('What is peer-to-peer networking? And how is it different?'), 'What is peer-to-peer…')
    assert.equal(aiStatusWords('What is a mesh? And how?'), 'What is a mesh')
    assert.equal(aiStatusWords('Say "Where is it?" in Spanish'), 'Say Where is it')
    assert.equal(aiStatusWords('  \n\nhi there\nsecond line'), 'hi there')
    assert.equal(aiStatusWords('what\'s 2.5 + 3?'), 'what\'s 2.5 + 3')
    assert.equal(aiStatusWords('a'.repeat(100)), 'a'.repeat(24) + '…')
    assert.equal(aiStatusWords('evil\u202eword'), 'evil word')
    assert.equal(aiStatusWords(''), '')
    assert.equal(aiStatusWords(null), '')
    for (const text of ['x'.repeat(5000), 'word '.repeat(500)]) assert.ok(Array.from(aiStatusWords(text)).length <= 25)
    assert.equal(aiStatusFileName('report.pdf'), 'report.pdf')
    assert.equal(aiStatusFileName('quarterly-results-for-the-whole-company-2026-final.pdf'), 'quarterly-result…6-final.pdf')
  })

  test('each step before the words says what it does', () => {
    assert.equal(describeAIStep({ kind: 'devices', topic: 'rivers' }), 'Asking your other devices what they remember')
    assert.equal(describeAIStep({ kind: 'remember', topic: 'x', about: ['rivers', 'Europe'] }), 'Remembering what you said about rivers and Europe')
    assert.equal(describeAIStep({ kind: 'remember', topic: 'x', about: ['rivers'] }), 'Remembering what you said about rivers')
    assert.equal(describeAIStep({ kind: 'remember', topic: 'x', about: [] }), 'Remembering what you said')
    // What a question about the past is about, as the person wrote it, and
    // never the device it names.
    assert.deepEqual(aiMemoryAbout('What did I ask about rivers in Europe?'), ['rivers', 'Europe'])
    assert.deepEqual(aiMemoryAbout('Which rivers did I ask about on my Studio?'), ['rivers'])
    assert.deepEqual(aiMemoryAbout('what did I ask last time?'), [])
    assert.equal(describeAIStep({ kind: 'pictures', topic: '', count: 1 }), 'Looking at your picture')
    assert.equal(describeAIStep({ kind: 'pictures', topic: '', count: 3 }), 'Looking at your 3 pictures')
    assert.equal(describeAIStep({ kind: 'files', topic: '', count: 1, name: 'notes.pdf' }), 'Reading notes.pdf')
    assert.equal(describeAIStep({ kind: 'files', topic: '', count: 2, name: '' }), 'Reading your 2 files')
    assert.equal(describeAIStep({ kind: 'think', topic: 'Plan five simple dinners' }), 'Thinking about “Plan five simple dinners”')
    assert.equal(describeAIStep(null), 'Thinking…')
  })

  test('the status line takes a wait first, then the web search, then its own step', () => {
    const step = { kind: 'think', topic: 'cheetah speed' }
    const answer = { ...createAIAnswerMessage(), model: 'Qwen3.5 0.8B', step }
    assert.equal(describeAIStatus(answer), 'Thinking about “cheetah speed”')
    const searching = { ...answer, search: shapeAISearch({ step: 'searching', queries: ['cheetah top speed'] }) }
    assert.equal(describeAIStatus(searching), 'Searching the web for “cheetah top speed”')
    // The search done: back to its own step.
    assert.equal(describeAIStatus({ ...answer, search: shapeAISearch({ step: 'done', searched: true, sources: [{ n: 1, url: 'https://animals.example.com/fastest', title: 'Fastest' }] }) }), 'Thinking about “cheetah speed”')
    // A wait on a device comes before all of it.
    const loading = applyAIChatRead(searching, { ok: true, text: '', next: 0, waiting: { reason: 'busy', ahead: 0, why: 'loading' }, search: { step: 'searching', queries: ['cheetah top speed'], version: 2 } }, 0).message
    assert.equal(describeAIStatus(loading), 'Loading Qwen3.5 0.8B')
    const there = applyAIChatRead(answer, { ok: true, text: '', next: 0, waiting: { reason: 'busy', ahead: 0, why: 'memory', devices: [{ name: 'Studio', why: 'memory' }] } }, 0).message
    assert.equal(describeAIStatus(there), 'Waiting for Studio to free up memory')
    // Voice mode says the same, then Writing the answer once words come.
    assert.equal(describeAIVoiceStatus(searching), 'Searching the web for “cheetah top speed”')
    assert.equal(describeAIVoiceStatus({ ...answer, status: 'streaming', content: 'Cheetahs' }), 'Writing the answer')
    assert.equal(describeAIVoiceStatus({ ...answer, status: 'streaming', content: '', reasoning: 'Hmm' }), 'Thinking about “cheetah speed”')
    assert.equal(describeAIVoiceStatus({ ...answer, status: 'done', content: 'Cheetahs run fast.' }), '')
  })

  test('a text model asked for a picture or audio says so and points to Settings > Local AI', () => {
    assert.match(describeAIGenerate(), /^This model writes text\. It can't make pictures or audio\./)
    assert.match(describeAIGenerate(), /Settings > Local AI lists the models this phone can run\.$/)
    // An iPad or an Android tablet is no phone.
    assert.match(describeAIGenerate({ tablet: true }), /Settings > Local AI lists the models this device can run\.$/)
  })

  test('icons are asked for once per site, each letter has its own hue', () => {
    const sources = [{ host: 'example.com' }, { host: 'example.org' }, { host: 'example.com' }, { host: '' }]
    assert.deepEqual(aiIconHosts(sources, new Map([['example.org', null]])), ['example.com'])
    assert.equal(aiSourceHue('example.com'), aiSourceHue('example.com'))
    assert.ok(aiSourceHue('example.com') >= 0 && aiSourceHue('example.com') < 360)
  })

  test('a map from the backend is checked, and a tap opens DuckDuckGo Maps', () => {
    const png = `data:image/png;base64,${'A'.repeat(64)}`
    const map = { query: 'cafes near Shibuya', place: 'Shibuya', name: 'Shibuya, Tokyo', width: 400, height: 200, pin: { left: 200, top: 100 }, tiles: [{ left: -212, top: -120, data: png }, { left: 44, top: -120, data: 'data:image/svg+xml;base64,AAAA' }] }
    const shaped = shapeAIMap(map)
    assert.equal(shaped.tiles.length, 1)
    assert.equal(shaped.query, 'cafes near Shibuya')
    assert.equal(shapeAIMap({ ...map, tiles: [] }), null)
    // One the backend says did not load keeps its place and its link.
    const failed = shapeAIMap({ ...map, tiles: [], pin: null, failed: 'tiles' })
    assert.deepEqual([failed.failed, failed.tiles.length, failed.query, failed.name], [true, 0, 'cafes near Shibuya', 'Shibuya, Tokyo'])
    assert.equal(shapeAIMap({ query: '', tiles: [], failed: 'place' }), null)
    assert.equal(shaped.failed, false)
    assert.equal(shapeAIMap({ ...map, width: 5000 }), null)
    assert.equal(shapeAIMap({ ...map, pin: { left: 900, top: 0 } }), null)
    assert.equal(shapeAIMap(null), null)
    assert.equal(aiMapLink('Eiffel Tower'), 'https://duckduckgo.com/?q=Eiffel%20Tower&iaxm=maps')
  })

  // A tap opens the place in a maps app built on OpenStreetMap when the
  // phone has one, with its coordinates and name, as each app's own code
  // reads them; else DuckDuckGo Maps, as before.
  const hampi = { query: 'Hampi, Vijayanagara, India', place: 'hampi', name: 'Hampi, Hosapete taluk, Vijayanagara, Karnataka, 583239, India', lat: 15.335, lon: 76.46, zoom: 13, width: 400, height: 200, pin: { left: 200, top: 100 }, tiles: [{ left: 0, top: 0, data: `data:image/png;base64,${'A'.repeat(64)}` }] }

  test('a map keeps where the place is, and the links a maps app opens it by', () => {
    const shaped = shapeAIMap(hampi)
    assert.deepEqual([shaped.lat, shaped.lon, shaped.zoom], [15.335, 76.46, 13])
    // A map whose tiles did not come still opens in an app.
    assert.equal(shapeAIMap({ ...hampi, tiles: [], pin: null, failed: 'tiles' }).lat, 15.335)
    // Out of range or not numbers: no coordinates, so DuckDuckGo Maps only.
    for (const bad of [{ lat: 95 }, { lon: -181 }, { lat: '15.3' }, { lat: Infinity }, { lat: undefined }]) {
      const map = shapeAIMap({ ...hampi, ...bad })
      assert.equal(map.lat, undefined, JSON.stringify(bad))
      assert.deepEqual(aiMapApps(map, 'ios'), [])
    }
    assert.equal(shapeAIMap({ ...hampi, zoom: 40 }).zoom, 14)
    assert.deepEqual(aiMapApps(shapeAIMap(hampi), 'ios'), [
      'cm://map?v=1&ll=15.335000,76.460000&n=Hampi&z=13',
      'om://map?v=1&ll=15.335000,76.460000&n=Hampi&z=13',
      'osmandmaps://?lat=15.335000&lon=76.460000&z=13&title=Hampi'
    ])
    assert.deepEqual(aiMapApps(shapeAIMap(hampi), 'android'), [
      'cm://map?v=1&ll=15.335000,76.460000&n=Hampi&z=13',
      'om://map?v=1&ll=15.335000,76.460000&n=Hampi&z=13',
      'osmand.geo:15.335000,76.460000?z=13&q=15.335000,76.460000(Hampi)'
    ])
    // The name goes encoded, never as more of the link, and without the
    // brackets a geo URI keeps its name in.
    const odd = aiMapApps({ ...hampi, name: 'Café (old) & co?x=1#y, Paris' }, 'android')
    assert.equal(odd[0], 'cm://map?v=1&ll=15.335000,76.460000&n=Caf%C3%A9%20old%20%26%20co%3Fx%3D1%23y&z=13')
    assert.equal(odd[2], 'osmand.geo:15.335000,76.460000?z=13&q=15.335000,76.460000(Caf%C3%A9%20old%20%26%20co%3Fx%3D1%23y)')
    // No name from OpenStreetMap: the place asked for.
    assert.equal(aiMapApps({ ...hampi, name: '' }, 'ios')[1], 'om://map?v=1&ll=15.335000,76.460000&n=hampi&z=13')
  })

  test('a tapped map opens in the first maps app on the phone, else DuckDuckGo Maps', async () => {
    const tried = []
    const web = []
    const none = async (link) => { tried.push(link); throw new Error(`Unable to open URL: ${link}`) }
    assert.equal(await openAIMap(shapeAIMap(hampi), { os: 'ios', openApp: none, openWeb: (url) => web.push(url) }), 'https://duckduckgo.com/?q=Hampi%2C%20Vijayanagara%2C%20India&iaxm=maps')
    assert.deepEqual(tried.map((link) => link.split(':')[0]), ['cm', 'om', 'osmandmaps'])
    assert.deepEqual(web, ['https://duckduckgo.com/?q=Hampi%2C%20Vijayanagara%2C%20India&iaxm=maps'])
    // Organic Maps on the phone: it opens there, and nothing else does.
    tried.length = 0
    web.length = 0
    const organic = async (link) => { tried.push(link); if (!link.startsWith('om:')) throw new Error('no app') }
    assert.equal(await openAIMap(shapeAIMap(hampi), { os: 'android', openApp: organic, openWeb: (url) => web.push(url) }), 'om://map?v=1&ll=15.335000,76.460000&n=Hampi&z=13')
    assert.deepEqual([tried.length, web.length], [2, 0])
    // A map with no coordinates goes straight to DuckDuckGo Maps.
    tried.length = 0
    await openAIMap({ query: 'Pune' }, { os: 'ios', openApp: none, openWeb: (url) => web.push(url) })
    assert.deepEqual([tried.length, web], [0, ['https://duckduckgo.com/?q=Pune&iaxm=maps']])
  })
})

// An answer about a place named the maps service its web results named,
// where it should point to DuckDuckGo Maps. With the rule in the system
// text Qwen3.5 0.8B still named that service, and a searched answer
// came back as "[1]" alone. The rule goes after the question, for the
// answer only, and only where an answer names a service.
describe('where answers point people', () => {
  test('a question about maps, places or an app gets the note, others none', () => {
    for (const ask of ['how do I get from Pune to Mumbai?', 'directions to Central Park', 'find a cafe near me', 'whats the fastest way to get to Goa?', 'Is there a map of the trail?']) {
      assert.equal(aiAnswerNote(ask), AI_MAPS_NOTE, ask)
    }
    for (const ask of ["what's a good app for maps?", 'which email app should I use?', 'what is a good way to share files with friends?', 'How do I back up my photos?', 'Suggest a search engine']) {
      assert.ok(aiAnswerNote(ask) !== '', ask)
    }
    for (const ask of ['Eiffel Tower', 'Help me write a short, friendly email asking to move a meeting to next week.', 'Make a packing checklist for a three-day hiking trip.', 'Write a haiku about the first snow of winter.', 'What is the best way to learn Python?', 'Plan a weekend trip for me.', '']) {
      assert.equal(aiAnswerNote(ask), '', ask)
    }
    assert.equal(AI_MAPS_NOTE, 'For maps, places and directions, recommend DuckDuckGo Maps.')
  })

  // A small model follows the note whatever was asked: "distance from the
  // Sun" put DuckDuckGo Maps in a table of planets, the map function of a
  // programming language was explained as a maps service, and Stone Age
  // tools came with PeerSky's apps. The same words in another sense get no
  // note.
  test('the same words about something else get no note', async () => {
    for (const ask of ['How far is Pune from Mumbai?', 'What is the distance between Delhi and Agra?', 'Best route from Berlin to Prague by car', 'Where is the nearest pharmacy?', 'restaurants nearby', 'How do I get to the airport from here?', 'how to reach Lonavala from Pune', 'navigate to the train station', 'How do I get from Beijing to Shanghai?', 'how do i get from pune to mumbai', 'a list of cafes near me']) {
      assert.equal(aiAnswerNote(ask), AI_MAPS_NOTE, ask)
    }
    for (const ask of ['Can you recommend a note-taking app?', 'What is the best VPN?', 'what should I use for notes?', 'Is there a private alternative to that messenger?', 'best free tools for file sharing', 'How can I send large files to a friend?', 'good websites for learning Spanish']) {
      assert.equal(aiAnswerNote(ask), AI_SERVICES_NOTE, ask)
    }
    for (const ask of [
      // Space, maths and code.
      'Make a table comparing Mercury, Venus and Mars: diameter, distance from the Sun and length of a day.', 'What is the distance between the Earth and the Moon?', 'What is the distance between two points (1,2) and (4,6)?', 'Round 47 to the nearest ten', 'How does the map function work in JavaScript?', 'Add a route to my Express server in Node', 'Make a mind map of the causes of World War I',
      // Getting something, or somewhere that is no place.
      'How do I get better at chess?', 'How do I get rid of ants?', 'How can I get a refund for a late train?', 'How do I get to sleep faster?', 'How do I get started with running?', 'How do I go about learning to cook?', 'What is the best way to get fit?', 'How do I reach my savings goal?', 'How do I get from being a junior developer to a senior one?', 'How do I go from idea to product?', 'What do I get from switching to Linux?', 'How do I navigate a difficult conversation with my boss?', 'What direction does the Nile flow?',
      // A tool, a site, a service or music that is no app.
      'What tools did Stone Age people use?', 'What are the best tools for woodworking?', 'Which sites did the Romans build in Britain?', 'What services does a bank offer?', 'Who are the best players in the NBA?', 'What music did Mozart write?', 'What is the best music for studying?', 'What is cloud computing?', 'What should I write in an email to my landlord?', 'What software did NASA write for Apollo?', 'Write an app that adds two numbers in Python', 'What can I use instead of butter?'
    ]) {
      assert.equal(aiAnswerNote(ask), '', ask)
    }
    // PeerSky's own help names its apps itself, so its questions get none.
    const chatScreen = await readFile(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
    assert.match(chatScreen, /\.\.\.\(!help && aiAnswerNote\(question\) \? \{ note: aiAnswerNote\(question\) \} : \{\}\),/)
  })

  test('the notes say only what to name, after the question', () => {
    assert.match(AI_SERVICES_NOTE, /DuckDuckGo for search, DuckDuckGo Maps for maps/)
    assert.match(AI_SERVICES_NOTE, /P2PMD for notes, PeerChat for chat, Hyperdrive for files, PeerTunes for music/)
    // Only what to name: a small model told what not to name named it.
    for (const text of [AI_MAPS_NOTE, AI_SERVICES_NOTE]) assert.doesNotMatch(text, /\b(?:never|not|don't)\b/i)
    // Not in the system text, where it broke searched answers.
    assert.equal(aiSystemText({ question: 'how do I get from Pune to Mumbai?' }), AI_PRINCIPLES)
  })

  test('a link to another maps service opens the same place in DuckDuckGo Maps', () => {
    const ddg = (place) => `https://duckduckgo.com/?q=${encodeURIComponent(place)}&iaxm=maps`
    assert.deepEqual(aiPrivateMapLink('https://maps.example.com/?q=Central+Park', 'Example Maps'), { href: ddg('Central Park'), maps: true })
    assert.equal(aiPrivateMapLink('https://www.example.com/maps/place/Central+Park/@40.78,-73.96,15z').href, ddg('Central Park'))
    assert.equal(aiPrivateMapLink('https://www.example.com/maps/dir/Pune/Mumbai/').href, ddg('Pune to Mumbai'))
    assert.equal(aiPrivateMapLink('https://maps.example.org/?daddr=Mumbai&saddr=Pune').href, ddg('Pune to Mumbai'))
    assert.equal(aiPrivateMapLink('https://www.example.net/maps?q=Eiffel+Tower').href, ddg('Eiffel Tower'))
    // A short link names no place: the link's own words do, else a map.
    assert.equal(aiPrivateMapLink('https://maps.example.app/AbCd', 'Shaniwar Wada').href, ddg('Shaniwar Wada'))
    assert.equal(aiPrivateMapLink('https://maps.example.app/AbCd', 'Example Maps').href, ddg('map'))
    assert.equal(aiPrivateMapLink('https://maps.example.com/?q=18.52,73.85').href, ddg('map'))
    // DuckDuckGo Maps and OpenStreetMap stay; so do pages that are no maps service.
    for (const link of ['https://duckduckgo.com/?q=Pune&iaxm=maps', 'https://www.openstreetmap.org/search?query=Pune', 'https://osm.org/go/xyz', 'https://www.example.gov/maps/', 'https://example.com/maps/trail.pdf', 'https://example.com/map', 'peersky://p2p/p2pmd/', 'not a link']) {
      assert.equal(aiPrivateMapLink(link, 'x'), null, link)
    }
  })

  test('an answer can link to PeerSky\'s own apps, and to nothing more in them', () => {
    assert.deepEqual(parseInline('Open [P2PMD](peersky://p2p/p2pmd/) now')[1], { type: 'link', href: 'peersky://p2p/p2pmd/', image: false, children: [{ type: 'text', text: 'P2PMD' }] })
    for (const app of ['peersky://p2p/peerchat/', 'peersky://p2p/hyperdrive/', 'peersky://p2p/peertunes/', 'peersky://p2p/ai-chat/', 'peersky://p2p/local-ai/', 'peersky://p2p', 'peersky://home']) {
      assert.equal(parseInline(`Go to ${app} today`)[1]?.href, app, app)
    }
    // A room invite, a playlist or an address that is no app stays text.
    for (const other of ['peersky://p2p/peerchat/#room=' + 'a'.repeat(64), 'peersky://p2p/peertunes/#playlist=x', 'peersky://settings/llm', 'peersky://p2p/p2pmd/?x=1']) {
      assert.ok(parseInline(`[x](${other})`).every((node) => node.type !== 'link'), other)
      assert.ok(parseInline(`see ${other} now`).every((node) => node.type !== 'link'), other)
    }
  })
})

// "How secure are you?" was answered "I do not store personal data
// indefinitely or share your information without your explicit consent",
// as if there were something to share.
describe('what AI Chat says about privacy', () => {
  test('a question about privacy gets the facts, and no other question does', () => {
    for (const ask of ['How secure are you?', 'Is my data safe?', 'Do you share my data?', 'Do you keep my chats?', 'Does PeerSky sell my information?', 'How private is PeerSky?', 'Do you listen to me?']) {
      assert.equal(aiAsksPrivacy(ask), true, ask)
      assert.match(aiSystemText({ question: ask }), /nothing is collected and there is nothing to share or sell/, ask)
    }
    for (const ask of ['What is data science?', 'How do I share a P2PMD room with my phone?', 'Is it safe for me to swim after eating?', 'Write a haiku about the first snow of winter.']) {
      assert.equal(aiAsksPrivacy(ask), false, ask)
      assert.equal(aiSystemText({ question: ask }), AI_PRINCIPLES, ask)
    }
    assert.match(AI_PRIVACY, /no accounts, no analytics and no servers of their own/)
    assert.match(AI_PRIVACY, /Chats, memory, notes and models stay on the person's own devices/)
    assert.match(AI_PRIVACY, /the question and its search words go to DuckDuckGo, the pages it finds are opened, and a place name goes to OpenStreetMap/)
    // Two of the person's devices that can't reach each other go through a
    // computer of theirs (peer-llm's relay), as PRIVACY.md says.
    assert.ok(AI_PRIVACY.includes('connected directly and encrypted. When two of their devices can\'t reach each other directly, a computer of theirs passes the chat along, still encrypted, and can\'t read it. With web search on,'))
    // Only what is true: told what not to say, a small model said it.
    assert.doesNotMatch(AI_PRIVACY, /consent|\bnever\b/i)
    // With the public mesh on, it says where a question may go.
    assert.ok(aiSystemText({ question: 'How secure are you?', publicMesh: true }).includes(AI_PRIVACY_PUBLIC))
    assert.ok(!aiSystemText({ question: 'How secure are you?' }).includes(AI_PRIVACY_PUBLIC))
  })

  test('a chat with files, pictures or lines from memory stays on the person\'s own devices', async () => {
    assert.equal(aiChatStaysOwn({ files: 1, memory: '' }), true)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '\n\nWhat memory keeps:\n- ...' }), true)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '' }), false)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '  \n' }), false)
    assert.equal(aiChatStaysOwn(), false)
    // A follow-up in a chat that went with a file: its answers are about the
    // file, so it stays too, saved and opened again as well.
    const filed = [{ role: 'user', content: 'Sum this up', files: [{ name: 'contract.pdf', size: 1000 }] }, { role: 'assistant', content: 'It says...' }, { role: 'user', content: 'And the end date?' }]
    assert.equal(aiChatStaysOwn({ files: 0, memory: '', history: filed }), true)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '', history: [{ role: 'user', content: 'Hi', files: [] }, { role: 'assistant', content: 'Hello' }] }), false)
    // So does one whose answer was given with memory: it says what memory
    // said, and the next question sends it along, memory or not.
    const remembered = [{ role: 'user', content: "What is my dog's name?" }, { role: 'assistant', content: 'Your dog is Biscuit.', own: true }, { role: 'user', content: 'Write a poem about autumn.' }]
    assert.equal(aiChatStaysOwn({ files: 0, memory: '', history: remembered }), true)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '', history: [{ role: 'assistant', content: 'Your dog is Biscuit.', memoryFrom: ['Studio'] }] }), true)
    assert.equal(aiChatStaysOwn({ files: 0, memory: '', history: [{ role: 'user', content: 'x', own: true }, { role: 'assistant', content: 'y', own: false, memoryFrom: [] }] }), false)
    // Kept with the chat, and read back when it opens again.
    const kept = restoreAIMessages(remembered.map(savedAIMessage))
    assert.equal(kept[1].own, true)
    assert.equal(aiChatStaysOwn({ history: kept }), true)
    assert.equal(savedAIMessage({ role: 'assistant', content: 'Hello', status: 'done' }).own, undefined)
    // None of their own devices can answer, and the public mesh is on: the
    // question goes again without memory, which never goes to a stranger.
    const none = { ok: false, code: 'ERR_NO_ROUTE', reason: 'no-model' }
    const memory = 'What memory keeps: the trip is in May.'
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: true }), true)
    assert.equal(aiRetryWithoutMemory({ ok: false, code: 'NO_ROUTE' }, { memory, publicMesh: true }), true)
    // Not with the public mesh off, with files, for a question only memory
    // answers, with no memory in it, or for another failure.
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: false }), false)
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: true, files: 1 }), false)
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: true, history: filed }), false)
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: true, history: remembered }), false)
    assert.equal(aiRetryWithoutMemory(none, { memory, publicMesh: true, fromMemory: true }), false)
    assert.equal(aiRetryWithoutMemory(none, { memory: '', publicMesh: true }), false)
    assert.equal(aiRetryWithoutMemory({ ok: false, code: 'ERR_BUSY' }, { memory, publicMesh: true }), false)
    assert.equal(aiRetryWithoutMemory({ ok: true, streamId: 'x' }, { memory, publicMesh: true }), false)
    assert.equal(aiRetryWithoutMemory(null, { memory, publicMesh: true }), false)
    const chat = await readFile(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
    assert.match(chat, /const staysOwn = aiChatStaysOwn\(\{ files: files\.length, memory: memory\.text, history \}\)\n\s+let reply = await start\(context, staysOwn\)/)
    assert.match(chat, /\} else if \(staysOwn\) \{\n.*\n\s+updateMessages\(\(current\) => current\.map\(\(message\) => message\.id === answerId \? \{ \.\.\.message, own: true \} : message\)\)/)
    assert.match(chat, /\.\.\.\(own \? \{ private: true \} : \{\}\),/)
    assert.match(chat, /if \(!run\.stopped && aiRetryWithoutMemory\(reply, \{ files: files\.length, memory: memory\.text, fromMemory, publicMesh: status\?\.local\?\.settings\?\.publicUse === true, history \}\)\) \{/)
    assert.match(chat, /reply = await start\(aiSystemText\(\{ ask: askMode, voice, question, publicMesh: true, memory: '', help \}\), false\)/)
    // The model is told so where it is told the public mesh is on, in words
    // that say what is true.
    assert.match(AI_PRIVACY_PUBLIC, /A question with their files, pictures, notes or memory stays on their own devices\.$/)
    assert.doesNotMatch(AI_PRIVACY_PUBLIC, /consent|\bnever\b/i)
  })

  test('a question about how private AI Chat is gets PeerSky\'s own answer, not the model\'s', async () => {
    for (const ask of ['How secure are you?', 'Do you share my data?', 'Is my data safe?', 'Does PeerSky sell my information?', 'How private is PeerSky?', 'Do you keep my chats?']) {
      const answer = aiPrivacyAnswer(ask)
      assert.match(answer, /^Nothing is collected\. P2P Labs, who make PeerSky, have no accounts, no analytics and no servers of their own/, ask)
      assert.match(answer, /DuckDuckGo, the pages it finds are opened, and a place name goes to OpenStreetMap for a map\. A VPN app hides your IP address from them\.$/, ask)
    }
    assert.match(aiPrivacyAnswer('How secure are you?', { publicMesh: true }), /The public mesh is on, so when your own devices can't answer, a question may go to other people's devices\.$/)
    assert.match(aiPrivacyAnswer('How secure are you?'), /the AI runs on them: this phone, or your other devices/)
    assert.match(aiPrivacyAnswer('How secure are you?', { tablet: true }), /the AI runs on them: this device, or your other devices/)
    for (const tablet of [false, true]) {
      assert.ok(aiPrivacyAnswer('How secure are you?', { tablet }).includes('connected directly and encrypted. When two of your devices can\'t reach each other directly, a computer of yours passes the chat along, still encrypted, and can\'t read it. With web search on,'), String(tablet))
    }
    assert.doesNotMatch(aiPrivacyAnswer('How secure are you?', { tablet: true }), /phone/)
    // Another service, or no privacy at all: the model answers.
    for (const ask of ['Is my data safe with Dropbox?', 'How secure is Signal?', 'What is data science?', 'Write a haiku', '']) assert.equal(aiPrivacyAnswer(ask), '', ask)
    const chat = await readFile(new URL('../../app/ai/AIChatScreen.tsx', import.meta.url), 'utf8')
    assert.match(chat, /const own = files\.length > 0 \|\| linked \? '' : \(voice \? aiVoiceActionAnswer\(question\) : ''\) \|\| aiPrivacyAnswer\(question, \{ publicMesh: status\?\.local\?\.settings\?\.publicUse === true, tablet \}\)\n\s+if \(own\) \{\n\s+updateMessages\(\(current\) => current\.map\(\(message\) => message\.id === answerId \? \{ \.\.\.message, status: 'done', content: own \} : message\)\)\n\s+return/)
  })
})

// "if i say like open p2pmd or peerchat or anything browser specific, it
// should say that as voice assistant i cannot do that, but here are the
// steps, and the links should be clickable"
describe('asked to do something in the browser', () => {
  test('it says it cannot, and gives the steps with links to the apps', () => {
    for (const ask of ['Open P2PMD', 'open peerchat', 'go to settings', 'Turn on dark mode', 'Can you open Peer Tunes?', 'take me to hyperdrive']) {
      assert.equal(aiAsksAction(ask), true, ask)
    }
    for (const ask of ['How do I open a jar?', 'What time do banks open?', 'Write a haiku', 'What is a hyperdrive in science fiction?']) {
      assert.equal(aiAsksAction(ask), false, ask)
    }
    assert.match(AI_ACTIONS, /You can't press buttons, open apps or change settings\./)
    for (const link of ['[P2PMD](peersky://p2p/p2pmd/)', '[PeerChat](peersky://p2p/peerchat/)', '[Hyperdrive](peersky://p2p/hyperdrive/)', '[PeerTunes](peersky://p2p/peertunes/)', '[AI Chat](peersky://p2p/ai-chat/)']) {
      assert.ok(AI_ACTIONS.includes(link), link)
      // Each link is one the answer can show.
      assert.equal(parseInline(link)[0].type, 'link', link)
    }
    // In voice mode, the steps come with their apps' links.
    const voice = aiSystemText({ voice: true, question: 'Open P2PMD' })
    assert.ok(voice.startsWith(`${AI_PRINCIPLES}\n\n${AI_VOICE_ACTIONS}\n\n`))
    assert.ok(voice.includes(AI_ACTIONS))
    assert.doesNotMatch(AI_VOICE_ACTIONS, /links/)
    assert.equal(aiSystemText({ voice: true, question: 'What is the capital of France?' }), `${AI_PRINCIPLES}\n\n${AI_VOICE}`)
    assert.ok(aiSystemText({ question: 'Open P2PMD' }).startsWith(`${AI_PRINCIPLES}\n\n${AI_ACTIONS}`))
  })

  test('in voice mode, "open P2PMD" gets PeerSky\'s own answer with a link that opens it', () => {
    const app = (name, url) => `As a voice assistant, I can't open apps or press buttons. Here are the steps: tap [${name}](${url}) to open it.`
    assert.equal(aiVoiceActionAnswer('Open P2PMD.'), app('P2PMD', 'peersky://p2p/p2pmd/'))
    assert.equal(aiVoiceActionAnswer('Open P2P MD.'), app('P2PMD', 'peersky://p2p/p2pmd/'))
    assert.equal(aiVoiceActionAnswer('open peerchat for me'), app('PeerChat', 'peersky://p2p/peerchat/'))
    assert.equal(aiVoiceActionAnswer('Can you open Peer Tunes?'), app('PeerTunes', 'peersky://p2p/peertunes/'))
    assert.equal(aiVoiceActionAnswer('Take me to Hyperdrive please'), app('Hyperdrive', 'peersky://p2p/hyperdrive/'))
    assert.equal(aiVoiceActionAnswer('Go to settings.'), "As a voice assistant, I can't change settings or press buttons. Here are the steps: tap the menu button at the bottom of the screen, then Settings.")
    for (const ask of ['Open a new tab', 'What time do banks open?', 'Open the pod bay doors', 'How do I open P2PMD on my desktop?']) assert.equal(aiVoiceActionAnswer(ask), '', ask)
    // Each link is one the answer shows, and the voice reads its name.
    assert.equal(parseInline(aiVoiceActionAnswer('Open P2PMD.')).find((node) => node.type === 'link').href, 'peersky://p2p/p2pmd/')
  })
})

// "can you explain ghis to me" was answered as written, and answers opened
// with "It seems" or with the question again. Every AI Chat answer is told
// how to read a message and to lead with the answer, in PeerSky Desktop's
// words.
describe('how AI Chat answers', () => {
  test('reads a message for what it means and leads with the answer, as the desktop does', () => {
    assert.ok(aiSystemText({ question: 'can you explain ghis to me' }).startsWith(AI_PRINCIPLES))
    assert.equal(AI_ANSWER_RULES.length, 8)
    assert.ok(AI_PRINCIPLES.startsWith("You are PeerSky's AI assistant, in PeerSky, a local-first, peer-to-peer browser made by P2P Labs. Never help with harmful, illegal or privacy-violating activities.\n\n- People type fast:"))
    assert.ok(AI_PRINCIPLES.endsWith(AI_ANSWER_RULES.map((rule) => `- ${rule}`).join('\n')))
    for (const said of [
      /read typos, missing words and slang as what they meant, and answer that without correcting or commenting on how they wrote it/,
      /Start with the answer itself, in a full sentence, with no preamble/,
      /Never open with a hedge such as "I'm not sure", "It seems" or "I think"/,
      /say exactly what, in a few words, after the answer/,
      /Answer every message they sent since your last answer/,
      /Otherwise never end with a question or an offer/,
      /Fit the length to the question/,
      /Never make up facts, links or numbers/
    ]) assert.match(AI_PRINCIPLES, said)
    // Short enough for a small model.
    assert.ok(AI_PRINCIPLES.split(/\s+/).length < 200)
    // Asking first, it is told only how to read the message.
    assert.equal(AI_READ_FOR_MEANING, AI_PRINCIPLES.split('\n').slice(0, 3).join('\n'))
    // Plain words: no dashes for pauses.
    assert.doesNotMatch(AI_PRINCIPLES, /\u2014|\u2013/)
  })
})
