/** @jest-environment jsdom */
import { jest } from "@jest/globals"

import type { TimerCompleted } from "../action.js"
import { action } from "../action.js"
import {
  createBrowserCapabilities,
  createBrowserDriver,
} from "../browser/index.js"
import { focusRequest, pointerCapture, timerStart } from "../capability.js"
import { createMachine } from "../createMachine.js"
import { createControlledTimerDriver, createRuntime } from "../runtime.js"
import { state } from "../state.js"

describe("browser host capabilities", () => {
  test("delegates focus, pointer and timer work to existing helpers and cleans up timers", async () => {
    const start = action("Start")
    const elapsed: string[] = []
    const Ready = state<ReturnType<typeof start> | TimerCompleted>(
      {
        Start: () => [
          focusRequest.effect({ target: "editor", preventScroll: true }),
          pointerCapture.effect({ target: "editor", pointerId: 7 }),
          timerStart.effect({ timeoutId: "tick", delay: 10 }),
        ],
        TimerCompleted: (_, payload) => {
          elapsed.push(payload.timeoutId)
        },
      },
      { name: "Ready" },
    )
    const input = document.createElement("input")
    input.id = "editor"
    const focus = jest.spyOn(input, "focus")
    const capture = jest.fn()
    Object.defineProperty(input, "setPointerCapture", { value: capture })
    document.body.append(input)
    const timerDriver = createControlledTimerDriver()
    const runtime = createRuntime(
      createMachine({
        actions: { start },
        capabilities: [focusRequest, pointerCapture, timerStart],
        states: { Ready },
      }),
      Ready(),
      {
        browserDriver: createBrowserDriver(),
        capabilities: createBrowserCapabilities(),
        timerDriver,
      },
    )

    await runtime.run(start())
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(document.activeElement).toBe(input)
    expect(capture).toHaveBeenCalledWith(7)
    await timerDriver.advanceBy(10)
    expect(elapsed).toEqual(["tick"])
    await runtime.run(start())
    runtime.disconnect()
    runtime.assertCleanTeardown()
    await timerDriver.advanceBy(10)
    expect(elapsed).toEqual(["tick"])
    input.remove()
  })
})
