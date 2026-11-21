import SwiftUI
import WidgetKit

// AI Chat on the home screen: the start page's "Search or chat with local AI"
// bar. A tap opens AI Chat with its message box ready. While AI is off in
// Settings > Local AI the widget says so, and the tap opens that page instead
// (app/index.tsx reads the one link either way).

struct LocalAIEntry: TimelineEntry {
  let date: Date
  let on: Bool
}

struct LocalAIProvider: TimelineProvider {
  func placeholder(in context: Context) -> LocalAIEntry {
    LocalAIEntry(date: .now, on: true)
  }

  // The widget gallery shows it as it looks in use.
  func getSnapshot(in context: Context, completion: @escaping (LocalAIEntry) -> Void) {
    completion(context.isPreview ? LocalAIEntry(date: .now, on: true) : entry())
  }

  // Nothing here changes by itself. The app reloads it when AI is turned on
  // or off (app/widgets.ts).
  func getTimeline(in context: Context, completion: @escaping (Timeline<LocalAIEntry>) -> Void) {
    completion(Timeline(entries: [entry()], policy: .never))
  }

  private func entry() -> LocalAIEntry {
    LocalAIEntry(date: .now, on: PeerSkyWidgetStore.localAIOn())
  }
}

struct PeerSkyLocalAIWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: PeerSkyWidgetStore.localAIKind, provider: LocalAIProvider()) { entry in
      LocalAIWidgetView(entry: entry)
    }
    .configurationDisplayName("Local AI")
    .description("Opens AI Chat, ready for your question.")
    .supportedFamilies([.systemSmall, .systemMedium])
    .contentMarginsDisabled()
  }
}

struct LocalAIWidgetView: View {
  let entry: LocalAIEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    content
      .widgetURL(WidgetLinks.localAI)
      .containerBackground(for: .widget) { WidgetWallpaper() }
  }

  @ViewBuilder
  private var content: some View {
    switch family {
    case .systemSmall:
      SmallLocalAI(on: entry.on)
    default:
      LocalAIBar(on: entry.on)
        .padding(14)
    }
  }
}

// The robot large and in the middle, above the bar, as the bird is on the
// small search widget.
private struct SmallLocalAI: View {
  let on: Bool

  var body: some View {
    VStack(spacing: 0) {
      Spacer(minLength: 0)
      RobotIcon(side: 40)
        .frame(width: 76, height: 76)
        .widgetPill()
        .shadow(color: .black.opacity(0.25), radius: 5, y: 2)
      Spacer(minLength: 0)
      HStack(spacing: 0) {
        if on {
          Text("Local AI")
        } else {
          Text("Turn on Local AI")
        }
        Spacer(minLength: 0)
      }
      .font(.system(size: 15, weight: .semibold))
      .foregroundStyle(.primary)
      .lineLimit(1)
      .minimumScaleFactor(0.7)
      .padding(.horizontal, 12)
      .frame(height: 40)
      .widgetPill()
    }
    .padding(14)
  }
}

// The start page's bar: the plain robot, then what it does.
private struct LocalAIBar: View {
  let on: Bool

  var body: some View {
    HStack(spacing: 10) {
      RobotIcon(side: 22)
        .frame(width: 26, height: 26)
      Group {
        if on {
          Text("Search or chat with local AI")
        } else {
          Text("Turn on Local AI")
        }
      }
      .font(.system(size: 15))
      .foregroundStyle(.secondary)
      .lineLimit(1)
      .minimumScaleFactor(0.8)
      Spacer(minLength: 0)
    }
    .padding(.leading, 12)
    .padding(.trailing, 14)
    .frame(height: 46)
    .widgetPill()
    .shadow(color: .black.opacity(0.18), radius: 6, y: 3)
  }
}

/// The app's own robot (assets/icons/bootstrap/robot.svg), the one on the
/// start page's bar and in Settings, copied into Assets.xcassets. Drawn as a
/// template in the grey of the bar's words, with no colors of its own.
private struct RobotIcon: View {
  let side: CGFloat

  var body: some View {
    Image("RobotIcon")
      .renderingMode(.template)
      .resizable()
      .scaledToFit()
      .frame(width: side, height: side)
      .foregroundStyle(.secondary)
  }
}
