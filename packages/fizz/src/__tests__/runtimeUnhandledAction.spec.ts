import { jest } from "@jest/globals"

import { action, enter } from "../action.js"
import { createMachine } from "../createMachine.js"
import { state as fluentState } from "../fluent.js"
import type { RuntimeDebugEvent } from "../runtime.js"
import { createControlledTimerDriver, createRuntime } from "../runtime.js"
import { debounce, state } from "../state.js"

describe("unhandled actions", () => {
  test.each(["ignore", "warn", "throw"] as const)(
    "reports declared actions without a matching handler under %s",
    async unhandledAction => {
      const missing = action("Missing")
      const noop = action("Noop")
      const Active = state<ReturnType<typeof noop>>(
        { Noop: () => undefined },
        { name: "Active" },
      )
      const events: RuntimeDebugEvent[] = []
      const warning = jest
        .spyOn(console, "warn")
        .mockImplementation(() => undefined)
      try {
        const runtime = createRuntime(
          createMachine({ actions: { missing, noop }, states: { Active } }),
          Active(),
          { unhandledAction, monitor: event => events.push(event) },
        )
        await runtime.run(enter())
        await runtime.run(noop())
        if (unhandledAction === "throw") {
          await expect(runtime.run(missing())).rejects.toThrow(
            /Missing.*Active/,
          )
          await expect(runtime.run(noop())).resolves.toBeUndefined()
        } else {
          await expect(runtime.run(missing())).resolves.toBeUndefined()
        }
        expect(
          events.flatMap(event =>
            event.type === "action-unhandled"
              ? [{ action: event.action, state: event.state.name }]
              : [],
          ),
        ).toEqual([{ action: missing(), state: "Active" }])
        expect(warning).toHaveBeenCalledTimes(
          unhandledAction === "warn" ? 1 : 0,
        )
      } finally {
        warning.mockRestore()
      }
    },
  )

  test("defaults to ignore while reporting unmatched actions", async () => {
    const missing = action("Missing")
    const Active = state<ReturnType<typeof missing>>({}, { name: "Active" })
    const events: RuntimeDebugEvent[] = []
    const runtime = createRuntime(
      createMachine({ actions: { missing }, states: { Active } }),
      Active(),
      {
        monitor: event => events.push(event),
      },
    )
    await expect(runtime.run(missing())).resolves.toBeUndefined()
    expect(events.some(event => event.type === "action-unhandled")).toBe(true)
  })

  test("treats a guarded handler as matched even when its guard rejects", async () => {
    const increment = action("Increment")
    const Active = fluentState<number>("Active")
      .on(increment, value => value)
      .when(() => false)
    const events: RuntimeDebugEvent[] = []
    const runtime = createRuntime(
      createMachine({ actions: { increment }, states: { Active } }),
      Active(0),
      { unhandledAction: "throw", monitor: event => events.push(event) },
    )
    await expect(runtime.run(increment())).resolves.toBeUndefined()
    expect(events.some(event => event.type === "action-unhandled")).toBe(false)
  })

  test("checks the active state after a transition", async () => {
    const next = action("Next")
    const go = action("Go")
    const Second = state<ReturnType<typeof go>>(
      { Go: () => undefined },
      { name: "Second" },
    )
    const First = state<ReturnType<typeof next>>(
      { Next: () => Second() },
      { name: "First" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { next, go }, states: { First, Second } }),
      First(),
      { unhandledAction: "throw" },
    )
    await runtime.run(next())
    await expect(runtime.run(next())).rejects.toThrow(/Next.*Second/)
    await expect(runtime.run(go())).resolves.toBeUndefined()
  })

  test("recognizes timer events owned by a debounced handler", async () => {
    const save = action("Save").withPayload<string>()
    const Active = state<ReturnType<typeof save>>(
      { Save: debounce(() => undefined, 10) },
      { name: "Active" },
    )
    const timerDriver = createControlledTimerDriver()
    const events: RuntimeDebugEvent[] = []
    const runtime = createRuntime(
      createMachine({ actions: { save }, states: { Active } }),
      Active(),
      {
        unhandledAction: "throw",
        timerDriver,
        monitor: event => events.push(event),
      },
    )
    await runtime.run(save("value"))
    await timerDriver.advanceBy(10)
    expect(events.some(event => event.type === "action-unhandled")).toBe(false)
  })
})
