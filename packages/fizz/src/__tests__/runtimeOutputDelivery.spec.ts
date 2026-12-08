import { action } from "../action.js"
import { createMachine } from "../createMachine.js"
import { effect, output } from "../effect.js"
import type { RuntimeDebugEvent } from "../runtime.js"
import { createRuntime } from "../runtime.js"
import { state } from "../state.js"
import { deferred } from "../test.js"

describe("runtime output delivery", () => {
  test.each(["inline", "after-drain"] as const)(
    "isolates synchronous and asynchronous subscriber failures in %s mode",
    async outputDelivery => {
      const start = action("Start")
      const notice = action("Notice")
      const Active = state<ReturnType<typeof start>>({
        Start: () => output(notice()),
      })
      const events: RuntimeDebugEvent[] = []
      const runtime = createRuntime(
        createMachine({
          actions: { start },
          outputs: { notice },
          states: { Active },
        }),
        Active(),
        { monitor: event => events.push(event), outputDelivery },
      )
      const syncError = new Error("sync")
      const asyncError = new Error("async")
      const seen: string[] = []
      runtime.onOutput(() => {
        throw syncError
      })
      runtime.onOutput(async () => {
        throw asyncError
      })
      runtime.onOutput(value => {
        seen.push(value.type)
      })

      await expect(runtime.run(start())).resolves.toBeUndefined()
      await Promise.resolve()
      expect(seen).toEqual(["Notice"])
      expect(
        events.filter(event => event.type === "output-subscriber-error"),
      ).toEqual([
        expect.objectContaining({ error: syncError, output: notice() }),
        expect.objectContaining({ error: asyncError, output: notice() }),
      ])
    },
  )

  test.each([
    ["default", undefined],
    ["after-drain", "after-drain"],
  ] as const)(
    "delivers in emission order after follow-up updates and reentrant dispatches (%s)",
    async (_, outputDelivery) => {
      const start = action("Start")
      const followUp = action("FollowUp")
      const reentrant = action("Reentrant")
      const notice = action("Notice").withPayload<number>()
      const Active = state<
        | ReturnType<typeof start>
        | ReturnType<typeof followUp>
        | ReturnType<typeof reentrant>,
        number
      >({
        Start: () => [output(notice(1)), followUp(), output(notice(2))],
        FollowUp: (_, __, { update }) => update(42),
        Reentrant: () => output(notice(3)),
      })
      const runtime = createRuntime(
        createMachine({
          actions: { start, followUp, reentrant },
          outputs: { notice },
          states: { Active },
        }),
        Active(0),
        outputDelivery ? { outputDelivery } : {},
      )
      const seen: Array<[number, unknown]> = []
      let dispatched: Promise<void> | undefined
      runtime.onOutput(value => {
        seen.push([value.payload, runtime.currentState().data])
        if (value.payload === 1) dispatched = runtime.run(reentrant())
      })
      await runtime.run(start())
      await dispatched
      expect(seen).toEqual([
        [1, 42],
        [2, 42],
        [3, 42],
      ])
    },
  )

  test("delivers inline outputs before follow-up updates when explicitly requested", async () => {
    const start = action("Start")
    const followUp = action("FollowUp")
    const notice = action("Notice")
    const Active = state<
      ReturnType<typeof start> | ReturnType<typeof followUp>,
      number
    >({
      Start: () => [output(notice()), followUp()],
      FollowUp: (_, __, { update }) => update(42),
    })
    const runtime = createRuntime(
      createMachine({
        actions: { start, followUp },
        outputs: { notice },
        states: { Active },
      }),
      Active(0),
      { outputDelivery: "inline" },
    )
    const seen: unknown[] = []
    runtime.onOutput(() => {
      seen.push(runtime.currentState().data)
    })

    await runtime.run(start())

    expect(seen).toEqual([0])
    expect(runtime.currentState().data).toBe(42)
  })

  test("withholds failed branch output while delivering independent branch output", async () => {
    const start = action("Start")
    const independent = action("Independent")
    const notice = action("Notice").withPayload<string>()
    const error = new Error("failure")
    let other: Promise<void> | undefined
    const Active = state<
      ReturnType<typeof start> | ReturnType<typeof independent>
    >({
      Start: () => [
        output(notice("failed")),
        effect("fail", undefined, () => {
          other = runtime.run(independent())
          throw error
        }),
      ],
      Independent: () => output(notice("success")),
    })
    const events: RuntimeDebugEvent[] = []
    const runtime = createRuntime(
      createMachine({
        actions: { start, independent },
        outputs: { notice },
        states: { Active },
      }),
      Active(),
      { outputDelivery: "after-drain", monitor: event => events.push(event) },
    )
    const seen: string[] = []
    runtime.onOutput(value => {
      seen.push(value.payload)
    })
    await expect(runtime.run(start())).rejects.toBe(error)
    await other
    expect(seen).toEqual(["success"])
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "output-withheld",
        output: notice("failed"),
        error,
      }),
    )
  })

  test("waits for an async handler in the producing chain before delivering", async () => {
    const start = action("Start")
    const wait = action("Wait")
    const notice = action("Notice")
    const gate = deferred<void>()
    const Active = state<ReturnType<typeof start> | ReturnType<typeof wait>>({
      Start: () => [output(notice()), wait()],
      Wait: async () => {
        await gate.promise
      },
    })
    const runtime = createRuntime(
      createMachine({
        actions: { start, wait },
        outputs: { notice },
        states: { Active },
      }),
      Active(),
      { outputDelivery: "after-drain" },
    )
    const seen: string[] = []
    runtime.onOutput(value => {
      seen.push(value.type)
    })
    const running = runtime.run(start())
    expect(seen).toEqual([])
    gate.resolve()
    await running
    expect(seen).toEqual(["Notice"])
  })

  test("does not await an async subscriber that dispatches back into the runtime", async () => {
    const start = action("Start")
    const followUp = action("FollowUp")
    const notice = action("Notice")
    const Active = state<
      ReturnType<typeof start> | ReturnType<typeof followUp>
    >({
      Start: () => output(notice()),
      FollowUp: () => undefined,
    })
    const runtime = createRuntime(
      createMachine({
        actions: { start, followUp },
        outputs: { notice },
        states: { Active },
      }),
      Active(),
      { outputDelivery: "after-drain" },
    )
    const completed = deferred<void>()
    runtime.onOutput(async () => {
      await runtime.run(followUp())
      completed.resolve()
    })
    await runtime.run(start())
    await completed.promise
  })

  test("delivers a completed branch before an independent async handler settles", async () => {
    const start = action("Start")
    const later = action("Later")
    const notice = action("Notice")
    const gate = deferred<void>()
    let laterRun: Promise<void> | undefined
    const Active = state<ReturnType<typeof start> | ReturnType<typeof later>>({
      Start: () => [
        output(notice()),
        effect("enqueue", undefined, () => {
          laterRun = runtime.run(later())
        }),
      ],
      Later: async () => {
        await gate.promise
      },
    })
    const runtime = createRuntime(
      createMachine({
        actions: { start, later },
        outputs: { notice },
        states: { Active },
      }),
      Active(),
      { outputDelivery: "after-drain" },
    )
    const seen: string[] = []
    runtime.onOutput(value => {
      seen.push(value.type)
    })
    const first = runtime.run(start())
    await first
    expect(seen).toEqual(["Notice"])
    gate.resolve()
    await laterRun
  })

  test("withholds output when an asynchronous handler in its branch rejects", async () => {
    const start = action("Start")
    const wait = action("Wait")
    const notice = action("Notice")
    const gate = deferred<void>()
    const error = new Error("async failure")
    const Active = state<ReturnType<typeof start> | ReturnType<typeof wait>>({
      Start: () => [output(notice()), wait()],
      Wait: async () => {
        await gate.promise
        throw error
      },
    })
    const events: RuntimeDebugEvent[] = []
    const runtime = createRuntime(
      createMachine({
        actions: { start, wait },
        outputs: { notice },
        states: { Active },
      }),
      Active(),
      { outputDelivery: "after-drain", monitor: event => events.push(event) },
    )
    const seen: string[] = []
    runtime.onOutput(value => {
      seen.push(value.type)
    })
    const result = runtime.run(start())
    gate.resolve()
    await expect(result).rejects.toBe(error)
    expect(seen).toEqual([])
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "output-withheld",
        output: notice(),
        error,
      }),
    )
  })
})
