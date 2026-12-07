import { action } from "../action.js"
import { createMachine } from "../createMachine.js"
import { ProcessingLimitError } from "../errors.js"
import type { RuntimeDebugEvent } from "../runtime.js"
import { createRuntime } from "../runtime.js"
import { formatRuntimeDebugEvent } from "../runtimeDebug.js"
import { state } from "../state.js"
import { deferred } from "../test.js"

describe("runtime processing limits", () => {
  test("stops a self-dispatch loop and reports its action sequence", async () => {
    const loop = action("Loop")
    const events: RuntimeDebugEvent[] = []
    let calls = 0
    const Active = state<ReturnType<typeof loop>>({
      Loop: () => {
        calls += 1
        return loop()
      },
    })
    const runtime = createRuntime(
      createMachine({ actions: { loop }, states: { Active } }),
      Active(),
      {
        maxCausalDepth: 100,
        maxItemsPerDrain: 5,
        monitor: event => events.push(event),
      },
    )

    const error = await runtime.run(loop()).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ProcessingLimitError)
    expect(error).toMatchObject({
      actionSequence: ["Loop", "Loop", "Loop", "Loop", "Loop", "Loop"],
      limit: 5,
      limitType: "items-per-drain",
    })
    expect(calls).toBe(5)
    const event = events.find(item => item.type === "processing-limit")
    expect(event).toMatchObject({ error, type: "processing-limit" })
    if (!event) throw new Error("missing processing-limit event")
    expect(formatRuntimeDebugEvent(event).level).toBe("error")
  })

  test("allows a legitimate long chain when limits are raised", async () => {
    const step = action("Step").withPayload<number>()
    const Active = state<ReturnType<typeof step>>({
      Step: (_, count) => (count > 0 ? step(count - 1) : undefined),
    })
    const machine = createMachine({ actions: { step }, states: { Active } })
    const limited = createRuntime(machine, Active(), {
      maxCausalDepth: 10,
      maxItemsPerDrain: 200,
    })
    await expect(limited.run(step(40))).rejects.toMatchObject({
      actionSequence: Array.from({ length: 11 }, () => "Step"),
      limit: 10,
      limitType: "causal-depth",
    })

    const raised = createRuntime(machine, Active(), {
      maxCausalDepth: 100,
      maxItemsPerDrain: 100,
    })
    await expect(raised.run(step(40))).resolves.toBeUndefined()
    await expect(raised.run(step(0))).resolves.toBeUndefined()
  })

  test("depth exhaustion retains an independent queued dispatch", async () => {
    const start = action("Start")
    const next = action("Next")
    const gate = deferred<void>()
    const seen: string[] = []
    const Active = state<ReturnType<typeof start> | ReturnType<typeof next>>({
      Start: async () => {
        await gate.promise
        return start()
      },
      Next: () => {
        seen.push("next")
      },
    })
    const runtime = createRuntime(
      createMachine({ actions: { next, start }, states: { Active } }),
      Active(),
      { maxCausalDepth: 2 },
    )
    const failing = runtime.run(start())
    const retained = runtime.run(next())
    gate.resolve()
    await expect(failing).rejects.toMatchObject({
      actionSequence: ["Start", "Start", "Start"],
      limitType: "causal-depth",
    })
    await expect(retained).resolves.toBeUndefined()
    expect(seen).toEqual(["next"])
  })

  test("drain exhaustion rejects queued dispatches and resets for later work", async () => {
    const start = action("Start")
    const next = action("Next")
    const gate = deferred<void>()
    const Active = state<ReturnType<typeof start> | ReturnType<typeof next>>({
      Start: async () => {
        await gate.promise
        return start()
      },
      Next: () => undefined,
    })
    const runtime = createRuntime(
      createMachine({ actions: { next, start }, states: { Active } }),
      Active(),
      { maxItemsPerDrain: 2 },
    )
    const results = Promise.allSettled([
      runtime.run(start()),
      runtime.run(next()),
    ])
    gate.resolve()
    const [first, second] = await results
    expect(first?.status).toBe("rejected")
    expect(second?.status).toBe("rejected")
    if (first?.status !== "rejected" || second?.status !== "rejected") {
      throw new Error("expected both dispatches to fail")
    }
    expect(first.reason).toBeInstanceOf(ProcessingLimitError)
    expect(second.reason).toBe(first.reason)
    await expect(runtime.run(next())).resolves.toBeUndefined()
  })

  test.each([0, -1, 1.5, Infinity, NaN])(
    "rejects invalid processing limits: %s",
    value => {
      const noop = action("Noop")
      const Active = state<ReturnType<typeof noop>>({ Noop: () => undefined })
      const machine = createMachine({ actions: { noop }, states: { Active } })
      expect(() =>
        createRuntime(machine, Active(), { maxCausalDepth: value }),
      ).toThrow(RangeError)
      expect(() =>
        createRuntime(machine, Active(), { maxItemsPerDrain: value }),
      ).toThrow(RangeError)
    },
  )
})
