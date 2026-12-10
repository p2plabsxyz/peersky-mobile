import ExpoModulesCore
import UniformTypeIdentifiers

// The files other apps shared to PeerSky. The share extension (targets/share)
// copies them into the App Group with a manifest.json written last. Taking
// them moves each one into the app's own cache, in peersky-share/<batch>/,
// the only place outside the pickers' folders the backend reads uploads from
// (backend/hyper/local-file.mjs), and removes the batch from the App Group.
//
// The manifest is checked as if anyone could have written it: names are
// cleaned, sizes are the files' own, only plain files directly in the batch's
// folder are taken, and the limits are the extension's. JavaScript checks it
// all once more (app/peerchat/shared-files.mjs).
public class PeerSkyShareInboxModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PeerSkyShareInbox")

    AsyncFunction("take") { () -> [[String: Any]] in
      ShareInbox.take()
    }

    Function("discard") { (id: String) in
      ShareInbox.discard(id)
    }

    Function("clearStaged") {
      ShareInbox.clearStaged()
    }
  }
}

enum ShareInbox {
  static let appGroup = "group.xyz.p2plabs.peersky"
  static let inboxFolder = "ShareInbox"
  static let stagingFolder = "peersky-share"
  static let manifestName = "manifest.json"
  static let maxManifestBytes = 64 * 1024
  static let maxFiles = 10
  static let maxFileBytes: Int64 = 4 * 1024 * 1024 * 1024
  static let maxBatchBytes: Int64 = 8 * 1024 * 1024 * 1024
  static let maxNameLength = 120
  // A batch still being copied has no manifest yet. One without a manifest
  // this old was left by a share that never finished.
  static let unfinishedAge: TimeInterval = 10 * 60

  private static var inbox: URL? {
    FileManager.default
      .containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
      .appendingPathComponent(inboxFolder, isDirectory: true)
  }

  private static var staging: URL? {
    FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?
      .appendingPathComponent(stagingFolder, isDirectory: true)
  }

  static func isBatchId(_ id: String) -> Bool {
    id.range(of: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", options: .regularExpression) != nil
  }

  static func take() -> [[String: Any]] {
    let manager = FileManager.default
    guard let inbox, let staging else { return [] }
    let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .creationDateKey]
    guard let entries = try? manager.contentsOfDirectory(at: inbox, includingPropertiesForKeys: keys, options: []) else {
      return []
    }

    var batches: [(created: Date, batch: [String: Any])] = []
    for entry in entries {
      let values = try? entry.resourceValues(forKeys: Set(keys))
      let id = entry.lastPathComponent
      guard isBatchId(id), values?.isDirectory == true, values?.isSymbolicLink != true else {
        try? manager.removeItem(at: entry)
        continue
      }
      let created = values?.creationDate ?? Date.distantPast
      let manifestURL = entry.appendingPathComponent(manifestName, isDirectory: false)
      guard let manifest = readManifest(manifestURL) else {
        if manager.fileExists(atPath: manifestURL.path) || Date().timeIntervalSince(created) > unfinishedAge {
          try? manager.removeItem(at: entry)
        }
        continue
      }
      let batch = stage(manifest, id: id, from: entry, into: staging.appendingPathComponent(id, isDirectory: true))
      try? manager.removeItem(at: entry)
      batches.append((created, batch))
    }
    return batches.sorted { $0.created < $1.created }.map { $0.batch }
  }

  private static func readManifest(_ url: URL) -> [String: Any]? {
    guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
          values.isRegularFile == true, values.isSymbolicLink != true,
          let size = values.fileSize, size > 0, size <= maxManifestBytes,
          let data = try? Data(contentsOf: url),
          let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          manifest["version"] as? Int == 1 else { return nil }
    return manifest
  }

  private static func count(_ value: Any?) -> Int {
    guard let number = value as? Int else { return 0 }
    return min(max(number, 0), 1000)
  }

  private static func stage(_ manifest: [String: Any], id: String, from folder: URL, into target: URL) -> [String: Any] {
    let manager = FileManager.default
    try? manager.removeItem(at: target)
    try? manager.createDirectory(at: target, withIntermediateDirectories: true)

    var skipped = count(manifest["skipped"])
    var tooBig = count(manifest["tooBig"])
    var failed = count(manifest["failed"])
    var total: Int64 = 0
    var files: [[String: Any]] = []
    let listed = (manifest["files"] as? [Any]) ?? []
    for case let entry as [String: Any] in listed.prefix(maxFiles * 2) {
      guard files.count < maxFiles else {
        skipped += 1
        continue
      }
      // Only a number, so the name can never lead out of the batch's folder.
      guard let stored = entry["file"] as? String,
            stored.range(of: "^[0-9]{1,2}$", options: .regularExpression) != nil else {
        failed += 1
        continue
      }
      let source = folder.appendingPathComponent(stored, isDirectory: false)
      guard let values = try? source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
            values.isRegularFile == true, values.isSymbolicLink != true,
            let size = values.fileSize.map(Int64.init), size > 0 else {
        failed += 1
        continue
      }
      guard size <= maxFileBytes, total + size <= maxBatchBytes else {
        tooBig += 1
        continue
      }
      var name = cleanName(entry["name"] as? String ?? "")
      if name.isEmpty { name = "file" }
      let staged = target.appendingPathComponent("\(files.count)-\(name)", isDirectory: false)
      do {
        try manager.moveItem(at: source, to: staged)
      } catch {
        failed += 1
        continue
      }
      total += size
      files.append([
        "uri": staged.absoluteString,
        "name": name,
        "size": Double(size),
        "mimeType": mimeType(for: name)
      ])
    }
    skipped += max(0, listed.count - maxFiles * 2)
    if files.isEmpty { try? manager.removeItem(at: target) }
    return ["id": id, "files": files, "skipped": skipped, "tooBig": tooBig, "failed": failed]
  }

  private static func mimeType(for name: String) -> String {
    let ext = (name as NSString).pathExtension
    guard !ext.isEmpty, let type = UTType(filenameExtension: ext) else { return "" }
    return type.preferredMIMEType ?? ""
  }

  static func discard(_ id: String) {
    guard isBatchId(id), let staging else { return }
    try? FileManager.default.removeItem(at: staging.appendingPathComponent(id, isDirectory: true))
  }

  static func clearStaged() {
    guard let staging else { return }
    try? FileManager.default.removeItem(at: staging)
  }

  // The same rules as the extension's SharedFiles.cleanName and
  // cleanSharedFileName in app/peerchat/shared-files.mjs.
  static func cleanName(_ raw: String) -> String {
    let last = raw.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
    var scalars = String.UnicodeScalarView()
    for scalar in last.precomposedStringWithCanonicalMapping.unicodeScalars {
      let value = scalar.value
      if value < 0x20 || value == 0x7f || (0x80...0x9f).contains(value) { continue }
      if (0x200b...0x200f).contains(value) || (0x202a...0x202e).contains(value) ||
        (0x2066...0x2069).contains(value) || value == 0xfeff { continue }
      if ":*?\"<>|".unicodeScalars.contains(scalar) {
        scalars.append("_")
        continue
      }
      scalars.append(scalar)
    }
    var name = String(scalars)
      .split(whereSeparator: { $0.isWhitespace })
      .joined(separator: " ")
      .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
    if name.count > maxNameLength {
      let ext = (name as NSString).pathExtension
      let keep = ext.isEmpty || ext.count > 16 ? "" : "." + ext
      name = String(name.prefix(maxNameLength - keep.count))
        .trimmingCharacters(in: CharacterSet(charactersIn: ". ")) + keep
    }
    return name
  }
}
