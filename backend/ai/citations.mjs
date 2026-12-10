// A web answer's citations ([4], (Source: [4]), the sources listed after
// it), out of what memory keeps and reads: the SDK's withoutCitations, the
// one PeerSky Desktop and the peer-llm chat use. Plain JavaScript with no
// Node module, so the app reads its memory with it too (app/ai/ai-memory.mjs),
// as it names models with phone-models.mjs: the app never imports the SDK.

export { withoutCitations } from '@p2plabs/peer-llm/citations'
