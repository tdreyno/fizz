import type { Action } from "../action.js"
import { action } from "../action.js"
import { createMachine } from "../createMachine.js"
import { createDeclarativeMachine } from "../declarativeMachine.js"
import { effect, output } from "../effect.js"
import { describeMachine } from "../machineContract.js"
import { createRuntime } from "../runtime.js"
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
  })

  test("rejects definition values that are not JSON serializable", () => {
    expect(() =>
      createDeclarativeMachine({
        ...definition,
        initialData: { presses: Number.NaN },
      }),
    ).toThrow("definition.initialData.presses must contain only JSON values")
  })

  test("round-trips as JSON without JavaScript functions in the definition", () => {
    expect(JSON.parse(JSON.stringify(definition))).toEqual(definition)
  })
})
