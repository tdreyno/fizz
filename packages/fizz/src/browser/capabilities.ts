import type { CapabilityRegistration } from "../capability.js"
import {
  focusRequest,
  pointerCapture,
  pointerRelease,
  timerCancel,
  timerStart,
} from "../capability.js"
import { cancelTimer, startTimer } from "../effect.js"
import { dom } from "./domEffects.js"

export const createBrowserCapabilities =
  (): ReadonlyArray<CapabilityRegistration> => [
    focusRequest.implement(({ target, preventScroll }) =>
      dom
        .getElementById<HTMLElement>(target)
        .callMethod(
          "focus",
          preventScroll === undefined ? undefined : { preventScroll },
        ),
    ),
    pointerCapture.implement(({ target, pointerId }) =>
      dom.getElementById(target).callMethod("setPointerCapture", pointerId),
    ),
    pointerRelease.implement(({ target, pointerId }) =>
      dom.getElementById(target).callMethod("releasePointerCapture", pointerId),
    ),
    timerStart.implement(({ timeoutId, delay }) =>
      startTimer(timeoutId, delay),
    ),
    timerCancel.implement(({ timeoutId }) => cancelTimer(timeoutId)),
  ]
