import { jest } from "@jest/globals"

import type { Action, Enter } from "../action.js"
import { action } from "../action.js"
import { focusRequest } from "../capability.js"
import { createMachine } from "../createMachine.js"
import { output, subscription } from "../effect.js"
import { defineInput } from "../inputs.js"
import { stateWithNested } from "../nested.js"
import { createParallelMachine } from "../parallelMachine.js"
import { previewState } from "../previewState.js"
import { createRuntime, Runtime } from "../runtime.js"
import { selectWhen } from "../selectors.js"
import { restoreRuntime } from "../snapshot.js"
import { state } from "../state.js"

describe("inert state previews", () => {
  test("works with all runtime constructors and factories unavailable", async () => {
    const allocate = jest.fn(() => {
      throw new Error("Runtime allocation is forbidden")
    })
    jest.unstable_mockModule("../runtime.js", () => ({
      Runtime: allocate,
      createRuntime: allocate,
      createRuntimeFromHistory: allocate,
    }))
    try {
      await jest.isolateModulesAsync(async () => {
        const { previewState: isolatedPreview } =
          await import("../previewState.js")
        const Ready = state({}, { name: "Ready" })
        expect(
          isolatedPreview(
            createMachine({ capabilities: [focusRequest], states: { Ready } }),
            Ready,
          ).state.name,
        ).toBe("Ready")
      })
      expect(allocate).not.toHaveBeenCalled()
    } finally {
      jest.unstable_unmockModule("../runtime.js")
    }
  })

  test("skips entry work and runtime setup while normal restore still enters", async () => {
    const entered = jest.fn()
    const acquired = jest.fn(() => () => undefined)
    const notice = action("Notice")
    const Ready = state<Enter, { count: number }>(
      {
        Enter: (_, __, { startTimer }) => {
          entered()
          return [
            startTimer("tick", 100),
            output(notice()),
            subscription("listener", acquired),
          ]
        },
      },
      { name: "Ready" },
    )
    const machine = createMachine({
      capabilities: [focusRequest],
      outputs: { notice },
      selectors: { count: selectWhen(Ready, data => data.count) },
      states: { ready: Ready },
    })
    const timer = jest.spyOn(globalThis, "setTimeout")
    const run = jest.spyOn(Runtime.prototype, "run")
    try {
      const data = Object.freeze({ count: 7 })
      const preview = previewState(machine, Ready, data)
      expect(preview.state).toEqual({
        name: "Ready",
        data,
        schema: undefined,
      })
      expect(preview.selectors.count).toBe(7)
      expect(entered).not.toHaveBeenCalled()
      expect(acquired).not.toHaveBeenCalled()
      expect(timer).not.toHaveBeenCalled()
      expect(run).not.toHaveBeenCalled()
      expect(Object.getOwnPropertySymbols(data)).toEqual([])
      expect(() => createRuntime(machine, Ready(data))).toThrow(
        'Missing host capability "focus.request"',
      )

      const runtime = await restoreRuntime(
        { ...machine, capabilities: [] },
        { version: 1, history: [{ name: "Ready", data, mode: "append" }] },
      )
      try {
        expect(entered).toHaveBeenCalledTimes(1)
        expect(acquired).toHaveBeenCalledTimes(1)
        expect(timer).toHaveBeenCalled()
      } finally {
        runtime.disconnect()
      }
    } finally {
      timer.mockRestore()
      run.mockRestore()
    }
  })

  test("evaluates matching selectors, defaults, matchers and state metadata", () => {
    const Ready = state<Enter, { count: number }>(
      { Enter: () => undefined },
      { name: "Ready" },
    )
    const Idle = state({}, { name: "Idle" })
    const schema = { type: "object" }
    const machine = createMachine({
      contract: { states: { ready: schema } },
      selectors: {
        count: selectWhen(Ready, data => data.count),
        idle: selectWhen(Idle, () => "idle"),
        fallback: selectWhen(Idle, () => "idle", { defaultValue: "absent" }),
        matches: selectWhen(Ready, { count: 3 }),
        context: selectWhen(Ready, (_, current, context) => ({
          same: context.currentState === current && current.is(Ready),
          history: context.history.length,
        })),
      },
      states: { Idle, ready: Ready },
    })
    const preview = previewState(machine, Ready, { count: 3 })
    const count: number | undefined = preview.selectors.count
    const data: { count: number } = preview.state.data
    expect(count).toBe(3)
    expect(data).toEqual({ count: 3 })
    expect(preview.state.schema).toBe(schema)
    expect(preview.selectors).toMatchObject({
      idle: undefined,
      fallback: "absent",
      matches: true,
      context: { same: true, history: 1 },
    })
    expect(previewState(machine, Idle).state.data).toBeUndefined()
    expect(previewState(machine, Idle).selectors.matches).toBe(false)
    const checkTypes = () => {
      // @ts-expect-error Preview data must match the selected state.
      previewState(machine, Ready, { count: "invalid" })
      // @ts-expect-error Required state data cannot be omitted.
      previewState(machine, Ready)
      // @ts-expect-error Selector result types are preserved.
      const invalid: string = preview.selectors.count
      // @ts-expect-error Only declared selectors are returned.
      void preview.selectors.missing
      const empty = previewState(createMachine({ states: { Idle } }), Idle)
      // @ts-expect-error Machines without selectors return no selector keys.
      void empty.selectors.missing
      return invalid
    }
    void checkTypes
  })

  test("uses declared input defaults and explicit overrides, including undefined", () => {
    const count = defineInput("count", 2)
    const label = defineInput<string | undefined>("label", "default")
    const Ready = state<Enter, number>(
      { Enter: () => undefined },
      { name: "Ready" },
    )
    const machine = createMachine({
      inputs: [count, label],
      states: { Ready },
      selectors: {
        total: selectWhen(
          Ready,
          (data, _, context) => data + context.getInput(count),
        ),
        label: selectWhen(Ready, (_, __, context) => context.getInput(label)),
      },
    })
    expect(previewState(machine, Ready, 3).selectors).toEqual({
      total: 5,
      label: "default",
    })
    const inputs = Object.freeze({ count: 0, label: undefined })
    expect(previewState(machine, Ready, 3, { inputs }).selectors).toEqual({
      total: 3,
      label: undefined,
    })
    expect(() =>
      previewState(machine, Ready, 3, { inputs: { typo: true } }),
    ).toThrow(/not declared/)
    expect(() =>
      previewState({ ...machine, inputs: [count, count] }, Ready, 3),
    ).toThrow(/Duplicate input/)
  })

  test("does not initialize children or poison data used by later restore", async () => {
    const childEntered = jest.fn(() => undefined)
    const Child = state<Action<string, unknown>>(
      { Enter: childEntered },
      { name: "Child" },
    )
    const Nested = stateWithNested<
      Enter,
      Record<string, never>,
      { label: string }
    >(
      { Enter: () => undefined },
      Child(),
      {},
      { name: "Nested", states: { Child } },
    )
    const data = Object.freeze({ label: "preview" })
    const machine = createMachine({ states: { Nested } })
    expect(previewState(machine, Nested, data).state.data).toBe(data)
    const parallel = createParallelMachine({
      left: createMachine({ states: { Child } }).withInitialState(Child()),
    })
    const parallelData = Object.freeze({})
    previewState(parallel.machine, parallel.states.Running, parallelData)
    expect(childEntered).not.toHaveBeenCalled()
    expect(Object.getOwnPropertySymbols(data)).toEqual([])
    expect(Object.getOwnPropertySymbols(parallelData)).toEqual([])
    const restored = await restoreRuntime(machine, {
      version: 1,
      history: [{ name: "Nested", data, mode: "append" }],
    })
    try {
      expect(childEntered).toHaveBeenCalledTimes(1)
    } finally {
      restored.disconnect()
    }
  })

  test("rejects foreign states and surfaces selector errors", () => {
    const Ready = state({}, { name: "Ready" })
    const Foreign = state({}, { name: "Ready" })
    const machine = createMachine({ states: { Ready } })
    expect(() => previewState(machine, Foreign)).toThrow(/not declared/)
    const broken = createMachine({
      states: { Ready },
      selectors: {
        broken: selectWhen(Ready, () => {
          throw new Error("broken selector")
        }),
      },
    })
    expect(() => previewState(broken, Ready)).toThrow("broken selector")
  })
})
