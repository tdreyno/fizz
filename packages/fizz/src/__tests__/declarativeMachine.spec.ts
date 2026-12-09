import type { Action } from "../action.js"
import { action, enter } from "../action.js"
import { createMachine } from "../createMachine.js"
import type { DeclarativeJsonValue } from "../declarativeMachine.js"
import { createDeclarativeMachine } from "../declarativeMachine.js"
import { effect, output } from "../effect.js"
import { describeMachine } from "../machineContract.js"
import { createControlledTimerDriver, createRuntime } from "../runtime.js"
import type { BoundStateFn } from "../state.js"
import { state } from "../state.js"

const definition = {
  actions: ["PressStart", "PressEnd"],
  formatVersion: 1,
  id: "pressable",
  initialData: { presses: 0 },
  initialState: "idle",
  name: "Pressable",
  outputs: ["activated"],
  states: {
    idle: {
      dataSchema: {
        properties: { presses: { type: "integer" } },
        type: "object",
      },
      on: {
        PressStart: {
          effects: [{ args: { event: "press-start" }, name: "track" }],
          guard: "enabled",
          guardArgs: { requireEnabled: true },
          target: "pressing",
          update: "increment",
          updateArgs: { by: 1 },
        },
      },
    },
    pressing: {
      on: {
        PressEnd: {
          emit: "activated",
          emitPayload: { presses: 1 },
          target: "idle",
        },
      },
    },
  },
} as const

type PressData = { presses: number }
type PressAction = Action<string, unknown>
type PressState = BoundStateFn<string, PressAction, PressData>

const createCodeMachine = (seenEffects: string[]) => {
  const states = new Map<string, PressState>()
  const getState = (name: string): PressState => {
    const state = states.get(name)
    if (!state) throw new Error(`Missing test state '${name}'`)
    return state
  }

  const pressStart = action("PressStart")
  const pressEnd = action("PressEnd")
  const activated = action("activated")

  const idle = state<PressAction, PressData>(
    {
      PressStart: (data, payload) => {
        if (
          typeof payload !== "object" ||
          payload === null ||
          !("enabled" in payload) ||
          payload.enabled !== true
        ) {
          return undefined
        }

        const nextData = { presses: data.presses + 1 }
        return [
          getState("pressing")(nextData),
          effect("track", { event: "press-start" }, () => {
            seenEffects.push("press-start")
          }),
        ]
      },
    },
    { name: "idle" },
  )

  const pressing = state<PressAction, PressData>(
    {
      PressEnd: data => [
        getState("idle")(data),
        output(action("activated", { presses: 1 })),
      ],
    },
    { name: "pressing" },
  )

  states.set("idle", idle)
  states.set("pressing", pressing)

  return createMachine({
    actions: { pressEnd, pressStart },
    initialState: idle({ presses: 0 }),
    name: "Pressable",
    outputActions: { activated },
    states: { idle, pressing },
  })
}

describe("declarative machines", () => {
  test("compiles JSON definitions into the existing runtime", async () => {
    const seenEffects: string[] = []
    const machine = createDeclarativeMachine(definition, {
      effects: {
        track: ({ args }) =>
          effect("track", args, () => {
            if (
              typeof args === "object" &&
              args !== null &&
              "event" in args &&
              typeof args.event === "string"
            ) {
              seenEffects.push(args.event)
            }
          }),
      },
      guards: {
        enabled: ({ payload, args }) =>
          typeof args === "object" &&
          args !== null &&
          "requireEnabled" in args &&
          args.requireEnabled === true &&
          typeof payload === "object" &&
          payload !== null &&
          "enabled" in payload &&
          payload.enabled === true,
      },
      updates: {
        increment: ({ data, args }) => {
          if (
            typeof data !== "object" ||
            data === null ||
            !("presses" in data) ||
            typeof data.presses !== "number" ||
            typeof args !== "object" ||
            args === null ||
            !("by" in args) ||
            typeof args.by !== "number"
          ) {
            throw new Error("Invalid press count update")
          }

          return { presses: data.presses + args.by }
        },
      },
    })
    const runtime = createRuntime(machine, machine.initialState)
    const outputs: string[] = []
    runtime.onOutput(output => outputs.push(output.type))
    const codeEffects: string[] = []
    const codeMachine = createCodeMachine(codeEffects)
    const codeRuntime = createRuntime(codeMachine, codeMachine.initialState)
    const codeOutputs: string[] = []
    codeRuntime.onOutput(output => codeOutputs.push(output.type))

    expect(describeMachine(machine)).toMatchObject({
      states: { idle: definition.states.idle.dataSchema },
      transitions: [
        { action: "PressStart", from: "idle", to: "pressing" },
        { action: "PressEnd", from: "pressing", to: "idle" },
      ],
    })

    await Promise.all([
      runtime.run(action("PressStart", { enabled: true })),
      codeRuntime.run(action("PressStart", { enabled: true })),
    ])
    expect(runtime.currentState()).toMatchObject({
      data: { presses: 1 },
      name: "pressing",
    })
    expect(seenEffects).toEqual(["press-start"])
    expect(runtime.currentState().data).toEqual(codeRuntime.currentState().data)
    expect(seenEffects).toEqual(codeEffects)

    await Promise.all([
      runtime.run(action("PressEnd")()),
      codeRuntime.run(action("PressEnd")()),
    ])
    expect(runtime.currentState()).toMatchObject({
      data: { presses: 1 },
      name: "idle",
    })
    expect(outputs).toEqual(["activated"])
    expect(outputs).toEqual(codeOutputs)
  })

  test("leaves the state untouched when a named guard rejects a transition", async () => {
    const machine = createDeclarativeMachine(definition, {
      effects: { track: () => undefined },
      guards: { enabled: () => false },
      updates: { increment: () => ({ presses: 99 }) },
    })
    const runtime = createRuntime(machine, machine.initialState)

    await runtime.run(action("PressStart", { enabled: true }))

    expect(runtime.currentState()).toMatchObject({
      data: { presses: 0 },
      name: "idle",
    })
  })

  test("reports unknown references with their definition paths", () => {
    expect(() =>
      createDeclarativeMachine(
        {
          ...definition,
          states: {
            ...definition.states,
            idle: {
              ...definition.states.idle,
              on: {
                PressStart: {
                  ...definition.states.idle.on.PressStart,
                  target: "missing",
                },
              },
            },
          },
        },
        {
          guards: { enabled: () => true },
          updates: { increment: () => ({ presses: 1 }) },
        },
      ),
    ).toThrow(
      "states.idle.on.PressStart.target references unknown state 'missing'",
    )
  })

  test("validates implementation references before creating a machine", () => {
    expect(() =>
      createDeclarativeMachine(definition, {
        guards: {},
        updates: { increment: () => ({ presses: 1 }) },
      }),
    ).toThrow(
      "states.idle.on.PressStart.guard references unknown guard 'enabled'",
    )
  })

  test("reports unknown effect references at the effect path", () => {
    expect(() =>
      createDeclarativeMachine(definition, {
        effects: {},
        guards: { enabled: () => true },
        updates: { increment: () => ({ presses: 1 }) },
      }),
    ).toThrow(
      "states.idle.on.PressStart.effects[0].name references unknown effect 'track'",
    )
  })

  test("reserves Fizz runtime action names", () => {
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        actions: ["Enter"],
      }),
    ).toThrow("actions[0] uses reserved Fizz runtime action 'Enter'")
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        actions: ["InputChanged"],
      }),
    ).toThrow("actions[0] uses reserved Fizz runtime action 'InputChanged'")
  })

  test("runs entry and exit lifecycle transitions", async () => {
    const go = action("Go")
    const entered = action("Entered")
    const exited = action("Exited")
    const events: string[] = []
    const machine = createDeclarativeMachine(
      {
        actions: ["Go"],
        formatVersion: 1,
        id: "lifecycle",
        initialData: { count: 0 },
        initialState: "waiting",
        outputs: ["Entered", "Exited"],
        states: {
          done: {},
          waiting: {
            entry: {
              effects: [{ name: "record" }],
              emit: "Entered",
              emitPayloadFrom: { from: "data", path: "/count" },
              update: "increment",
            },
            exit: { emit: "Exited" },
            on: { Go: { target: "done" } },
          },
        },
      },
      {
        effects: {
          record: () => effect("record", undefined, () => events.push("entry")),
        },
        updates: {
          increment: ({ data }) => ({
            count: (data as { count: number }).count + 1,
          }),
        },
      },
    )
    const runtime = createRuntime(machine, machine.initialState)
    const outputs: string[] = []
    runtime.onOutput(output => outputs.push(output.type))

    await runtime.run(enter())
    await runtime.run(go())

    expect(runtime.currentState().name).toBe("done")
    expect(events).toEqual(["entry"])
    expect(outputs).toEqual([entered.type, exited.type])
  })

  test("runs static and input-delayed after transitions", async () => {
    const driver = createControlledTimerDriver()
    const machine = createDeclarativeMachine({
      actions: [],
      formatVersion: 1,
      id: "after",
      initialData: null,
      initialState: "waiting",
      inputs: {
        holdDelay: { schema: { type: "number" }, default: 5 },
      },
      outputs: ["Brief"],
      states: {
        done: {},
        waiting: {
          after: [
            { delay: 2, emit: "Brief" },
            {
              delay: { from: "input", path: "/holdDelay" },
              target: "done",
            },
          ],
        },
      },
    })
    const runtime = createRuntime(machine, machine.initialState, {
      timerDriver: driver,
    })
    const outputs: string[] = []
    runtime.onOutput(output => outputs.push(output.type))

    await runtime.run(enter())
    await driver.advanceBy(2)
    expect(runtime.currentState().name).toBe("waiting")
    expect(outputs).toEqual(["Brief"])
    await driver.advanceBy(3)
    expect(runtime.currentState().name).toBe("done")
  })

  test("runs entry transitions and schedules after timers together", async () => {
    const driver = createControlledTimerDriver()
    const machine = createDeclarativeMachine({
      actions: [],
      formatVersion: 1,
      id: "entry-after",
      initialData: null,
      initialState: "waiting",
      outputs: ["Entered", "Elapsed"],
      states: {
        waiting: {
          after: [{ delay: 3, emit: "Elapsed" }],
          entry: { emit: "Entered" },
        },
      },
    })
    const runtime = createRuntime(machine, machine.initialState, {
      timerDriver: driver,
    })
    const outputs: string[] = []
    runtime.onOutput(output => outputs.push(output.type))

    await runtime.run(enter())

    expect(outputs).toEqual(["Entered"])
    await driver.advanceBy(3)
    expect(outputs).toEqual(["Entered", "Elapsed"])
  })

  test("routes input changes through matching declarative handlers", async () => {
    const machine = createDeclarativeMachine({
      actions: [],
      formatVersion: 1,
      id: "input-lifecycle",
      initialData: null,
      initialState: "waiting",
      inputs: {
        disabled: { schema: { type: "boolean" }, default: false },
        label: { schema: { type: "string" }, default: "" },
      },
      outputs: ["LabelChanged"],
      states: {
        disabled: {},
        waiting: {
          onInput: {
            disabled: {
              target: "disabled",
              when: {
                read: { from: "payload", path: "/value" },
                equals: true,
              },
            },
            label: {
              emit: "LabelChanged",
              emitPayloadFrom: { from: "payload", path: "/value" },
            },
          },
        },
      },
    })
    const runtime = createRuntime(machine, machine.initialState)
    const outputs: unknown[] = []
    runtime.onOutput(output => outputs.push(output.payload))

    runtime.setInputs({ label: "Save" })
    await runtime.run(enter())
    expect(outputs).toEqual(["Save"])
    runtime.setInputs({ disabled: true })
    await runtime.run(enter())
    expect(runtime.currentState().name).toBe("disabled")
  })

  test("validates lifecycle transition constraints and input names", () => {
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        states: {
          ...definition.states,
          idle: { exit: { target: "pressing" } },
        },
      }),
    ).toThrow("states.idle.exit cannot declare target or update")
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        states: {
          ...definition.states,
          idle: { onInput: { missing: {} } },
        },
      }),
    ).toThrow("states.idle.onInput.missing references unknown input 'missing'")
  })

  test("rejects definition values that are not JSON serializable", () => {
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        initialData: { presses: Number.NaN },
      }),
    ).toThrow("definition.initialData.presses must contain only JSON values")
  })

  test("rejects circular and sparse JSON arrays", () => {
    const circular: DeclarativeJsonValue[] = []
    circular.push(circular)
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        initialData: circular,
      }),
    ).toThrow("definition.initialData[0] must not contain circular references")

    const sparse = Array<number>(1)
    expect(() =>
      createDeclarativeMachine({ ...definition, initialData: sparse }),
    ).toThrow("definition.initialData arrays must not contain holes")
  })

  test("reports invalid value types as type errors", () => {
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        initialData: { presses: Number.NaN },
      }),
    ).toThrow(TypeError)

    expect(() =>
      createDeclarativeMachine({
        ...definition,
        actions: "PressStart" as unknown as string[],
      }),
    ).toThrow(TypeError)

    expect(() =>
      createDeclarativeMachine(definition, {
        guards: { enabled: true as unknown as () => boolean },
      }),
    ).toThrow(TypeError)
  })

  test("rejects malformed or duplicate declared names", () => {
    expect(() =>
      createDeclarativeMachine({ ...definition, actions: ["PressStart", ""] }),
    ).toThrow("actions[1] must be a non-empty string")
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        actions: ["PressStart", "PressStart"],
      }),
    ).toThrow("actions[1] duplicates 'PressStart'")
  })

  test("rejects invalid machine metadata and initial state", () => {
    expect(() =>
      createDeclarativeMachine({ ...definition, version: -1 }),
    ).toThrow("version must be a non-negative safe integer")
    expect(() =>
      createDeclarativeMachine({ ...definition, initialState: "missing" }),
    ).toThrow("initialState references unknown state 'missing'")
  })

  test("validates transition handlers and output references", () => {
    const transitionDefinition = (transition: {
      guard?: string
      update?: string
      emit?: string
      emitPayload?: number
    }) => ({
      ...definition,
      states: {
        ...definition.states,
        idle: { on: { PressStart: transition } },
      },
    })

    expect(() =>
      createDeclarativeMachine(transitionDefinition({ guard: "" })),
    ).toThrow("states.idle.on.PressStart.guard must be a non-empty string")
    expect(() =>
      createDeclarativeMachine(transitionDefinition({ update: "missing" })),
    ).toThrow(
      "states.idle.on.PressStart.update references unknown update 'missing'",
    )
    expect(() =>
      createDeclarativeMachine(transitionDefinition({ emit: "missing" })),
    ).toThrow(
      "states.idle.on.PressStart.emit references unknown output 'missing'",
    )
    expect(() =>
      createDeclarativeMachine(transitionDefinition({ emitPayload: 1 })),
    ).toThrow("states.idle.on.PressStart.emitPayload requires an emit output")
  })

  test("updates the current state and runs multiple returned effects", async () => {
    const seen: string[] = []
    const machine = createDeclarativeMachine(
      {
        ...definition,
        states: {
          ...definition.states,
          idle: {
            ...definition.states.idle,
            on: {
              PressStart: {
                effects: [{ name: "track" }],
                update: "increment",
              },
            },
          },
        },
      },
      {
        effects: {
          track: () => [
            effect("first", undefined, () => seen.push("first")),
            effect("second", undefined, () => seen.push("second")),
          ],
        },
        updates: { increment: () => ({ presses: 1 }) },
      },
    )
    const runtime = createRuntime(machine, machine.initialState)

    await runtime.run(action("PressStart")())

    expect(runtime.currentState()).toMatchObject({
      data: { presses: 1 },
      name: "idle",
    })
    expect(seen).toEqual(["first", "second"])
  })

  test("round-trips as JSON without JavaScript functions in the definition", () => {
    expect(JSON.parse(JSON.stringify(definition))).toEqual(definition)
  })
})
