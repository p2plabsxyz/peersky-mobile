// What AI Chat tells a model that is asked for a site, and what a chat
// keeps of one: for AI Chat's own chats (app/ai/site.mjs, which shows the
// site) and an agent's (agents.mjs, agent-store.mjs) alike. PeerSky
// Desktop has the same in its AI Chat's site.js.

// Whether a message asks for a site or a web page to be made, in the
// languages the phone speaks and the start card for one says it in.
const SITE_WORDS = /\b(?:web\s?sites?|web\s?pages?|landing\s?pages?|home\s?pages?|html\s?(?:pages?|files?)|sites?)\b|sitio web|página web|site web|site internet|webseite|sito web|website|witryn|stron\S* internetow|веб-?сайт|сайт|वेबसाइट|वेब पेज|जालस्थान|ওয়েবসাইট|ওয়েব পেজ|ウェブサイト|ホームページ|网站|網站|网页|웹사이트|موقع|وب‌?سایت|ویب ?سائٹ|trang web|web sitesi|situs web|เว็บไซต์/i
const MAKE_WORDS = /\b(?:create|make|build|design|code|write|generate|set ?up|develop|crea|cria|crie|haz|faz|faça|fais|fait|crée|erstell|bau|maak|zrób|stwórz|tạo|oluştur|buat)|созда|сдела|створ|зроб|बना|बनव|रचय|বানা|তৈরি|作|做|만들|أنشئ|بساز|بناؤ|بنائ|สร้าง/i
export function asksForSite (text) {
  const words = typeof text === 'string' ? text.slice(0, 2000) : ''
  return SITE_WORDS.test(words) && MAKE_WORDS.test(words)
}

// How long an answer with a site may be. The 4B's Marathi site took all of
// the usual 2,048 tokens and was cut off before its end.
export const SITE_MAX_TOKENS = 4096

// What the model is told when a site is asked for. AI Chat shows the site
// under the answer, so the model needs only to write it whole, in one page
// where it can.
export const SITE_RULES = 'When you make a site or web page, AI Chat shows it under your answer with a live preview and a button to publish it to Hyper. So never say you cannot make, host or show a site. ' +
  'Write the whole site in one ```html code block: a complete index.html with its CSS in a <style> tag and its JavaScript in a <script> tag. Only when it truly needs more files, give each its own code block with its file name on the line before it, such as style.css or script.js. ' +
  'Load nothing from other sites: no CDN, web fonts or pictures from the web. Use emoji, CSS and inline SVG for pictures. Write every part in full, with no placeholders.'

// And told to an agent, which may write notes: the site shows only in its answer.
export const AGENT_SITE_RULES = `${SITE_RULES} Put the site in your answer itself, not in a note, unless the person asks for a note.`

// What a chat keeps of a message's site: the links it was published to.
const MAX_LINKS = 6
const LINK = /^hyper:\/\/[^\s"<>]{1,400}$/
export function siteRecord (value) {
  const links = (Array.isArray(value?.links) ? value.links : [])
    .filter((l) => typeof l?.url === 'string' && LINK.test(l.url))
    .slice(-MAX_LINKS)
    .map((l) => ({ url: l.url, title: typeof l.title === 'string' ? l.title.slice(0, 120) : '' }))
  return links.length ? { links } : null
}
