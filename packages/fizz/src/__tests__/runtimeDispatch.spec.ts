import type { Enter } from "../action.js"
import { action, enter } from "../action.js"
import { connect, createComposition } from "../composition.js"
import { createMachine } from "../createMachine.js"
import { effect, output } from "../effect.js"
import { defineInput } from "../inputs.js"
import { NESTED, stateWithNested } from "../nested.js"
import {
  createParallelMachine,
  getParallelRuntimes,
} from "../parallelMachine.js"
import type { RuntimeDebugEvent, RuntimeDispatchResult } from "../runtime.js"
import { createControlledTimerDriver, createRuntime } from "../runtime.js"
import { state } from "../state.js"
import { deferred } from "../test.js"

describe("synchronous dispatch", () => {
  test("includes synchronous composition routes and their failures in the outcome", async () => {
    let rejectReceive = false
    const errors: unknown[] = []
    const send = action("Send")
    const sent = action("Sent")
    const receive = action("Receive")
    const fail = action("Fail")
    const missing = action("Missing")
    const Ready = state({}, { name: "Ready" })
    const Source = state<ReturnType<typeof send>>(
      { Send: () => output(sent()) },
      { name: "Source" },
    )
    const Target = state<ReturnType<typeof receive> | ReturnType<typeof fail>>(
      {
        Receive: () => {
          if (rejectReceive) throw new Error("routed failure")
          return Ready()
        },
        Fail: () => {
          throw new Error("target failed")
        },
      },
      { name: "Target" },
    )
    const composition = createComposition({
      machines: {
        source: createMachine({
          actions: { send, missing },
          outputs: { sent },
          states: { Source },
          initialState: Source(),
        }),
        target: createMachine({
          actions: { receive, fail },
          states: { Target, Ready },
          initialState: Target(),
        }),
      },
      connections: [connect("a", sent, "b", receive)],
      onError: error => errors.push(error),
    })
    await composition.spawn("a", "source")
    await composition.spawn("b", "target")
    expect(composition.child("a").dispatch(missing()).status).toBe("unhandled")
    expect(composition.child("a").dispatch(send()).status).toBe("handled")
    expect(composition.child("b").currentState().name).toBe("Ready")
    await composition.stop("b")
    await composition.spawn("b", "target")
    rejectReceive = true
    expect(composition.child("a").dispatch(send()).status).toBe("failed")
    expect(composition.child("b").dispatch(fail()).status).toBe("failed")
    composition.disconnect()
  })

  test("keeps a composition dispatch pending through an asynchronous route", async () => {
    const send = action("Send")
    const sent = action("Sent")
    const receive = action("Receive")
    const gate = deferred<void>()
    const Source = state<ReturnType<typeof send>>(
      { Send: () => output(sent()) },
      { name: "Source" },
    )
    const Ready = state({}, { name: "Ready" })
    const Target = state<ReturnType<typeof receive>>(
      {
        Receive: async () => {
          await gate.promise
          return Ready()
        },
      },
      { name: "Target" },
    )
    const composition = createComposition({
      machines: {
        source: createMachine({
          actions: { send },
          outputs: { sent },
          states: { Source },
          initialState: Source(),
        }),
        target: createMachine({
          actions: { receive },
          states: { Target, Ready },
          initialState: Target(),
        }),
      },
      connections: [connect("a", sent, "b", receive)],
    })
    await composition.spawn("a", "source")
    await composition.spawn("b", "target")
    expect(composition.child("a").dispatch(send()).status).toBe("pending")
    expect(composition.child("b").currentState().name).toBe("Target")
    expect(composition.child("a").dispatch(send()).status).toBe("pending")
    const completed = composition.run("b", action("Barrier")())
    gate.resolve()
    await completed
    expect(composition.child("b").currentState().name).toBe("Ready")
    composition.disconnect()
  })

  test("returns the state after synchronous transitions and entry work", async () => {
    const go = action("Go")
    const Ready = state({}, { name: "Ready" })
    const Entering = state<Enter>(
      { Enter: () => Ready() },
      { name: "Entering" },
    )
    const Idle = state<ReturnType<typeof go>>(
      { Go: () => Entering() },
      { name: "Idle" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { go }, states: { Idle, Entering, Ready } }),
      Idle(),
    )

    expect(runtime.dispatch(go())).toEqual({
      status: "handled",
      state: runtime.currentState(),
    })
    expect(runtime.currentState().name).toBe("Ready")
    const pending = runtime.run(go())
    expect(pending).toBeInstanceOf(Promise)
    await pending

    const another = createRuntime(
      createMachine({ actions: { go }, states: { Idle, Entering, Ready } }),
      Idle(),
    )
    const completed = another.run(go())
    expect(another.currentState().name).toBe("Ready")
    await completed
  })

  test("distinguishes declaration membership from matching and a handled no-op", () => {
    const missing = action("Missing")
    const noop = action("Noop")
    const Active = state<ReturnType<typeof noop>>(
      { Noop: () => undefined },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { missing, noop }, states: { Active } }),
      Active(),
    )

    expect(runtime.canHandle(missing())).toBe(true)
    expect(runtime.dispatch(missing()).status).toBe("unhandled")
    expect(runtime.dispatch(noop()).status).toBe("handled")
  })

  test.each(["isolate-branch", "abort-drain"] as const)(
    "reports synchronous generated failures without rejecting an unobserved promise under %s",
    async queueFailurePolicy => {
      const fail = action("Fail")
      const throwNow = action("ThrowNow")
      const noop = action("Noop")
      const error = new Error("failed")
      const events: RuntimeDebugEvent[] = []
      const seen: string[] = []
      let queued: RuntimeDispatchResult | undefined
      const Active = state<
        | ReturnType<typeof fail>
        | ReturnType<typeof throwNow>
        | ReturnType<typeof noop>
      >(
        {
          Fail: () =>
            effect("fail", undefined, () => {
              queued = runtime.dispatch(noop())
              throw error
            }),
          ThrowNow: () => {
            throw error
          },
          Noop: () => {
            seen.push("noop")
          },
        },
        { name: "Active" },
      )
      const runtime = createRuntime(
        createMachine({
          actions: { fail, throwNow, noop },
          states: { Active },
        }),
        Active(),
        { queueFailurePolicy, monitor: event => events.push(event) },
      )

      expect(runtime.dispatch(fail()).status).toBe("failed")
      expect(queued?.status).toBe("pending")
      expect(seen).toEqual(
        queueFailurePolicy === "isolate-branch" ? ["noop"] : [],
      )
      expect(runtime.dispatch(throwNow()).status).toBe("failed")
      expect(events).toContainEqual(
        expect.objectContaining({ type: "runtime-error", error }),
      )
      expect(runtime.dispatch(noop()).status).toBe("handled")
      await expect(runtime.run(fail())).rejects.toBe(error)
    },
  )

  test("honors the unhandled-action failure policy without throwing from dispatch", async () => {
    const missing = action("Missing")
    const Active = state({}, { name: "Active" })
    const runtime = createRuntime(
      createMachine({ actions: { missing }, states: { Active } }),
      Active(),
      { unhandledAction: "throw" },
    )
    expect(runtime.dispatch(missing()).status).toBe("failed")
    await expect(runtime.run(missing())).rejects.toThrow(/Missing.*Active/)
  })

  test("does not mistake an applied transition for completed asynchronous entry work", async () => {
    const go = action("Go")
    const gate = deferred<void>()
    const Ready = state({}, { name: "Ready" })
    const Entering = state<Enter>(
      {
        Enter: async () => {
          await gate.promise
          return Ready()
        },
      },
      { name: "Entering" },
    )
    const Idle = state<ReturnType<typeof go>>(
      { Go: () => Entering() },
      { name: "Idle" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { go }, states: { Idle, Entering, Ready } }),
      Idle(),
    )
    const result = runtime.dispatch(go())
    expect(result.status).toBe("pending")
    expect(result.state.name).toBe("Entering")
    const completed = runtime.run(action("Barrier")())
    gate.resolve()
    await completed
    expect(runtime.currentState().name).toBe("Ready")
  })

  test("reports later pending failures through the normal monitor channel", async () => {
    const fail = action("Fail")
    const noop = action("Noop")
    const gate = deferred<void>()
    const error = new Error("async failed")
    const events: RuntimeDebugEvent[] = []
    const Active = state<ReturnType<typeof fail> | ReturnType<typeof noop>>(
      {
        Fail: async () => {
          await gate.promise
          throw error
        },
        Noop: () => undefined,
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { fail, noop }, states: { Active } }),
      Active(),
      { monitor: event => events.push(event) },
    )
    const result = runtime.dispatch(fail())
    expect(result.status).toBe("pending")
    const completed = runtime.run(noop())
    gate.resolve()
    await completed
    expect(result.status).toBe("pending")
    expect(events).toContainEqual(
      expect.objectContaining({ type: "runtime-error", error }),
    )
  })

  test("does not wait for background jobs or timers once scheduling is complete", async () => {
    const start = action("Start")
    const gate = deferred<void>()
    const timerDriver = createControlledTimerDriver()
    const Active = state<ReturnType<typeof start>>(
      {
        Start: (_, __, { startAsync, startTimer }) => [
          startAsync(() => gate.promise, "job"),
          startTimer("timer", 10),
        ],
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { start }, states: { Active } }),
      Active(),
      { timerDriver },
    )
    expect(runtime.dispatch(start()).status).toBe("handled")
    expect(runtime.getDiagnosticsSnapshot().asyncOps).toHaveLength(1)
    expect(runtime.getDiagnosticsSnapshot().timers).toHaveLength(1)
    gate.resolve()
    await runtime.flushAsync("job")
    runtime.disconnect()
  })

  test.each([false, true])(
    "applies input requests synchronously (controlled: %s)",
    async controlled => {
      const open = defineInput("open", false)
      const toggle = action("Toggle")
      const Active = state<ReturnType<typeof toggle>>(
        {
          Toggle: (_, __, { getInput, requestInputChange }) =>
            requestInputChange(open, !getInput(open)),
        },
        { name: "Active" },
      )
      const runtime = createRuntime(
        createMachine({
          inputs: [open],
          actions: { toggle },
          states: { Active },
        }),
        Active(),
        controlled ? { inputs: { open: false } } : {},
      )
      const requested: boolean[] = []
      runtime.onInputChange(open, value => requested.push(value))
      expect(runtime.dispatch(toggle()).status).toBe("handled")
      expect(requested).toEqual([true])
      expect(runtime.context.getInput(open)).toBe(!controlled)
      await runtime.run(action("Barrier")())
    },
  )
  test("reports pending for async work and actions enqueued while draining", async () => {
    const go = action("Go")
    const next = action("Next")
    const gate = deferred<void>()
    const Ready = state({}, { name: "Ready" })
    const Active = state<ReturnType<typeof go> | ReturnType<typeof next>>(
      {
        Go: async () => {
          await gate.promise
          return Ready()
        },
        Next: () => undefined,
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { go, next }, states: { Active, Ready } }),
      Active(),
    )

    expect(runtime.dispatch(go())).toEqual({
      status: "pending",
      state: runtime.currentState(),
    })
    expect(runtime.currentState().name).toBe("Active")
    expect(runtime.dispatch(next()).status).toBe("pending")
    const finished = runtime.run(next())
    gate.resolve()
    await finished
    expect(runtime.currentState().name).toBe("Ready")
  })

  test("exposes synchronous nested child progress but not async parent forwarding as complete", async () => {
    const go = action("Go")
    const seen: string[] = []
    const Ready = state<Enter>(
      {
        Enter: () =>
          effect("ready", undefined, () => {
            seen.push("ready")
          }),
      },
      { name: "Ready" },
    )
    const Child = state<ReturnType<typeof go> | Enter>(
      {
        Enter: () =>
          effect("entered", undefined, () => {
            seen.push("entered")
          }),
        Go: () => Ready(),
      },
      { name: "Child" },
    )
    const Parent = stateWithNested<
      ReturnType<typeof go>,
      { Go: typeof go },
      object
    >({}, Child(), { Go: go }, { name: "Parent" })
    const runtime = createRuntime(
      createMachine({ actions: { go }, states: { Parent } }),
      Parent({}),
    )

    expect(runtime.dispatch(enter()).status).toBe("pending")
    expect(seen).toEqual(["entered"])
    expect(runtime.currentStatePath()).toBe("Parent")
    await runtime.run(action("Barrier")())
    expect(runtime.currentStatePath()).toBe("Parent/Child")
    const parent = runtime.currentState()
    expect(runtime.dispatch(go()).status).toBe("pending")
    const child = (
      parent.data as { [NESTED]: { currentState: () => { name: string } } }
    )[NESTED]
    expect(child.currentState().name).toBe("Ready")
    expect(seen).toEqual(["entered", "ready"])
    expect(runtime.currentState()).toBe(parent)
    await runtime.run(action("Barrier")())
    expect(runtime.currentStatePath()).toBe("Parent/Ready")
  })

  test("advances synchronous parallel children before returning while parent completion is pending", async () => {
    const go = action("Go")
    const seen: string[] = []
    const Ready = state<Enter>(
      {
        Enter: () =>
          effect("ready", undefined, () => {
            seen.push("ready")
          }),
      },
      { name: "Ready" },
    )
    const Child = state<ReturnType<typeof go> | Enter>(
      {
        Enter: () =>
          effect("entered", undefined, () => {
            seen.push("entered")
          }),
        Go: () => Ready(),
      },
      { name: "Child" },
    )
    const machine = createMachine({
      actions: { go },
      states: { Child, Ready },
      initialState: Child(),
    })
    const parallel = createParallelMachine({ one: machine, two: machine })
    const runtime = createRuntime(parallel.machine, parallel.initialState)

    expect(runtime.dispatch(enter()).status).toBe("pending")
    expect(seen).toEqual(["entered", "entered"])
    expect(getParallelRuntimes(runtime.currentState().data)).toEqual({})
    await runtime.run(action("Barrier")())
    const children = getParallelRuntimes(runtime.currentState().data)
    const parent = runtime.currentState()
    expect(runtime.dispatch(go()).status).toBe("pending")
    expect(children.one?.currentState().name).toBe("Ready")
    expect(children.two?.currentState().name).toBe("Ready")
    expect(seen).toEqual(["entered", "entered", "ready", "ready"])
    expect(runtime.currentState()).toBe(parent)
    await runtime.run(action("Barrier")())
  })
})
