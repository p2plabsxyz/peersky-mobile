import Foundation
import UniformTypeIdentifiers

// What the share extension keeps of a shared file, and the limits on it. The
// app reads the same batch with modules/peersky-share-inbox and checks it all
// again; app/peerchat/shared-files.mjs has the same limits and name rules.
enum SharedFiles {
  static let appGroup = "group.xyz.p2plabs.peersky"
  static let inboxFolder = "ShareInbox"
  static let manifestName = "manifest.json"
  // The same as PeerChat takes in one send (app/media/media-moderation.mjs).
  static let maxFiles = 10
  static let maxFileBytes: Int64 = 4 * 1024 * 1024 * 1024
  static let maxBatchBytes: Int64 = 8 * 1024 * 1024 * 1024
  static let maxNameLength = 120
  // How many of the types a shared item comes as are tried before it is
  // given up on.
  static let maxTypesTried = 4

  enum Failure: Error {
    case tooBig
    case noSpace
    case unreadable
  }

  struct Saved {
    let name: String
    let size: Int64
  }

  // A file, photo or video. A web link or plain words are not files, and the
  // activation rule in Info.plist leaves them out too.
  static func isDataType(_ identifier: String) -> Bool {
    guard let type = UTType(identifier) else { return false }
    return type.conforms(to: .data) && !type.conforms(to: .url) && !type.conforms(to: .plainText)
  }

  /// Copies one regular file, refusing folders, links, empty files and any
  /// file over the limits. On the same disk the copy is a clone.
  static func copy(_ source: URL, to target: URL, budget: Int64) throws -> Int64 {
    let values = try source.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
    guard values.isRegularFile == true, values.isSymbolicLink != true else { throw Failure.unreadable }
    let size = Int64(values.fileSize ?? 0)
    guard size > 0 else { throw Failure.unreadable }
    guard size <= maxFileBytes, size <= budget else { throw Failure.tooBig }
    try? FileManager.default.removeItem(at: target)
    do {
      try FileManager.default.copyItem(at: source, to: target)
    } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError {
      throw Failure.noSpace
    }
    return size
  }

  static func write(_ data: Data, to target: URL, budget: Int64) throws -> Int64 {
    let size = Int64(data.count)
    guard size > 0 else { throw Failure.unreadable }
    guard size <= maxFileBytes, size <= budget else { throw Failure.tooBig }
    do {
      try data.write(to: target, options: .atomic)
    } catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileWriteOutOfSpaceError {
      throw Failure.noSpace
    }
    return size
  }

  /// The name a file goes by in the chat: the one the other app suggests, or
  /// the file's own, with an extension for its type when it has none.
  static func name(suggested: String?, url: URL?, type: String) -> String {
    var name = cleanName(suggested ?? "")
    if name.isEmpty, let url { name = cleanName(url.lastPathComponent) }
    if name.isEmpty { name = "file" }
    if (name as NSString).pathExtension.isEmpty {
      let fromURL = url.map { cleanName($0.pathExtension) } ?? ""
      let ext = fromURL.isEmpty ? (UTType(type)?.preferredFilenameExtension ?? "") : fromURL
      if !ext.isEmpty { name += "." + ext }
    }
    return cleanName(name)
  }

  /// Nothing another app says is trusted. Only the last part of a path is
  /// kept, without control characters or the invisible ones that turn text
  /// around (which could make "gpj.exe" read as "exe.jpg"), and without
  /// leading dots. The app cleans it again the same way.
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
