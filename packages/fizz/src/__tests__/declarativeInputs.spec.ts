import { Ajv2020 } from "ajv/dist/2020.js"

import definitionSchema from "../../schemas/declarative-machine-v1.schema.json" with { type: "json" }
import { action } from "../action.js"
import type { DeclarativeMachineDefinition } from "../declarativeMachine.js"
import { createDeclarativeMachine } from "../declarativeMachine.js"
import { describeMachine } from "../machineContract.js"
import { createRuntime } from "../runtime.js"

const clickable = {
  formatVersion: 1,
  id: "clickable",
  initialState: "ready",
  initialData: null,
  inputs: {
    disabled: { schema: { type: "boolean" }, default: false },
  },
  actions: {
    Activate: { payloadSchema: { enum: ["pointer", "keyboard"] } },
  },
  outputs: {
    Activated: { payloadSchema: { enum: ["pointer", "keyboard"] } },
  },
  states: {
    ready: {
      on: {
        Activate: {
          when: {
            read: { from: "input", path: "/disabled" },
            equals: false,
          },
          emit: "Activated",
          emitPayloadFrom: { from: "payload", path: "" },
        },
      },
    },
  },
} as const satisfies DeclarativeMachineDefinition

describe("declarative inputs and payloads", () => {
  test("reads current input and forwards the action payload", async () => {
    const machine = createDeclarativeMachine(clickable)
    const runtime = createRuntime(machine, machine.initialState, {
      contractViolation: "error",
    })
    const received: unknown[] = []
    runtime.onOutput(output => received.push(output.payload))

    await runtime.run(action("Activate", "keyboard"))
    runtime.setInputs({ disabled: true })
    await runtime.run(action("Activate", "pointer"))
    runtime.setInputs({ disabled: false })
    await runtime.run(action("Activate", "pointer"))

    expect(received).toEqual(["keyboard", "pointer"])
    expect(describeMachine(machine).actions.Activate).toEqual(
      clickable.actions.Activate.payloadSchema,
    )
    expect(describeMachine(machine).outputs.Activated).toEqual(
      clickable.outputs.Activated.payloadSchema,
    )
  })

  test("rejects invalid defaults and initial data at machine creation", () => {
    expect(() =>
      createDeclarativeMachine({
        ...clickable,
        inputs: { disabled: { schema: { type: "boolean" }, default: 1 } },
      }),
    ).toThrow(/inputs.disabled.default/)
    expect(() =>
      createDeclarativeMachine({
        ...clickable,
        states: {
          ready: { ...clickable.states.ready, dataSchema: { type: "string" } },
        },
      }),
    ).toThrow(/initialData/)
  })

  test("rejects asynchronous JSON Schemas at machine creation", () => {
    expect(() =>
      createDeclarativeMachine({
        ...clickable,
        actions: {
          Activate: { payloadSchema: { $async: true, type: "string" } },
        },
      }),
    ).toThrow(/must validate synchronously/)
  })

  test("enforces input bindings and validates action payloads", async () => {
    const machine = createDeclarativeMachine({
      ...clickable,
      inputs: { disabled: { schema: { type: "boolean" }, required: true } },
    })
    expect(() => createRuntime(machine, machine.initialState)).toThrow(
      /disabled/,
    )
    const runtime = createRuntime(machine, machine.initialState, {
      inputs: { disabled: false },
      contractViolation: "error",
    })
    await expect(runtime.run(action("Activate", "touch"))).rejects.toThrow(
      /Activate/,
    )
  })

  test("reports a missing value reference instead of treating it as false", async () => {
    const machine = createDeclarativeMachine({
      ...clickable,
      states: {
        ready: {
          on: {
            Activate: {
              when: {
                read: { from: "payload", path: "/missing" },
                equals: false,
              },
            },
          },
        },
      },
    })
    const runtime = createRuntime(machine, machine.initialState)
    await expect(runtime.run(action("Activate", "pointer"))).rejects.toThrow(
      /missing/,
    )
  })

  test("reads escaped JSON pointers from data before the update", async () => {
    const machine = createDeclarativeMachine(
      {
        ...clickable,
        initialData: { "a/b": { "~value": "before" } },
        states: {
          ready: {
            on: {
              Activate: {
                update: "replace",
                emit: "Activated",
                emitPayloadFrom: { from: "data", path: "/a~1b/~0value" },
              },
            },
          },
        },
        outputs: { Activated: {} },
      },
      { updates: { replace: () => ({ "a/b": { "~value": "after" } }) } },
    )
    const runtime = createRuntime(machine, machine.initialState)
    const received: unknown[] = []
    runtime.onOutput(output => received.push(output.payload))

    await runtime.run(action("Activate", "keyboard"))
    expect(received).toEqual(["before"])
    expect(runtime.currentState().data).toMatchObject({
      "a/b": { "~value": "after" },
    })
  })

  test("validates updated state and output before committing or delivery", async () => {
    const machine = createDeclarativeMachine(
      {
        ...clickable,
        initialData: { count: 0 },
        states: {
          ready: {
            dataSchema: {
              type: "object",
              properties: { count: { type: "number", minimum: 0 } },
            },
            on: {
              Activate: {
                update: "invalid",
                emit: "Activated",
                emitPayload: "invalid",
              },
            },
          },
        },
      },
      { updates: { invalid: () => ({ count: -1 }) } },
    )
    const runtime = createRuntime(machine, machine.initialState, {
      contractViolation: "error",
    })
    const received: unknown[] = []
    runtime.onOutput(output => received.push(output.payload))

    await expect(runtime.run(action("Activate", "keyboard"))).rejects.toThrow(
      /state ready/,
    )
    expect(runtime.currentState().data).toMatchObject({ count: 0 })
    expect(received).toEqual([])

    const outputMachine = createDeclarativeMachine({
      ...clickable,
      states: {
        ready: {
          on: { Activate: { emit: "Activated", emitPayload: "invalid" } },
        },
      },
    })
    const outputRuntime = createRuntime(
      outputMachine,
      outputMachine.initialState,
      {
        contractViolation: "error",
      },
    )
    outputRuntime.onOutput(output => received.push(output.payload))
    await expect(
      outputRuntime.run(action("Activate", "keyboard")),
    ).rejects.toThrow(/output Activated/)
    expect(received).toEqual([])
  })

  test("rejects unknown fields and invalid transition combinations", () => {
    const schema = new Ajv2020({ strict: false }).compile(definitionSchema)
    const transitionDefinition = (transition: object) => ({
      ...clickable,
      states: { ready: { on: { Activate: transition } } },
    })
    for (const transition of [
      { guardArgs: 1 },
      { updateArgs: 1 },
      { emitPayloadFrom: { from: "payload", path: "" } },
      {
        emit: "Activated",
        emitPayload: 1,
        emitPayloadFrom: { from: "payload", path: "" },
      },
      { when: { read: { from: "payload", path: "/~2" }, equals: false } },
      { unknown: true },
    ]) {
      const invalid = transitionDefinition(transition)
      expect(schema(invalid)).toBe(false)
      expect(() => createDeclarativeMachine(invalid)).toThrow()
    }
    expect(schema(clickable)).toBe(true)
  })

  test("honors the runtime validation policy for inputs and state updates", async () => {
    const machine = createDeclarativeMachine(
      {
        ...clickable,
        initialData: 0,
        states: {
          ready: {
            dataSchema: { type: "number", minimum: 0 },
            on: { Activate: { update: "invalid" } },
          },
        },
      },
      { updates: { invalid: () => -1 } },
    )
    const runtime = createRuntime(machine, machine.initialState, {
      contractViolation: "ignore",
    })
    runtime.setInputs({ disabled: "not a boolean" })
    await runtime.run(action("Activate", "keyboard"))
    expect(runtime.currentState().data).toBe(-1)
  })

  test("allows required bindings to be updated but not released", () => {
    const machine = createDeclarativeMachine({
      ...clickable,
      inputs: { disabled: { schema: { type: "boolean" }, required: true } },
    })
    const runtime = createRuntime(machine, machine.initialState, {
      inputs: { disabled: false },
      contractViolation: "error",
    })
    runtime.setInputs({ disabled: true })
    expect(() => runtime.replaceInputs({})).toThrow(/requires a host binding/)
    expect(runtime.context.inputs.disabled).toBe(true)
  })
})
