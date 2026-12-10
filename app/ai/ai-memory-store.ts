import { callBackend } from '../backend'
import { createAIChatHistory } from './ai-chats.mjs'
import { createAIMemory } from './ai-memory.mjs'
import { readAISettings } from './ai-setting'

// The one memory AI Chat and P2PMD share (ai-memory.mjs), on while the
// person has it on in Settings > Local AI, and AI Chat's past chats
// (ai-chats.mjs), kept while it is on.
const memory = createAIMemory((command: number, payload: object) => callBackend(command, payload))
const chats = createAIChatHistory((command: number, payload: object) => callBackend(command, payload))

export function getAIMemory () {
  return memory
}

export function getAIChatHistory () {
  return chats
}

export function isAIMemoryOn () {
  return readAISettings().memory === true
}
