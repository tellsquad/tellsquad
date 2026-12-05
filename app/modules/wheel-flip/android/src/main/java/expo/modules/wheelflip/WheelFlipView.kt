package expo.modules.wheelflip

import android.content.Context
import android.view.InputDevice
import android.view.MotionEvent
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/**
 * React Native draws an inverted list upside down and flips its rows back. Touch follows the flip
 * but a mouse wheel does not, so inside one the wheel runs backwards. This view sits around such a
 * list and turns the wheel the right way round. Touch events pass through untouched.
 */
class WheelFlipView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
    if (event.actionMasked != MotionEvent.ACTION_SCROLL || !event.isFromSource(InputDevice.SOURCE_CLASS_POINTER)) {
      return super.dispatchGenericMotionEvent(event)
    }
    val flipped = flipVertical(event)
    try {
      return super.dispatchGenericMotionEvent(flipped)
    } finally {
      flipped.recycle()
    }
  }

  private fun flipVertical(event: MotionEvent): MotionEvent {
    val count = event.pointerCount
    val properties = Array(count) { MotionEvent.PointerProperties().also { p -> event.getPointerProperties(it, p) } }
    val coords = Array(count) {
      MotionEvent.PointerCoords().also { c ->
        event.getPointerCoords(it, c)
        c.setAxisValue(MotionEvent.AXIS_VSCROLL, -c.getAxisValue(MotionEvent.AXIS_VSCROLL))
      }
    }
    return MotionEvent.obtain(
      event.downTime, event.eventTime, event.action, count, properties, coords,
      event.metaState, event.buttonState, event.xPrecision, event.yPrecision,
      event.deviceId, event.edgeFlags, event.source, event.flags,
    )
  }
}
