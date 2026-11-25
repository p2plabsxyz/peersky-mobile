// Whether what was said asks voice mode to end: "please end this call",
// "hang up", "bye", "that's all", in the languages PeerSky has word lists
// for. The whole of what was said must be one of these, give or take
// "okay", "please" or "thanks", so "end the loop in my code" or "how do I
// end a call?" are questions as any other. As PeerSky Desktop does it
// (src/pages/p2p/ai-chat/call-end.js, the same lists). No React Native
// here, so tests run it as it is (test/platform/ai-voice.test.mjs).

// Ends the call whenever it is said.
const END = [
  // English
  'end', 'end it', 'end call', 'end the call', 'end this call', 'end our call', 'end the conversation', 'end this conversation',
  'end our conversation', 'end the chat', 'end this chat', 'end voice mode', 'end voice chat', 'end the session', 'end this session',
  'end here', 'end it here', 'end it now', 'hang up', 'hang up the call', 'hang up the phone', 'stop the call', 'stop this call',
  'stop the conversation', 'stop this conversation', 'stop voice mode', 'stop listening', 'stop the chat', 'close the call',
  'close this call', 'close voice mode', 'close the chat', 'exit', 'exit voice mode', 'quit', 'quit voice mode', 'leave voice mode',
  'turn off voice mode', 'switch off voice mode', 'disconnect', 'finish the call', 'finish the conversation', 'stop here',
  'bye', 'bye bye', 'goodbye', 'good bye', 'see you', 'see you later', 'see ya', 'talk to you later', 'talk later',
  'catch you later', 'good night', 'goodnight', 'have a good day', 'have a nice day', 'have a good one', 'have a good night',
  'thats all', 'thats it', 'that is all', 'that is it', 'thats all i need', 'thats all i needed', 'thats everything',
  'that will be all', 'thatll be all', 'that would be all', 'im done', 'i am done', 'were done', 'we are done', 'im finished',
  'i am finished', 'were finished', 'we are finished', 'all done', 'done', 'nothing else', 'nothing more', 'no more questions',
  'i have no more questions', 'i dont need anything else',
  // Spanish
  'adiós', 'adios', 'chao', 'chau', 'hasta luego', 'hasta pronto', 'hasta mañana', 'nos vemos', 'termina la llamada',
  'terminar la llamada', 'termina esta llamada', 'finaliza la llamada', 'finalizar la llamada', 'cuelga', 'cuelga la llamada',
  'colgar', 'corta la llamada', 'eso es todo', 'es todo', 'ya terminé', 'he terminado', 'terminamos', 'hemos terminado',
  'sal del modo de voz', 'salir del modo de voz', 'buenas noches',
  // French
  'au revoir', 'à plus', 'à plus tard', 'à bientôt', 'à demain', 'bonne journée', 'bonne soirée', 'bonne nuit', 'raccroche',
  'raccrocher', 'termine lappel', 'mets fin à lappel', 'fin de lappel', 'arrête lappel', 'cest tout', 'ce sera tout', 'jai fini',
  'jai terminé', 'on a fini', 'cest fini', 'quitte le mode vocal', 'quitter le mode vocal',
  // German
  'tschüss', 'tschüs', 'auf wiedersehen', 'auf wiederhören', 'bis später', 'bis dann', 'bis bald', 'leg auf', 'auflegen',
  'beende den anruf', 'anruf beenden', 'beende das gespräch', 'gespräch beenden', 'das wars', 'das war es', 'das ist alles',
  'das wäre alles', 'ich bin fertig', 'wir sind fertig', 'gute nacht', 'sprachmodus beenden',
  // Italian
  'arrivederci', 'a dopo', 'a presto', 'ci vediamo', 'ci sentiamo', 'buonanotte', 'riattacca', 'chiudi la chiamata',
  'termina la chiamata', 'metti giù', 'è tutto', 'basta così', 'ho finito', 'abbiamo finito', 'esci dalla modalità vocale',
  // Portuguese
  'tchau', 'adeus', 'até logo', 'até mais', 'até amanhã', 'desliga', 'desligue', 'desliga a chamada', 'encerra a chamada',
  'encerrar a chamada', 'termina a chamada', 'encerra a ligação', 'é isso', 'é só isso', 'só isso', 'terminei', 'acabei', 'boa noite',
  // Dutch
  'doei', 'tot ziens', 'tot later', 'tot straks', 'hang op', 'ophangen', 'beëindig het gesprek', 'gesprek beëindigen',
  'stop het gesprek', 'dat was het', 'dat is alles', 'ik ben klaar', 'we zijn klaar', 'welterusten', 'fijne dag',
  // Swedish
  'hej då', 'hejdå', 'adjö', 'vi ses', 'vi hörs', 'lägg på', 'avsluta samtalet', 'det var allt', 'det är allt', 'jag är klar',
  'vi är klara', 'god natt',
  // Polish
  'do widzenia', 'pa', 'pa pa', 'na razie', 'do zobaczenia', 'do usłyszenia', 'rozłącz się', 'rozłącz', 'zakończ rozmowę',
  'zakończ połączenie', 'to wszystko', 'skończyłem', 'skończyłam', 'dobranoc',
  // Russian
  'пока', 'пока пока', 'до свидания', 'всего доброго', 'до встречи', 'положи трубку', 'заверши звонок', 'завершить звонок',
  'закончи разговор', 'заверши разговор', 'закончим', 'это всё', 'это все', 'на этом всё', 'на этом все', 'я закончил',
  'я закончила', 'спокойной ночи',
  // Ukrainian
  'бувай', 'бувайте', 'до побачення', 'па', 'поклади слухавку', 'заверши дзвінок', 'заверши розмову', 'це все', 'на цьому все',
  'я закінчив', 'я закінчила', 'на добраніч',
  // Turkish
  'hoşça kal', 'hoşçakal', 'görüşürüz', 'güle güle', 'bay bay', 'kapat', 'aramayı kapat', 'aramayı bitir', 'görüşmeyi bitir',
  'konuşmayı bitir', 'bu kadar', 'hepsi bu', 'bitirdim', 'iyi geceler',
  // Arabic, Persian, Urdu (alef, yeh and kaf as one form)
  'مع السلامه', 'مع السلامة', 'الى اللقاء', 'باي', 'وداعا', 'انه المكالمه', 'انه المكالمة', 'انهی المکالمه', 'انهی المکالمة',
  'اغلق الخط', 'اقفل الخط', 'هذا کل شیء', 'هذا کل شی', 'انتهیت', 'تصبح علی خیر',
  'خداحافظ', 'خدانگهدار', 'بای', 'تماس رو قطع کن', 'تماس را قطع کن', 'قطع کن', 'تماس رو تموم کن', 'همین', 'همین بود', 'تمام',
  'تموم', 'دیگه هیچی', 'شب بخیر',
  'خدا حافظ', 'اللہ حافظ', 'بائے', 'کال ختم کرو', 'کال بند کرو', 'فون رکھ دو', 'بس اتنا ہی', 'بس یہی',
  // Hindi, Marathi, Sanskrit (nukta left out)
  'अलविदा', 'बाय', 'बाय बाय', 'फिर मिलेंगे', 'कॉल खत्म करो', 'कॉल खत्म कर दो', 'कॉल बंद करो', 'कॉल बंद कर दो', 'कॉल काट दो',
  'कॉल काटो', 'फोन रख दो', 'फोन रखो', 'बस इतना ही', 'बस इतना', 'हो गया', 'बात खत्म', 'शुभ रात्रि',
  'निरोप', 'कॉल बंद कर', 'कॉल बंद करा', 'कॉल संपव', 'कॉल कट कर', 'फोन ठेव', 'फोन ठेवतो', 'एवढंच', 'एवढेच', 'बस एवढंच', 'झालं',
  'शुभ रात्री', 'पुनर्मिलामः', 'समाप्तम्', 'शुभरात्रिः',
  // Bengali (nukta left out)
  'বিদায', 'বাই', 'কল শেষ করো', 'কল কেটে দাও', 'ফোন রাখো', 'ফোন রেখে দাও', 'এটুকুই', 'এই পর্যন্তই', 'শুভ রাত্রি',
  // Japanese
  'さようなら', 'さよなら', 'バイバイ', 'ばいばい', 'じゃあね', 'じゃあまたね', 'またね', 'また今度', '電話を切って', '電話切って',
  '切って', '通話を終了して', '通話を終わって', '通話終了', '終了', '以上です', '以上', 'それだけです', 'それだけ', 'おしまい',
  '終わり', 'おやすみ', 'おやすみなさい',
  // Korean
  '안녕히 계세요', '안녕히 가세요', '잘 있어', '잘 있어요', '바이바이', '바이', '전화 끊어', '전화 끊어줘', '전화 끊을게', '끊어',
  '끊을게요', '통화 종료', '통화 끝내줘', '대화 끝', '그게 다야', '그게 다예요', '이게 다예요', '다 됐어', '끝', '끝났어', '잘 자', '잘자요',
  // Chinese
  '再见', '再見', '拜拜', '挂了', '挂了吧', '我挂了', '挂断', '掛斷', '挂电话', '掛電話', '挂断电话', '结束通话', '結束通話',
  '结束对话', '結束對話', '就这样', '就這樣', '就这些', '就這些', '没了', '沒了', '没别的了', '晚安', '回头见', '回頭見',
  // Thai
  'ลาก่อน', 'บาย', 'บ๊ายบาย', 'บายบาย', 'วางสาย', 'วางสายได้เลย', 'จบการสนทนา', 'จบแค่นี้', 'แค่นี้', 'แค่นี้แหละ', 'ราตรีสวัสดิ์',
  // Vietnamese
  'tạm biệt', 'bai bai', 'cúp máy', 'tắt máy', 'kết thúc cuộc gọi', 'dừng cuộc gọi', 'vậy thôi', 'thế thôi', 'hết rồi', 'xong rồi',
  'chúc ngủ ngon', 'hẹn gặp lại',
  // Indonesian
  'dadah', 'da dah', 'sampai jumpa', 'sampai nanti', 'selamat tinggal', 'tutup teleponnya', 'tutup telepon', 'akhiri panggilan',
  'akhiri percakapan', 'itu saja', 'sudah cukup', 'sudah selesai', 'selesai', 'selamat tidur'
]

// "Stop": the answer it stops, when there is one; said with nothing to
// stop, it ends the call too.
const STOP = [
  'stop', 'stop it', 'stop that', 'stop talking', 'please stop', 'be quiet', 'quiet', 'shut up', 'enough', 'thats enough',
  'that is enough', 'never mind', 'nevermind', 'cancel', 'cancel that',
  'para', 'detente', 'basta', 'cállate', 'silencio', 'déjalo', 'olvídalo', 'cancela', 'para ya',
  'arrête', 'arrete', 'tais toi', 'taisez vous', 'silence', 'ça suffit', 'laisse tomber', 'annule',
  'stopp', 'hör auf', 'halt', 'sei still', 'ruhe', 'genug', 'vergiss es', 'abbrechen',
  'fermati', 'zitto', 'lascia perdere', 'annulla',
  'pare', 'chega', 'cala a boca', 'silêncio', 'esquece',
  'stoppen', 'hou op', 'stil', 'laat maar',
  'sluta', 'tyst', 'strunt i det', 'det räcker',
  'przestań', 'dość', 'cisza', 'nieważne', 'anuluj',
  'стоп', 'хватит', 'прекрати', 'замолчи', 'тихо', 'забудь', 'отмена', 'достаточно',
  'досить', 'припини', 'замовкни', 'скасуй',
  'dur', 'yeter', 'sus', 'boş ver', 'iptal',
  'توقف', 'کفی', 'اسکت', 'خلاص', 'بسه', 'توقف کن', 'کافیه', 'ساکت شو', 'بیخیال', 'لغو کن', 'بس', 'رک جاؤ', 'رکو', 'چپ', 'خاموش', 'چھوڑو',
  'बस', 'रुको', 'रुक जाओ', 'बंद करो', 'चुप', 'चुप रहो', 'छोडो', 'रहने दो', 'थांब', 'थांबा', 'गप्प बस', 'राहू दे', 'विरम', 'अलम्', 'तूष्णीम्',
  'থামো', 'থাম', 'ব্যস', 'চুপ', 'চুপ করো', 'থাক',
  '止めて', 'やめて', 'ストップ', '静かに', '黙って', 'もういい', 'もういいです', 'キャンセル',
  '그만', '그만해', '멈춰', '조용히 해', '됐어', '취소',
  '停', '停止', '停下', '别说了', '別說了', '安静', '安靜', '算了', '取消',
  'หยุด', 'หยุดก่อน', 'พอแล้ว', 'เงียบ', 'ยกเลิก',
  'dừng lại', 'dừng', 'thôi', 'im lặng', 'đủ rồi', 'hủy',
  'berhenti', 'cukup', 'diam', 'sudah', 'batal', 'tidak jadi'
]

// Said before or after it, they change nothing: "okay, bye", "please end
// this call", "that's all, thanks".
const BEFORE = [
  'ok', 'okay', 'alright', 'all right', 'right', 'well', 'so', 'hey', 'um', 'uh', 'oh', 'no', 'yes', 'yeah', 'great', 'cool',
  'perfect', 'thanks', 'thank you', 'thank you so much', 'please', 'can you', 'could you', 'would you', 'will you', 'can we',
  'could we', 'lets', 'let us', 'i want to', 'i would like to', 'id like to', 'i wanna', 'you can', 'we can', 'go ahead and', 'just',
  'por favor', 'gracias', 'vale', 'bueno', 'sil te plaît', 'sil vous plaît', 'merci', 'daccord', 'bon', 'bitte', 'danke', 'also',
  'gut', 'per favore', 'grazie', 'va bene', 'obrigado', 'obrigada', 'alsjeblieft', 'dank je', 'oké', 'tack', 'okej', 'proszę',
  'dziękuję', 'dobrze', 'пожалуйста', 'спасибо', 'ладно', 'хорошо', 'будь ласка', 'дякую', 'lütfen', 'teşekkürler', 'tamam',
  'شکرا', 'حسنا', 'من فضلک', 'ممنون', 'مرسی', 'باشه', 'لطفا', 'شکریہ', 'ٹھیک ہے', 'براہ کرم', 'शुक्रिया', 'धन्यवाद',
  'ठीक है', 'प्लीज', 'ठीक आहे', 'ধন্যবাদ', 'ঠিক আছে', 'ありがとう', 'ありがとうございます', 'はい', 'じゃあ', '감사합니다',
  '고마워', '네', '그래', '谢谢', '謝謝', '好的', '好', '请', '請', 'ขอบคุณ', 'ขอบคุณครับ', 'ขอบคุณค่ะ', 'โอเค', 'cảm ơn', 'vâng',
  'được rồi', 'terima kasih', 'oke', 'baik'
]
const AFTER = [
  'please', 'now', 'right now', 'thanks', 'thank you', 'for now', 'for today', 'then', 'for me', 'peersky',
  'por favor', 'gracias', 'sil te plaît', 'sil vous plaît', 'merci', 'bitte', 'danke', 'per favore', 'grazie', 'obrigado',
  'obrigada', 'alsjeblieft', 'tack', 'proszę', 'пожалуйста', 'спасибо', 'будь ласка', 'дякую', 'lütfen', 'لطفا', 'ممنون',
  'शुक्रिया', 'धन्यवाद', 'प्लीज', 'ধন্যবাদ', 'ありがとう', 'ください', 'ね', 'よ', '감사합니다', '요', '谢谢', '謝謝', '吧',
  'ครับ', 'ค่ะ', 'คะ', 'นะ', 'cảm ơn', 'nhé', 'terima kasih'
]

// Scripts written without spaces: a word before or after is part of it.
const JOINED = /[\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uF900-\uFAFF]/u

/** Text as the lists keep it: one case, no marks or apostrophes, one form of a letter. */
export function plainSaid (text) {
  return String(text ?? '')
    .slice(0, 200)
    .normalize('NFKC')
    .toLowerCase()
    // Arabic short vowels and tatweel; Devanagari and Bengali nukta.
    .replace(/[\u064B-\u065F]/g, '')
    .replace(/\u0670|\u0640|\u093C|\u09BC/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ي/g, 'ی')
    .replace(/ى/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ة/g, 'ه')
    .normalize('NFC')
    .replace(/['’ʼ`´]/g, '')
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const plainList = (list) => new Set(list.map(plainSaid))
const ENDS = plainList(END)
const STOPS = plainList(STOP)
// Longest first, so "thank you so much" goes before "thank you".
const byLength = (list) => [...new Set(list.map(plainSaid))].sort((a, b) => b.length - a.length)
const BEFORES = byLength(BEFORE)
const AFTERS = byLength(AFTER)

function strip (text) {
  let s = text
  for (let round = 0; round < 6; round++) {
    const was = s
    for (const word of BEFORES) {
      if (s === word) return ''
      if (s.startsWith(word + ' ')) s = s.slice(word.length + 1)
      else if (JOINED.test(word) && s.startsWith(word) && s.length > word.length) s = s.slice(word.length).trim()
    }
    for (const word of AFTERS) {
      if (s === word) return ''
      if (s.endsWith(' ' + word)) s = s.slice(0, -word.length - 1)
      else if (JOINED.test(word) && s.endsWith(word) && s.length > word.length) s = s.slice(0, -word.length).trim()
    }
    if (s === was) break
  }
  return s
}

/**
 * 'end' when what was said asks to end the call, 'stop' when it only says
 * stop (the answer stops; with nothing to stop, the call ends), else ''.
 */
export function callEnd (text) {
  const said = plainSaid(text)
  if (!said || said.length > 80) return ''
  const bare = strip(said)
  // Whisper often writes "end" as "and": "Please and this call".
  for (const each of [said, bare, bare.replace(/^and /, 'end ')]) {
    if (ENDS.has(each)) return 'end'
    if (STOPS.has(each)) return 'stop'
  }
  return ''
}
