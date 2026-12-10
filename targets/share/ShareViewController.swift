import UIKit
import UniformTypeIdentifiers

// PeerSky in another app's share sheet. The files picked there are copied into
// the App Group the app and this extension share, with a list of them written
// last, and then PeerSky opens on PeerChat's send screen, which takes them from
// there (modules/peersky-share-inbox). Nothing is sent from here.
//
// iOS gives a share extension no call of its own to open its app, so it finds
// the app through the responder chain, as share extensions commonly do. When
// that does not open it, the files wait in the App Group and the card says to
// open PeerSky, which takes them whenever it next comes to the front.
final class ShareViewController: UIViewController {
  private static let wakeURL = URL(string: "peersky://share-inbox")!

  private enum Outcome {
    case working
    case openApp
    case nothing
    case tooBig
    case noSpace
    case unreadable
  }

  private let card = UIView()
  private let titleLabel = UILabel()
  private let messageLabel = UILabel()
  private let spinner = UIActivityIndicatorView(style: .medium)
  private let button = UIButton(type: .system)
  private var outcome = Outcome.working
  private var batchFolder: URL?
  private var cancelled = false
  private var finished = false

  override func viewDidLoad() {
    super.viewDidLoad()
    buildCard()
    show(.working)
    Task { await collect() }
  }

  // MARK: The card

  private func buildCard() {
    view.backgroundColor = UIColor.black.withAlphaComponent(0.25)

    card.backgroundColor = .secondarySystemGroupedBackground
    card.layer.cornerRadius = 16
    card.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(card)

    titleLabel.text = "PeerSky"
    titleLabel.font = .preferredFont(forTextStyle: .headline)
    titleLabel.textAlignment = .center
    titleLabel.adjustsFontForContentSizeCategory = true

    messageLabel.font = .preferredFont(forTextStyle: .body)
    messageLabel.textColor = .secondaryLabel
    messageLabel.numberOfLines = 0
    messageLabel.textAlignment = .center
    messageLabel.adjustsFontForContentSizeCategory = true

    spinner.hidesWhenStopped = true
    button.titleLabel?.font = .preferredFont(forTextStyle: .headline)
    button.addTarget(self, action: #selector(buttonTapped), for: .touchUpInside)

    let stack = UIStackView(arrangedSubviews: [titleLabel, spinner, messageLabel, button])
    stack.axis = .vertical
    stack.alignment = .fill
    stack.spacing = 14
    stack.translatesAutoresizingMaskIntoConstraints = false
    card.addSubview(stack)

    let wide = card.widthAnchor.constraint(equalToConstant: 340)
    wide.priority = .defaultHigh
    NSLayoutConstraint.activate([
      wide,
      card.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
      card.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
      card.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
      stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 22),
      stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
      stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
      stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20)
    ])
  }

  private func show(_ next: Outcome) {
    outcome = next
    if next == .working { spinner.startAnimating() } else { spinner.stopAnimating() }
    switch next {
    case .working:
      messageLabel.text = String(localized: "Getting your files ready...")
    case .openApp:
      messageLabel.text = String(localized: "Your files are ready. Open PeerSky to send them in PeerChat.")
    case .nothing:
      messageLabel.text = String(localized: "There is nothing here PeerSky can send.")
    case .tooBig:
      messageLabel.text = String(localized: "That is too big to send. A file can be up to 4 GB.")
    case .noSpace:
      messageLabel.text = String(localized: "There is not enough free space for these files.")
    case .unreadable:
      messageLabel.text = String(localized: "PeerSky could not read these files.")
    }
    button.setTitle(next == .working ? String(localized: "Cancel") : String(localized: "Done"), for: .normal)
  }

  @objc private func buttonTapped() {
    if outcome == .working {
      // Nothing is left behind: what was copied so far goes with the card.
      cancelled = true
      removeBatch()
      finish(cancel: true)
    } else {
      finish(cancel: false)
    }
  }

  private func finish(cancel: Bool) {
    guard !finished else { return }
    finished = true
    if cancel {
      extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
    } else {
      extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
    }
  }

  // MARK: Taking the files

  private func collect() async {
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    let providers = items.flatMap { $0.attachments ?? [] }.filter { provider in
      provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) ||
        provider.registeredTypeIdentifiers.contains { SharedFiles.isDataType($0) }
    }
    guard !providers.isEmpty else {
      show(.nothing)
      return
    }
    guard let inbox = FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: SharedFiles.appGroup)?
      .appendingPathComponent(SharedFiles.inboxFolder, isDirectory: true) else {
      show(.unreadable)
      return
    }

    let id = UUID().uuidString.lowercased()
    let folder = inbox.appendingPathComponent(id, isDirectory: true)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    } catch {
      show(.unreadable)
      return
    }
    batchFolder = folder

    var files: [[String: Any]] = []
    var tooBig = 0
    var failed = 0
    var noSpace = false
    var total: Int64 = 0
    for (index, provider) in providers.prefix(SharedFiles.maxFiles).enumerated() {
      if cancelled { return }
      let target = folder.appendingPathComponent(String(index), isDirectory: false)
      do {
        let saved = try await save(provider, to: target, budget: SharedFiles.maxBatchBytes - total)
        total += saved.size
        files.append(["file": String(index), "name": saved.name, "size": saved.size])
      } catch SharedFiles.Failure.tooBig {
        tooBig += 1
      } catch SharedFiles.Failure.noSpace {
        noSpace = true
        break
      } catch {
        failed += 1
      }
    }
    if cancelled { return }

    guard !files.isEmpty else {
      removeBatch()
      show(noSpace ? .noSpace : tooBig > 0 ? .tooBig : .unreadable)
      return
    }

    // Written last, so the app never takes a batch still being copied.
    let manifest: [String: Any] = [
      "version": 1,
      "id": id,
      "createdAt": Int64(Date().timeIntervalSince1970 * 1000),
      "files": files,
      "skipped": max(0, providers.count - SharedFiles.maxFiles),
      "tooBig": tooBig,
      "failed": failed + (noSpace ? 1 : 0)
    ]
    do {
      let data = try JSONSerialization.data(withJSONObject: manifest)
      try data.write(to: folder.appendingPathComponent(SharedFiles.manifestName), options: .atomic)
    } catch {
      removeBatch()
      show(.noSpace)
      return
    }
    batchFolder = nil
    openApp()
  }

  // Whichever way the app sharing it hands a file over: as a file, as a link
  // to one, or as the bytes themselves.
  private func save(_ provider: NSItemProvider, to target: URL, budget: Int64) async throws -> SharedFiles.Saved {
    // In the order the app sharing it lists them, its own best first. A
    // type it lists and cannot hand over is passed by for the next.
    let types = provider.registeredTypeIdentifiers.filter { SharedFiles.isDataType($0) }
    for type in types.prefix(SharedFiles.maxTypesTried) {
      do {
        return try await saveRepresentation(provider, type: type, to: target, budget: budget)
      } catch SharedFiles.Failure.tooBig {
        throw SharedFiles.Failure.tooBig
      } catch SharedFiles.Failure.noSpace {
        throw SharedFiles.Failure.noSpace
      } catch {
        // Not lent as a file: asked for as an item below.
      }
      if let saved = try await saveItem(provider, type: type, to: target, budget: budget) {
        return saved
      }
    }
    if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
       let saved = try await saveItem(provider, type: UTType.fileURL.identifier, to: target, budget: budget) {
      return saved
    }
    throw SharedFiles.Failure.unreadable
  }

  // A file iOS lends for as long as the handler runs, copied before it goes.
  private func saveRepresentation(_ provider: NSItemProvider, type: String, to target: URL, budget: Int64) async throws -> SharedFiles.Saved {
    let suggested = provider.suggestedName
    return try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<SharedFiles.Saved, Error>) in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
        guard let url else {
          continuation.resume(throwing: error ?? SharedFiles.Failure.unreadable)
          return
        }
        do {
          let size = try SharedFiles.copy(url, to: target, budget: budget)
          continuation.resume(returning: SharedFiles.Saved(name: SharedFiles.name(suggested: suggested, url: url, type: type), size: size))
        } catch {
          continuation.resume(throwing: error)
        }
      }
    }
  }

  private func saveItem(_ provider: NSItemProvider, type: String, to target: URL, budget: Int64) async throws -> SharedFiles.Saved? {
    let suggested = provider.suggestedName
    let item: NSSecureCoding? = try? await withCheckedThrowingContinuation { (continuation: CheckedContinuation<NSSecureCoding, Error>) in
      provider.loadItem(forTypeIdentifier: type, options: nil) { item, error in
        if let item {
          continuation.resume(returning: item)
        } else {
          continuation.resume(throwing: error ?? SharedFiles.Failure.unreadable)
        }
      }
    }
    switch item {
    case let url as URL:
      guard url.isFileURL else { return nil }
      let scoped = url.startAccessingSecurityScopedResource()
      defer { if scoped { url.stopAccessingSecurityScopedResource() } }
      let size = try SharedFiles.copy(url, to: target, budget: budget)
      return SharedFiles.Saved(name: SharedFiles.name(suggested: suggested, url: url, type: type), size: size)
    case let data as Data:
      let size = try SharedFiles.write(data, to: target, budget: budget)
      return SharedFiles.Saved(name: SharedFiles.name(suggested: suggested, url: nil, type: type), size: size)
    case let image as UIImage:
      // A screenshot from the markup screen comes as a picture, not a file.
      guard let data = image.pngData() else { return nil }
      let size = try SharedFiles.write(data, to: target, budget: budget)
      return SharedFiles.Saved(name: SharedFiles.name(suggested: suggested, url: nil, type: UTType.png.identifier), size: size)
    default:
      return nil
    }
  }

  private func removeBatch() {
    guard let folder = batchFolder else { return }
    try? FileManager.default.removeItem(at: folder)
    batchFolder = nil
  }

  // MARK: Opening PeerSky

  private func openApp() {
    var responder: UIResponder? = self
    while let current = responder {
      if let application = current as? UIApplication {
        application.open(Self.wakeURL, options: [:]) { [weak self] opened in
          DispatchQueue.main.async {
            guard let self else { return }
            if opened {
              // A moment for the open to go out before the extension ends.
              DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.finish(cancel: false) }
            } else {
              self.show(.openApp)
            }
          }
        }
        return
      }
      responder = current.next
    }
    show(.openApp)
  }
}
