import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  aiError,
  ChatStream,
  cleanMessages,
  cleanWait,
  cleanModelRef,
  errorReply,
  isStreamId,
  MAX_CHAT_BYTES,
  MAX_CHAT_MESSAGES,
  MAX_READ_WAIT_MS,
  MAX_REPLY_CHARS,
  readWait,
  REQUEST_ROOM
} from '../../backend/ai/chat.mjs'

const ID = 'ab'.repeat(16)

function codeOf (fn) {
  try {
    fn()
  } catch (error) {
    return error.code
  }
  return null
}

describe('AI chat messages from the app', () => {
  it('keeps roles and text only', () => {
    const messages = [
      { role: 'system', content: 'Be brief.', extra: 1 },
      { role: 'user', content: 'Hi', name: 'me' },
      { role: 'assistant', content: '' }
    ]
    assert.deepEqual(cleanMessages(messages), [
      { role: 'system', content: 'Be brief.' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: '' }
    ])
  })

  it('refuses what is not a chat', () => {
    for (const messages of [undefined, null, 'hi', [], {}, [null], [['user', 'hi']]]) {
      assert.equal(codeOf(() => cleanMessages(messages)), 'ERR_BAD_REQUEST', JSON.stringify(messages))
    }
    for (const message of [{ role: 'tool', content: 'x' }, { role: 'USER', content: 'x' }, { role: 'user' }, { role: 'user', content: 5 }, { role: 'user', content: [{ type: 'text', text: 'x' }] }]) {
      assert.equal(codeOf(() => cleanMessages([message])), 'ERR_BAD_REQUEST', JSON.stringify(message))
    }
  })

  it('holds a chat to 200 messages and to what one request can carry', () => {
    const one = { role: 'user', content: 'x' }
    assert.equal(cleanMessages(new Array(MAX_CHAT_MESSAGES).fill(one)).length, 200)
    assert.equal(codeOf(() => cleanMessages(new Array(MAX_CHAT_MESSAGES + 1).fill(one))), 'ERR_TOO_LARGE')

    // 256 KiB of JSON as it is sent, less room for the rest of the request.
    assert.equal(MAX_CHAT_BYTES, 256 * 1024)
    const room = MAX_CHAT_BYTES - REQUEST_ROOM - JSON.stringify([{ role: 'user', content: '' }]).length
    assert.equal(cleanMessages([{ role: 'user', content: 'x'.repeat(room) }]).length, 1)
    assert.equal(codeOf(() => cleanMessages([{ role: 'user', content: 'x'.repeat(room + 1) }])), 'ERR_TOO_LARGE')
    // Counted as sent: an emoji is four bytes, a line break two once escaped.
    assert.equal(codeOf(() => cleanMessages([{ role: 'user', content: '😀'.repeat(room / 4 + 1) }])), 'ERR_TOO_LARGE')
    assert.equal(codeOf(() => cleanMessages([{ role: 'user', content: '\n'.repeat(room / 2 + 1) }])), 'ERR_TOO_LARGE')
    assert.equal(cleanMessages([{ role: 'user', content: '\n'.repeat(room / 2 - 1) }]).length, 1)
    assert.equal(codeOf(() => cleanMessages([
      { role: 'user', content: 'x'.repeat(room / 2) },
      { role: 'assistant', content: 'x'.repeat(room / 2) }
    ])), 'ERR_TOO_LARGE')
    // Huge text is turned away before any of it is encoded.
    assert.equal(codeOf(() => cleanMessages([{ role: 'user', content: 'x'.repeat(MAX_CHAT_BYTES + 1) }, 5])), 'ERR_TOO_LARGE')
  })

  it('takes a model by id, name or alias, or none', () => {
    assert.equal(cleanModelRef(undefined), undefined)
    assert.equal(cleanModelRef(null), undefined)
    assert.equal(cleanModelRef(''), undefined)
    assert.equal(cleanModelRef(' qwen3.5:0.8b '), 'qwen3.5:0.8b')
    assert.equal(cleanModelRef({ id: 'c'.repeat(64), name: 'x' }), 'c'.repeat(64))
    for (const model of [5, '   ', 'x'.repeat(257), {}, { id: 5 }, ['x']]) {
      assert.equal(codeOf(() => cleanModelRef(model)), 'ERR_BAD_REQUEST', JSON.stringify(model))
    }
  })

  it('waits at most ten seconds for a read', () => {
    assert.equal(readWait(undefined), 0)
    assert.equal(readWait(-5), 0)
    assert.equal(readWait('500'), 0)
    assert.equal(readWait(250.7), 250)
    assert.equal(readWait(60000), MAX_READ_WAIT_MS)
    assert.equal(MAX_READ_WAIT_MS, 10000)
  })

  it('tells the app a code, a message and a reason', () => {
    assert.deepEqual(errorReply(aiError('ERR_NO_ROUTE', 'No device', { reason: 'no-model' })), {
      ok: false, code: 'ERR_NO_ROUTE', error: 'No device', reason: 'no-model'
    })
    assert.deepEqual(errorReply(new TypeError('x is not a function')), { ok: false, code: 'ERR_FAILED', error: 'x is not a function' })
    assert.equal(errorReply(Object.assign(new Error('Locked'), { code: 'SEALED_FILE_LOCKED' })).code, 'SEALED_FILE_LOCKED')
    // The scheduler's finer reason, for the app to word.
    assert.deepEqual(errorReply(aiError('ERR_NO_ROUTE', 'Too far', { reason: 'not-enough-memory', cause: 'latency' })), {
      ok: false, code: 'ERR_NO_ROUTE', error: 'Too far', reason: 'not-enough-memory', cause: 'latency'
    })
    // A device that has a model but lends nothing now, and why.
    assert.deepEqual(errorReply(aiError('ERR_NO_ROUTE', 'Not lending', { reason: 'no-model', cause: 'not-lending', device: 'Studio', why: 'battery' })), {
      ok: false, code: 'ERR_NO_ROUTE', error: 'Not lending', reason: 'no-model', cause: 'not-lending', device: 'Studio', why: 'battery'
    })
    assert.equal(errorReply(aiError('ERR_NO_ROUTE', 'x', { device: 'S'.repeat(500) })).device.length, 64)
    assert.equal('why' in errorReply(aiError('ERR_NO_ROUTE', 'x', { why: 'On Fire' })), false)
    // An error's own cause is an error, never sent.
    assert.equal('cause' in errorReply(Object.assign(new Error('Locked'), { code: 'SEALED_FILE_LOCKED', cause: new Error('Not opened') })), false)
    assert.equal('reason' in errorReply(aiError('ERR_NO_ROUTE', 'x', { reason: 'Not A Reason' })), false)
    assert.equal(errorReply(Object.assign(new Error('?'), { code: 'not a code' })).code, 'ERR_FAILED')
    assert.equal(errorReply('plain').error, 'It did not work')
  })

  it('names replies with 16 random bytes', () => {
    assert.equal(isStreamId(ID), true)
    for (const id of [undefined, '', 'AB'.repeat(16), 'ab'.repeat(15), 'ab'.repeat(32), 42]) assert.equal(isStreamId(id), false)
  })
})

describe('an AI reply read by offset', () => {
  it('gives the same answer for the same offset and only what is new for the next', () => {
    const stream = new ChatStream(ID)
    stream.append('reasoning', 'Think')
    stream.append('reasoning', 'ing.')
    stream.append('text', 'Hello')
    const first = stream.read(0)
    assert.deepEqual(first, { text: 'Hello', reasoning: 'Thinking.', next: 14, done: false, route: null, error: null, finish: null, usage: null })
    assert.deepEqual(stream.read(0), first)
    stream.append('text', ', phone')
    const second = stream.read(first.next)
    assert.equal(second.text, ', phone')
    assert.equal(second.reasoning, '')
    assert.equal(second.next, 21)
    // Two kinds in turn stay in order, and a read can start inside one.
    stream.append('reasoning', ' More.')
    stream.append('text', '!')
    assert.equal(stream.segments.length, 4)
    assert.deepEqual([stream.read(16).text, stream.read(16).reasoning], ['phone!', ' More.'])
    assert.deepEqual([stream.read(stream.length).text, stream.read(stream.length).reasoning], ['', ''])
  })

  it('ends with how it finished and the route, or with an error', () => {
    const stream = new ChatStream(ID)
    const route = { mode: 'delegate', executor: 'e'.repeat(64), executorName: 'Studio Mac', local: false, stages: [] }
    stream.setRoute(route)
    stream.append('text', 'Hi')
    stream.end({ finish_reason: 'length', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, route: { ...route, served: { mode: 'delegate' } } })
    const read = stream.read(0)
    assert.equal(read.done, true)
    assert.equal(read.finish, 'length')
    assert.equal(read.usage.total_tokens, 2)
    assert.equal(read.route.served.mode, 'delegate')
    // Nothing comes after the end.
    stream.append('text', 'more')
    stream.fail('ERR_FAILED', 'late')
    assert.equal(stream.read(0).text, 'Hi')
    assert.equal(stream.read(0).error, null)

    const failed = new ChatStream(ID)
    failed.fail('ERR_PEER_GONE', 'The other device went away')
    assert.deepEqual(failed.read(0).error, { code: 'ERR_PEER_GONE', message: 'The other device went away' })
  })

  it('says when another device carried it on, with nothing of that in the text', async () => {
    const stream = new ChatStream(ID)
    const from = 'a'.repeat(64)
    const to = 'b'.repeat(64)
    stream.append('text', 'One, two,')
    const reading = stream.wait(stream.length, 5000)
    stream.recover({ from, fromName: 'Studio Mac', to, toName: 'Laptop', afterTokens: 4, code: 'ERR_PEER_GONE' })
    // A read waiting for more hears of it.
    await reading
    stream.append('text', ' three.')
    const moved = { from, fromName: 'Studio Mac', to, toName: 'Laptop', afterTokens: 4, code: 'ERR_PEER_GONE' }
    assert.deepEqual(stream.read(0), { text: 'One, two, three.', reasoning: '', next: 16, done: false, route: null, error: null, finish: null, usage: null, recovered: [moved] })
    // From any offset, as the route is; a copy each time.
    assert.deepEqual(stream.read(16).recovered, [moved])
    stream.read(0).recovered[0].toName = 'changed'
    assert.equal(stream.read(0).recovered[0].toName, 'Laptop')
    // A reply that never moved has no list at all.
    assert.equal('recovered' in new ChatStream(ID).read(0), false)
  })

  it('says why it waits before it starts, by the person\'s devices\' names, and never a stranger\'s', async () => {
    const stream = new ChatStream(ID)
    const own = (id) => id === 'a'.repeat(64)
    const read = stream.wait(0, 5000)
    stream.setWaiting({ reason: 'busy', ahead: 0, why: 'memory', devices: [{ id: 'a'.repeat(64), name: 'Studio Mac', why: 'memory', bytes: 9 }, { id: 'b'.repeat(64), name: 'Device bbbbbb', why: 'memory' }], secret: 1 }, own)
    // A read waiting for more hears it at once.
    await read
    assert.deepEqual(stream.read(0).waiting, { reason: 'busy', ahead: 0, why: 'memory', devices: [{ name: 'Studio Mac', why: 'memory' }] })
    // Only a stranger busy: no name and no why, just that it waits.
    stream.setWaiting({ reason: 'busy', ahead: 0, why: 'memory', devices: [{ id: 'b'.repeat(64), name: 'Device bbbbbb' }] }, own)
    assert.deepEqual(stream.read(0).waiting, { reason: 'busy', ahead: 0 })
    stream.setWaiting(false, own)
    assert.equal('waiting' in stream.read(0), false)
    // The text starting ends a wait too.
    stream.setWaiting({ reason: 'memory', ahead: 2 }, own)
    stream.append('text', 'Hi')
    assert.equal('waiting' in stream.read(0), false)
    assert.deepEqual(cleanWait({ reason: 'odd', ahead: -1, devices: 'x' }), { reason: 'memory', ahead: 0 })
    assert.equal(cleanWait(null), null)
    // The mesh's word that the device running it went quiet keeps its
    // reason, and comes in the middle of an answer too: the words stay.
    assert.deepEqual(cleanWait({ reason: 'silent', ahead: 0, devices: [{ id: 'x', name: 'Laptop' }] }), { reason: 'silent', ahead: 0, devices: [{ name: 'Laptop' }] })
    stream.setWaiting({ reason: 'silent', ahead: 0, devices: [{ id: 'a'.repeat(64), name: 'Laptop' }] }, null)
    const quiet = stream.read(0)
    assert.equal(quiet.waiting.reason, 'silent')
    assert.equal(quiet.text.endsWith('Hi'), true)
    stream.append('text', ' there')
    assert.equal('waiting' in stream.read(0), false)
  })

  it('ends a wait for memory with why, and the devices it waited on', () => {
    const stream = new ChatStream(ID)
    stream.setWaiting({ reason: 'busy', ahead: 0, why: 'memory', devices: [{ id: 'a'.repeat(64), name: 'Studio Mac', why: 'memory' }] }, () => true)
    stream.fail('ERR_BUSY', 'Studio Mac is short of memory: close some apps there, or pick a smaller model', 'memory')
    const ended = stream.read(0)
    assert.deepEqual(ended.error, { code: 'ERR_BUSY', message: 'Studio Mac is short of memory: close some apps there, or pick a smaller model', why: 'memory', devices: ['Studio Mac'] })
    assert.equal('waiting' in ended, false)
    // Any other failure says no why.
    const other = new ChatStream(ID)
    other.fail('ERR_TIMEOUT', 'Too slow', 'memory')
    assert.deepEqual(other.read(0).error, { code: 'ERR_TIMEOUT', message: 'Too slow' })
  })

  it('keeps only what a move may say, a few of them, and none once it is over', () => {
    const stream = new ChatStream(ID)
    stream.recover({ from: '../etc', fromName: 'x'.repeat(100), to: 'B'.repeat(64), toName: 7, afterTokens: -1, code: 'not a code', extra: 'dropped' })
    assert.deepEqual(stream.read(0).recovered, [{ from: '', fromName: 'x'.repeat(64), to: '', toName: '', afterTokens: 0, code: '' }])
    for (const odd of [null, 'Laptop', ['a'], 5]) stream.recover(odd)
    assert.equal(stream.read(0).recovered.length, 1)
    for (let i = 0; i < 10; i++) stream.recover({ to: 'c'.repeat(64), toName: `Device ${i}` })
    assert.equal(stream.read(0).recovered.length, 4)
    const ended = new ChatStream(ID)
    ended.end({})
    ended.recover({ to: 'c'.repeat(64), toName: 'Late' })
    assert.equal('recovered' in ended.read(0), false)
  })

  it('stops its run, and keeps the first reason it stopped', () => {
    const stream = new ChatStream(ID)
    let aborted = 0
    stream.signal.addEventListener('abort', () => aborted++)
    stream.stop('ERR_AI_DISABLED', 'AI was turned off')
    stream.stop('ERR_ABORTED', 'Stopped')
    assert.equal(aborted, 1)
    assert.equal(stream.read(0).error.code, 'ERR_AI_DISABLED')
    assert.equal(stream.live, false)
  })

  it('stops a reply that grows past its limit', () => {
    const stream = new ChatStream(ID)
    stream.append('text', 'x'.repeat(MAX_REPLY_CHARS - 1))
    stream.append('text', 'yy')
    assert.equal(stream.done, true)
    assert.equal(stream.signal.aborted, true)
    assert.equal(stream.read(0).error.code, 'ERR_TOO_LARGE')
    assert.equal(stream.length, MAX_REPLY_CHARS - 1)
  })

  it('wakes a waiting read for more, for the end, or after the wait', async () => {
    const stream = new ChatStream(ID)
    const started = Date.now()
    await stream.wait(0, 50)
    assert.ok(Date.now() - started >= 40)

    const waiting = stream.wait(0, 5000)
    setTimeout(() => stream.append('text', 'a'), 20)
    await waiting
    assert.equal(stream.read(0).text, 'a')
    assert.equal(stream.waiters.size, 0)

    const ending = stream.wait(1, 5000)
    setTimeout(() => stream.end({}), 20)
    await ending
    assert.equal(stream.read(1).done, true)
    // Done or behind: no wait at all.
    await stream.wait(1, 5000)
    await new ChatStream(ID).wait(0, 0)
  })

  it('keeps when it was last read', () => {
    let time = 1000
    const stream = new ChatStream(ID, { now: () => time })
    assert.equal(stream.touched, 1000)
    time = 5000
    stream.touch()
    assert.equal(stream.touched, 5000)
  })
})
