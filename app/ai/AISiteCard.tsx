import { useMemo, useState } from 'react'
import { ActivityIndicator, Clipboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { WebView } from 'react-native-webview'
import { t } from '../i18n/i18n.mjs'
import { STORAGE_SHIM, siteDocument, siteHasScripts, sitePageTitle, siteStaysInPreview, stillDocument } from './site.mjs'
import type { AIChatColors } from './ai-colors'

export type AISite = { entry: string, files: Array<{ path: string, text: string }> }
export type AISiteLink = { url: string, title: string }

// The card under an answer that holds a site (site.mjs): a live preview and
// Publish to Hyper, with a title, as on the desktop. The preview is a
// WebView of its own with nothing of the app's: no bridge to the app, no
// files, nothing kept, and it loads nothing from anywhere (PREVIEW_CSP).
// Its scripts run only once the person taps Run: over WebRTC a script
// reaches any server it names, which no rule on loading stops. Until then
// it has no <link> and no frame either, as the WebView connects to a
// preconnect address all the same (stillDocument). Nothing is published
// without a tap and a title.
export function AISiteCard ({
  site,
  links,
  colors,
  onPublish,
  onOpenUrl
}: {
  site: AISite
  links: AISiteLink[]
  colors: AIChatColors
  onPublish: (title: string) => Promise<string>
  onOpenUrl: (url: string) => void
}) {
  const html = useMemo(() => siteDocument(site, { head: `<script>${STORAGE_SHIM}</script>` }), [site])
  const still = useMemo(() => stillDocument(html), [html])
  const scripted = useMemo(() => siteHasScripts(site), [site])
  // The page Run was tapped for: another page starts still again.
  const [ran, setRan] = useState('')
  const running = ran === html
  const [asking, setAsking] = useState(false)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')

  function ask () {
    setError('')
    if (!title) setTitle(sitePageTitle(site))
    setAsking((open) => !open)
  }

  async function publish () {
    const named = title.trim()
    if (!named) {
      setError(t('Give the site a title to publish it to Hyper.'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await onPublish(named)
      setAsking(false)
    } catch (err) {
      setError(t('Publish failed: {error}', { error: err instanceof Error ? err.message : String(err) }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={[styles.card, { borderColor: colors.border }]}>
      <View style={[styles.bar, { borderBottomColor: colors.border }]}>
        <Text style={[styles.name, { color: colors.muted }]}>{t('Site')}</Text>
        <View style={styles.actions}>
          {scripted && !running && (
            <Pressable accessibilityRole='button' hitSlop={8} onPress={() => setRan(html)}>
              <Text style={[styles.action, { color: colors.accent }]}>{t('Run')}</Text>
            </Pressable>
          )}
          <Pressable accessibilityRole='button' disabled={busy} hitSlop={8} onPress={ask}>
            <Text style={[styles.action, { color: colors.accent }]}>{t('Publish to Hyper')}</Text>
          </Pressable>
        </View>
      </View>
      <View accessibilityLabel={t('Preview of the site')} style={styles.frame}>
        {/* Run makes a new WebView, so the page loads again with its scripts. */}
        <WebView
          key={running ? 'run' : 'still'}
          javaScriptEnabled={running}
          allowFileAccess={false}
          allowFileAccessFromFileURLs={false}
          allowUniversalAccessFromFileURLs={false}
          allowsInlineMediaPlayback
          cacheEnabled={false}
          domStorageEnabled
          geolocationEnabled={false}
          incognito
          javaScriptCanOpenWindowsAutomatically={false}
          mediaPlaybackRequiresUserAction
          mixedContentMode='never'
          nestedScrollEnabled
          originWhitelist={['*']}
          setSupportMultipleWindows={false}
          source={{ html: running ? html : still }}
          style={styles.page}
          onShouldStartLoadWithRequest={(request) => siteStaysInPreview(request.url)}
        />
      </View>
      {asking && (
        <View style={[styles.form, { borderTopColor: colors.border }]}>
          <TextInput
            accessibilityLabel={t('Site title')}
            autoFocus
            editable={!busy}
            maxLength={80}
            placeholder={t('Site title')}
            placeholderTextColor={colors.muted}
            returnKeyType='done'
            style={[styles.input, { borderColor: colors.border, color: colors.text, backgroundColor: colors.input }]}
            value={title}
            onChangeText={setTitle}
            onSubmitEditing={() => { void publish() }}
          />
          <Text style={[styles.note, { color: colors.muted }]}>{t('Anyone with the link can open it.')}</Text>
          {busy
            ? (
              <View style={styles.busy}>
                <ActivityIndicator size='small' color={colors.muted} />
                <Text style={[styles.note, { color: colors.muted }]}>{t('Publishing to Hyper...')}</Text>
              </View>
              )
            : (
              <View style={styles.buttons}>
                <Pressable accessibilityRole='button' hitSlop={8} onPress={() => { void publish() }}>
                  <Text style={[styles.action, { color: colors.accent }]}>{t('Publish')}</Text>
                </Pressable>
                <Pressable accessibilityRole='button' hitSlop={8} onPress={() => { setAsking(false); setError('') }}>
                  <Text style={[styles.action, { color: colors.muted }]}>{t('Cancel')}</Text>
                </Pressable>
              </View>
              )}
        </View>
      )}
      {error !== '' && <Text style={[styles.note, styles.error, { color: colors.danger }]}>{error}</Text>}
      {links.map((link) => (
        <View key={link.url} style={[styles.link, { borderTopColor: colors.border }]}>
          <Text style={[styles.note, { color: colors.muted }]}>{t('Published to Hyper')}</Text>
          <Text accessibilityRole='link' style={[styles.note, { color: colors.accent }]} onPress={() => onOpenUrl(link.url)}>{link.url}</Text>
          <Pressable
            accessibilityRole='button'
            hitSlop={8}
            onPress={() => {
              Clipboard.setString(link.url)
              setCopied(link.url)
            }}
          >
            <Text style={[styles.action, { color: colors.accent }]}>{copied === link.url ? t('Copied') : t('Copy')}</Text>
          </Pressable>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { alignSelf: 'stretch', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, marginTop: 10, overflow: 'hidden' },
  bar: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8 },
  name: { fontSize: 13, fontWeight: '600' },
  actions: { flexDirection: 'row', gap: 18 },
  action: { fontSize: 14, fontWeight: '600' },
  frame: { backgroundColor: '#ffffff', height: 360 },
  page: { backgroundColor: '#ffffff', flex: 1 },
  form: { borderTopWidth: StyleSheet.hairlineWidth, gap: 8, padding: 12 },
  input: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, fontSize: 15, paddingHorizontal: 10, paddingVertical: 8 },
  buttons: { flexDirection: 'row', gap: 20 },
  busy: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  note: { fontSize: 13 },
  error: { paddingHorizontal: 12, paddingVertical: 8 },
  link: { borderTopWidth: StyleSheet.hairlineWidth, gap: 4, padding: 12 }
})
