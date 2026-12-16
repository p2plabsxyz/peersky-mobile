import { useRef, useState } from 'react'
import { Image, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'

import { t, tp } from '../i18n/i18n.mjs'
import { aiMapApps, aiSourceHue, openAIMap } from './ai-chat.mjs'
import type { AIMap, AISource } from './ai-types'

type Colors = { text: string, muted: string, accent: string, border: string, surface: string }

/**
 * The pages a web search read, above the answer as PeerSky Desktop shows
 * them: a row of small cards, each with the site's icon (fetched by the
 * backend, a letter until it comes or when there is none), the site, the
 * number the answer cites it by, and its title. Each opens in a tab of its
 * own.
 */
export function SourceCards ({
  sources,
  icons,
  colors,
  onOpenUrl
}: {
  sources: AISource[]
  // A site's icon as a data address, null for none, missing while it comes.
  icons: ReadonlyMap<string, string | null>
  colors: Colors
  onOpenUrl: (url: string) => void
}) {
  return (
    <View style={styles.sources}>
      <Text style={[styles.sourcesHead, { color: colors.muted }]}>
        {tp({ one: '{count} source', other: '{count} sources' }, sources.length)}
      </Text>
      <ScrollView horizontal keyboardShouldPersistTaps='handled' showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sourcesRow}>
        {sources.map((source) => {
          const icon = icons.get(source.host)
          return (
            <Pressable
              key={source.n}
              accessibilityHint={source.host}
              accessibilityLabel={t('Source {n}: {title}', { n: source.n, title: source.title })}
              accessibilityRole='link'
              style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, pressed ? styles.pressed : null]}
              onPress={() => onOpenUrl(source.url)}
            >
              <View style={styles.cardTop}>
                {icon
                  ? <Image accessibilityIgnoresInvertColors source={{ uri: icon }} style={styles.icon} />
                  : (
                    <View style={[styles.badge, { backgroundColor: `hsl(${aiSourceHue(source.host)}, 55%, 45%)` }]}>
                      <Text style={styles.badgeText}>{(source.host[0] || '?').toUpperCase()}</Text>
                    </View>
                    )}
                <Text numberOfLines={1} style={[styles.host, { color: colors.muted }]}>{source.host}</Text>
                <Text style={[styles.number, { color: colors.accent }]}>{source.n}</Text>
              </View>
              <Text numberOfLines={2} style={[styles.title, { color: colors.text }]}>{source.title}</Text>
            </Pressable>
          )
        })}
      </ScrollView>
    </View>
  )
}

const TILE = 256

/**
 * A small OpenStreetMap map of the place a question was about, with a pin
 * and OpenStreetMap's credit. A tap opens the place in a maps app built on
 * OpenStreetMap when the phone has one (CoMaps, Organic Maps, OsmAnd), else
 * in DuckDuckGo Maps (ai-chat.mjs openAIMap). With no tiles (the map did
 * not load, or it is an older saved chat's, kept without its pictures) it
 * is the place alone, still a tap from the place, and it says so when the
 * map failed rather than showing nothing. A place that was never found
 * has no coordinates, so only DuckDuckGo Maps can open it.
 */
export function MapCard ({ map, colors, onOpenUrl }: { map: AIMap, colors: Colors, onOpenUrl: (url: string) => void }) {
  const [width, setWidth] = useState(0)
  const opening = useRef(false)
  const scale = width > 0 ? width / map.width : 0
  const height = Math.round(map.height * scale)
  const drawn = map.tiles.length > 0
  const inApps = aiMapApps(map, Platform.OS).length > 0
  // One tap opens one map, however fast the second comes.
  function open () {
    if (opening.current) return
    opening.current = true
    void openAIMap(map, { os: Platform.OS, openApp: (link: string) => Linking.openURL(link), openWeb: onOpenUrl })
      .catch(() => {})
      .finally(() => { opening.current = false })
  }
  return (
    <Pressable
      accessibilityHint={inApps ? t('Opens it in a maps app or in DuckDuckGo Maps') : t('Opens it in DuckDuckGo Maps')}
      accessibilityLabel={t('Map of {place}', { place: map.place })}
      accessibilityRole='link'
      style={({ pressed }) => [styles.map, { borderColor: colors.border }, pressed ? styles.pressed : null]}
      onLayout={(event) => setWidth(Math.floor(event.nativeEvent.layout.width))}
      onPress={open}
    >
      {drawn && scale > 0 && (
        <View style={[styles.mapWindow, { height, width }]}>
          {map.tiles.map((tile, index) => (
            <Image
              key={index}
              accessibilityIgnoresInvertColors
              source={{ uri: tile.data }}
              style={{
                height: Math.ceil(TILE * scale) + 1,
                left: Math.floor(tile.left * scale),
                position: 'absolute',
                top: Math.floor(tile.top * scale),
                width: Math.ceil(TILE * scale) + 1
              }}
            />
          ))}
          <View style={[styles.pin, { left: map.pin.left * scale - 9, top: map.pin.top * scale - 18 }]}>
            <View style={styles.pinDot} />
          </View>
          <Text style={styles.credit}>{t('© OpenStreetMap contributors')}</Text>
        </View>
      )}
      {(map.name !== '' || !drawn) && (
        <Text numberOfLines={2} style={[styles.mapName, drawn ? { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth } : null, { color: colors.text }]}>{map.name || map.place}</Text>
      )}
      {!drawn && (
        <Text style={[styles.mapNote, { color: colors.muted }]}>
          {map.failed
            ? (inApps ? t('The map could not be loaded from OpenStreetMap. Tap to open it in a maps app or in DuckDuckGo Maps.') : t('The map could not be loaded from OpenStreetMap. Tap to open it in DuckDuckGo Maps.'))
            : (inApps ? t('Tap to open it in a maps app or in DuckDuckGo Maps.') : t('Tap to open it in DuckDuckGo Maps.'))}
        </Text>
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  sources: { gap: 6 },
  sourcesHead: { fontSize: 12, fontWeight: '800' },
  sourcesRow: { gap: 8, paddingRight: 4 },
  card: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 6, minHeight: 76, padding: 10, width: 168 },
  cardTop: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  icon: { borderRadius: 4, height: 16, width: 16 },
  badge: { alignItems: 'center', borderRadius: 4, height: 16, justifyContent: 'center', width: 16 },
  badgeText: { color: '#ffffff', fontSize: 10, fontWeight: '800' },
  host: { flex: 1, fontSize: 12, fontWeight: '600' },
  number: { fontSize: 12, fontWeight: '800' },
  title: { fontSize: 13, fontWeight: '600', lineHeight: 17 },
  map: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', width: '100%' },
  mapWindow: { overflow: 'hidden' },
  // A drop: round on top, its point on the place.
  pin: { alignItems: 'center', backgroundColor: '#e5484d', borderBottomLeftRadius: 9, borderColor: '#ffffff', borderRadius: 9, borderBottomRightRadius: 0, borderWidth: 2, height: 18, justifyContent: 'center', position: 'absolute', transform: [{ rotate: '45deg' }], width: 18 },
  pinDot: { backgroundColor: '#ffffff', borderRadius: 3, height: 6, width: 6 },
  credit: { backgroundColor: 'rgba(255, 255, 255, 0.82)', bottom: 0, color: '#333333', fontSize: 10, paddingHorizontal: 4, paddingVertical: 1, position: 'absolute', right: 0 },
  mapName: { fontSize: 12, lineHeight: 16, paddingHorizontal: 10, paddingVertical: 6 },
  mapNote: { fontSize: 12, lineHeight: 16, paddingBottom: 8, paddingHorizontal: 10 },
  pressed: { opacity: 0.7 }
})
