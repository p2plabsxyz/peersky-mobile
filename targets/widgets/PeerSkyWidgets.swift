import Security
import SwiftUI
import WidgetKit

@main
struct PeerSkyWidgets: WidgetBundle {
  var body: some Widget {
    PeerSkyBrowserWidget()
    PeerSkyLocalAIWidget()
    PeerTunesWidget()
    PrivateSearchLockScreenWidget()
    BurnLockScreenWidget()
    BookmarksLockScreenWidget()
    P2PSitesLockScreenWidget()
    ClearP2PDataLockScreenWidget()
  }
}

/// Where a tap on a widget goes. Each is a peersky://shortcut/ link the app
/// reads in app/home-shortcuts.mjs.
enum WidgetLinks {
  static let search = URL(string: "peersky://shortcut/search")!
  // AI Chat with its message box ready, or Settings > Local AI while AI is
  // off: the app decides (app/index.tsx).
  static let localAI = URL(string: "peersky://shortcut/local-ai")!
  // The lock screen buttons, each done as soon as the app opens.
  static let privateSearch = URL(string: "peersky://shortcut/private-search")!
  static let bookmarks = URL(string: "peersky://shortcut/bookmarks")!
  static let p2pSites = open("peersky://p2p/")
  // Burn and Clear all P2P data cannot be undone, and any app or web page can
  // open a peersky:// link. Theirs carry this install's key, and the app does
  // neither without it (app/home-shortcuts.mjs). Read each time the button is
  // drawn.
  static var burn: URL { withKey("peersky://shortcut/burn") }
  static var clearP2PData: URL { withKey("peersky://shortcut/clear-p2p-data") }
  private static let peerTunesApp = open("peersky://p2p/peertunes/")

  /// PeerTunes, and with a song on the widget, Now Playing with that song.
  /// The song goes in a parameter of its own, beside the address, so the
  /// PeerTunes tab keeps its plain address (app/home-shortcuts.mjs).
  static func peerTunes(showing song: PeerSkyWidgetStore.NowPlaying?) -> URL {
    guard let song else { return peerTunesApp }
    let id = song.id ?? ""
    let plain = id.count <= 64 && id.unicodeScalars.allSatisfy { $0.isASCII && CharacterSet.alphanumerics.contains($0) }
    guard plain else { return peerTunesApp }
    return URL(string: "\(peerTunesApp.absoluteString)&song=\(id)") ?? peerTunesApp
  }

  /// Opens an address in the app: an app goes back to its tab, anything else
  /// gets a new one.
  static func open(_ target: String) -> URL {
    // Everything but the unreserved characters, so an address with its own
    // query string arrives whole.
    let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    let encoded = target.addingPercentEncoding(withAllowedCharacters: unreserved) ?? ""
    return URL(string: "peersky://shortcut/open?url=\(encoded)") ?? search
  }

  private static func withKey(_ link: String) -> URL {
    guard let key = lockScreenKey() else { return URL(string: link)! }
    return URL(string: "\(link)?key=\(key)")!
  }

  private static let lockScreenKeyName = "lockScreenKey"
  private static let lockScreenKeyLock = NSLock()

  /// 32 random bytes as hex, kept in the App Group, which only PeerSky and its
  /// widgets can read. Made here, the first time a button with it is drawn,
  /// and only here: the app reads it. Nil without the App Group or a random
  /// number, and then the button's link has no key and does nothing.
  private static func lockScreenKey() -> String? {
    lockScreenKeyLock.lock()
    defer { lockScreenKeyLock.unlock() }
    guard let defaults = UserDefaults(suiteName: PeerSkyWidgetStore.appGroup) else { return nil }
    if let key = defaults.string(forKey: lockScreenKeyName),
       key.count == 64, key.allSatisfy({ "0123456789abcdef".contains($0) }) {
      return key
    }
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
    let key = bytes.map { String(format: "%02x", $0) }.joined()
    defaults.set(key, forKey: lockScreenKeyName)
    return key
  }
}
