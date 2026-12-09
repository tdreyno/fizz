import type { Action } from "../action.js"
import { action, enter } from "../action.js"
import type { CompositionSnapshot } from "../composition.js"
import {
  connect,
  createComposition,
  restoreComposition,
} from "../composition.js"
import { createMachine } from "../createMachine.js"
import { effect, output, resource } from "../effect.js"
import { defineInput } from "../inputs.js"
import { stateWithNested } from "../nested.js"
import { createParallelMachine } from "../parallelMachine.js"
import type { RuntimeDebugEvent } from "../runtime.js"
import { createControlledTimerDriver } from "../runtime.js"
import { state } from "../state.js"
import { deferred } from "../test.js"

describe("composition connections", () => {
  test("filters and maps outputs before queued delivery", async () => {
    const send = action("Send").withPayload<number>()
    const sent = action("Sent").withPayload<number>()
    const receive = action("Receive").withPayload<string>()
    const Source = state<ReturnType<typeof send>>({
      Send: (_, value) => output(sent(value)),
    })

    const Target = state<ReturnType<typeof receive>, string[]>({
      Receive: (data, value, { update }) => update([...data, value]),
    })
    const source = createMachine({
      actions: { send },
      initialState: Source(),
      outputs: { sent },
      states: { Source },
    })
    const target = createMachine({
      actions: { receive },
      initialState: Target([]),
      states: { Target },
    })
    const composition = createComposition({
      machines: { source, target },
      connections: [
        connect("left", sent, "right", receive, {
          filter: value => value > 0,
          map: value => String(value),
        }),
      ],
    })

    await composition.spawn("left", "source")
    await composition.spawn("right", "target")
    await composition.run("left", send(-1))
    await composition.run("left", send(2))
    expect(composition.child("right").currentState().data).toEqual(["2"])
    composition.disconnect()
  })

  test("delivers composed child outputs after synchronous follow-up commands by default", async () => {
    const start = action("Start")
    const followUp = action("FollowUp")
    const notice = action("Notice")
    const Source = state<
      ReturnType<typeof start> | ReturnType<typeof followUp>,
      number
    >({
      Start: () => [output(notice()), followUp()],
      FollowUp: (data, _, { update }) => update(data + 1),
    })
    const source = createMachine({
      actions: { start, followUp },
      initialState: Source(0),
      outputs: { notice },
      states: { Source },
    })
    const composition = createComposition({ machines: { source } })
    await composition.spawn("child", "source")
    const seen: unknown[] = []
    composition.child("child").onOutput(() => {
      seen.push(composition.child("child").currentState().data)
    })

    await composition.run("child", start())

    expect(seen).toEqual([1])
    composition.disconnect()
  })

  test("delivers a completed composed output before unrelated async work settles", async () => {
    const start = action("Start")
    const followUp = action("FollowUp")
    const later = action("Later")
    const notice = action("Notice")
    const gate = deferred<void>()
    const Source = state<
      | ReturnType<typeof start>
      | ReturnType<typeof followUp>
      | ReturnType<typeof later>,
      number
    >({
      Start: () => [output(notice()), followUp()],
      FollowUp: (data, _, { update }) => update(data + 1),
      Later: async () => {
        await gate.promise
      },
    })
    const source = createMachine({
      actions: { start, followUp, later },
      initialState: Source(0),
      outputs: { notice },
      states: { Source },
    })
    const composition = createComposition({ machines: { source } })
    await composition.spawn("child", "source")
    const seen: unknown[] = []
    composition.child("child").onOutput(() => {
      seen.push(composition.child("child").currentState().data)
    })

    const first = composition.run("child", start())
    const unrelated = composition.run("child", later())
    await first
    expect(seen).toEqual([1])
    gate.resolve()
    await unrelated
    composition.disconnect()
  })

  test("withholds a composed output when its follow-up branch fails", async () => {
    const start = action("Start")
    const fail = action("Fail")
    const notice = action("Notice")
    const error = new Error("follow-up failed")
    const Source = state<ReturnType<typeof start> | ReturnType<typeof fail>>({
      Start: () => [output(notice()), fail()],
      Fail: () => {
        throw error
      },
    })
    const source = createMachine({
      actions: { start, fail },
      initialState: Source(),
      outputs: { notice },
      states: { Source },
    })
    const events: RuntimeDebugEvent[] = []
    const composition = createComposition({
      machines: { source },
      childOptions: { monitor: event => events.push(event) },
    })
    await composition.spawn("child", "source")
    const seen: string[] = []
    composition.child("child").onOutput(value => seen.push(value.type))

    await expect(composition.run("child", start())).rejects.toBe(error)

    expect(seen).toEqual([])
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "output-withheld",
        output: notice(),
        error,
      }),
    )
    composition.disconnect()
  })

  test("propagates connection failures and stops loops at the queue limit", async () => {
    const ping = action("Ping")
    const pong = action("Pong")
    const Loop = state<ReturnType<typeof ping>>({
      Ping: () => output(pong()),
    })
    const machine = createMachine({
      actions: { ping },
      initialState: Loop(),
      outputs: { pong },
      states: { Loop },
    })
    const composition = createComposition({
      machines: { machine },
      connections: [connect("loop", pong, "loop", ping)],
      maxItemsPerDrain: 10,
    })
    await composition.spawn("loop", "machine")
    await expect(composition.run("loop", ping())).rejects.toMatchObject({
      limitType: "items-per-drain",
    })
    composition.disconnect()
  })

  test("rejects mapping failures and applies causal depth across children", async () => {
    const ping = action("Ping")
    const pong = action("Pong")
    const Loop = state<ReturnType<typeof ping>>({ Ping: () => output(pong()) })
    const machine = createMachine({
      actions: { ping },
      outputs: { pong },
      initialState: Loop(),
      states: { Loop },
    })
    const error = new Error("mapping failed")
    const failing = createComposition({
      machines: { machine },
      connections: [
        connect("a", pong, "a", ping, {
          filter: () => {
            throw error
          },
        }),
      ],
    })
    await failing.spawn("a", "machine")
    await expect(failing.run("a", ping())).rejects.toBe(error)
    failing.disconnect()

    const looping = createComposition({
      machines: { machine },
      connections: [
        connect("a", pong, "b", ping),
        connect("b", pong, "a", ping),
      ],
      maxCausalDepth: 10,
    })
    await looping.spawn("a", "machine")
    await looping.spawn("b", "machine")
    await expect(looping.run("a", ping())).rejects.toMatchObject({
      limitType: "causal-depth",
    })
    looping.disconnect()
  })

  test.each(["isolate-branch", "abort-drain"] as const)(
    "uses %s policy when a connected target fails",
    async queueFailurePolicy => {
      const start = action("Start")
      const notice = action("Notice")
      const fail = action("Fail")
      const later = action("Later")
      const gate = deferred<void>()
      const error = new Error("target failed")
      const Source = state<
        ReturnType<typeof start> | ReturnType<typeof later>,
        number
      >({
        Start: async () => {
          await gate.promise
          return output(notice())
        },
        Later: (data, _, { update }) => update(data + 1),
      })
      const Target = state<ReturnType<typeof fail>>({
        Fail: () => {
          throw error
        },
      })
      const source = createMachine({
        actions: { start, later },
        initialState: Source(0),
        outputs: { notice },
        states: { Source },
      })
      const target = createMachine({
        actions: { fail },
        initialState: Target(),
        states: { Target },
      })
      const composition = createComposition({
        machines: { source, target },
        queueFailurePolicy,
        connections: [connect("a", notice, "b", fail)],
      })
      await composition.spawn("a", "source")
      await composition.spawn("b", "target")
      const first = composition.run("a", start())
      const second = composition.run("a", later())
      const results = Promise.allSettled([first, second])
      gate.resolve()
      const settled = await results
      expect(settled[0]).toEqual({ status: "rejected", reason: error })
      expect(settled[1]?.status).toBe(
        queueFailurePolicy === "isolate-branch" ? "fulfilled" : "rejected",
      )
      expect(composition.child("a").currentState().data).toBe(
        queueFailurePolicy === "isolate-branch" ? 1 : 0,
      )
      composition.disconnect()
    },
  )

  test.each([
    ["isolate-branch", "receiver", 1],
    ["isolate-branch", "effect", 1],
    ["abort-drain", "receiver", 0],
    ["abort-drain", "effect", 0],
  ] as const)(
    "uses %s policy when a connected %s fails",
    async (queueFailurePolicy, failure, expectedCount) => {
      const send = action("Send")
      const notice = action("Notice")
      const receive = action("Receive")
      const error = new Error("receiver failed")
      const skipped = jest.fn()
      const Source = state<ReturnType<typeof send>>({
        Send: () => output(notice()),
      })
      const Failing = state<ReturnType<typeof receive>>({
        Receive: () => {
          if (failure === "receiver") throw error
          return [
            effect("fail", undefined, () => {
              throw error
            }),
            effect("dependent", undefined, skipped),
          ]
        },
      })
      const Healthy = state<ReturnType<typeof receive>, number>({
        Receive: (count, _, { update }) => update(count + 1),
      })
      const composition = createComposition({
        machines: {
          source: createMachine({
            actions: { send },
            outputs: { notice },
            initialState: Source(),
            states: { Source },
          }),
          failing: createMachine({
            actions: { receive },
            initialState: Failing(),
            states: { Failing },
          }),
          healthy: createMachine({
            actions: { receive },
            initialState: Healthy(0),
            states: { Healthy },
          }),
        },
        queueFailurePolicy,
        connections: [
          connect("source", notice, "failing", receive),
          connect("source", notice, "healthy", receive),
        ],
      })
      await composition.spawn("source", "source")
      await composition.spawn("failing", "failing")
      await composition.spawn("healthy", "healthy")

      await expect(composition.run("source", send())).rejects.toBe(error)
      expect(skipped).not.toHaveBeenCalled()
      expect(composition.child("healthy").currentState().data).toBe(
        expectedCount,
      )
      composition.disconnect()
    },
  )

  test("notifies an asynchronously retained receiver after the source rejects", async () => {
    const send = action("Send")
    const notice = action("Notice")
    const receive = action("Receive")
    const error = new Error("receiver failed")
    const gate = deferred<void>()
    const notified = deferred<void>()
    const Source = state<ReturnType<typeof send>>({
      Send: () => output(notice()),
    })
    const Failing = state<ReturnType<typeof receive>>({
      Receive: () => {
        throw error
      },
    })
    const Healthy = state<ReturnType<typeof receive>, number>({
      Receive: async (count, _, { update }) => {
        await gate.promise
        return update(count + 1)
      },
    })
    const composition = createComposition({
      machines: {
        source: createMachine({
          actions: { send },
          outputs: { notice },
          initialState: Source(),
          states: { Source },
        }),
        failing: createMachine({
          actions: { receive },
          initialState: Failing(),
          states: { Failing },
        }),
        healthy: createMachine({
          actions: { receive },
          initialState: Healthy(0),
          states: { Healthy },
        }),
      },
      connections: [
        connect("source", notice, "failing", receive),
        connect("source", notice, "healthy", receive),
      ],
    })
    await composition.spawn("source", "source")
    await composition.spawn("failing", "failing")
    await composition.spawn("healthy", "healthy")
    composition.child("healthy").onContextChange(() => notified.resolve())

    await expect(composition.run("source", send())).rejects.toBe(error)
    gate.resolve()
    await notified.promise
    expect(composition.child("healthy").currentState().data).toBe(1)
    composition.disconnect()
  })

  test("keeps keyed child state across reorder and disconnects stopped children", async () => {
    const increment = action("Increment")
    const Counter = state<ReturnType<typeof increment>, number>({
      Increment: (value, _, { update }) => update(value + 1),
    })

    const counter = createMachine({
      actions: { increment },
      initialState: Counter(0),
      states: { Counter },
    })
    const composition = createComposition({ machines: { counter } })
    await composition.spawn("a", "counter")
    await composition.spawn("b", "counter")
    const kept = composition.child("a")
    await composition.run("a", increment())
    await composition.reorder(["b", "a"])
    expect(composition.child("a")).toBe(kept)
    expect(kept.currentState().data).toBe(1)
    const stopped = composition.child("b")
    const onDisconnect = jest.fn()
    stopped.onDisconnect(onDisconnect)
    await composition.stop("b")
    expect(onDisconnect).toHaveBeenCalledTimes(1)
    expect(() => composition.child("b")).toThrow()
    const onParentDisconnect = jest.fn()
    kept.onDisconnect(onParentDisconnect)
    composition.disconnect()
    expect(onParentDisconnect).toHaveBeenCalledTimes(1)
  })

  test("does not share state resources between children of the same definition", async () => {
    const probe = action("Probe")
    const released = jest.fn()
    const seen: unknown[] = []
    const Active = state<ReturnType<typeof enter> | ReturnType<typeof probe>>({
      Enter: () => resource("owned", "alive", released),
      Probe: (_, __, { resources }) => {
        seen.push(resources["owned"])
      },
    })
    const machine = createMachine({
      actions: { probe },
      initialState: Active(),
      states: { Active },
    })
    const composition = createComposition({ machines: { machine } })
    await composition.spawn("a", "machine")
    await composition.spawn("b", "machine")
    expect(released).not.toHaveBeenCalled()
    await composition.stop("a")
    expect(released).toHaveBeenCalledTimes(1)
    await composition.run("b", probe())
    expect(seen).toEqual(["alive"])
    composition.disconnect()
    expect(released).toHaveBeenCalledTimes(2)
  })

  test("disconnects nested child resources when a composed child stops", async () => {
    const released = jest.fn()
    const Nested = state<Action<string, unknown>>({
      Enter: () => resource("owned", "alive", released),
    })
    const Parent = stateWithNested({}, Nested(), {}, { name: "Parent" })
    const machine = createMachine({
      initialState: Parent(),
      states: { Parent },
    })
    const composition = createComposition({ machines: { machine } })
    await composition.spawn("a", "machine")
    await composition.stop("a")
    expect(released).toHaveBeenCalledTimes(1)
    composition.disconnect()
  })

  test("disconnects parallel child resources on composition teardown", async () => {
    const released = jest.fn()
    const Active = state<Action<string, unknown>>({
      Enter: () => resource("owned", "alive", released),
    })
    const base = createMachine({ states: { Active } })
    const left = base.withInitialState(Active())
    const right = base.withInitialState(Active())
    const parallel = createParallelMachine({ left, right })
    const parent = parallel.machine.withInitialState(parallel.initialState)
    const composition = createComposition({ machines: { parent } })
    await composition.spawn("a", "parent")
    expect(released).not.toHaveBeenCalled()
    composition.disconnect()
    expect(released).toHaveBeenCalledTimes(2)
  })

  test("disconnects all children even if one teardown callback throws", async () => {
    const Idle = state({})
    const machine = createMachine({ initialState: Idle(), states: { Idle } })
    const composition = createComposition({ machines: { machine } })
    await composition.spawn("a", "machine")
    await composition.spawn("b", "machine")
    const otherDisconnected = jest.fn()
    composition.child("a").onDisconnect(() => {
      throw new Error("teardown")
    })
    composition.child("b").onDisconnect(otherDisconnected)
    expect(() => composition.disconnect()).toThrow("teardown")
    expect(otherDisconnected).toHaveBeenCalledTimes(1)
  })

  test("snapshots keyed children and restores them using registered definitions", async () => {
    const increment = action("Increment")
    const Counter = state<ReturnType<typeof increment>, number>(
      {
        Increment: (value, _, { update }) => update(value + 1),
      },
      { name: "Counter" },
    )
    const counter = createMachine({
      id: "counter",
      version: 1,
      actions: { increment },
      initialState: Counter(0),
      states: { Counter },
    })
    const options = { machines: { counter } }
    const composition = createComposition(options)
    await composition.spawn("a", "counter")
    await composition.spawn("b", "counter")
    await composition.run("a", increment())
    await composition.reorder(["b", "a"])
    const snapshot = JSON.parse(
      JSON.stringify(composition.snapshot()),
    ) as CompositionSnapshot
    expect(snapshot.children.map(entry => entry.key)).toEqual(["b", "a"])
    expect(snapshot.children[1]?.snapshot.history[0]?.data).toBe(1)
    const restored = await restoreComposition(options, snapshot)
    expect(restored.child("a").currentState().data).toBe(1)
    expect(restored.child("b").currentState().data).toBe(0)
    composition.disconnect()
    restored.disconnect()
  })

  test("describes declared connections without exposing callbacks", () => {
    const notice = action("Notice").withPayload<number>()
    const receive = action("Receive").withPayload<string>()
    const invalid = () =>
      // @ts-expect-error Different payload types require a map.
      connect("a", notice, "b", receive)
    expect(typeof invalid).toBe("function")
    const composition = createComposition({
      machines: {},
      connections: [
        connect("a", notice, "b", receive, {
          filter: value => value > 0,
          map: value => String(value),
        }),
      ],
    })
    expect(composition.describe()).toEqual({
      connections: [
        {
          source: "a",
          output: "Notice",
          target: "b",
          action: "Receive",
          filter: true,
          map: true,
        },
      ],
    })
    composition.disconnect()
  })

  test("stopping a target disconnects its route and reusing its key reconnects it", async () => {
    const send = action("Send")
    const sent = action("Sent")
    const receive = action("Receive")
    const filter = jest.fn(() => true)
    const Source = state<ReturnType<typeof send>>({
      Send: () => output(sent()),
    })
    const Target = state<ReturnType<typeof receive>, number>({
      Receive: (value, _, { update }) => update(value + 1),
    })
    const source = createMachine({
      actions: { send },
      outputs: { sent },
      initialState: Source(),
      states: { Source },
    })
    const target = createMachine({
      actions: { receive },
      initialState: Target(0),
      states: { Target },
    })
    const composition = createComposition({
      machines: { source, target },
      connections: [connect("a", sent, "b", receive, { filter })],
    })
    await composition.spawn("a", "source")
    await composition.spawn("b", "target")
    await composition.stop("b")
    await composition.run("a", send())
    expect(filter).not.toHaveBeenCalled()
    await composition.spawn("b", "target")
    await composition.run("a", send())
    expect(filter).toHaveBeenCalledTimes(1)
    expect(composition.child("b").currentState().data).toBe(1)
    composition.disconnect()
  })

  test("rejects unknown restore definitions without affecting a live composition", async () => {
    const Idle = state({}, { name: "Idle" })
    const machine = createMachine({ initialState: Idle(), states: { Idle } })
    const composition = createComposition({ machines: { machine } })
    await composition.spawn("existing", "machine")
    await expect(
      composition.restore({ version: 1, children: [] }),
    ).rejects.toThrow("Restore requires an empty composition")
    expect(composition.child("existing").currentState().name).toBe("Idle")
    const snapshot = composition.snapshot()
    snapshot.children[0]!.definition = "missing"
    await expect(
      restoreComposition({ machines: { machine } }, snapshot),
    ).rejects.toThrow('Unknown machine definition "missing"')
    composition.disconnect()
  })

  test("routes timer outputs through the shared queue and reports failures", async () => {
    const begin = action("Begin")
    const notice = action("Notice")
    const fail = action("Fail")
    const error = new Error("scheduled delivery failed")
    const timerDriver = createControlledTimerDriver()
    const onError = jest.fn()
    const Source = state<ReturnType<typeof begin>, undefined, "later">({
      Begin: (_, __, { startTimer }) => startTimer("later", 1),
      TimerCompleted: () => output(notice()),
    })
    const Target = state<ReturnType<typeof fail>>({
      Fail: () => {
        throw error
      },
    })
    const source = createMachine({
      actions: { begin },
      outputs: { notice },
      initialState: Source(),
      states: { Source },
    })
    const target = createMachine({
      actions: { fail },
      initialState: Target(),
      states: { Target },
    })
    const composition = createComposition({
      machines: { source, target },
      childOptions: { timerDriver },
      onError,
      connections: [connect("a", notice, "b", fail)],
    })
    await composition.spawn("a", "source")
    await composition.spawn("b", "target")
    await composition.run("a", begin())
    await expect(timerDriver.advanceBy(1)).resolves.toBeUndefined()
    expect(onError).toHaveBeenCalledWith(error)
    composition.disconnect()
  })

  test("disconnect cancels a child's pending timers", async () => {
    const begin = action("Begin")
    const timerDriver = createControlledTimerDriver()
    const fired = jest.fn()
    const Source = state<ReturnType<typeof begin>, undefined, "later">({
      Begin: (_, __, { startTimer }) => startTimer("later", 1),
      TimerCompleted: () => {
        fired()
      },
    })
    const machine = createMachine({
      actions: { begin },
      initialState: Source(),
      states: { Source },
    })
    const composition = createComposition({
      machines: { machine },
      childOptions: { timerDriver },
    })
    await composition.spawn("a", "machine")
    await composition.run("a", begin())
    composition.disconnect()
    await timerDriver.advanceBy(1)
    expect(fired).not.toHaveBeenCalled()
  })

  test("preserves child transition and command monitoring", async () => {
    const change = action("Change")
    const Done = state({}, { name: "Done" })
    const Initial = state<ReturnType<typeof change>>(
      { Change: () => Done() },
      { name: "Initial" },
    )
    const machine = createMachine({
      actions: { change },
      initialState: Initial(),
      states: { Initial, Done },
    })

    const monitor = jest.fn()
    const composition = createComposition({
      machines: { machine },
      childOptions: { monitor },
    })
    await composition.spawn("a", "machine")
    const transitions: string[] = []
    composition.child("a").onTransition(({ state: next }) => {
      transitions.push(next.name)
    })
    await composition.run("a", change())
    expect(transitions).toEqual(["Done"])
    expect(monitor).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "command-started",
        command: { kind: "action", action: change() },
      }),
    )
    composition.disconnect()
  })

  test("notifies a completed dispatch while independent work is still waiting", async () => {
    const fast = action("Fast")
    const slow = action("Slow")
    const firstGate = deferred<void>()
    const gate = deferred<void>()
    const Active = state<
      ReturnType<typeof fast> | ReturnType<typeof slow>,
      number
    >({
      Fast: async (value, _, { update }) => {
        await firstGate.promise
        return update(value + 1)
      },
      Slow: async () => {
        await gate.promise
      },
    })
    const machine = createMachine({
      actions: { fast, slow },
      initialState: Active(0),
      states: { Active },
    })
    const composition = createComposition({ machines: { machine } })
    await composition.spawn("a", "machine")
    const notify = jest.fn()
    composition.child("a").onContextChange(notify)
    const first = composition.run("a", fast())
    const second = composition.run("a", slow())
    firstGate.resolve()
    await first
    expect(notify).toHaveBeenCalled()
    gate.resolve()
    await second
    composition.disconnect()
  })

  test("restores every child before delivering outputs emitted on entry", async () => {
    const notice = action("Notice")
    const receive = action("Receive")
    const Source = state({ Enter: () => output(notice()) }, { name: "Source" })
    const Target = state<
      ReturnType<typeof enter> | ReturnType<typeof receive>,
      number
    >(
      {
        Enter: (_, __, { update }) => update(10),
        Receive: (data, _, { update }) => update(data + 1),
      },
      { name: "Target" },
    )
    const options = {
      machines: {
        source: createMachine({
          outputs: { notice },
          initialState: Source(),
          states: { Source },
        }),
        target: createMachine({
          actions: { receive },
          initialState: Target(0),
          states: { Target },
        }),
      },
      connections: [connect("a", notice, "b", receive)],
    }
    const composition = createComposition(options)
    await composition.spawn("a", "source")
    await composition.spawn("b", "target")
    const restored = await restoreComposition(options, composition.snapshot())
    expect(restored.child("b").currentState().data).toBe(11)
    composition.disconnect()
    restored.disconnect()
  })
})

describe("composition per-instance inputs", () => {
  test("binds independent inputs before enter", async () => {
    const disabled = defineInput("disabled", false)
    const Idle = state<Enter>({ Enter: () => undefined }, { name: "Idle" })
    const machine = createMachine({
      inputs: [disabled],
      states: { Idle },
    }).withInitialState(Idle())
    const composition = createComposition({ machines: { button: machine } })
    await composition.spawn("left", "button", {
      inputs: { disabled: true },
    })
    await composition.spawn("right", "button", {
      inputs: { disabled: false },
    })
    expect(composition.child("left").context.getInput(disabled)).toBe(true)
    expect(composition.child("right").context.getInput(disabled)).toBe(false)
    composition.disconnect()
  })
})

describe("composition concurrency", () => {
  test("runs same-child commands serially while allowing other children to progress", async () => {
    const wait = action("Wait")
    const increment = action("Increment")
    const gate = deferred<void>()
    const started = deferred<void>()
    const Counter = state<
      ReturnType<typeof wait> | ReturnType<typeof increment>,
      number
    >({
      Wait: async (count, _, { update }) => {
        started.resolve()
        await gate.promise
        return update(count + 1)
      },
      Increment: (count, _, { update }) => update(count + 1),
    })
    const machine = createMachine({
      actions: { increment, wait },
      initialState: Counter(0),
      states: { Counter },
    })
    const composition = createComposition({
      machines: { counter: machine },
      concurrency: "per-child",
    })
    await composition.spawn("left", "counter")
    await composition.spawn("right", "counter")

    const first = composition.child("left").run(wait())
    await started.promise
    const second = composition.child("left").run(increment())
    const otherChild = composition.child("right").run(increment())
    await otherChild

    expect(composition.child("left").currentState().data).toBe(0)
    expect(composition.child("right").currentState().data).toBe(1)

    gate.resolve()
    await Promise.all([first, second])
    expect(composition.child("left").currentState().data).toBe(2)
    composition.disconnect()
  })
})
import { jest } from "@jest/globals"
