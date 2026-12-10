import Constants from 'expo-constants'
import { Alert, Clipboard, Linking, Platform } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { isTablet } from '../tablet'
import { AI_REPORT_EMAIL, aiAnswerRanOn, buildAIAnswerReport, buildNoteAIReport } from './report.mjs'

type ReportedAnswer = {
  question: string
  answer: string
  picture?: boolean
  model?: string
  route?: { local?: boolean, public?: boolean } | null
  own?: boolean
}

/** Report under an AI answer, in AI Chat and in an agent's chat. */
export function reportAIAnswer ({ question, answer, picture = false, model = '', route = null, own = false }: ReportedAnswer) {
  const report = buildAIAnswerReport({
    question,
    answer,
    picture,
    model,
    ranOn: aiAnswerRanOn({ route, model, own, picture }),
    version: Constants.expoConfig?.version || '',
    platform: Platform.OS,
    tablet: isTablet()
  })
  sendAIReport(
    report,
    t('Report this answer?'),
    t('This opens an email to the people who build PeerSky, with your question and this answer. Nothing is sent until you send it.')
  )
}

/** Report for what Local AI wrote in P2PMD: its prompt and the text. */
export function reportNoteAI ({ prompt, text }: { prompt: string, text: string }) {
  const report = buildNoteAIReport({ prompt, text, version: Constants.expoConfig?.version || '', platform: Platform.OS })
  sendAIReport(
    report,
    t('Report what Local AI wrote?'),
    t('This opens an email to the people who build PeerSky, with your prompt and what Local AI wrote. Nothing is sent until you send it.')
  )
}

/**
 * It says what the email holds, and on Report opens it in the person's
 * email app to read and send. Nothing leaves the phone until they send it.
 * With no email app, as in PeerChat, it says where to send it and offers
 * the report to copy.
 */
function sendAIReport (report: { subject: string, body: string, url: string }, title: string, message: string) {
  const open = () => {
    Linking.openURL(report.url).catch(() => {
      Alert.alert(
        t('No email app'),
        t('Send this report to {email} from any email app.', { email: AI_REPORT_EMAIL }),
        [
          { text: t('Close'), style: 'cancel' },
          {
            text: t('Copy report'),
            onPress: () => Clipboard.setString(`To: ${AI_REPORT_EMAIL}\nSubject: ${report.subject}\n\n${report.body}`)
          }
        ]
      )
    })
  }
  Alert.alert(
    title,
    message,
    [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Report'), onPress: open }
    ]
  )
}
