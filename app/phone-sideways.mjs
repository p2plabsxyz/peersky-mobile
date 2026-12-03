/**
 * A phone held sideways: wider than tall, with a short side under 600
 * points. The keyboard leaves it about a third of the screen, so what sits
 * above the line being typed steps aside while the keyboard is up (P2PMD's
 * note rows, the AI chats' headers: usePhoneSideways). A tablet's short side
 * is long enough to keep them.
 */
export function isPhoneSideways ({ width, height } = {}) {
  return Number.isFinite(width) && Number.isFinite(height) && width > height && height < 600
}
