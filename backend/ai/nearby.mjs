// Questions for places around the person, in the languages PeerSky speaks:
// "a pizza place near me", "coffee shops nearby", "the closest pharmacy",
// "what's open now", "directions to the station". They need the web with
// the globe off too, and an answer for where the person is. The phone never
// reads where it is: that is where they said they are in the chat, or the
// answer asks (search.mjs nearbyAsk).
//
// The SDK knows a few of these words, in English only (webNeed's "near
// me", "nearby", "open now"), and a model of up to 2.5B parameters is
// searched by its words alone with the globe off (search.mjs decidesSearch).
// A word here in a script written with spaces is a whole word; one in
// Chinese, Japanese, Korean or Thai is found inside the text, as the SDK
// reads its own word lists.
//
// Pure, with no SDK: AI Chat reads it too (app/ai/ai-chat.mjs).

const MAX_TEXT = 2000

// here: where the person is ("near me"), the words that give way to the
// place they named when the chat has one. kept: the rest of such an ask
// ("open now", "the nearest", "directions"), which stays in what is searched.
const WORDS = Object.freeze({
  es: {
    here: ['cerca de mí', 'cerca de mi', 'cerca de mi casa', 'cerca de mi ubicación', 'cerca de aquí', 'cerca de aqui', 'aquí cerca', 'aqui cerca', 'por aquí cerca', 'por aqui cerca', 'en mi zona', 'en mi área', 'en mi area', 'en mi barrio', 'a mi alrededor', 'más cercano a mí', 'más cercana a mí'],
    kept: ['abierto ahora', 'abierta ahora', 'abiertos ahora', 'abiertas ahora', 'cómo llego a', 'como llego a', 'indicaciones para llegar']
  },
  pt: {
    here: ['perto de mim', 'perto daqui', 'aqui perto', 'por perto', 'na minha região', 'na minha regiao', 'no meu bairro', 'perto da minha casa', 'mais próximo de mim', 'mais próxima de mim', 'mais perto de mim'],
    kept: ['aberto agora', 'aberta agora', 'abertos agora', 'abertas agora']
  },
  fr: {
    here: ['près de moi', 'pres de moi', "près d'ici", "pres d'ici", 'à proximité', 'a proximite', 'autour de moi', 'dans mon quartier', 'dans le coin', 'le plus proche de moi', 'la plus proche de moi', 'les plus proches de moi'],
    kept: ['ouvert maintenant', 'ouverte maintenant', 'ouverts maintenant', 'ouvertes maintenant', 'ouvert en ce moment', 'itinéraire pour', 'itinéraire vers']
  },
  de: {
    here: ['in meiner nähe', 'in meiner naehe', 'in der nähe', 'in der naehe', 'hier in der nähe', 'bei mir in der nähe', 'in meiner umgebung', 'um mich herum', 'in meinem viertel'],
    kept: ['nächstgelegene', 'nächstgelegenen', 'nächstgelegener', 'nächstgelegenes', 'jetzt geöffnet', 'jetzt offen', 'gerade geöffnet', 'wegbeschreibung', 'wie komme ich zum', 'wie komme ich zur']
  },
  it: {
    here: ['vicino a me', 'qui vicino', 'nelle vicinanze', 'nei dintorni', 'nella mia zona', 'vicino a casa mia', 'intorno a me', 'più vicino a me', 'più vicina a me'],
    kept: ['aperto ora', 'aperta ora', 'aperti ora', 'aperte ora', 'aperto adesso', 'aperti adesso', 'come arrivo a', 'come arrivo al', 'come arrivo alla']
  },
  nl: {
    here: ['bij mij in de buurt', 'hier in de buurt', 'in de buurt', 'in mijn buurt', 'dicht bij mij', 'dichtbij mij', 'in mijn omgeving', 'om mij heen'],
    kept: ['dichtstbijzijnde', 'nu open', 'nu geopend', 'routebeschrijving', 'hoe kom ik bij', 'hoe kom ik naar']
  },
  pl: {
    here: ['w pobliżu', 'w poblizu', 'blisko mnie', 'koło mnie', 'kolo mnie', 'niedaleko mnie', 'obok mnie', 'w mojej okolicy', 'w okolicy'],
    kept: ['otwarte teraz', 'teraz otwarte', 'czynne teraz', 'teraz czynne', 'jak dojechać do', 'jak dojechac do', 'jak dojść do', 'jak dojsc do']
  },
  ru: {
    here: ['рядом со мной', 'поблизости', 'неподалёку', 'неподалеку', 'возле меня', 'около меня', 'недалеко от меня', 'вокруг меня', 'в моём районе', 'в моем районе'],
    kept: ['открыто сейчас', 'сейчас открыто', 'открыт сейчас', 'открыта сейчас', 'открыты сейчас', 'работает сейчас', 'как добраться до', 'как доехать до', 'как пройти к']
  },
  uk: {
    here: ['поруч зі мною', 'поблизу', 'неподалік', 'біля мене', 'недалеко від мене', 'навколо мене', 'в моєму районі'],
    kept: ['відкрито зараз', 'зараз відкрито', 'відкритий зараз', 'відкрита зараз', 'відкриті зараз', 'працює зараз', 'як дістатися до', 'як доїхати до']
  },
  tr: {
    here: ['yakınımda', 'yakinimda', 'yakınımdaki', 'yakinimdaki', 'yakınlarda', 'yakinlarda', 'buralarda', 'bana yakın', 'bana yakin', 'bana en yakın', 'bana en yakin', 'etrafımda', 'etrafimda', 'civarımda', 'civarimda'],
    kept: ['şu an açık', 'su an acik', 'şimdi açık', 'simdi acik', 'yol tarifi']
  },
  ar: {
    here: ['بالقرب مني', 'قريب مني', 'قريبة مني', 'بالقرب من هنا', 'قريب من هنا', 'حولي', 'في منطقتي', 'بجانبي'],
    kept: ['مفتوح الآن', 'مفتوحة الآن', 'مفتوح حاليا', 'مفتوحة حاليا', 'الاتجاهات إلى', 'كيف أصل إلى', 'كيف اصل الى']
  },
  fa: {
    here: ['نزدیک من', 'نزدیک اینجا', 'اطراف من', 'دور و بر من', 'همین نزدیکی', 'نزدیکی من', 'در محله من'],
    kept: ['الان باز', 'الآن باز', 'چطور برم به', 'مسیر رسیدن به']
  },
  ur: {
    here: ['میرے قریب', 'میرے آس پاس', 'آس پاس', 'یہاں قریب'],
    kept: ['ابھی کھلا', 'ابھی کھلی', 'ابھی کھلے', 'کیسے پہنچوں']
  },
  hi: {
    here: ['मेरे नज़दीक', 'मेरे नजदीक', 'मेरे आसपास', 'मेरे आस-पास', 'मेरे आस पास', 'आसपास', 'आस-पास', 'आस पास', 'यहाँ पास में', 'यहां पास में', 'पास में', 'नज़दीक में', 'नजदीक में'],
    kept: ['सबसे नज़दीकी', 'सबसे नजदीकी', 'सबसे पास का', 'सबसे पास की', 'सबसे पास के', 'अभी खुला', 'अभी खुली', 'अभी खुले', 'कैसे पहुंचें', 'कैसे पहुँचें']
  },
  mr: {
    here: ['माझ्या जवळ', 'माझ्याजवळ', 'आसपास', 'इथे जवळ', 'माझ्या परिसरात'],
    kept: ['सर्वात जवळचे', 'सर्वात जवळची', 'सर्वात जवळचा', 'आता उघडे', 'आता उघडा', 'आता उघडी', 'आता सुरू', 'कसे जायचे']
  },
  sa: {
    here: ['मम समीपे', 'अत्र समीपे', 'मम निकटे'],
    kept: []
  },
  bn: {
    here: ['আমার কাছাকাছি', 'আমার আশেপাশে', 'আশেপাশে', 'আশপাশে', 'এখানে কাছে'],
    kept: ['সবচেয়ে কাছের', 'এখন খোলা', 'কিভাবে যাব', 'কীভাবে যাব']
  },
  id: {
    here: ['dekat saya', 'dekat sini', 'di dekat sini', 'di dekat saya', 'dekatku', 'sekitar sini', 'sekitar saya', 'di sekitar saya', 'di sekitarku', 'di daerah saya'],
    kept: ['buka sekarang', 'sedang buka', 'petunjuk arah']
  },
  vi: {
    here: ['gần tôi', 'gần chỗ tôi', 'gần nhà tôi', 'gần mình', 'quanh đây', 'quanh mình', 'xung quanh tôi', 'khu vực của tôi'],
    kept: ['đang mở cửa', 'mở cửa bây giờ', 'chỉ đường đến', 'chỉ đường tới']
  },
  th: {
    here: ['ใกล้ฉัน', 'ใกล้ผม', 'ใกล้ๆ', 'แถวนี้', 'ใกล้ที่นี่', 'ใกล้บ้าน', 'บริเวณนี้'],
    kept: ['ใกล้ที่สุด', 'เปิดอยู่ตอนนี้', 'ตอนนี้เปิด', 'เส้นทางไป']
  },
  ja: {
    here: ['この近く', '近くの', '近くにある', '近所の', '私の近く', 'ここから近い'],
    kept: ['最寄り', '今開いている', '今営業', '営業中の', '行き方', '道順']
  },
  ko: {
    here: ['내 근처', '이 근처', '여기 근처', '근처에 있는', '내 주변', '우리 동네', '가까운 곳'],
    kept: ['가장 가까운', '지금 영업', '지금 열려', '지금 문 연', '가는 방법', '길 안내']
  },
  zh: {
    here: ['附近', '离我最近', '離我最近'],
    kept: ['现在营业', '現在營業', '正在营业', '正在營業', '现在开门', '現在開門', '怎么去', '怎麼去']
  }
})

// English says more of them, in more ways, so it has patterns of its own.
// Kinds of places, for "the nearest ..." and "... open now".
const PLACE = String.raw`(?:places?|spots?|restaurants?|caf[eé]s?|coffee|bars?|pubs?|bakery|bakeries|pizzerias?|pizza|burgers?|food|takeaways?|takeouts?|diners?|pharmac(?:y|ies)|chemists?|drugstores?|hospitals?|clinics?|doctors?|dentists?|vets?|atms?|banks?|stations?|pumps?|chargers?|stops?|metro|subway|airports?|hotels?|hostels?|motels?|supermarkets?|grocer(?:y|ies)|stores?|shops?|malls?|markets?|gyms?|parks?|parking|toilets?|restrooms?|bathrooms?|librar(?:y|ies)|post offices?|police|schools?|cinemas?|theat(?:er|re)s?|museums?|beach(?:es)?|temples?|church(?:es)?|mosques?|mechanics?|garages?|salons?|barbers?|laundromats?|laundry)`
const MINE = String.raw`(?:location|place|home|house|flat|apartment|hotel|office|work|school|area)`
const EN_HERE = [
  String.raw`near (?:me|us|here|by|my ${MINE})`,
  'nearby', 'near-by', 'closeby', 'close-by',
  String.raw`close (?:to (?:me|us|here|my ${MINE})|by)`,
  String.raw`(?:closest|nearest) to (?:me|us|here|my ${MINE})`,
  String.raw`around (?:me|us|here|my ${MINE})`,
  String.raw`(?:in|within) (?:my|this|our) (?:area|neighbou?rhood|vicinity|locality)`,
  String.raw`within walking distance(?: (?:of|from) (?:me|us|here))?`,
  String.raw`walking distance (?:of|from) (?:me|us|here)`
].join('|')
// A word between "the nearest" and its place, but not one that makes it a
// thing beside another: "the closest planet to the sun".
const BETWEEN = String.raw`(?:(?!(?:to|of|from|in|than|for)(?![\p{L}\p{N}]))[\p{L}'-]+ ){0,3}?`
const EN_KEPT = [
  String.raw`(?:closest|nearest) ${BETWEEN}${PLACE}`,
  String.raw`(?:${PLACE}(?: [\p{L}'-]+){0,3}?|anything|anywhere|what(?:'s| is| are)) open (?:right )?now`,
  String.raw`(?:directions|route) to (?:the|a|an|my|our)`
].join('|')
// The same words for something that is no place to go: PeerSky's own nearby
// devices, the stars.
const EN_NOT = /(?<![\p{L}\p{N}])(?:(?:nearby|near-by|closeby|close-by) (?:peersky |bluetooth |wi-?fi )?(?:devices?|peers?|phones?|computers?|laptops?|tablets?|networks?|stars?|galax(?:y|ies)|planets?)|(?:devices?|peers?) (?:nearby|near me|close by|around me))(?![\p{L}\p{N}])/u

// Not a letter, mark or digit on either side: a whole word, whatever the
// script ("नज़दीक" has marks inside).
const B = String.raw`(?<![\p{L}\p{M}\p{N}])`
const E = String.raw`(?![\p{L}\p{M}\p{N}])`
// "near" words with a place named after them ("in der Nähe von Berlin",
// "in this area of research"): no ask for where the person is.
const OF = String.raw`(?! (?:of|von|vom|de|del|des|du|di|della|van|od|от|від|do|da)${E})`
// Scripts written without spaces between words, and Korean, whose endings
// join the word before them ("근처에").
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Hangul}]/u

/** A question's words as these patterns read them. */
function plain (text) {
  return String(text ?? '').slice(0, MAX_TEXT).normalize('NFKC').toLocaleLowerCase('en-US')
    .replace(/[‘’`´]/g, "'").replace(/\s+/g, ' ').trim()
}

// The words as alternatives of a pattern, longest first, each escaped so no
// word can change what the pattern means.
function alternatives (words) {
  return [...new Set(words.map(plain))].filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
}

function pattern (english, words, { of = false } = {}) {
  const spaced = [english, alternatives(words.filter((word) => !UNSPACED.test(word)))].filter(Boolean).join('|')
  const unspaced = alternatives(words.filter((word) => UNSPACED.test(word)))
  return `${B}(?:${spaced})${E}${of ? OF : ''}` + (unspaced ? `|${unspaced}` : '')
}

const HERE_WORDS = pattern(EN_HERE, Object.values(WORDS).flatMap((words) => words.here), { of: true })
const HERE = new RegExp(HERE_WORDS, 'u')
const HERE_ALL = new RegExp(HERE_WORDS, 'gu')
const KEPT = new RegExp(pattern(EN_KEPT, Object.values(WORDS).flatMap((words) => words.kept)), 'u')

/**
 * Whether a question asks for places around the person: near them, the
 * nearest, what is open now, the way somewhere.
 * @param {string} question
 * @returns {boolean}
 */
export function asksNearby (question) {
  const text = plain(question)
  return !!text && (HERE.test(text) || KEPT.test(text)) && !EN_NOT.test(text)
}

/**
 * What such a question searches for: its own words, with place, when the
 * person named one in the chat, for the words that say where they are
 * ("pizza near me" and Pune: "pizza Pune").
 * @param {string} question
 * @param {string} [place]
 * @returns {string}
 */
export function nearbySearch (question, place = '') {
  const text = String(question ?? '').slice(0, MAX_TEXT).replace(/\s+/g, ' ').trim()
  const where = String(place ?? '').replace(/\s+/g, ' ').trim().slice(0, 100)
  if (!where) return text
  // The patterns read the question in small letters; what is left keeps
  // the person's own, unless a small letter is longer than its capital
  // ("İ") and would move the words found.
  const lower = plain(text)
  const same = text.normalize('NFKC').replace(/[‘’`´]/g, "'")
  const rest = same.length === lower.length ? same : lower
  let out = ''
  let at = 0
  for (const found of lower.matchAll(HERE_ALL)) {
    out += rest.slice(at, found.index)
    at = found.index + found[0].length
  }
  out = (out + rest.slice(at)).replace(/\s+([,.!?;:])/g, '$1').replace(/[\s,.!?;:¿¡]+$/u, '').replace(/\s+/g, ' ').trim()
  return out ? `${out} ${where}` : where
}
