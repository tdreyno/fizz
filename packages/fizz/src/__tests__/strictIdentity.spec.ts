import { action, enter } from "../action.js"
import { createMachine } from "../createMachine.js"
import { output, startAsync, startTimer } from "../effect.js"
import { setStrictMode } from "../identity.js"
import { stateWithNested } from "../nested.js"
import { createRuntime } from "../runtime.js"
import { getSnapshot, restoreRuntime } from "../snapshot.js"
import { state } from "../state.js"

describe("strict identities", () => {
  afterEach(() => setStrictMode(false))

  test("rejects unnamed machine actions, outputs and states", () => {
    const Idle = state({ Enter: () => undefined }, { name: "Idle" })
    expect(() =>
      createMachine({
        actions: { unnamed: action() },
        states: { Idle },
        strict: true,
      }),
    ).toThrow(/explicit.*action/i)
    expect(() =>
      createMachine({
        outputs: { unnamed: action() },
        states: { Idle },
        strict: true,
      }),
    ).toThrow(/explicit.*output/i)
    expect(() =>
      createMachine({
        states: { Idle: state({ Enter: () => undefined }) },
        strict: true,
      }),
    ).toThrow(/explicit.*state/i)
  })

  test("rejects unnamed async jobs and timers when run", async () => {
    const Async = state(
      { Enter: () => startAsync(async () => 1) },
      { name: "Async" },
    )
    const Timer = state({ Enter: () => startTimer("", 1) }, { name: "Timer" })
    const asyncRuntime = createRuntime(
      createMachine({ states: { Async }, strict: true }),
      Async(),
    )
    const timerRuntime = createRuntime(
      createMachine({ states: { Timer }, strict: true }),
      Timer(),
    )
    await expect(asyncRuntime.run(enter())).rejects.toThrow(/explicit.*async/i)
    await expect(timerRuntime.run(enter())).rejects.toThrow(/explicit.*timer/i)
  })

  test("rejects unnamed actions emitted as outputs", async () => {
    const unnamed = action()
    const Idle = state({ Enter: () => output(unnamed()) }, { name: "Idle" })
    const runtime = createRuntime(
      createMachine({ states: { Idle }, strict: true }),
      Idle(),
    )
    await expect(runtime.run(enter())).rejects.toThrow(/explicit.*output/i)
  })

  test("global strict mode checks machines while legacy mode accepts unnamed identities", () => {
    const unnamed = action()
    const Idle = state({ Enter: () => undefined })
    expect(() =>
      createMachine({ actions: { unnamed }, states: { Idle } }),
    ).not.toThrow()
    setStrictMode(true)
    expect(() =>
      createMachine({ actions: { unnamed }, states: { Idle } }),
    ).toThrow(/explicit.*action/i)
  })

  test("global strict mode also checks machines created before it was enabled", () => {
    const unnamed = action()
    const Idle = state({ Enter: () => undefined }, { name: "Idle" })
    const machine = createMachine({ actions: { unnamed }, states: { Idle } })
    setStrictMode(true)
    expect(() => createRuntime(machine, Idle())).toThrow(/explicit.*action/i)
  })

  test("accepts explicitly named actions, states, timers and async jobs", async () => {
    const done = action("Done")
    const Idle = state(
      {
        Enter: () => [startTimer("delay", 1), startAsync(async () => 1, "job")],
        Done: () => output(done()),
      },
      { name: "Idle" },
    )
    const machine = createMachine({
      actions: { done },
      outputs: { done },
      states: { Idle },
      strict: true,
    })
    const runtime = createRuntime(machine, Idle())
    await expect(runtime.run(enter())).resolves.toBeUndefined()
    await expect(runtime.run(done())).resolves.toBeUndefined()
    runtime.disconnect()
  })

  test("rejects generated actions and transitions reached at runtime", async () => {
    const unnamed = action()
    const generated = state({ Enter: () => undefined })
    const named = action("Advance")
    const Idle = state(
      { Enter: () => undefined, Advance: () => generated() },
      { name: "Idle" },
    )
    const runtime = createRuntime(
      createMachine({ actions: { named }, states: { Idle }, strict: true }),
      Idle(),
    )
    await expect(runtime.run(unnamed())).rejects.toThrow(/explicit.*action/i)
    await expect(runtime.run(named())).rejects.toThrow(/explicit.*state/i)
  })

  test("enforces strict mode in a nested runtime", async () => {
    const Child = state(
      { Enter: () => startAsync(async () => 1) },
      { name: "Child" },
    )
    const Parent = stateWithNested(
      { Enter: () => undefined },
      Child(),
      {},
      { name: "Parent" },
    )
    const runtime = createRuntime(
      createMachine({ states: { Parent }, strict: true }),
      Parent({}),
    )
    await expect(runtime.run(enter())).rejects.toThrow(/explicit.*async/i)
  })
})

describe("snapshot machine identity", () => {
  test("captures identity and rejects a different machine or version", async () => {
    const Idle = state({ Enter: () => undefined }, { name: "Idle" })
    const machine = createMachine({
      id: "counter",
      version: 2,
      states: { Idle },
    })
    const snapshot = getSnapshot(createRuntime(machine, Idle()))
    expect(snapshot).toMatchObject({ machineId: "counter", machineVersion: 2 })
    await expect(
      restoreRuntime(
        createMachine({ id: "other", version: 2, states: { Idle } }),
        snapshot,
      ),
    ).rejects.toThrow(/machine id/i)
    await expect(
      restoreRuntime(
        createMachine({ id: "counter", version: 3, states: { Idle } }),
        snapshot,
      ),
    ).rejects.toThrow(/machine version/i)
    await expect(
      restoreRuntime(machine, snapshot, { runLifecycle: false }),
    ).resolves.toBeDefined()
  })

  test("continues restoring legacy snapshots for unnamed machines", async () => {
    const Idle = state({ Enter: () => undefined }, { name: "Idle" })
    const machine = createMachine({ states: { Idle } })
    const snapshot = getSnapshot(createRuntime(machine, Idle()))
    await expect(restoreRuntime(machine, snapshot)).resolves.toBeDefined()
  })
})
