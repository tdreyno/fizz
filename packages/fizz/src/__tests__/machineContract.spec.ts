import { jest } from "@jest/globals"
import { z } from "zod"

import type { Action } from "../action.js"
import { action } from "../action.js"
import { createMachine } from "../createMachine.js"
import { output } from "../effect.js"
import { describeMachine } from "../machineContract.js"
import { createRuntime } from "../runtime.js"
import { state } from "../state.js"

const submit = action("Submit").withPayload<{ value: string }>()
const saved = action("Saved").withPayload<{ value: string }>()
const Editing = state<Action<string, unknown>, { value: string }>(
  {
    Submit: (_, payload) => output(saved(payload as { value: string })),
  },
  { name: "Editing" },
)
const Complete = state({}, { name: "Complete" })
const payloadSchema = z.object({ value: z.string() })
const machine = createMachine({
  actions: { submit },
  contract: {
    actions: { Submit: payloadSchema },
    outputs: { Saved: payloadSchema },
    states: { Editing: payloadSchema },
    transitions: [{ action: "Submit", from: "Editing", to: "Complete" }],
  },
  initialState: Editing({ value: "" }),
  name: "Example",
  outputs: { saved },
  states: { Editing, Complete },
})

describe("machine contracts", () => {
  test("describes declared contracts and transition graph without running handlers", () => {
    const description = describeMachine(machine)

    expect(description.name).toBe("Example")
    expect(description.actions).toEqual({ Submit: payloadSchema })
    expect(description.outputs).toEqual({ Saved: payloadSchema })
    expect(description.states.Editing).toBe(payloadSchema)
    expect(description.transitions).toEqual([
      { action: "Submit", from: "Editing", to: "Complete" },
    ])
  })

  test("rejects invalid action payloads when the contract policy is error", async () => {
    const runtime = createRuntime(machine, Editing({ value: "" }), {
      contractViolation: "error",
    })

    await expect(runtime.run(action("Submit", { value: 42 }))).rejects.toThrow(
      /Submit/,
    )
  })

  test("rejects invalid output payloads before notifying subscribers", async () => {
    const invalid = state<Action<string, unknown>>(
      { Submit: () => output(action("Saved", { value: 42 })) },
      { name: "Invalid" },
    )
    const invalidMachine = createMachine({
      actions: { submit },
      contract: { outputs: { Saved: payloadSchema } },
      states: { invalid },
    })
    const runtime = createRuntime(invalidMachine, invalid(), {
      contractViolation: "error",
    })
    const listener = jest.fn<() => void>()
    runtime.onOutput(listener)

    await expect(runtime.run(submit({ value: "ok" }))).rejects.toThrow(/Saved/)
    expect(listener).not.toHaveBeenCalled()
  })

  test("warns about invalid payloads without stopping the action", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined)
    try {
      const runtime = createRuntime(machine, Editing({ value: "" }), {
        contractViolation: "warn",
      })
      await runtime.run(action("Submit", { value: 42 }))
      expect(warn).toHaveBeenCalledTimes(2)
    } finally {
      warn.mockRestore()
    }
  })

  test("supports a pluggable JSON Schema validator and an ignore policy", async () => {
    const schema = { type: "string" }
    const otherMachine = createMachine({
      actions: { submit },
      contract: { actions: { Submit: schema } },
      states: { Editing },
    })
    const validator = jest.fn(() => [{ message: "expected a string" }])
    const runtime = createRuntime(otherMachine, Editing({ value: "" }), {
      contractSchemaValidator: validator,
      contractViolation: "error",
    })
    await expect(runtime.run(submit({ value: "bad" }))).rejects.toThrow(
      "expected a string",
    )
    expect(validator).toHaveBeenCalledWith(schema, { value: "bad" })

    const ignored = createRuntime(otherMachine, Editing({ value: "" }), {
      contractViolation: "ignore",
    })
    await expect(ignored.run(submit({ value: "ok" }))).resolves.toBeUndefined()
  })

  test("requires a validator for JSON Schema instead of silently accepting it", async () => {
    const otherMachine = createMachine({
      actions: { submit },
      contract: { actions: { Submit: { type: "string" } } },
      states: { Editing },
    })
    const runtime = createRuntime(otherMachine, Editing({ value: "" }), {
      contractViolation: "error",
    })
    await expect(runtime.run(submit({ value: "bad" }))).rejects.toThrow(
      /requires a contractSchemaValidator/,
    )
  })

  test("preserves the Standard Schema receiver when validating", async () => {
    const schema = {
      "~standard": {
        version: 1 as const,
        validate(this: { marker: string }, value: unknown) {
          return this.marker === "valid" && value === "valid"
            ? { value }
            : { issues: [{ message: "invalid" }] }
        },
        marker: "valid",
      },
    }
    const otherMachine = createMachine({
      actions: { submit },
      contract: { actions: { Submit: schema } },
      states: { Editing },
    })
    const runtime = createRuntime(otherMachine, Editing({ value: "" }), {
      contractViolation: "error",
    })
    await expect(
      runtime.run(action("Submit", "valid")),
    ).resolves.toBeUndefined()
  })
})
