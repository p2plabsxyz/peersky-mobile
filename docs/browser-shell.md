# Browser Shell

PeerSky Mobile combines a React Native browser interface, platform WebViews,
and a Bare runtime. The browser shell owns navigation and browser state while
the Bare runtime provides protocol-specific services such as `hyper://`.

## Contents

- [URL routing](#url-routing)
- [Browser state](#browser-state)
- [HTTP and HTTPS](#http-and-https)
- [Hyper](#hyper)
- [The browser's theme for pages](#the-browsers-theme-for-pages)
- [Internal apps](#internal-apps)
- [Burn](#burn)
- [Home wallpaper](#home-wallpaper)
- [First-run arrows](#first-run-arrows)
- [Settings and privacy](#settings-and-privacy)
- [Incognito tabs](#incognito-tabs)
- [Camera, microphone and location](#camera-microphone-and-location)
- [Video and the screen](#video-and-the-screen)
- [Native generation](#native-generation)
- [Tests](#tests)

## URL routing

The address bar accepts URLs and search terms. `app/browser-shell.mjs`
normalizes the input and routes it through one of three paths:

| URL | Handler |
| --- | --- |
| `http://` and `https://` | Loaded directly by the platform WebView |
| `hyper://` | Fetched by the Bare runtime through `hypercore-fetch`, then rendered by a WebView |
| `peersky://` | Resolved to a local app registered in `app/internal-apps-registry.mjs`, or for `peersky://p2p/hyperdrive/<view>/...` the Hyperdrive viewer |

Inputs without a URL scheme are treated as either a web address or a search.
The default search engine is DuckDuckGo; a custom HTTPS search template can be
configured in Settings.

A dotted name (`example.com`, `printer.local.`), an IP address
(`192.168.1.20`, `[fe80::1]`) and a name with a port or a slash at the end
(`router:8080`, `nas/`) are addresses, as on the desktop. A lone word, a
number such as `3.14`, `user@host` and anything with a space are searched. A
device on the local network opens over `http://`, since few of them have
`https://`: a private or link-local IP address, a single name, and names
ending in `.local`, `.lan`, `.home`, `.internal`, `.home.arpa` and the like,
with or without the dot at the end. Everything else opens over `https://`. An
`http://` page on the web is tried over `https://` first, and one on the local
network opens as it is (`getHttpsUpgradeUrl`).

Only supported schemes reach the browser renderer. External app schemes are
handled separately by the permission flow, and unsupported schemes are
blocked.

On iOS an App Store app page (`apps.apple.com` or `itunes.apple.com`,
`/app/.../id<number>`) goes to the App Store app as its `itms-apps:` link, as
Safari sends it there (`getAppStoreAppLink` in `app/browser-permissions.mjs`).
A tapped link goes straight there. A page that sends the tab there by itself,
as the install page does for an iPhone, asks first. Nothing is left blank
behind it: WebKit stops a page that sends itself on while it is still
loading, so the app asks that page whether any of it is on screen, and a
blank one goes from the tab's history as a file's step does. With links to
other apps set to Block in Settings it stays a web page.

A pass for the phone's wallet, as a ticket or a boarding pass is
(`application/vnd.apple.pkpass`, or up to ten in one
`application/vnd.apple.pkpasses` file), is not left in Downloads:

- On iOS it opens in the system's own Add sheet (`PeerSkyWalletPass`), where the
  system checks who signed it and only the person can add it. It is the answer
  the page itself got, so the tab's cookies count and nothing is asked for
  twice. A file that is not a valid pass, is over 50 MB or takes over a minute
  asks to be downloaded, as any other does.
- On Android the question before a download offers **Add to wallet** when an app
  on the phone takes passes (`walletPassType` in `BrowserDownloadsModule`). That
  app's own screen adds it.
- A tapped link with the pass in its own address (`isWalletSaveLink` in
  `app/browser-permissions.mjs`), or one whose site redirects there, goes to the
  Android app that claims it. It stays a web page with no such app, on Android
  10, which cannot tell an app from another browser, and with links to other
  apps set to Block in Settings.

PeerSky keeps no copy of a pass.

## Browser state

`app/index.tsx` coordinates the active browser state and renders the selected
source. Pure state transitions are kept outside the component so they can be
tested independently:

- `app/browser-shell.mjs` manages address normalization and per-tab navigation.
- `app/browser-tabs.mjs` manages tabs, live WebView allocation, page zoom, and
  serialized tab state.
- `app/browser-session.mjs` restores or resets a saved browsing session.
- `app/history/` stores bounded browsing history and provides address-bar
  suggestions.
- `app/bookmarks/` validates and stores bookmarks, their favicons and their
  folders, one level deep.
- `app/tabs/` captures and stores bounded tab previews. On Android a preview
  is drawn on the main thread and only scaled, encoded and saved on another
  (`patches/react-native-view-shot+4.0.3.patch`): as shipped, the library drew
  the views off the main thread, which Android 17 warns about.
- `app/downloads/` tracks downloads and connects the browser to the native
  download implementation. A download a page starts waits for the person to
  say yes, and a downloaded APK opens in the system's Downloads, since PeerSky
  does not hold the permission to install apps.

Tab history stores restorable URLs instead of retaining generated Hyper or
error HTML. On restoration, those URLs are fetched again. At most five browser
WebViews remain live at once; background tabs outside that set retain their
serializable state rather than an active renderer.

Closing the last tab, or every tab, in the tab list shows the home page, with
**Undo** there. Undo brings the tabs back in place of the empty one left.

A link from another app, with PeerSky as the default browser, opens in a tab
of its own, and the tab on screen stays as it was, whether PeerSky was open
or not. A tab with only the home page in it is used instead, and a link to an
app already open in a tab shows that tab. The same link again within 3
seconds is the same tap and opens once (`app/incoming-url-queue.mjs`).

## HTTP and HTTPS

Web pages use `react-native-webview`. Navigation callbacks synchronize the
current URL, title, history entry, back/forward state, favicon, and tab preview.
The Android system Back action first consumes WebView or tab history before it
can leave the app.

A WebView is sent to an address only when the app sends the tab somewhere: an
address typed, a link the app takes over, or a step built again. A step the
page made itself, a link, a redirect or its own Back, is recorded where the
page went, and the WebView keeps the address it was last sent to
(`getBrowserWebViewSource` in `app/browser-shell.mjs`). Sent the recorded
address instead, a page that had moved on by the time it arrived was pulled
back: a search box that steps back off its own history entry as it starts a
search landed on the page it stepped back to. The address the WebView was last sent
to, asked for again after the page went on from there, goes in a new WebView,
since the same address would not move it.

The native WebView component is exposed through
`app/downloads/PeerSkyWebView.ts`. It falls back to the stock WebView when the
generated native view is unavailable. Native integration supplies downloads,
media context actions, permissions, and request-level content blocking.

## Hyper

The React Native layer cannot fetch `hyper://` directly. Hyper navigation uses
this path:

1. `app/index.tsx` sends `RPC_HYPER_FETCH` to the Bare worklet.
2. `backend/rpc/router.mjs` dispatches the request to
   `backend/hyper/fetch.mjs`.
3. `hypercore-fetch` reads from the Hyper SDK using a read-only fetch instance.
4. HTML responses pass through the bounded asset rewriting logic in
   `backend/hyper/assets.mjs`.
5. The resulting HTML is rendered by a WebView with its Hyper URL retained as
   the visible browser address.

A folder that comes back as hypercore-fetch's list of names, with no index
file and no `raw` in its address, opens in the Hyperdrive viewer in the same
tab instead (`app/hyperdrive/viewer-route.mjs`). The viewer is a page of its
own, served from `127.0.0.1`, under its `peersky://p2p/hyperdrive/` address;
see [Hyper](hyper.md#folders-files-photos-and-videos).

```mermaid
sequenceDiagram
  participant Shell as Browser shell
  participant Worklet as Bare worklet
  participant Peers as Hyper peers
  participant View as WebView

  Shell->>Worklet: RPC_HYPER_FETCH hyper://key/path
  Worklet->>Peers: blocks it does not have on disk
  Peers-->>Worklet: blocks, kept on disk
  Worklet-->>Shell: HTML, small assets inlined, the rest as signed links
  Shell->>View: render, the address bar keeps hyper://
  View->>Worklet: images and media from 127.0.0.1, with Range
  View->>Shell: the page calls fetch on a hyper:// URL, over postMessage
  Shell->>Worklet: checked by page-access.mjs, a write asks first
```

Small assets may be inlined within configured count, size, and concurrency
budgets. Streamable or larger media is served through the authenticated
loopback server in `backend/hyper/asset-server.mjs`. The generated asset URLs
carry an unguessable token, and the server accepts only validated Hyper asset
requests. The loopback route avoids buffering complete videos in JavaScript
memory and supports range requests used by media playback.

Navigation sequence checks prevent an older, slower Hyper request from
overwriting a newer page. Hyper history entries are restored by URL rather
than by persisting remote HTML.

## The browser's theme for pages

Pages made for PeerSky or Agregore, like the apps at agregore.mauve.moe, load
`browser://theme/vars.css` and `browser://theme/style.css` (Agregore's own
pages also ask for `agregore://theme/`), as they do on the desktop. Both
WebViews answer those two schemes for the `theme` host: on iOS a
`WKURLSchemeHandler` in `PeerSkyWebViewManager.m.template`, on Android
`themeResponse` in `PeerSkyWebViewClient.kt.template`, before any content
blocking. Anything else on those schemes is not found.

WebKit counts those schemes as insecure beside `https://`, so it does not load
them into an `https://` page at all. Every tab therefore also runs
`createBrowserThemeScript` at document start: when a `<link>` or `<style>`
asks for the theme, it puts the variables in a `<style>` just before it and
points a link to `style.css` at a `data:` copy. A page that never asks is left
alone, and the script stops watching once the page has loaded.

The files come from `app/browser-theme.mjs`, handed to every tab as the
`themeFiles` prop. `vars.css` sets the `--browser-theme-*` variables (font,
background, page background, text, primary and secondary highlight, hover and
active) from the app's own light or dark setting, as the pages the app builds
do, not the system's, and the desktop's highlights. Agregore's pages map their
own `--theme-*` names from these. `style.css` is the desktop's, copied to
`assets/browser-theme/style.css` with `node scripts/sync-browser-theme.mjs
../peersky-browser`, which also writes `app/browser-theme-style.mjs`. A page
picks up a change of light or dark the next time it loads.

## Internal apps

`app/internal-apps-registry.mjs` is the canonical registry for local
`peersky://` routes. `app/internal-apps.ts` maps those route identifiers to the
React Native runtime views. Internal apps share the browser tab and navigation
model but do not load arbitrary remote HTML as an app screen.

The current internal routes include P2PMD, Hyperdrive, PeerTunes, and Holesail
diagnostics. Protocol details are documented separately in [P2PMD](p2pmd.md),
[PeerTunes](peertunes.md), [Hyper](hyper.md), and [Holesail](holesail.md).

## Burn

Burn Tabs and Data closes every tab and clears history and cached website
files under a wall of flame (`app/BurnAnimation.tsx`, its timeline in
`app/burn-plan.mjs`). The fire comes up from the bottom, the tabs go once it
covers the screen, and it goes on up and off the top once the burn is on the
screen: on a busy phone it waits over the screen until then, so the old tabs
are never seen going. Its clock starts once it is laid out and a frame has
gone by, so a slow first frame (the first burn after PeerSky opens, a busy
phone) cannot use up the rise before anything shows. With Reduce Motion on iOS
or Remove animations on Android it does not move: it fades in where it stands,
the tabs burn under it, and it fades out once the burn is on the screen.

## Home wallpaper

The home screen's photo (`app/BrowserHomeBackground.tsx`) is sized to the
home screen with nothing being typed and pinned to the top. While a field has
the keyboard, the bar at the bottom goes and the space grows (iOS), or the
space above the keyboard shrinks (Android); none of that changes the photo's
size or place (`nextWallpaperFrame` in `app/browser-home-layout.mjs`). Only a
new width, the phone turned, does.

## First-run arrows

Somebody new to PeerSky gets arrows with short labels once the welcome is
done: on the home screen to the address bar, the P2P apps, Nearby devices,
Burn (while it is the toolbar button) and the menu; on the home screen's AI
search bar the first time it shows, once AI is on; and in AI Chat to past
chats, the model menu, Local AI settings, the web search globe and voice,
over a new empty chat once its welcome is done. The screen dims, each
control is lit where it is, and a tap anywhere, the back button or a screen
reader's escape puts them away for good. Nothing about AI shows while AI is
off, and nothing shows over a sheet, a menu, the keyboard or a welcome.

- `app/onboarding/onboarding-state.mjs` decides who sees them and keeps
  `onboarding-arrows.json`. A phone with none of an earlier install's files
  (`welcome-seen`, `browser-tabs.json`, `browser-preferences.json`,
  `browser-history.json`) on this version's first start is new; any other
  phone is an update and gets none. The answer is written down then, so the
  files that first start writes never change it. Like the welcome markers,
  the file stays on the phone and only clearing the app's data resets it.
- `app/onboarding/OnboardingArrows.tsx` draws them. Each control registers
  itself (`useOnboardingTarget`), and the overlay measures them with
  `measureInWindow` again and again while it is up, so the arrows follow a
  turn of the phone, the keyboard, the safe areas and a change of text size.
  A control that is not on screen gets no arrow.
- `app/onboarding/onboarding-layout.mjs` places the labels: never on a
  control, never one arrow over another lit control or label, inside the
  screen they are about. A label that fits nowhere (the biggest text sizes on
  a small phone) is left out rather than drawn over something.

## Settings and privacy

Browser preferences are stored and validated by `app/settings/`. They cover
startup behavior, appearance, accessibility, search, permissions, data
clearing, and privacy controls.

Network-level ad and tracker blocking is initialized before restored WebViews
are mounted. Android evaluates requests in the custom WebView client. iOS uses
compiled WebKit content rules. See [Ads and tracker blocking](content-blocking.md)
for setup, update behavior, and platform limitations.

## Incognito tabs

**New Incognito Tab** in the menu opens a tab that keeps nothing: no history
entries, no tab preview on disk, no HTTP cache, and it is never written into
the saved session, so it is gone when the app closes. Links and popups opened
from it stay incognito, and the address bar and tab list mark it.

Cookies and site storage are kept apart from normal tabs. The app names a
session for each run of incognito tabs (`incognitoSession` in
`PeerSkyWebViewManager`), kept while any of them is open and replaced once the
last one closes. On iOS a session is one WebKit data store that is never
written to disk. Android WebViews all share one cookie jar, and
react-native-webview's own `incognito` prop empties it, signing people out of
every normal tab, so there a session is a WebView profile of its own, and the
profiles of earlier sessions are deleted. Going back builds a new WebView, and
the session is what lets it keep the tab's cookies. Profiles need Android
System WebView 123 or later; on an older one the menu says to update it rather
than opening a tab that would share cookies.

A `hyper://` site cannot publish from an incognito tab: its answer would be
saved in Permissions and its drives would stay on the phone. Drives opened in
one still go through the app's Hyper node, which keeps their blocks like any
other drive's until P2P data is cleared.

A download from an incognito tab never sends the cookies normal tabs share,
which would tell the site who it is. On Android it sends the tab's own, from
its profile, while the tab is open. On iOS it sends none: the tab's WebKit
store cannot be read from outside the WebView.

## Camera, microphone and location

A site asks before it gets the camera, the microphone or the location, with
its own address in the question. iOS shows WebKit's prompt. On Android the
app asks, through a patch to react-native-webview
(`patches/react-native-webview+13.16.0.patch`): as shipped, the library gave
them to any site once the app held the Android permission, as it does after a
QR code scan.

## Video and the screen

The screen stays on while the tab in front plays a video with sound, inline
or in full screen, in the page or in a frame inside it. The web view decides
this by its own rule: a paused, ended or muted video, one with no sound track
and an app in the background do not keep the screen on. The tab left behind
when another comes to the front is paused (`PAUSE_TAB_MEDIA_SCRIPT` in
`app/browser-tabs.mjs`). Pages have no way to ask PeerSky for it, so there is
nothing for a site to fake.

On iOS WebKit holds the screen under a reason of its own, apart from the flag
the app sets, so `expo-keep-awake` letting go (AI Chat, voice mode, Link
Device) never drops a video's hold, and a video ending never drops theirs.
WebKit holds nothing for a video that loops, and YouTube Shorts loop, so the
phone slept in the middle of one. On iOS the page also tells the app what
plays (`app/browser-video-awake.mjs`): a script run before the page's own
looks at each video with the browser's getters, taken before any page script
ran, and says playing while one plays with sound (not paused or ended, not
muted, a volume above nothing, a sound track, its time moving on) and shows
at least 64 points each way on screen, in full screen or in Picture in
Picture, on a page that is showing. It sends through the bridge's sealed
sender with the tab's token, again every 10 seconds while it plays. The app
then holds the screen with an `expo-keep-awake` tag of its own,
`browser-video`, only for the tab in front showing a web page and only while
PeerSky is active, and lets go when the video pauses, ends or is muted, when
the page navigates or its process ends, when another tab or an app screen
comes to the front, on burn, in the background, or 25 seconds after the page
last said so. A page cannot hold it with a video that does not really play
with sound, nor with a hidden or tiny one. Videos in frames inside a page
are not seen (the script runs in the page's own frame only); WebKit's own
hold still covers the ones that do not loop.

On Android the WebView asks for it on the view it draws in when the video
starts: the WebView, or in full screen a view inside the one
react-native-webview puts on top. Android only counts a view that is on
screen. Full screen hid the WebView and leaving it took the other view away,
so the screen went off in the middle of a full screen video, and again after
going back to the page. A patch to react-native-webview
(`patches/react-native-webview+13.16.0.patch`) gives each tab an empty view
that asks for whatever those views ask for, keeps a full screen view that
still holds the screen attached out of sight until the WebView lets go of it,
and then hands the window its own flags again: when the app comes back to the
front, Android can copy a view's request into the flags the app set, and the
screen stayed on after the video had stopped. A video muted while it plays
keeps the screen on until it pauses or ends, as the WebView does.

## Native generation

Native browser code is generated during Expo prebuild by the tracked config
plugins and templates under `plugins/`. Edit those sources instead of editing
generated files under `android/` or `ios/`, because a later prebuild can replace
generated changes.

Backend changes also require regenerating `app/app.bundle.mjs`:

```sh
npm run bundle:bare
```

## Tests

Protocol-independent browser behavior is covered under `test/platform/`.
Hyper and other protocol behavior is covered under `test/protocol/`, with live
integration coverage under `test/integration/` where applicable.

Run the standard checks with:

```sh
npm run lint
npx tsc --noEmit
npm test
```

The test suite covers pure navigation and persistence helpers, generated native
configuration, Hyper fetching and assets, the loopback asset server, and
protocol runtime behavior. Device smoke testing is still required for WebView
rendering, system permissions, downloads, media playback, sharing, rotation,
and native content blocking.
