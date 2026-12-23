import type { AppWelcomeContent } from './AppWelcome'
import { msg } from './i18n/i18n.mjs'
import DisplayIcon from '../assets/icons/bootstrap/display.svg'
import DownloadIcon from '../assets/icons/bootstrap/download.svg'
import GlobeIcon from '../assets/icons/bootstrap/globe.svg'
import PeopleIcon from '../assets/icons/bootstrap/people.svg'
import PhoneIcon from '../assets/icons/bootstrap/phone.svg'
import QrIcon from '../assets/icons/bootstrap/qr-code-scan.svg'
import ShieldLockIcon from '../assets/icons/bootstrap/shield-lock.svg'

// The first open of AI Chat, in PeerSky Desktop's words for its own AI
// Chat, said for a phone, and for an iPad or an Android tablet in its own
// words (tabletBody). It leads to Settings > Local AI when AI is off, where
// a model is downloaded and the mesh joined.
export const AI_WELCOME: AppWelcomeContent = {
  icon: require('../assets/images/ai.png'),
  title: 'AI Chat',
  lead: msg('Chat with AI models that run on your own devices.'),
  points: [
    {
      id: 'private',
      Icon: ShieldLockIcon,
      title: msg('Private and yours'),
      body: msg('Chats are kept on your devices, not on a server. With web search off, a model on this phone works with no internet, and only a question that needs the web, like news or weather, turns search back on.'),
      tabletBody: msg('Chats are kept on your devices, not on a server. With web search off, a model on this device works with no internet, and only a question that needs the web, like news or weather, turns search back on.')
    },
    {
      id: 'devices',
      Icon: DisplayIcon,
      title: msg('Models on your devices'),
      body: msg('A model on another of your devices works too, while it is on the same Wi-Fi or online. Automatic picks one for each question, or choose one in the model menu.')
    },
    {
      id: 'web',
      Icon: GlobeIcon,
      title: msg('Answers from the web'),
      body: msg('With web search on, the model decides when the web helps. Then DuckDuckGo gets your question and a few search words, finds pages, and the answer cites them. Greetings and chats that need no web never leave. A VPN app on this phone hides your IP address from DuckDuckGo and the sites. The globe by the message box turns it off.'),
      tabletBody: msg('With web search on, the model decides when the web helps. Then DuckDuckGo gets your question and a few search words, finds pages, and the answer cites them. Greetings and chats that need no web never leave. A VPN app on this device hides your IP address from DuckDuckGo and the sites. The globe by the message box turns it off.')
    },
    {
      id: 'model',
      Icon: DownloadIcon,
      title: msg('Get a model'),
      body: msg('Download one that fits this phone in Settings > Local AI, or join a mesh your other devices are in.'),
      tabletBody: msg('Download one that fits this device in Settings > Local AI, or join a mesh your other devices are in.')
    }
  ],
  action: msg('Start chatting')
}

// Written for somebody who has never heard of Markdown on a phone, let alone
// Holesail or Yjs, so none of that appears here.
export const P2PMD_WELCOME: AppWelcomeContent = {
  icon: require('../assets/images/p2pmd.png'),
  title: 'P2PMD',
  lead: msg('Markdown notes you write together, live, straight between devices.'),
  points: [
    {
      id: 'together',
      Icon: PeopleIcon,
      title: msg('Write together, live'),
      body: msg('Send a note’s key, and everyone edits the same note at the same time.')
    },
    {
      id: 'server',
      Icon: PhoneIcon,
      title: msg('Your phone is the server'),
      tabletTitle: msg('Your device is the server'),
      body: msg('Notes you make are hosted right here. Keep PeerSky open while others write with you.')
    },
    {
      id: 'private',
      Icon: ShieldLockIcon,
      title: msg('Private from the start'),
      body: msg('Every new note is private: only people you give its key to can open it.')
    },
    {
      id: 'share',
      Icon: GlobeIcon,
      title: msg('Slides and links'),
      body: msg('Put --- between parts to show them as slides, and publish a note as a link anyone can open.')
    }
  ],
  action: msg('Start writing')
}

// The same words the screen itself uses (Private, This device only, Keep
// offline), so the welcome and the buttons after it agree.
export const HYPERDRIVE_WELCOME: AppWelcomeContent = {
  icon: require('../assets/images/hyperdrive.png'),
  title: 'Hyperdrive',
  lead: msg('Your files, shared straight from this phone.'),
  tabletLead: msg('Your files, shared straight from this device.'),
  points: [
    {
      id: 'share',
      Icon: GlobeIcon,
      title: msg('Share with a link'),
      body: msg('Upload a file and send its link. People open it straight from your phone, with no server in between.'),
      tabletBody: msg('Upload a file and send its link. People open it straight from your device, with no server in between.')
    },
    {
      id: 'private',
      Icon: ShieldLockIcon,
      title: msg('Private when you want'),
      body: msg('Private files are encrypted, so only your linked devices can open them, and they show up there on their own. This device only keeps a file here and never syncs it.')
    },
    {
      id: 'offline',
      Icon: DownloadIcon,
      title: msg('Keep folders offline'),
      body: msg('Fetch a folder someone shared and keep it, so it opens with no connection.')
    },
    {
      id: 'open',
      Icon: QrIcon,
      title: msg('Open what others share'),
      body: msg('Paste a link or scan a QR code to fetch files from another device.')
    }
  ],
  action: msg('Get started')
}
