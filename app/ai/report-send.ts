import Constants from 'expo-constants'
import { Alert, Clipboard, Linking, Platform } from 'react-native'

import { t } from '../i18n/i18n.mjs'
import { AI_REPORT_EMAIL, aiAnswerRanOn, buildAIAnswerReport } from './report.mjs'

type ReportedAnswer = {
  question: string
  answer: string
  picture?: boolean
  model?: string
  route?: { local?: boolean, public?: boolean } | null
  own?: boolean
}

/**
 * Report under an AI answer: it says what the email holds, and on Report
 * opens it in the person's email app to read and send. Nothing leaves the
 * phone until they send it. With no email app, as in PeerChat, it says
 * where to send it and offers the report to copy.
 */
export function reportAIAnswer ({ question, answer, picture = false, model = '', route = null, own = false }: ReportedAnswer) {
  const report = buildAIAnswerReport({
    question,
    answer,
    picture,
    model,
    ranOn: aiAnswerRanOn({ route, model, own, picture }),
    version: Constants.expoConfig?.version || '',
    platform: Platform.OS
  })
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
    t('Report this answer?'),
    t('This opens an email to the people who build PeerSky, with your question and this answer. Nothing is sent until you send it.'),
    [
      { text: t('Cancel'), style: 'cancel' },
      { text: t('Report'), onPress: open }
    ]
  )
}
