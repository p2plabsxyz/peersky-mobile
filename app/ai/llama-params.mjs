// The plain parts of the phone's engine (ai-engine-host.ts), kept apart so
// they can be tested: what llama.rn is asked for a chat the mesh sends, how
// its tokens become the pieces the backend reads, and how it reports the end.
// The mesh cleaned the request already (@p2plabs/peer-llm lib/body.js); this
// takes only what llama.rn understands.

const MAX_PREDICT = 32768
const DEFAULT_PREDICT = 2048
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
