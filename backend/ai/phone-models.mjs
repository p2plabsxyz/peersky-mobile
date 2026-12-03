// The models this phone recommends (models.mjs downloads them), and the name
// the phone gives a model: the SDK's (modelName), the one PeerSky Desktop
// gives it too, with this list. Plain JavaScript with no Node module, so the
// app names models with it too (app/settings/ai-state.mjs), and a model reads
// the same wherever it runs.

import { modelName as sdkModelName, modelNames as sdkModelNames, nameOfModelFile } from '@p2plabs/peer-llm/model-name'

export { nameOfModelFile }

const MiB = 1024 ** 2

// minMemory: the least memory the phone must be able to give a model for it
// to be offered. It is what the mesh plans a run on this phone with
// (engine.mjs, phoneNeed: the SDK's memoryNeed for how llama.rn runs it, read
// from each file's header): the weights, 8192 tokens of context, buffers for
// prompts read 128 tokens at a time and 256 MiB for llama.cpp. A model
// offered on less would download, then never be given a run.
// prefer: Settings recommends the largest of these that fits (Qwen3.5 gives
// the best answers for its size), and the largest of the others only when
// none of these fits.
// Licenses: Qwen3.5 and SmolLM2 Apache 2.0, Gemma 3 the Gemma Terms of Use.
export const PHONE_MODELS = Object.freeze([
  {
    id: 'b1baabd6b729e4041822220d3e648e00d99cac5df86b10dffb77bcccf0688e39',
    name: 'Gemma 3 270M',
    quant: 'Q4_K_M',
    repo: 'unsloth/gemma-3-270m-it-GGUF',
    revision: 'c90975dbd40c0c7b275fefaae758c3415c906238',
    file: 'gemma-3-270m-it-Q4_K_M.gguf',
    bytes: 253115424,
    minMemory: 764 * MiB
  },
  {
    id: '2fa3f013dcdd7b99f9b237717fa0b12d75bbb89984cc1274be1471a465bac9c2',
    name: 'SmolLM2 360M',
    quant: 'Q4_K_M',
    repo: 'bartowski/SmolLM2-360M-Instruct-GGUF',
    revision: '7be6f65f1db715fe5dc5a4634c0d459b4eed42ec',
    file: 'SmolLM2-360M-Instruct-Q4_K_M.gguf',
    bytes: 270590880,
    minMemory: 857 * MiB
  },
  {
    id: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517',
    name: 'Qwen3.5 0.8B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-0.8B-GGUF',
    revision: '6ab461498e2023f6e3c1baea90a8f0fe38ab64d0',
    file: 'Qwen3.5-0.8B-Q4_K_M.gguf',
    bytes: 532517120,
    minMemory: 971 * MiB,
    prefer: true
  },
  {
    id: '8270790f3ab69fdfe860b7b64008d9a19986d8df7e407bb018184caa08798ebd',
    name: 'Gemma 3 1B',
    quant: 'Q4_K_M',
    repo: 'unsloth/gemma-3-1b-it-GGUF',
    revision: 'f0b45be0aac41bd6a100a4b5734cad5f67255bfb',
    file: 'gemma-3-1b-it-Q4_K_M.gguf',
    bytes: 806058272,
    minMemory: 1355 * MiB
  },
  {
    id: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223',
    name: 'Qwen3.5 2B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-2B-GGUF',
    revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae',
    file: 'Qwen3.5-2B-Q4_K_M.gguf',
    bytes: 1280835840,
    minMemory: 1685 * MiB,
    prefer: true
  },
  {
    id: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    name: 'Qwen3.5 4B',
    quant: 'Q4_K_M',
    repo: 'unsloth/Qwen3.5-4B-GGUF',
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523',
    file: 'Qwen3.5-4B-Q4_K_M.gguf',
    bytes: 2740937888,
    minMemory: 3237 * MiB,
    prefer: true
  }
].map((model) => Object.freeze(model)))

export function catalogModel (id, catalog = PHONE_MODELS) {
  return catalog.find((model) => model.id === id) || null
}

/**
 * A chat model's name as this phone shows it, wherever the model runs: the
 * name the phone gives the same file (its id is the file's SHA-256 on every
 * device), else the name the way the phone names a file it downloads. A
 * computer names a model by its file, so "Qwen3.5-0.8B-Q4_K_M" there reads
 * "Qwen3.5 0.8B" here, as the phone's own copy does. '' with no name.
 * @param {{ id?: unknown, name?: unknown }} model
 */
export function modelName (model) {
  return sdkModelName(model, PHONE_MODELS)
}

/**
 * modelName for each model of a list, with the quant after a name two of
 * them share, as Settings names a model: two files of one model read
 * "Qwen3.5 4B Q4_K_M" and "Qwen3.5 4B Q8_0".
 * @param {Array<{ id?: unknown, name?: unknown, quant?: unknown }>} models
 */
export function modelNames (models) {
  return sdkModelNames(models, PHONE_MODELS)
}
