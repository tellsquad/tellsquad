package expo.modules.wheelflip

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WheelFlipModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WheelFlip")
    View(WheelFlipView::class) {}
  }
}
