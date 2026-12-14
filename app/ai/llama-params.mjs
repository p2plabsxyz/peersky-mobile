// The plain parts of the phone's engine (ai-engine-host.ts), kept apart so
// they can be tested: what llama.rn is asked for a chat the mesh sends, how
// its tokens become the pieces the backend reads, and how it reports the end.
// The mesh cleaned the request already (@p2plabs/peer-llm lib/body.js); this
// takes only what llama.rn understands.

const MAX_PREDICT = 32768
const DEFAULT_PREDICT = 2048
// llama.rn keeps a context's sampling from one run to the next: a value a
// run leaves out is the one the run before it had. After the web search
// asked for its queries at temperature 0, the answer after it, which named
// none, ran at 0 too, and a small model at 0 loops. So every run names each
// one: as the request has it, else as llama.cpp starts with it. The phone's
// engine has already put in what the model's makers say to run it with
// (backend/ai/sampling.mjs).
const SAMPLING = Object.freeze({
  temperature: 0.8,
  top_k: 40,
  top_p: 0.95,
  min_p: 0.05,
  penalty_last_n: 64,
  penalty_repeat: 1,
  penalty_freq: 0,
  penalty_present: 0
})
// What a run with a raw prompt keeps of a chat's params (ai-engine-host.ts).
export const RAW_PARAMS = Object.freeze(['n_predict', ...Object.keys(SAMPLING), 'seed'])
const ROLES = new Set(['system', 'user', 'assistant', 'tool'])
const MODEL_FILE = /\.gguf$/i

/**
 * llama.rn completion params for a 'chat' or 'completion' body. A request
 * with pictures is refused: the phone's models read text only.
 */
export function llamaParams (kind, body = {}, { contextLength = 8192 } = {}) {
  const params = {}
  if (kind === 'completion') {
    if (typeof body.prompt !== 'string' || !body.prompt) throw codeError('ERR_BAD_REQUEST', 'A completion needs a prompt')
    params.prompt = body.prompt
  } else {
    if (!Array.isArray(body.messages) || body.messages.length === 0) throw codeError('ERR_BAD_REQUEST', 'A chat needs messages')
    params.messages = body.messages.map(chatMessage)
    params.jinja = true
    // Thinking goes to reasoning_content, apart from the answer.
    params.reasoning_format = 'auto'
    const thinking = body.chat_template_kwargs?.enable_thinking
    if (typeof thinking === 'boolean') {
      params.enable_thinking = thinking
      params.chat_template_kwargs = { enable_thinking: thinking }
    }
    if (Array.isArray(body.tools) && body.tools.length > 0) {
      params.tools = body.tools
      if (body.tool_choice !== undefined) params.tool_choice = typeof body.tool_choice === 'string' ? body.tool_choice : JSON.stringify(body.tool_choice)
      if (typeof body.parallel_tool_calls === 'boolean') params.parallel_tool_calls = body.parallel_tool_calls
    }
  }
  const asked = Number.isInteger(body.max_tokens) && body.max_tokens > 0 ? body.max_tokens : DEFAULT_PREDICT
  params.n_predict = Math.min(asked, MAX_PREDICT, Math.max(1, contextLength))
  Object.assign(params, SAMPLING)
  copyNumber(body, params, 'temperature', 'temperature')
  copyNumber(body, params, 'top_p', 'top_p')
  copyNumber(body, params, 'top_k', 'top_k')
  copyNumber(body, params, 'min_p', 'min_p')
  copyNumber(body, params, 'presence_penalty', 'penalty_present')
  copyNumber(body, params, 'frequency_penalty', 'penalty_freq')
  copyNumber(body, params, 'repeat_penalty', 'penalty_repeat')
  if (Number.isInteger(body.seed) && body.seed >= 0) params.seed = body.seed
  if (Array.isArray(body.stop)) {
    const stop = body.stop.filter((s) => typeof s === 'string' && s.length > 0).slice(0, 8)
    if (stop.length > 0) params.stop = stop
  }
  const format = body.response_format
  if (format && typeof format === 'object' && (format.type === 'json_object' || format.type === 'json_schema')) {
    params.response_format = format
  }
  return params
}

function chatMessage (message) {
  const role = ROLES.has(message?.role) ? message.role : 'user'
  const out = { role, content: messageText(message?.content) }
  if (role === 'assistant') {
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) out.tool_calls = message.tool_calls
    if (typeof message.reasoning_content === 'string' && message.reasoning_content) out.reasoning_content = message.reasoning_content
  }
  if (role === 'tool' && typeof message.tool_call_id === 'string') out.tool_call_id = message.tool_call_id
  return out
}

function messageText (content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (part?.type === 'image_url' || part?.type === 'input_audio') {
      throw codeError('ERR_BAD_REQUEST', 'The model on this phone reads text only')
    }
    if (part?.type === 'text' && typeof part.text === 'string') parts.push(part.text)
  }
  return parts.join('\n')
}

function copyNumber (from, to, key, name) {
  if (typeof from[key] === 'number' && Number.isFinite(from[key])) to[name] = from[key]
}

/**
 * Turns llama.rn's token callbacks into what is new each time. It reports
 * the answer and the thinking parsed so far, each whole, so only what came
 * past the last report is new. Without a parsed answer, the raw piece is.
 */
export function createDeltaTracker () {
  let content = ''
  let reasoning = ''
  let parsed = false

  function next (seen, now) {
    if (typeof now !== 'string' || now.length <= seen.length || !now.startsWith(seen)) return ['', seen]
    return [now.slice(seen.length), now]
  }

  return {
    push (data = {}) {
      const out = { content: '', reasoning: '' }
      if (typeof data.content === 'string' || typeof data.reasoning_content === 'string') {
        parsed = true
        ;[out.content, content] = next(content, data.content ?? content)
        ;[out.reasoning, reasoning] = next(reasoning, data.reasoning_content ?? reasoning)
      } else if (!parsed && typeof data.token === 'string') {
        out.content = data.token
        content += data.token
      }
      return out
    },
    // What the final result has that the callbacks did not give.
    finish (result = {}) {
      const out = { content: '', reasoning: '' }
      if (typeof result.content === 'string') [out.content, content] = next(content, result.content)
      if (typeof result.reasoning_content === 'string') [out.reasoning, reasoning] = next(reasoning, result.reasoning_content)
      return out
    }
  }
}

/**
 * A chat that ends with the assistant's own message: the mesh sends one to
 * carry an answer on from a device that stopped part way, and the answer
 * goes on from it, as llama.cpp's assistant prefill does on a computer.
 * Its text and reasoning so far, or null for any other request.
 */
export function continuation (kind, body = {}) {
  if (kind !== 'chat' || !Array.isArray(body.messages) || body.messages.length < 2) return null
  const last = body.messages[body.messages.length - 1]
  if (last?.role !== 'assistant' || (Array.isArray(last.tool_calls) && last.tool_calls.length > 0)) return null
  let content = ''
  try {
    content = messageText(last.content)
  } catch {
    return null
  }
  const reasoning = typeof last.reasoning_content === 'string' ? last.reasoning_content : ''
  if (!content && !reasoning) return null
  return { content, reasoning }
}

/**
 * The prompt that goes on from an answer: the chat before it as llama.rn's
 * template writes it, the assistant's turn as it begins (formatted is
 * getFormattedChat's result for the messages before it, with the
 * generation prompt), then the answer so far. With text, a reasoning block
 * the turn opened is closed first; with reasoning only, the new tokens go
 * on inside it. { prompt, thinking }, thinking when they start in the
 * reasoning; null when the template's output cannot be read that way.
 */
export function continuationPrompt (formatted, { content = '', reasoning = '' } = {}) {
  const prompt = typeof formatted?.prompt === 'string' ? formatted.prompt : ''
  const opening = typeof formatted?.generation_prompt === 'string' ? formatted.generation_prompt : ''
  if (!prompt || !prompt.endsWith(opening)) return null
  const start = typeof formatted.thinking_start_tag === 'string' ? formatted.thinking_start_tag.trim() : ''
  const end = typeof formatted.thinking_end_tag === 'string' ? formatted.thinking_end_tag.trim() : ''
  // The turn opens a reasoning block for the model to fill.
  const open = !!start && !!end && (formatted.thinking_forced_open === true || opening.trimEnd().endsWith(start))
  if (content) {
    const thought = open ? reasoning.replace(/\s+$/, '') + '\n' + end + '\n\n' : ''
    return { prompt: prompt + thought + content, thinking: false }
  }
  if (open) return { prompt: prompt + reasoning, thinking: true }
  if (start && end) return { prompt: prompt + start + '\n' + reasoning, thinking: true }
  return null
}

/**
 * Whether a chat's prompt, as llama.rn's template writes it (formatted is
 * getFormattedChat's result, with the generation prompt), leaves a
 * reasoning block open for the model to fill, as DeepSeek R1's does: the
 * last reasoning tag in it is an opening one. The model then writes no
 * opening tag of its own, and the backend holds the answer's first text
 * until it is known whether it is thinking (backend/ai/engine.mjs).
 */
export function leavesThinkingOpen (formatted) {
  if (!formatted || typeof formatted !== 'object') return false
  if (formatted.thinking_forced_open === true) return true
  const prompt = typeof formatted.prompt === 'string' ? formatted.prompt.slice(-2000).toLowerCase() : ''
  const tag = (value, fallback) => (typeof value === 'string' && value.trim() ? value.trim() : fallback).toLowerCase()
  const opened = prompt.lastIndexOf(tag(formatted.thinking_start_tag, '<think>'))
  return opened !== -1 && opened > prompt.lastIndexOf(tag(formatted.thinking_end_tag, '</think>'))
}

/**
 * Splits what a continuation run writes, raw tokens, into reasoning and
 * text: inside the reasoning until its end tag, then text, without the
 * blank lines a template puts after the tag. A piece that may be the start
 * of the tag waits for the next one.
 */
export function createContinuationTracker ({ thinking = false, end = '' } = {}) {
  const tag = String(end || '').trim()
  let inside = thinking && !!tag
  let held = ''
  let lead = false
  function take (text, final) {
    const out = { content: '', reasoning: '' }
    if (!inside) {
      if (lead) {
        text = text.replace(/^\s+/, '')
        if (text) lead = false
      }
      out.content = text
      return out
    }
    held += text
    const at = held.indexOf(tag)
    if (at >= 0) {
      out.reasoning = held.slice(0, at)
      const rest = held.slice(at + tag.length)
      held = ''
      inside = false
      lead = true
      out.content = take(rest, final).content
      return out
    }
    // Hold back what could be the start of the tag.
    const keep = final ? 0 : Math.min(held.length, tag.length - 1)
    let cut = held.length - keep
    while (cut < held.length && !tag.startsWith(held.slice(cut))) cut++
    out.reasoning = held.slice(0, cut)
    held = held.slice(cut)
    return out
  }
  return {
    push (data = {}) {
      return take(typeof data.token === 'string' ? data.token : '', false)
    },
    finish () {
      return take('', true)
    }
  }
}

/** The end of a run, as the mesh reads it from an engine. */
export function llamaResult (result = {}) {
  const calls = Array.isArray(result.tool_calls)
    ? result.tool_calls
      .filter((call) => call && typeof call === 'object' && call.function && typeof call.function.name === 'string')
      .map((call) => ({
        ...(typeof call.id === 'string' ? { id: call.id } : {}),
        type: 'function',
        function: { name: call.function.name, arguments: typeof call.function.arguments === 'string' ? call.function.arguments : '{}' }
      }))
    : []
  const prompt = int(result.tokens_evaluated)
  const completion = int(result.tokens_predicted)
  const timings = result.timings && typeof result.timings === 'object' ? result.timings : {}
  let finish = 'stop'
  if (calls.length > 0) finish = 'tool_calls'
  else if (result.stopped_limit || result.context_full || result.truncated) finish = 'length'
  return {
    finish_reason: finish,
    usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
    timings: {
      prompt_n: int(timings.prompt_n),
      prompt_ms: num(timings.prompt_ms),
      prompt_per_second: num(timings.prompt_per_second),
      predicted_n: int(timings.predicted_n),
      predicted_ms: num(timings.predicted_ms),
      predicted_per_second: num(timings.predicted_per_second)
    },
    ...(calls.length > 0 ? { tool_calls: calls } : {})
  }
}

/** Only a .gguf file in the folder the backend downloads models to. */
export function isModelPath (path, folder) {
  if (typeof path !== 'string' || typeof folder !== 'string' || !folder) return false
  const base = folder.replace(/\/+$/, '') + '/'
  if (!path.startsWith(base) || !MODEL_FILE.test(path)) return false
  const rest = path.slice(base.length)
  return rest.split('/').every((part) => part && part !== '.' && part !== '..')
}

function int (value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}

function num (value) {
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : 0
}

function codeError (code, message) {
  const error = new Error(message)
  error.code = code
  return error
}
