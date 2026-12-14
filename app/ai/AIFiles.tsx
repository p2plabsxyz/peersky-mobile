import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  findNodeHandle,
  type GestureResponderEvent,
  type NativeTouchEvent,
  type PanResponderGestureState
} from 'react-native'
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'

import { t } from '../i18n/i18n.mjs'
import { useT } from '../i18n/useT'
import { MODAL_ORIENTATIONS } from '../modal-orientations'
import { MAX_VIEW_TEXT, extensionOf, sizeText, typeText } from './attachments.mjs'
import type { Attachment } from './attachments-read'
import type { AIChatColors } from './ai-colors'
import { DOUBLE_TAP_MS, DOUBLE_TAP_ZOOM, fingerDistance, fingersMiddle, heldPan, pinchZoom, zoomAbout } from './picture-zoom.mjs'
import DownloadIcon from '../../assets/icons/bootstrap/download.svg'
import FileCodeIcon from '../../assets/icons/bootstrap/file-code.svg'
import FilePdfIcon from '../../assets/icons/bootstrap/filetype-pdf.svg'
import FileTextIcon from '../../assets/icons/bootstrap/file-text.svg'
import ImageIcon from '../../assets/icons/bootstrap/image.svg'
import XIcon from '../../assets/icons/bootstrap/x-lg.svg'

// Files in AI Chat as small previews, in the message box and in the
// questions they went with, and bigger when one is tapped: a picture over
// the chat, fit to the screen, to pinch to zoom, or a file's name, kind and
// size with the text the model reads of it, set as text. A picture AI Chat
// made opens there too, with Save, as on the desktop. Nothing in a file
// runs here.

/** A file a question went with, as the chat shows and keeps it (ai-chats.mjs). */
export type ChatFile = { name: string, kind: 'image' | 'text', size?: number, pages?: number, thumb?: string, id?: string }
/**
 * What a preview opens: what the chat keeps, and what was read while the app
 * has it. meta: the line under its name, in place of its kind and size.
 */
export type ShownFile = ChatFile & { read?: Attachment, meta?: string }
/** save: a picture AI Chat made, to Photos or the gallery; it says where it went. */
export type OpenedFile = { file: ShownFile, from: RefObject<View | null>, save?: () => Promise<string> }

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })
const CODE = new Set(['js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'cs', 'php', 'sh', 'json', 'html', 'css', 'xml', 'yaml', 'yml', 'sql'])

/** A file in the message box as its preview shows it. */
export function shownAttachment (file: Attachment): ShownFile {
  return { name: file.name, kind: file.kind, size: file.size, pages: file.pages, thumb: file.thumb, read: file }
}

function pictureOf (file: ShownFile) {
  return file.kind === 'image' ? file.thumb || file.read?.dataUrl || '' : ''
}

function metaText (file: ShownFile) {
  return [typeText(file.name, file.kind), sizeText(file.size)].filter(Boolean).join(' · ')
}

function TypeIcon ({ file, color, size }: { file: ShownFile, color: string, size: number }) {
  const ext = extensionOf(file.name)
  if (file.kind === 'image') return <ImageIcon width={size} height={size} color={color} />
  if (ext === 'pdf' || file.pages) return <FilePdfIcon width={size} height={size} color={color} />
  if (CODE.has(ext)) return <FileCodeIcon width={size} height={size} color={color} />
  return <FileTextIcon width={size} height={size} color={color} />
}

/**
 * One file as a small preview, a button that opens it bigger: a picture as
 * its small copy, another file as an icon with its name, kind and size.
 * onRemove: in the message box, a way to take it out.
 */
export function FilePreview ({ colors, file, large = false, onOpen, onRemove }: {
  colors: AIChatColors
  file: ShownFile
  large?: boolean
  onOpen: (opened: OpenedFile) => void
  onRemove?: () => void
}) {
  const ref = useRef<View>(null)
  const picture = pictureOf(file)
  const remove = onRemove && (
    <Pressable
      accessibilityLabel={t('Remove {name}', { name: file.name })}
      accessibilityRole='button'
      hitSlop={8}
      onPress={onRemove}
      style={picture ? [styles.tileRemove, { backgroundColor: colors.surface, borderColor: colors.border }] : styles.cardRemove}
    >
      <XIcon width={picture ? 9 : 12} height={picture ? 9 : 12} color={picture ? colors.text : colors.muted} />
    </Pressable>
  )
  if (picture) {
    return (
      <View style={onRemove ? styles.tileWrap : null}>
        <Pressable
          ref={ref}
          accessibilityLabel={t('Open {name}', { name: file.name })}
          accessibilityRole='button'
          onPress={() => onOpen({ file, from: ref })}
          style={({ pressed }) => (pressed ? styles.pressed : null)}
        >
          <Image accessibilityIgnoresInvertColors source={{ uri: picture }} style={[large ? styles.tileLarge : styles.tile, { borderColor: colors.border }]} />
        </Pressable>
        {remove}
      </View>
    )
  }
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Pressable
        ref={ref}
        accessibilityLabel={t('Open {name}', { name: file.name })}
        accessibilityRole='button'
        onPress={() => onOpen({ file, from: ref })}
        style={({ pressed }) => [styles.cardOpen, pressed ? styles.pressed : null]}
      >
        <View style={[styles.cardIcon, { backgroundColor: colors.accentSoft }]}>
          <TypeIcon color={colors.accent} file={file} size={16} />
        </View>
        <View style={styles.cardWords}>
          <Text numberOfLines={1} style={[styles.cardName, { color: colors.text }]}>{file.name}</Text>
          <Text numberOfLines={1} style={[styles.cardMeta, { color: colors.muted }]}>{metaText(file)}</Text>
        </View>
      </Pressable>
      {remove}
    </View>
  )
}

/** Focus goes back to the preview a view was opened from. */
export function focusBack (from: RefObject<View | null> | undefined) {
  setTimeout(() => {
    const node = from?.current ? findNodeHandle(from.current) : null
    if (node) AccessibilityInfo.setAccessibilityFocus(node)
  }, 400)
}

// The largest box with the picture's shape that fits the space.
function fitted (width: number, height: number, room: { width: number, height: number }) {
  if (!(width > 0 && height > 0 && room.width > 0 && room.height > 0)) return null
  const scale = Math.min(room.width / width, room.height / height)
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

function PictureView ({ file, onClose, onSave }: { file: ShownFile, onClose: () => void, onSave?: () => Promise<string> }) {
  const full = file.read?.dataUrl || ''
  const uri = full || file.thumb || ''
  const [shape, setShape] = useState(full && file.read?.width && file.read?.height ? { width: file.read.width, height: file.read.height } : null)
  const [room, setRoom] = useState({ width: 0, height: 0 })
  const [saving, setSaving] = useState(false)
  const [saveNote, setSaveNote] = useState('')
  const drag = useRef(new Animated.Value(0)).current
  // The zoom and the move, drawn by the native driver, and as they are now
  // for the next gesture to start from (picture-zoom.mjs).
  const zoom = useRef(new Animated.Value(1)).current
  const panX = useRef(new Animated.Value(0)).current
  const panY = useRef(new Animated.Value(0)).current
  const shown = useRef({ zoom: 1, x: 0, y: 0 })
  const lastTap = useRef(0)
  // The room's middle on the screen, and the sizes the sums need.
  const roomRef = useRef<View>(null)
  const place = useRef({ middle: { x: 0, y: 0 }, box: { width: 0, height: 0 }, room: { width: 0, height: 0 } })
  useEffect(() => {
    if (shape || !uri) return
    let live = true
    Image.getSize(uri, (width, height) => { if (live) setShape({ width, height }) }, () => {})
    return () => { live = false }
  }, [shape, uri])
  // A small copy is drawn no larger than its own size.
  const box = shape ? fitted(shape.width, shape.height, full ? room : { width: Math.min(room.width, shape.width), height: Math.min(room.height, shape.height) }) : null
  place.current.box = box || { width: 0, height: 0 }
  place.current.room = room

  const showZoom = useCallback((next: { zoom: number, x: number, y: number }, animate = false) => {
    const held = { zoom: next.zoom, ...heldPan(next, place.current.box, place.current.room, next.zoom) }
    shown.current = held
    if (!animate) {
      zoom.setValue(held.zoom)
      panX.setValue(held.x)
      panY.setValue(held.y)
      return
    }
    Animated.parallel([
      Animated.timing(zoom, { toValue: held.zoom, duration: 180, useNativeDriver: true }),
      Animated.timing(panX, { toValue: held.x, duration: 180, useNativeDriver: true }),
      Animated.timing(panY, { toValue: held.y, duration: 180, useNativeDriver: true })
    ]).start()
  }, [panX, panY, zoom])
  // Turned, or its size read: the move is held to the new room.
  useEffect(() => {
    showZoom(shown.current)
  }, [showZoom, room.width, room.height, box?.width, box?.height])

  // A point on the screen, from the middle of the room.
  const fromMiddle = (point: { x: number, y: number }) => ({ x: point.x - place.current.middle.x, y: point.y - place.current.middle.y })

  // Two fingers pinch it bigger or smaller, about the point between them.
  // One finger moves it while it is zoomed, and swipes it down to shut it
  // while it is not: far or fast, it shuts; otherwise it goes back in place.
  const pan = useMemo(() => {
    let from: { pinch: boolean, zoom: number, x: number, y: number, distance: number, focus: { x: number, y: number }, dx: number, dy: number } | null = null
    const begin = (touches: NativeTouchEvent[], g: PanResponderGestureState) => {
      const pinch = touches.length >= 2
      if (pinch) drag.setValue(0)
      from = { pinch, ...shown.current, distance: fingerDistance(touches), focus: fromMiddle(fingersMiddle(touches)), dx: g.dx, dy: g.dy }
      return from
    }
    const settle = () => {
      // Pinched back to about its size, it settles there, in the middle.
      if (shown.current.zoom < 1.05) showZoom({ zoom: 1, x: 0, y: 0 }, true)
      Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start()
    }
    return PanResponder.create({
      onStartShouldSetPanResponderCapture: (e) => e.nativeEvent.touches.length >= 2,
      onMoveShouldSetPanResponderCapture: (_, g) => g.numberActiveTouches >= 2 || (shown.current.zoom > 1
        ? Math.abs(g.dx) + Math.abs(g.dy) > 4
        : g.dy > 8 && Math.abs(g.dy) > Math.abs(g.dx) * 1.5),
      onPanResponderGrant: (e, g) => { begin(e.nativeEvent.touches, g) },
      onPanResponderMove: (e, g) => {
        const touches = e.nativeEvent.touches
        // A finger came or went: the gesture goes on from where it is.
        const at = from && from.pinch === (touches.length >= 2) ? from : begin(touches, g)
        if (at.pinch) {
          const next = pinchZoom(at.zoom, at.distance, fingerDistance(touches))
          const focus = fromMiddle(fingersMiddle(touches))
          const kept = zoomAbout(at.focus, at, at.zoom, next)
          showZoom({ zoom: next, x: kept.x + focus.x - at.focus.x, y: kept.y + focus.y - at.focus.y })
        } else if (at.zoom > 1) {
          showZoom({ zoom: at.zoom, x: at.x + g.dx - at.dx, y: at.y + g.dy - at.dy })
        } else {
          drag.setValue(Math.max(0, g.dy - at.dy))
        }
      },
      onPanResponderRelease: (_, g) => {
        const at = from
        from = null
        if (at && !at.pinch && shown.current.zoom <= 1 && (g.dy - at.dy > 120 || g.vy > 1.2)) onClose()
        else settle()
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderTerminate: () => {
        from = null
        settle()
      }
    })
  }, [drag, onClose, showZoom])

  // A double tap on the picture zooms in on that point, and back out.
  function tapped (e: GestureResponderEvent) {
    const now = Date.now()
    if (now - lastTap.current > DOUBLE_TAP_MS) {
      lastTap.current = now
      return
    }
    lastTap.current = 0
    if (shown.current.zoom > 1) {
      showZoom({ zoom: 1, x: 0, y: 0 }, true)
      return
    }
    const at = zoomAbout(fromMiddle({ x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }), { x: 0, y: 0 }, 1, DOUBLE_TAP_ZOOM)
    showZoom({ zoom: DOUBLE_TAP_ZOOM, ...at }, true)
  }

  async function save () {
    if (!onSave || saving) return
    setSaving(true)
    setSaveNote('')
    try {
      setSaveNote(await onSave())
    } catch (error) {
      setSaveNote(error instanceof Error ? error.message : '')
    } finally {
      setSaving(false)
    }
  }

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.viewer}>
      <View style={styles.viewerHeader}>
        <View style={styles.viewerTitle}>
          <Text numberOfLines={1} style={styles.viewerName}>{file.name}</Text>
          <Text numberOfLines={1} style={styles.viewerMeta}>{file.meta ?? metaText(file)}</Text>
        </View>
        {/* Save, as PeerChat's picture view has it, for a picture AI Chat made. */}
        {onSave && (
          <Pressable
            accessibilityLabel={Platform.OS === 'ios' ? t('Save to Photos') : t('Save to gallery')}
            accessibilityRole='button'
            disabled={saving}
            hitSlop={8}
            onPress={() => void save()}
            style={styles.viewerClose}
          >
            {saving ? <ActivityIndicator color='#f2f3f7' /> : <DownloadIcon width={20} height={20} color='#f2f3f7' />}
          </Pressable>
        )}
        <Pressable accessibilityLabel={t('Close media viewer')} accessibilityRole='button' hitSlop={8} onPress={onClose} style={styles.viewerClose}>
          <XIcon width={20} height={20} color='#f2f3f7' />
        </Pressable>
      </View>
      {saveNote !== '' && <Text accessibilityLiveRegion='polite' style={styles.viewerNote}>{saveNote}</Text>}
      <Animated.View
        {...pan.panHandlers}
        style={[styles.viewerBody, { opacity: drag.interpolate({ inputRange: [0, 300], outputRange: [1, 0.4], extrapolate: 'clamp' }), transform: [{ translateY: drag }] }]}
      >
        {/* A tap beside the picture shuts it; a tap on it does not. */}
        <Pressable
          ref={roomRef}
          accessible={false}
          onPress={onClose}
          style={styles.viewerBackdrop}
          onLayout={(e) => {
            setRoom({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })
            roomRef.current?.measureInWindow((x, y, width, height) => { place.current.middle = { x: x + width / 2, y: y + height / 2 } })
          }}
        >
          {box && (
            <Animated.View
              onStartShouldSetResponder={() => true}
              onResponderRelease={tapped}
              style={[box, { transform: [{ translateX: panX }, { translateY: panY }, { scale: zoom }] }]}
            >
              <Image accessibilityIgnoresInvertColors accessibilityLabel={file.name} resizeMode='contain' source={{ uri }} style={box} />
            </Animated.View>
          )}
        </Pressable>
      </Animated.View>
      {!full && <Text style={styles.viewerNote}>{t('Only a small copy is kept with the chat.')}</Text>}
    </SafeAreaView>
  )
}

function TextView ({ colors, file, onClose }: { colors: AIChatColors, file: ShownFile, onClose: () => void }) {
  const text = file.read?.text || ''
  const note = text
    ? (text.length > MAX_VIEW_TEXT ? t('Showing the start of the file.') : '')
    : file.size ? t('Only its name and size are kept with the chat.') : t('Only its name is kept with the chat.')
  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={[styles.sheet, { backgroundColor: colors.background }]}>
      <View style={[styles.sheetHeader, { borderBottomColor: colors.border }]}>
        <View style={[styles.cardIcon, { backgroundColor: colors.accentSoft }]}>
          <TypeIcon color={colors.accent} file={file} size={16} />
        </View>
        <View style={styles.viewerTitle}>
          <Text numberOfLines={1} style={[styles.sheetName, { color: colors.text }]}>{file.name}</Text>
          <Text numberOfLines={1} style={[styles.cardMeta, { color: colors.muted }]}>{metaText(file)}</Text>
        </View>
        <Pressable accessibilityLabel={t('Close')} accessibilityRole='button' hitSlop={8} onPress={onClose} style={styles.viewerClose}>
          <XIcon width={18} height={18} color={colors.text} />
        </Pressable>
      </View>
      {text !== '' && (
        <ScrollView contentContainerStyle={styles.sheetBody}>
          <Text selectable style={[styles.sheetText, { color: colors.text }]}>{text.slice(0, MAX_VIEW_TEXT)}</Text>
        </ScrollView>
      )}
      {note !== '' && <Text style={[styles.sheetNote, { color: colors.muted }]}>{note}</Text>}
    </SafeAreaView>
  )
}

/** The bigger view of a file, over the chat. Back on Android shuts it too. */
export function FileView ({ colors, opened, onClose }: { colors: AIChatColors, opened: OpenedFile | null, onClose: () => void }) {
  useT()
  const file = opened?.file || null
  const picture = file ? pictureOf(file) !== '' : false
  return (
    <Modal
      supportedOrientations={MODAL_ORIENTATIONS}
      animationType='fade'
      onRequestClose={onClose}
      statusBarTranslucent
      visible={file !== null}
    >
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
        <View accessibilityViewIsModal style={styles.fill}>
          {file && (picture ? <PictureView file={file} onClose={onClose} onSave={opened?.save} /> : <TextView colors={colors} file={file} onClose={onClose} />)}
        </View>
      </SafeAreaProvider>
    </Modal>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  pressed: { opacity: 0.7 },
  tileWrap: { paddingRight: 6, paddingTop: 6 },
  tile: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, height: 52, width: 52 },
  tileLarge: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, height: 120, width: 120 },
  tileRemove: { alignItems: 'center', borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, height: 20, justifyContent: 'center', position: 'absolute', right: 0, top: 0, width: 20 },
  card: { alignItems: 'center', borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', maxWidth: 240, paddingRight: 8 },
  cardOpen: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: 8, padding: 6 },
  cardIcon: { alignItems: 'center', borderRadius: 8, height: 32, justifyContent: 'center', width: 32 },
  cardWords: { flexShrink: 1 },
  cardName: { fontSize: 13, fontWeight: '600' },
  cardMeta: { fontSize: 12 },
  cardRemove: { padding: 4 },
  viewer: { backgroundColor: '#090a0d', flex: 1 },
  viewerHeader: { alignItems: 'center', flexDirection: 'row', gap: 10, minHeight: 52, paddingHorizontal: 14 },
  viewerTitle: { flex: 1, minWidth: 0 },
  viewerName: { color: '#f2f3f7', fontSize: 14, fontWeight: '700' },
  viewerMeta: { color: '#c9ccd6', fontSize: 12 },
  viewerClose: { alignItems: 'center', height: 40, justifyContent: 'center', width: 40 },
  // A zoomed picture stays under the header.
  viewerBody: { flex: 1, overflow: 'hidden' },
  viewerBackdrop: { alignItems: 'center', flex: 1, justifyContent: 'center' },
  viewerNote: { color: '#c9ccd6', fontSize: 13, paddingBottom: 8, paddingHorizontal: 14, textAlign: 'center' },
  sheet: { flex: 1 },
  sheetHeader: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', gap: 10, minHeight: 56, paddingHorizontal: 14 },
  sheetName: { fontSize: 15, fontWeight: '700' },
  sheetBody: { padding: 16 },
  sheetText: { fontFamily: MONO, fontSize: 13, lineHeight: 19 },
  sheetNote: { fontSize: 13, padding: 14, textAlign: 'center' }
})
