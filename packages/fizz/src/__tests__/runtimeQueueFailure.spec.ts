import { action } from "../action"
import { createMachine } from "../createMachine"
import { effect } from "../effect"
import type { RuntimeDebugEvent } from "../runtime"
import { createRuntime } from "../runtime"
import { formatRuntimeDebugEvent } from "../runtimeDebug"
import { state } from "../state"
import { deferred } from "../test"

describe("runtime queue failures", () => {
  test("settles independent dispatches after an in-flight handler fails", async () => {
    const fail = action("Fail")
    const next = action("Next")
    const gate = deferred<void>()
    const error = new Error("failed")
    const seen: string[] = []
    const Active = state<ReturnType<typeof fail> | ReturnType<typeof next>>(
      {
        Fail: async () => {
          await gate.promise
          throw error
        },
        Next: () => {
          seen.push("next")
        },
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { fail, next }, states: { Active } }),
      Active(),
    )

    const failed = runtime.run(fail())
    const retained = runtime.run(next())
    gate.resolve()

    await expect(failed).rejects.toBe(error)
    await expect(retained).resolves.toBeUndefined()
    expect(seen).toEqual(["next"])
  })

  test("drops remaining commands in the failed branch and reports their ancestry", async () => {
    const start = action("Start")
    const child = action("Child")
    const next = action("Next")
    const error = new Error("effect failed")
    const seen: string[] = []
    const events: RuntimeDebugEvent[] = []
    let retained: Promise<void> | undefined
    const Active = state<
      | ReturnType<typeof start>
      | ReturnType<typeof child>
      | ReturnType<typeof next>
    >(
      {
        Start: () => [child(), effect("parent-skipped")],
        Child: () => [
          effect("explode", undefined, () => {
            retained = runtime.run(next())
            throw error
          }),
          effect("skipped", undefined, () => {
            seen.push("skipped")
          }),
        ],
        Next: () => {
          seen.push("next")
        },
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { start, child, next }, states: { Active } }),
      Active(),
      { monitor: event => events.push(event) },
    )

    await expect(runtime.run(start())).rejects.toBe(error)
    expect(retained).toBeDefined()
    await expect(retained).resolves.toBeUndefined()
    expect(seen).toEqual(["next"])

    const failure = events.find(event => event.type === "queue-failure")
    expect(failure?.type).toBe("queue-failure")
    if (failure?.type !== "queue-failure") throw new Error("missing failure")
    expect(failure.failure).toMatchObject({
      cause: error,
      causeChain: [
        { command: { kind: "action", action: start() }, parentId: undefined },
        { command: { kind: "action", action: child() } },
        { command: { kind: "effect", effect: { label: "explode" } } },
      ],
      failed: { command: { kind: "effect", effect: { label: "explode" } } },
      dropped: [
        { command: { kind: "effect", effect: { label: "skipped" } } },
        { command: { kind: "effect", effect: { label: "parent-skipped" } } },
      ],
    })
    expect(failure.failure.failed.parentId).toBe(
      failure.failure.causeChain[1]?.id,
    )
    expect(failure.failure.dropped[0]?.parentId).toBe(
      failure.failure.causeChain[1]?.id,
    )
    expect(failure.failure.dropped[1]?.parentId).toBe(
      failure.failure.causeChain[0]?.id,
    )
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "queue-work-retained",
        items: [
          expect.objectContaining({
            command: { kind: "action", action: next() },
            parentId: undefined,
          }),
        ],
      }),
    )
    expect(formatRuntimeDebugEvent(failure).level).toBe("error")
    const retainedEvent = events.find(
      event => event.type === "queue-work-retained",
    )
    if (!retainedEvent) throw new Error("missing retained event")
    expect(formatRuntimeDebugEvent(retainedEvent).level).toBe("log")
  })

  test("abort-drain rejects all queued dispatches and remains usable", async () => {
    const fail = action("Fail")
    const next = action("Next")
    const gate = deferred<void>()
    const error = new Error("failed")
    const seen: string[] = []
    const Active = state<ReturnType<typeof fail> | ReturnType<typeof next>>(
      {
        Fail: async () => {
          await gate.promise
          throw error
        },
        Next: () => {
          seen.push("next")
        },
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { fail, next }, states: { Active } }),
      Active(),
      { queueFailurePolicy: "abort-drain" },
    )

    const results = Promise.allSettled([
      runtime.run(fail()),
      runtime.run(next()),
      runtime.run(next()),
    ])
    gate.resolve()
    expect(await results).toEqual([
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
      { status: "rejected", reason: error },
    ])
    expect(seen).toEqual([])
    await runtime.run(next())
    expect(seen).toEqual(["next"])
  })
})
