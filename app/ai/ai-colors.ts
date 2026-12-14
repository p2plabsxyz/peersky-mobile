// AI Chat's colors as its screen hands them to the parts that share them:
// the agent screens take the same ones, and PeerChat draws with them too,
// adding its own for who is online (PeerChatScreen.tsx).
export type AIChatColors = {
  background: string
  surface: string
  input: string
  border: string
  text: string
  muted: string
  accent: string
  accentSoft: string
  danger: string
  selfBubble: string
  peerBubble: string
  code: string
}

// Matched to the browser shell (browser-appearance.mjs), so the app's page
// and the bars around it read as one.
export const AI_CHAT_DARK: AIChatColors = {
  background: '#18181b',
  surface: '#23252c',
  input: '#2d3039',
  border: '#3d414d',
  text: '#f2f3f7',
  muted: '#9ca2b2',
  accent: '#62a5ff',
  accentSoft: '#243b5c',
  danger: '#ff8278',
  selfBubble: '#234b78',
  peerBubble: '#2c2f38',
  code: '#1f2128'
}

export const AI_CHAT_LIGHT: AIChatColors = {
  background: '#f5f8ff',
  surface: '#ffffff',
  input: '#f0f2f5',
  border: '#d8dce5',
  text: '#171a21',
  muted: '#687083',
  accent: '#1f6fd1',
  accentSoft: '#e5f0ff',
  danger: '#c43d35',
  selfBubble: '#dcecff',
  peerBubble: '#eceef2',
  code: '#e2e5eb'
}
