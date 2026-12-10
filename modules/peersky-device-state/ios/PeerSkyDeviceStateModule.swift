import ExpoModulesCore
import UIKit
import os

// What decides whether this phone runs models for the person's other
// devices (app/ai/device-state.ts): charging, Low Power Mode, how hot it is,
// and how much more memory iOS lets the app take before it stops it.
public class PeerSkyDeviceStateModule: Module {
  public func definition() -> ModuleDefinition {
    Name("PeerSkyDeviceState")

    AsyncFunction("getState") { () -> [String: Any] in
      let device = UIDevice.current
      // Off by default, and the state reads unknown until it is on.
      if !device.isBatteryMonitoringEnabled {
        device.isBatteryMonitoringEnabled = true
      }
      let info = ProcessInfo.processInfo
      // 0 where there is no limit to tell, as on the simulator.
      let available = os_proc_available_memory()
      return [
        "charging": device.batteryState == .charging || device.batteryState == .full,
        "battery": Self.batteryName(device.batteryState),
        "lowPower": info.isLowPowerModeEnabled,
        "thermal": Self.thermalName(info.thermalState),
        "available": Double(available),
        "total": Double(info.physicalMemory)
      ]
    }.runOnQueue(.main)
  }

  static func batteryName(_ state: UIDevice.BatteryState) -> String {
    switch state {
    case .charging: return "charging"
    case .full: return "full"
    case .unplugged: return "unplugged"
    default: return "unknown"
    }
  }

  static func thermalName(_ state: ProcessInfo.ThermalState) -> String {
    switch state {
    case .nominal: return "nominal"
    case .fair: return "fair"
    case .serious: return "serious"
    case .critical: return "critical"
    @unknown default: return "serious"
    }
  }
}
