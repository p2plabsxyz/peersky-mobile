import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  AI_AUTOMATIC,
  AI_MAX_PROMPT_CHARS,
  AI_MAX_REQUEST_BYTES,
  AI_MAX_REQUEST_CHARS,
  AI_MAX_REQUEST_MESSAGES,
  AI_READ_WAIT_MS,
  applyAIChatRead,
  buildAIChatMessages,
  createAIAnswerMessage,
  createAIChatStore,
  createAIUserMessage,
  describeAISearchNote,
  describeAISearchStep,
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
  shapeAIMap
} from '../../app/ai/ai-chat.mjs'
import { citationParts, parseBlocks, parseInline, streamingMarkdown } from '../../app/ai/markdown.mjs'
import { describeAIError, describeAIRecovery } from '../../app/settings/ai-state.mjs'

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

  test('a question whose answer never came makes way for the one asked after it', () => {
    // A model's template wants a question and an answer in turn.
    const messages = [user('First try'), { ...answer('', 'error'), error: 'ERR_TIMEOUT' }, user('Second try'), answer('', 'waiting')]
    assert.deepEqual(buildAIChatMessages(messages), [{ role: 'user', content: 'Second try' }])
    // An answer stopped part way is still what was said.
    const stopped = [user('Tell me a story'), answer('Once upon', 'stopped'), user('Go on')]
    assert.deepEqual(buildAIChatMessages(stopped).map((message) => message.role), ['user', 'assistant', 'user'])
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
    const fitted = buildAIChatMessages(long, { maxChars: 60000 })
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

  test('the history is held to the frame the backend sends it in, in bytes', () => {
    // Most Chinese or Japanese characters take 3 bytes in UTF-8.
    const page = '漢'.repeat(30000)
    const messages = [user(page), answer(page), user(page), answer(page), user('次は？')]
    const sent = buildAIChatMessages(messages, { maxChars: 1000000 })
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
      const sent = buildAIChatMessages(messages, { maxChars: 1000000 })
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

  test('one that never started says why', () => {
    const waiting = createAIAnswerMessage()
    const [failed] = failAIAnswer([waiting], waiting.id, 'ERR_NO_ROUTE', 'not-enough-memory')
    assert.equal(failed.status, 'error')
    assert.equal(failed.error, 'ERR_NO_ROUTE')
    assert.equal(failed.reason, 'not-enough-memory')
    const [unknown] = failAIAnswer([waiting], waiting.id, undefined, 'Not A Reason!')
    assert.equal(unknown.error, 'FAILED')
    assert.equal(unknown.reason, '')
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
    assert.equal(started.model, 'Qwen3.5-0.8B')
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
    assert.equal(result.message.model, 'Qwen3-8B')
    // A read without a route keeps it; a route without a choice keeps the one planned on.
    result = applyAIChatRead(result.message, { ok: true, text: '!', next: 3, done: false }, 2)
    assert.equal(result.message.model, 'Qwen3-8B')
    assert.equal(applyAIChatRead(started, { ok: true, text: 'Hi', next: 2, route: { ...route, choice: undefined } }, 0).message.model, 'Qwen3.5-0.8B')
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

  test('says each step in plain words while it searches', () => {
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'queries' })), 'Searching the web')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'searching', queries: ['cheetah speed', 'falcon dive'] })), 'Searching the web: cheetah speed, falcon dive')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'reading', sources })), 'Reading 2 pages')
    assert.equal(describeAISearchStep(shapeAISearch({ step: 'reading', sources: sources.slice(0, 1) })), 'Reading 1 page')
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
})

describe('the new chat, the Thinking line and what is beside an answer', () => {
  test('the new chat offers four things to ask, says where chats go, and the VPN line only with the web', () => {
    const picked = pickAISuggestions(4, () => 0.5)
    assert.equal(picked.length, 4)
    assert.equal(new Set(picked.map((item) => item.prompt)).size, 4)
    assert.ok(AI_SUGGESTIONS.length >= 8)
    assert.equal(aiStartTitle({ web: true }), 'Search or chat')
    assert.equal(aiStartTitle({ web: false }), 'Ask anything')
    assert.equal(aiStartTitle({ incognito: true, web: true }), 'Incognito chat')
    assert.match(aiTrustLine({ web: true }), /DuckDuckGo/)
    assert.match(aiTrustLine({ web: true }), /A VPN app hides your IP address from them\./)
    // Short: where chats stay, and one line more with the web.
    assert.equal(aiTrustLine({ web: false }), 'Chats stay on your devices.')
    assert.ok(aiTrustLine({ web: true }).length < 140)
    assert.doesNotMatch(aiTrustLine({ web: false }), /VPN|DuckDuckGo/)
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
    assert.equal(aiSystemText({}), '')
    assert.equal(aiSystemText({ memory: ' Likes tea. ' }), 'Likes tea.')
    assert.equal(aiSystemText({ ask: 'first', memory: 'Likes tea.' }), `${AI_ASK_FIRST}\n\nLikes tea.`)
    assert.equal(aiSystemText({ ask: 'answer' }), AI_ANSWER_NOW)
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
    assert.equal(aiThinkingLabel(auto.model, { live: true }), 'Thinking… · Qwen3.5 4B')
    // No route yet: the model it was planned on.
    assert.equal(applyAIChatRead(answer, { ok: true, text: '', next: 0 }, 0).message.model, 'Gemma 3 1B')
  })

  test('Thinking names the model that answers, never Automatic', () => {
    assert.equal(aiThinkingLabel('Qwen3.5 0.8B'), 'Thinking · Qwen3.5 0.8B')
    assert.equal(aiThinkingLabel('Qwen3.5 0.8B', { live: true }), 'Thinking… · Qwen3.5 0.8B')
    assert.equal(aiThinkingLabel(''), 'Thinking')
    assert.doesNotMatch(aiThinkingLabel(''), /Automatic/)
  })

  test('a text model asked for a picture or audio says so and points to Settings > Local AI', () => {
    assert.match(describeAIGenerate(), /^This model writes text\. It can't make pictures or audio\./)
    assert.match(describeAIGenerate(), /Settings > Local AI/)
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
