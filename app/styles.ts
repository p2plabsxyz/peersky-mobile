import { StyleSheet } from 'react-native'

export const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  browserShell: {
    backgroundColor: '#f5f8ff',
    flex: 1
  },
  browserShellContent: {
    flex: 1
  },
  browserSystemInset: {
    width: '100%'
  },
  browserToolbarStack: {
    position: 'relative',
    zIndex: 10
  },
  browserFullScreenHidden: {
    display: 'none'
  },
  browserToolbar: {
    alignItems: 'center',
    backgroundColor: '#f5f8ff',
    borderBottomColor: '#dbe6f6',
    borderBottomWidth: 1,
    columnGap: 4,
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingVertical: 6,
    zIndex: 10
  },
  browserToolbarControlGroup: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
    overflow: 'hidden'
  },
  browserToolbarTrailingControls: {
    justifyContent: 'flex-end'
  },
  browserNavButton: {
    alignItems: 'center',
    height: 38,
    justifyContent: 'center',
    width: 38
  },
  // Its own bar along the bottom, spread out rather than bunched at one end,
  // because there is nothing else on this row to make room for.
  browserNavBar: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingHorizontal: 8,
    paddingVertical: 6
  },
  browserNavBarButton: {
    alignItems: 'center',
    height: 46,
    justifyContent: 'center',
    minWidth: 46
  },
  browserNavButtonDisabled: {
    opacity: 0.35
  },
  browserSecurity: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    paddingLeft: 12
  },
  browserAddressContainer: {
    alignItems: 'center',
    backgroundColor: '#ffffff',
    // A pill at this height, with room either side of it, so the bar reads as
    // a field sitting on the chrome rather than a box wedged into it.
    borderRadius: 19,
    elevation: 2,
    flex: 1,
    flexDirection: 'row',
    height: 38,
    minWidth: 0,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.16,
    shadowRadius: 3
  },
  browserAddressBesideSecurity: {
    paddingLeft: 10
  },
  browserAddress: {
    color: '#151821',
    flex: 1,
    fontSize: 15,
    minWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  browserAddressActions: {
    alignItems: 'center',
    flexDirection: 'row',
    height: '100%',
    paddingRight: 8
  },
  // 32 wide around a 22 icon leaves 5 either side, so two of these side by
  // side sit 10 apart: the same gap as the shield to the text.
  browserAddressAction: {
    alignItems: 'center',
    height: 32,
    justifyContent: 'center',
    width: 32
  },
  browserAddressClearAction: {
    marginRight: 8
  },
  browserAddressReloadIcon: {
    transform: [{ translateY: 1 }]
  },
  browserAddressShareIcon: {
    transform: [{ translateY: 0.5 }]
  },
  browserTabCountButton: {
    alignItems: 'center',
    height: 38,
    justifyContent: 'center',
    width: 38
  },
  browserTabCountIcon: {
    alignItems: 'center',
    borderColor: '#24324f',
    borderRadius: 4,
    borderWidth: 2,
    height: 22,
    justifyContent: 'center',
    width: 22
  },
  browserTabCountText: {
    color: '#24324f',
    fontSize: 11,
    fontWeight: '900'
  },
  browserTabsScreen: {
    backgroundColor: '#eef4fc',
    flex: 1
  },
  browserTabsHeader: {
    alignItems: 'center',
    borderBottomColor: '#d2dff1',
    borderBottomWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 18
  },
  browserTabsTitle: {
    color: '#151821',
    fontSize: 26,
    fontWeight: '900',
    lineHeight: 30
  },
  browserTabsSubtitle: {
    color: '#68738a',
    fontSize: 13,
    marginTop: 2
  },
  browserTabsHeaderActions: {
    flexDirection: 'row',
    gap: 10
  },
  browserTabsGrid: {
    gap: 14,
    padding: 16
  },
  browserTabsGridRow: {
    gap: 14
  },
  browserTabsList: {
    paddingBottom: 24
  },
  browserTabCard: {
    backgroundColor: '#ffffff',
    borderColor: '#d4dfef',
    borderRadius: 16,
    borderWidth: 1,
    minHeight: 190,
    overflow: 'hidden',
    position: 'relative',
    width: '47.8%'
  },
  browserTabCardActive: {
    borderColor: '#2f80ed',
    borderWidth: 2
  },
  browserTabCardBody: {
    flex: 1,
    padding: 10
  },
  browserTabCardList: {
    minHeight: 112,
    width: '100%'
  },
  browserTabCardBodyList: {
    alignItems: 'center',
    flexDirection: 'row-reverse',
    gap: 12,
    paddingRight: 44
  },
  browserTabCardPreview: {
    alignItems: 'center',
    backgroundColor: '#f5f8ff',
    borderRadius: 10,
    flex: 1,
    justifyContent: 'center',
    minHeight: 116,
    overflow: 'hidden',
    padding: 12
  },
  browserTabCardPreviewWithThumbnail: {
    padding: 0
  },
  browserTabCardPreviewList: {
    flex: 0,
    height: 82,
    minHeight: 82,
    width: 112
  },
  browserTabCardPreviewText: {
    color: '#52617a',
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center'
  },
  browserTabCardFavicon: {
    height: 54,
    resizeMode: 'contain',
    width: 54
  },
  browserTabCardThumbnail: {
    left: 0,
    position: 'absolute',
    resizeMode: 'cover',
    top: 0,
    width: '100%'
  },
  browserTabCardDetails: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: 8,
    marginBottom: 9,
    minWidth: 0
  },
  browserTabCardDetailsList: {
    marginBottom: 0
  },
  browserTabCardHeaderFavicon: {
    height: 22,
    resizeMode: 'contain',
    width: 22
  },
  browserTabCardHeaderFallback: {
    alignItems: 'center',
    borderRadius: 6,
    height: 22,
    justifyContent: 'center',
    width: 22
  },
  browserTabCardHeaderFallbackText: {
    fontSize: 11,
    fontWeight: '900'
  },
  browserTabCardTitle: {
    color: '#202b43',
    flex: 1,
    fontSize: 13,
    fontWeight: '800',
    paddingRight: 30
  },
  browserTabCardClose: {
    alignItems: 'center',
    backgroundColor: '#e7eef8',
    borderRadius: 999,
    height: 26,
    justifyContent: 'center',
    position: 'absolute',
    right: 8,
    top: 8,
    width: 26
  },
  browserTabsNewButton: {
    alignItems: 'center',
    backgroundColor: '#1f6fd1',
    borderRadius: 10,
    height: 42,
    justifyContent: 'center',
    width: 42
  },
  browserTabsViewButton: {
    alignItems: 'center',
    borderRadius: 10,
    height: 42,
    justifyContent: 'center',
    width: 42
  },
  browserTabsBurnButton: {
    alignItems: 'center',
    backgroundColor: '#d44a3a',
    borderRadius: 10,
    height: 42,
    justifyContent: 'center',
    width: 42
  },
  browserTabsNewButtonDisabled: {
    opacity: 0.4
  },
  browserChip: {
    backgroundColor: '#e8f0fb',
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 7
  },
  browserChipText: {
    color: '#24324f',
    fontSize: 12,
    fontWeight: '800'
  },
  // Kept in step with BROWSER_HOME_PADDING, which index.tsx adds the notch
  // inset to so the wallpaper can bleed past it.
  browserHome: {
    paddingHorizontal: 18,
    paddingTop: 32,
    paddingBottom: 36
  },
  browserHomeTitle: {
    color: '#121722',
    fontSize: 32,
    fontWeight: '900',
    letterSpacing: 0
  },
  browserHomeSubtitle: {
    color: '#596276',
    fontSize: 15,
    lineHeight: 22
  },
  browserShortcutGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 28,
    width: '100%'
  },
  browserShortcut: {
    alignItems: 'center',
    gap: 9,
    // Kept in step with BROWSER_SHORTCUT_HORIZONTAL_PADDING, which is what the
    // label sizing measures against.
    paddingHorizontal: 4,
    width: '25%'
  },
  // A label on a photograph needs its own separation, whichever way round the
  // theme is. This is what lets the wallpaper stay a wallpaper.
  browserShortcutTitleOnLight: {
    textShadowColor: 'rgba(255, 255, 255, 0.95)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 5
  },
  browserShortcutTitleOnDark: {
    textShadowColor: 'rgba(0, 0, 0, 0.85)',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 5
  },
  browserShortcutIcon: {
    alignItems: 'center',
    // A tile to look at while the artwork decodes. Without it the frame is
    // transparent and the home screen reads as four bare labels on first paint.
    // Deliberately neutral: the icons are mint and a brand colour here would
    // flash the wrong colour and then change under you.
    backgroundColor: 'rgba(127, 140, 163, 0.18)',
    borderRadius: 16,
    height: 64,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 64
  },
  // Below the built-in apps, with air between the two so they read as two
  // groups rather than one grid that happens to be eight wide.
  browserFavouritesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 34,
    rowGap: 28,
    width: '100%'
  },
  browserFavouriteIcon: {
    alignItems: 'center',
    borderRadius: 16,
    height: 64,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 64
  },
  // A site's icon fills its tile, as an app's artwork does. It was drawn at 38
  // points in the middle, which read as a small square on a plate.
  browserFavouriteIconImage: {
    height: '100%',
    resizeMode: 'cover',
    width: '100%'
  },
  // The first letter of the site, for the many that serve no icon at all.
  browserFavouriteInitial: {
    fontSize: 26,
    fontWeight: '800'
  },
  browserShortcutIconFrame: {
    position: 'relative'
  },
  browserShortcutBadge: {
    alignItems: 'center',
    backgroundColor: '#d92d20',
    borderColor: '#ffffff',
    borderRadius: 10,
    borderWidth: 2,
    justifyContent: 'center',
    minHeight: 20,
    minWidth: 20,
    paddingHorizontal: 4,
    position: 'absolute',
    right: -7,
    top: -7
  },
  browserShortcutBadgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '900'
  },
  browserShortcutIconImage: {
    height: 80,
    width: 80
  },
  browserShortcutIconP2pmd: {
    backgroundColor: '#2f80ed'
  },
  browserShortcutIconHolesail: {
    backgroundColor: '#f35f73'
  },
  browserShortcutIconHyper: {
    backgroundColor: '#273b65'
  },
  browserShortcutIconPeerchat: {
    backgroundColor: '#1d513d'
  },
  browserShortcutIconText: {
    color: '#ffffff',
    fontSize: 22,
    fontWeight: '900'
  },
  browserShortcutTitle: {
    color: '#1d2943',
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 18,
    textAlign: 'center'
  },
  browserShortcutUrl: {
    color: '#667085',
    fontSize: 12
  },
  browserContent: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative'
  },
  browserContentPage: {
    flex: 1
  },
  // Over the padding that keeps pages off the notch, so the wallpaper reaches
  // the glass in landscape.
  browserHomeLayer: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  browserHomeLayerHidden: {
    opacity: 0
  },
  browserWebViewLayer: {
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
    zIndex: 1
  },
  // A browser tab behind another on Android, where the WebView is kept and not
  // drawn. On iOS it would be taken down and built again (see the tab layer).
  browserWebViewLayerHidden: {
    display: 'none',
    zIndex: 0
  },
  // Out of sight but still attached and laid out. A WebView inside a
  // display:none view has its media suspended by the platform, which is what
  // silenced PeerTunes the moment you switched tab, and on iOS it is taken
  // down and built again, which reloaded a browser tab every time you came
  // back to it. Kept full size so the page does not reflow to nothing and
  // lose its place.
  browserWebViewLayerOffscreen: {
    left: -20000,
    right: 20000,
    zIndex: 0
  },
  browserWebView: {
    backgroundColor: '#ffffff',
    flex: 1
  },
  // Black, what Force dark mode makes of a white page. iOS only: Android has
  // no band above the top, and its WebView shows this colour through a page
  // that paints no background, so black text would sit on black until it loaded.
  browserWebViewForceDark: {
    backgroundColor: '#000000'
  },
  browserWebViewCapture: {
    flex: 1
  },
  browserRestorePage: {
    flex: 1
  },
  p2pmdWorkspace: {
    backgroundColor: '#1f2027',
    flex: 1
  },
  p2pmdWorkspaceHeader: {
    alignItems: 'center',
    backgroundColor: '#24262f',
    borderBottomColor: '#3a3d49',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  p2pmdWorkspaceTitle: {
    color: '#f1f2f7',
    fontSize: 18,
    fontWeight: '800'
  },
  p2pmdWorkspaceParticipants: {
    backgroundColor: '#30364a',
    borderRadius: 999,
    flexShrink: 1,
    overflow: 'hidden',
    paddingHorizontal: 9,
    paddingVertical: 5
  },
  p2pmdWorkspaceParticipantsText: {
    color: '#cdd6ff',
    fontSize: 12,
    fontWeight: '700'
  },
  p2pmdWorkspaceRole: {
    backgroundColor: '#3a3020',
    borderRadius: 999,
    color: '#ffd27a',
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
    textTransform: 'uppercase'
  },
  p2pmdWorkspaceRoleHost: {
    backgroundColor: '#1d513d',
    color: '#c6f6df'
  },
  // Beside the local URL rather than in the header, which holds the tabs.
  p2pmdWorkspaceRoleInline: {
    flexShrink: 0,
    fontSize: 9,
    paddingHorizontal: 6,
    paddingVertical: 2
  },
  p2pmdWorkspaceUrlRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minWidth: 0
  },
  p2pmdTabsButton: {
    alignItems: 'center',
    height: 38,
    justifyContent: 'center',
    width: 30
  },
  p2pmdPreviewButton: {
    backgroundColor: '#2f80ed',
    borderRadius: 12,
    marginLeft: 'auto',
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  p2pmdPreviewButtonContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 7
  },
  p2pmdPreviewButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '800'
  },
  p2pmdEyeIcon: {
    alignItems: 'center',
    borderColor: '#fff',
    borderRadius: 3,
    borderWidth: 2,
    height: 14,
    justifyContent: 'center',
    transform: [{ rotate: '45deg' }],
    width: 14
  },
  p2pmdEyeIconDot: {
    backgroundColor: '#fff',
    borderRadius: 2,
    height: 4,
    transform: [{ rotate: '-45deg' }],
    width: 4
  },
  p2pmdPencilIcon: {
    height: 17,
    justifyContent: 'center',
    width: 17
  },
  p2pmdPencilBody: {
    backgroundColor: '#fff',
    borderRadius: 2,
    height: 3,
    left: 1,
    transform: [{ rotate: '-35deg' }],
    width: 14
  },
  p2pmdPencilTip: {
    backgroundColor: '#fff',
    height: 4,
    position: 'absolute',
    right: 1,
    top: 3,
    transform: [{ rotate: '-35deg' }],
    width: 3
  },
  p2pmdWorkspaceMeta: {
    alignItems: 'center',
    backgroundColor: '#202128',
    borderBottomColor: '#3a3d49',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7
  },
  p2pmdRoomIdentity: {
    flex: 1,
    gap: 3,
    minWidth: 0
  },
  p2pmdWorkspaceKeyRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    minWidth: 0
  },
  p2pmdWorkspaceKeyLabel: {
    backgroundColor: '#30364a',
    borderRadius: 6,
    color: '#cdd6ff',
    fontSize: 9,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: 5,
    paddingVertical: 2,
    textTransform: 'uppercase'
  },
  p2pmdWorkspaceKey: {
    color: '#59a6ff',
    flex: 1,
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 10,
    fontWeight: '700'
  },
  p2pmdWorkspaceUrl: {
    color: '#a2a8bb',
    flexShrink: 1,
    fontFamily: 'monospace',
    fontSize: 11,
    minWidth: 0
  },
  // Big enough to notice and to hit. At 10pt it read as a caption, and
  // people could not find their way back to a link they had just published.
  p2pmdPublishedUrlRow: {
    alignItems: 'center',
    backgroundColor: 'rgba(89, 166, 255, 0.14)',
    borderRadius: 8,
    flexDirection: 'row',
    gap: 6,
    marginTop: 2,
    minHeight: 30,
    minWidth: 0,
    paddingHorizontal: 8
  },
  p2pmdPublishedUrlLabel: {
    color: '#cdd6ff',
    fontSize: 12,
    fontWeight: '800'
  },
  p2pmdPublishedUrl: {
    color: '#59a6ff',
    flex: 1,
    fontFamily: 'monospace',
    fontSize: 11,
    minWidth: 0
  },
  p2pmdPublishedUrlAction: {
    color: '#cdd6ff',
    fontSize: 12,
    fontWeight: '800'
  },
  p2pmdWorkspaceSyncStatus: {
    color: '#cdd6ff',
    fontSize: 11,
    fontWeight: '700'
  },
  p2pmdHostAway: {
    backgroundColor: '#3a3122',
    borderBottomColor: '#6b5a32',
    borderBottomWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  p2pmdHostAwayText: {
    color: '#f5dca8',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18
  },
  p2pmdUnsavedDot: {
    backgroundColor: '#f5a524',
    borderRadius: 4,
    height: 8,
    width: 8
  },
  p2pmdMetaButton: {
    backgroundColor: '#30364a',
    borderColor: '#4c5675',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 9
  },
  p2pmdMetaButtonDanger: {
    backgroundColor: '#4a2730',
    borderColor: '#7c3b48'
  },
  p2pmdMetaButtonText: {
    color: '#f1f2f7',
    fontSize: 12,
    fontWeight: '800'
  },
  p2pmdMetaIconButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 11
  },
  p2pmdWorkspaceWebView: {
    backgroundColor: '#202128',
    flex: 1
  },
  // The note's editor, with the loading screen over it while a note opens or
  // closes.
  p2pmdWorkspaceEditor: {
    flex: 1
  },
  // Covers the whole note and is centred in it, like PeerChat's and
  // PeerTunes', in the editor's colour so a half-loaded page does not show
  // through. It used to sit in a small box in the bottom right corner.
  p2pmdWorkspaceLoader: {
    backgroundColor: '#202128',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0
  },
  content: {
    gap: 12,
    padding: 16
  },
  p2pmdAppContent: {
    backgroundColor: '#1f2027',
    flexGrow: 1
  },
  runtimeHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between'
  },
  title: {
    fontSize: 22,
    fontWeight: '700'
  },
  titleOnDark: {
    color: '#f1f2f7'
  },
  status: {
    fontSize: 14
  },
  tabRow: {
    flexDirection: 'row',
    gap: 10
  },
  tabButton: {
    backgroundColor: '#f1f1f1',
    borderColor: '#d8d8d8',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  tabButtonActive: {
    backgroundColor: '#0f6fd4',
    borderColor: '#0f6fd4'
  },
  tabButtonText: {
    color: '#222',
    fontSize: 14,
    fontWeight: '600'
  },
  tabButtonTextActive: {
    color: '#fff'
  },
  input: {
    borderColor: '#bbb',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  buttons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10
  },
  section: {
    borderColor: '#ddd',
    borderRadius: 8,
    borderWidth: 1,
    gap: 10,
    padding: 10
  },
  p2pmdSection: {
    backgroundColor: '#1f2027',
    gap: 20,
    paddingVertical: 4
  },
  p2pmdHeader: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between'
  },
  p2pmdHeaderCopy: {
    flex: 1,
    gap: 4
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '600'
  },
  p2pmdTitle: {
    color: '#f1f2f7'
  },
  helperText: {
    color: '#a2a8bb',
    fontSize: 13,
    lineHeight: 19
  },
  fieldLabel: {
    color: '#8c93a8',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase'
  },
  p2pmdInput: {
    backgroundColor: '#262832',
    borderColor: '#3a3d49',
    color: '#f1f2f7'
  },
  p2pmdSetupError: {
    backgroundColor: '#4b2430',
    borderColor: '#8f4c60',
    borderRadius: 10,
    borderWidth: 1,
    color: '#ffd6df',
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  emptyRoomTitle: {
    color: '#f1f2f7',
    fontSize: 15,
    fontWeight: '700'
  },
  p2pmdSetupBlock: {
    gap: 10
  },
  p2pmdActionRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    marginTop: 4
  },
  p2pmdPrimaryAction: {
    alignItems: 'center',
    backgroundColor: '#2f80ed',
    borderRadius: 10,
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  p2pmdPrimaryActionText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '800'
  },
  p2pmdCreateAction: {
    flexDirection: 'row',
    gap: 8
  },
  p2pmdActionHint: {
    color: '#dbeafe',
    fontSize: 11,
    fontWeight: '600'
  },
  p2pmdTextAction: {
    alignItems: 'center',
    borderColor: '#384052',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  p2pmdTextActionText: {
    color: '#9ec5ff',
    fontSize: 13,
    fontWeight: '800'
  },
  p2pmdActionDisabled: {
    opacity: 0.5
  },
  p2pmdDividerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    marginVertical: 2
  },
  p2pmdDividerLine: {
    backgroundColor: '#383b46',
    flex: 1,
    height: 1
  },
  p2pmdDividerText: {
    color: '#8c93a8',
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase'
  },
  p2pmdJoinAction: {
    alignItems: 'center',
    backgroundColor: '#1d513d',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  p2pmdJoinActionText: {
    color: '#c6f6df',
    fontSize: 14,
    fontWeight: '800'
  },
  p2pmdJoinTools: {
    flexDirection: 'row',
    gap: 10
  },
  p2pmdNameRow: {
    alignItems: 'stretch',
    flexDirection: 'row',
    gap: 10
  },
  p2pmdNameInput: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700'
  },
  p2pmdNameShuffle: {
    flex: 0,
    minWidth: 88
  },
  p2pmdNameSummary: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between'
  },
  p2pmdNameSummaryText: {
    flex: 1
  },
  p2pmdNameSummaryName: {
    fontWeight: '800'
  },
  p2pmdJoinTool: {
    alignItems: 'center',
    borderColor: '#384052',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  p2pmdRecentRooms: {
    gap: 8
  },
  p2pmdRecentRoom: {
    alignItems: 'center',
    backgroundColor: '#262832',
    borderColor: '#383b46',
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10
  },
  p2pmdRecentRoomPressed: {
    backgroundColor: '#30333f'
  },
  p2pmdRecentRoomKey: {
    color: '#d8dbea',
    flex: 1,
    fontFamily: 'monospace',
    fontSize: 13
  },
  p2pmdRecentRoomAction: {
    color: '#9ec5ff',
    fontSize: 12,
    fontWeight: '800'
  },
  // Ten recent notes at a time, with small buttons to the others.
  p2pmdRecentPages: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'center'
  },
  p2pmdRecentPageButton: {
    borderColor: '#383b46',
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  p2pmdRecentPageText: {
    color: '#9aa3b8',
    fontSize: 12,
    fontVariant: ['tabular-nums']
  },
  p2pmdScanner: {
    backgroundColor: '#000',
    flex: 1
  },
  p2pmdScannerOverlay: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center'
  },
  p2pmdScanGuide: {
    height: 240,
    width: 240
  },
  p2pmdScanCorner: {
    borderColor: '#fff',
    height: 42,
    position: 'absolute',
    width: 42
  },
  p2pmdScanTopLeft: {
    borderLeftWidth: 4,
    borderTopWidth: 4,
    left: 0,
    top: 0
  },
  p2pmdScanTopRight: {
    borderRightWidth: 4,
    borderTopWidth: 4,
    right: 0,
    top: 0
  },
  p2pmdScanBottomLeft: {
    borderBottomWidth: 4,
    borderLeftWidth: 4,
    bottom: 0,
    left: 0
  },
  p2pmdScanBottomRight: {
    borderBottomWidth: 4,
    borderRightWidth: 4,
    bottom: 0,
    right: 0
  },
  p2pmdScanHint: {
    color: '#fff',
    fontSize: 14,
    marginTop: 24,
    textAlign: 'center'
  },
  p2pmdScannerClose: {
    backgroundColor: 'rgba(0,0,0,.65)',
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
    position: 'absolute',
    right: 16,
    top: 12
  },
  p2pmdScannerCloseText: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '700'
  }
})

// P2PMD opens dark, so the styles above are the dark ones and these are the
// overrides that turn it light. Same key names, so a caller reads as
// [styles.p2pmdThing, light?.p2pmdThing] and nothing is theme-aware by
// accident. Only colours belong here; layout stays in one place above.
//
// Left out on purpose: the scanner (a camera viewfinder is dark either way),
// and the white strokes on the accent-filled preview button, which sit on
// blue in both themes.
export const p2pmdLight = StyleSheet.create({
  p2pmdWorkspace: { backgroundColor: '#f5f8ff' },
  p2pmdWorkspaceHeader: { backgroundColor: '#ffffff', borderBottomColor: '#dbe6f6' },
  p2pmdWorkspaceTitle: { color: '#1f2a44' },
  p2pmdWorkspaceParticipants: { backgroundColor: '#e5f0ff' },
  p2pmdWorkspaceParticipantsText: { color: '#1a5fb4' },
  p2pmdWorkspaceRole: { backgroundColor: '#fdf0d8', color: '#7a5312' },
  p2pmdWorkspaceRoleHost: { backgroundColor: '#d9f5e7', color: '#12503a' },
  p2pmdWorkspaceMeta: { backgroundColor: '#ffffff', borderBottomColor: '#dbe6f6' },
  p2pmdWorkspaceKeyLabel: { backgroundColor: '#e5f0ff', color: '#1a5fb4' },
  p2pmdWorkspaceKey: { color: '#1f6fd1' },
  p2pmdWorkspaceUrl: { color: '#687086' },
  p2pmdWorkspaceSyncStatus: { color: '#687086' },
  p2pmdHostAway: { backgroundColor: '#fdf0d8', borderBottomColor: '#f0d9a8' },
  p2pmdHostAwayText: { color: '#7a5312' },
  p2pmdWorkspaceWebView: { backgroundColor: '#ffffff' },
  p2pmdWorkspaceLoader: { backgroundColor: '#ffffff' },
  p2pmdPublishedUrlLabel: { color: '#1a5fb4' },
  p2pmdPublishedUrlAction: { color: '#1a5fb4' },
  p2pmdPublishedUrl: { color: '#1f6fd1' },
  p2pmdMetaButton: { backgroundColor: '#e8f0fb', borderColor: '#c3d3ea' },
  p2pmdMetaButtonDanger: { backgroundColor: '#fde8ec', borderColor: '#e8a9b6' },
  p2pmdMetaButtonText: { color: '#1f2a44' },
  p2pmdSection: { backgroundColor: '#f5f8ff' },
  p2pmdTitle: { color: '#1f2a44' },
  p2pmdInput: { backgroundColor: '#ffffff', borderColor: '#dbe6f6', color: '#1f2a44' },
  p2pmdSetupError: { backgroundColor: '#fde8ec', borderColor: '#e8a9b6', color: '#8f2740' },
  p2pmdTextAction: { borderColor: '#c3d3ea' },
  p2pmdTextActionText: { color: '#1f6fd1' },
  p2pmdDividerLine: { backgroundColor: '#dbe6f6' },
  p2pmdDividerText: { color: '#687086' },
  p2pmdJoinAction: { backgroundColor: '#d9f5e7' },
  p2pmdJoinActionText: { color: '#12503a' },
  p2pmdJoinTool: { borderColor: '#c3d3ea' },
  p2pmdRecentRoom: { backgroundColor: '#ffffff', borderColor: '#dbe6f6' },
  p2pmdRecentRoomPressed: { backgroundColor: '#e8f0fb' },
  p2pmdRecentRoomKey: { color: '#1f2a44' },
  p2pmdRecentRoomAction: { color: '#1f6fd1' },
  p2pmdRecentPageButton: { borderColor: '#dbe6f6' },
  p2pmdRecentPageText: { color: '#687086' },

  // The start screen borrows these from the shared set, which is dark-only.
  // Without them the headings and helper text stay pale grey on a white page
  // and read as missing rather than as text.
  helperText: { color: '#687086' },
  emptyRoomTitle: { color: '#1f2a44' },
  fieldLabel: { color: '#687086' },
  sectionTitle: { color: '#1f2a44' },
  // The page behind the whole tab. Left dark it frames the light content in
  // black down every edge.
  p2pmdAppContent: { backgroundColor: '#f5f8ff' }
})
