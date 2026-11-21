package xyz.p2plabs.peersky.devicestate

import android.app.ActivityManager
import android.content.Context
import android.os.BatteryManager
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// What decides whether this phone runs models for the person's other
// devices (app/ai/device-state.ts): charging, Battery Saver, how hot it is,
// and how much memory the system has free.
class PeerSkyDeviceStateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PeerSkyDeviceState")

    AsyncFunction("getState") {
      val context = appContext.reactContext ?: return@AsyncFunction emptyMap<String, Any>()
      val battery = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
      val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      val activity = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      val memory = ActivityManager.MemoryInfo()
      activity?.getMemoryInfo(memory)
      // Plugged in and filling up, or full: what isCharging says.
      val charging = battery?.isCharging == true
      mapOf(
        "charging" to charging,
        "battery" to if (charging) "charging" else "unplugged",
        "lowPower" to (power?.isPowerSaveMode == true),
        "thermal" to thermalName(power?.currentThermalStatus ?: PowerManager.THERMAL_STATUS_NONE),
        "available" to memory.availMem.toDouble(),
        "total" to memory.totalMem.toDouble(),
        "lowMemory" to memory.lowMemory
      )
    }
  }

  private fun thermalName(status: Int): String = when (status) {
    PowerManager.THERMAL_STATUS_NONE, PowerManager.THERMAL_STATUS_LIGHT -> "nominal"
    PowerManager.THERMAL_STATUS_MODERATE -> "fair"
    PowerManager.THERMAL_STATUS_SEVERE -> "serious"
    else -> "critical"
  }
}
