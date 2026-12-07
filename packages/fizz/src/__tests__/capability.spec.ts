import { jest } from "@jest/globals"
import { z } from "zod"

import { action } from "../action.js"
import { defineCapability, focusRequest } from "../capability.js"
import { createMachine } from "../createMachine.js"
import { effect } from "../effect.js"
import { describeMachine } from "../machineContract.js"
import type { RuntimeDebugEvent } from "../runtime.js"
import { createRuntime } from "../runtime.js"
import { state } from "../state.js"

const focus = defineCapability<{ target: string }>(
  "focus.request",
  z.object({ target: z.string() }),
)
const request = action("Request").withPayload<{ target: string }>()
const Ready = state<ReturnType<typeof request>>(
  {
    Request: (_, payload) => focus.effect(payload),
  },
  { name: "Ready" },
)
const machine = createMachine({
  actions: { request },
  capabilities: [focus],
  states: { Ready },
})

describe("named host capabilities", () => {
  test("reports missing requirements before running any machine work", () => {
    expect(() => createRuntime(machine, Ready())).toThrow(
      'Missing host capability "focus.request"',
    )
    expect(describeMachine(machine).capabilities).toEqual({
      "focus.request": focus.schema,
    })
  })

  test("delivers a typed payload to a native host and queues returned effects", async () => {
    const seen: string[] = []
    const runtime = createRuntime(machine, Ready(), {
      capabilities: [
        focus.implement(payload =>
          effect("native-focus", undefined, () => {
            seen.push(payload.target)
          }),
        ),
      ],
    })

    await runtime.run(request({ target: "editor" }))
    expect(seen).toEqual(["editor"])
    runtime.disconnect()
  })

  test("rejects duplicate registrations and undeclared usage rather than silently dropping effects", async () => {
    const registration = focus.implement(() => undefined)
    expect(() =>
      createRuntime(machine, Ready(), {
        capabilities: [registration, registration],
      }),
    ).toThrow('Duplicate host capability "focus.request"')
    const runtime = createRuntime(
      createMachine({ actions: { request }, states: { Ready } }),
      Ready(),
      { capabilities: [registration] },
    )
    await expect(runtime.run(request({ target: "editor" }))).rejects.toThrow(
      'Undeclared host capability "focus.request"',
    )
    runtime.disconnect()
  })

  test("validates JSON payload schemas using the injected contract validator", async () => {
    const schema = { type: "object" }
    const requirement = defineCapability<{ target: string }>(
      "focus.request",
      schema,
    )
    const validate = jest.fn(() => [{ message: "invalid host payload" }])
    const runtime = createRuntime(
      { ...machine, capabilities: [requirement] },
      Ready(),
      {
        capabilities: [requirement.implement(() => undefined)],
        contractSchemaValidator: validate,
        contractViolation: "error",
      },
    )
    await expect(runtime.run(request({ target: "editor" }))).rejects.toThrow(
      "invalid host payload",
    )
    expect(validate).toHaveBeenCalledWith(schema, { target: "editor" })
    runtime.disconnect()
  })

  test("validates standard host-neutral payloads without a schema dependency", async () => {
    const implementation = jest.fn(() => undefined)
    const runtime = createRuntime(
      { ...machine, capabilities: [focusRequest] },
      Ready(),
      {
        capabilities: [focusRequest.implement(implementation)],
        contractViolation: "error",
      },
    )
    await expect(runtime.run(request({ target: 42 as never }))).rejects.toThrow(
      "Expected target to be string",
    )
    expect(implementation).not.toHaveBeenCalled()
    runtime.disconnect()
  })

  test.each(["error", "warn", "ignore"] as const)(
    "uses the %s contract policy for declared payloads",
    async contractViolation => {
      const seen: unknown[] = []
      const warning = jest
        .spyOn(console, "warn")
        .mockImplementation(() => undefined)
      const runtime = createRuntime(machine, Ready(), {
        capabilities: [
          focus.implement(payload => {
            seen.push(payload)
          }),
        ],
        contractViolation,
      })
      const invalid = request({ target: 42 as never })
      if (contractViolation === "error") {
        await expect(runtime.run(invalid)).rejects.toThrow(
          "contract violation for capability focus.request",
        )
        expect(seen).toEqual([])
      } else {
        await runtime.run(invalid)
        expect(seen).toEqual([{ target: 42 }])
      }
      expect(warning).toHaveBeenCalledTimes(
        contractViolation === "warn" ? 1 : 0,
      )
      warning.mockRestore()
      runtime.disconnect()
    },
  )

  test.each([false, true])(
    "surfaces implementation failures through queue monitoring (async=%s)",
    async asynchronous => {
      const failure = new Error("host failed")
      const events: RuntimeDebugEvent[] = []
      const runtime = createRuntime(machine, Ready(), {
        capabilities: [
          focus.implement(() => {
            if (asynchronous) return Promise.reject(failure)
            throw failure
          }),
        ],
        monitor: event => events.push(event),
      })
      await expect(runtime.run(request({ target: "editor" }))).rejects.toBe(
        failure,
      )
      const event = events.find(event => event.type === "queue-failure")
      expect(event?.type).toBe("queue-failure")
      if (event?.type !== "queue-failure")
        throw new Error("Missing queue failure")
      expect(event.failure.cause).toBe(failure)
      runtime.disconnect()
    },
  )

  test("awaits asynchronous host work before completing the originating dispatch", async () => {
    const seen: string[] = []
    const runtime = createRuntime(machine, Ready(), {
      capabilities: [
        focus.implement(async payload => {
          await Promise.resolve()
          return effect("completed", undefined, () => {
            seen.push(payload.target)
          })
        }),
      ],
    })
    const pending = runtime.run(request({ target: "editor" }))
    expect(seen).toEqual([])
    await pending
    expect(seen).toEqual(["editor"])
    runtime.disconnect()
  })
})
