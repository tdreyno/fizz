import { jest } from "@jest/globals"
import { z } from "zod"

import { action, enter, inputChanged } from "../action.js"
import { createMachine } from "../createMachine.js"
import { state as fluentState } from "../fluent.js"
import { defineInput } from "../inputs.js"
import { route } from "../routing.js"
import { createRuntime } from "../runtime.js"
import { selectWhen } from "../selectors.js"
import { state } from "../state.js"

const open = defineInput("open", false)
const count = defineInput("count", 1)
const items = defineInput<readonly string[]>("items", ["default"])
const toggle = action("Toggle")
const increment = action("Increment")
const Ready = state<ReturnType<typeof toggle> | ReturnType<typeof increment>>(
  {
    Toggle: (_, __, { getInput, requestInputChange }) =>
      requestInputChange(open, !getInput(open)),
    Increment: (_, __, { getInput, requestInputChange }) =>
      requestInputChange(count, getInput(count) + 1),
  },
  { name: "Ready" },
)
const machine = createMachine({
  actions: { increment, toggle },
  inputs: [open, count, items],
  selectors: {
    enabled: selectWhen(Ready, (_, __, context) => context.getInput(open)),
  },
  states: { Ready },
})

describe("machine inputs", () => {
  test("requests controlled changes without changing their effective values", async () => {
    const runtime = createRuntime(machine, Ready(), {
      inputs: { open: false, count: 0, items: [] },
    })
    const openChanged = jest.fn<(value: boolean) => void>()
    const countChanged = jest.fn<(value: number) => void>()
    runtime.onInputChange(open, openChanged)
    runtime.onInputChange(count, countChanged)
    await runtime.run(enter())
    await runtime.run(toggle())
    await runtime.run(increment())
    expect(openChanged).toHaveBeenCalledWith(true)
    expect(countChanged).toHaveBeenCalledWith(1)
    expect(runtime.context.getInput(open)).toBe(false)
    expect(runtime.context.getInput(count)).toBe(0)
    expect(runtime.context.getInput(items)).toEqual([])
  })

  test("uncontrolled requests update inputs and partial external updates preserve other values", async () => {
    const runtime = createRuntime(machine, Ready(), { inputs: { count: 0 } })
    const checkTypes = () => {
      // @ts-expect-error Input tokens retain their value types.
      runtime.setInput(count, "invalid")
    }
    void checkTypes
    const changed = jest.fn<(value: boolean) => void>()
    runtime.onInputChange(open, changed)
    await runtime.run(toggle())
    expect(changed).toHaveBeenCalledWith(true)
    expect(runtime.context.getInput(open)).toBe(true)
    runtime.setInput(count, 4)
    expect(runtime.context.getInput(open)).toBe(true)
    expect(runtime.context.getInput(count)).toBe(4)
  })

  test("input updates re-evaluate selectors without dispatching an action", () => {
    const runtime = createRuntime(machine, Ready())
    const listener = jest.fn()
    runtime.subscribeSelector(machine.selectors.enabled, listener)
    const guard = jest.fn((context: typeof runtime.context) =>
      context.getInput(open),
    )
    const guardListener = jest.fn()
    const unsubscribeGuard = runtime.subscribeGuard(guard, guardListener)
    runtime.setInputs({ open: true })
    expect(listener).toHaveBeenCalledWith(true, false)
    expect(guard).toHaveBeenCalledTimes(2)
    expect(guardListener).toHaveBeenCalledWith(true, false)
    expect(runtime.lastAction()).toBeUndefined()
    runtime.setInputs({ count: 0 })
    expect(guard).toHaveBeenCalledTimes(3)
    expect(guardListener).toHaveBeenCalledTimes(1)
    unsubscribeGuard()
    runtime.setInputs({ open: false })
    expect(guard).toHaveBeenCalledTimes(3)
  })

  test("route guards read the latest inputs when an action is dispatched", async () => {
    const go = action("Go")
    const Done = state({}, { name: "Done" })
    const Waiting = state<ReturnType<typeof go>>(
      {
        Go: route().when(
          (_, __, utils) => utils?.getInput(open) === true,
          Done,
        ),
      },
      { name: "Waiting" },
    )
    const guarded = createMachine({
      actions: { go },
      inputs: [open],
      states: { Done, Waiting },
    })
    const runtime = createRuntime(guarded, Waiting())
    await runtime.run(go())
    expect(runtime.currentState().name).toBe("Waiting")
    runtime.setInputs({ open: true })
    await runtime.run(go())
    expect(runtime.currentState().name).toBe("Done")
  })

  test("fluent guards read current inputs when an action is dispatched", async () => {
    const change = action("Change")
    const Active = fluentState<{ count: number }>("Active")
      .on(change, (data, _, { update }) => update({ count: data.count + 1 }))
      .when((_, utils) => utils.getInput(open))
    const runtime = createRuntime(
      createMachine({
        inputs: [open],
        actions: { change },
        states: { Active },
      }),
      Active({ count: 0 }),
    )
    await runtime.run(change())
    expect(runtime.currentState().data).toEqual({ count: 0 })
    runtime.setInputs({ open: true })
    await runtime.run(change())
    expect(runtime.currentState().data).toEqual({ count: 1 })
  })

  test("releasing external control restores the last uncontrolled value", async () => {
    const runtime = createRuntime(machine, Ready())
    await runtime.run(toggle())
    runtime.replaceInputs({ open: false })
    await runtime.run(toggle())
    expect(runtime.context.getInput(open)).toBe(false)
    runtime.replaceInputs({})
    expect(runtime.context.getInput(open)).toBe(true)
  })

  test("validates the complete effective input against contract metadata", () => {
    const checked = createMachine({
      contract: {
        input: z.object({ open: z.boolean(), count: z.number().min(0) }),
      },
      inputs: [open, count],
      states: { Ready },
    })
    const runtime = createRuntime(checked, Ready(), {
      contractViolation: "error",
    })
    expect(() => runtime.setInputs({ count: -1 })).toThrow(/input/)
    expect(runtime.context.getInput(count)).toBe(1)
    runtime.setInputs({ count: 0 })
    expect(() => runtime.requestInputChange(count, -1)).toThrow(/input/)
    expect(runtime.context.getInput(count)).toBe(0)
  })

  test("does not validate metadata for machines without declared inputs", () => {
    const metadataOnly = createMachine({
      contract: { input: z.object({ required: z.string() }) },
      states: { Ready },
    })
    expect(() =>
      createRuntime(metadataOnly, Ready(), { contractViolation: "error" }),
    ).not.toThrow()
  })

  test("recognizes an explicitly supplied undefined as controlled", async () => {
    const value = defineInput<string | undefined>("value", "default")
    const change = action("Change")
    const Active = state<ReturnType<typeof change>>(
      {
        Change: (_, __, { requestInputChange }) =>
          requestInputChange(value, "next"),
      },
      { name: "Active" },
    )
    const runtime = createRuntime(
      createMachine({
        inputs: [value],
        actions: { change },
        states: { Active },
      }),
      Active(),
      { inputs: { value: undefined } },
    )
    const listener = jest.fn<(value: string | undefined) => void>()
    runtime.onInputChange(value, listener)
    await runtime.run(change())
    expect(listener).toHaveBeenCalledWith("next")
    expect(runtime.context.getInput(value)).toBeUndefined()
  })

  test("rejects unknown and duplicate declarations without changing inputs", () => {
    const runtime = createRuntime(machine, Ready())
    expect(() => runtime.setInputs({ typo: true })).toThrow(/not declared/)
    const wrongToken = defineInput("open", "not a boolean")
    expect(() => runtime.context.getInput(wrongToken)).toThrow(/not declared/)
    expect(() => runtime.setInput(wrongToken, "invalid")).toThrow(
      /not declared/,
    )
    expect(() => runtime.requestInputChange(wrongToken, "invalid")).toThrow(
      /not declared/,
    )
    expect(() => runtime.onInputChange(wrongToken, jest.fn())).toThrow(
      /not declared/,
    )
    expect(runtime.context.getInput(open)).toBe(false)
    const duplicate = createMachine({ inputs: [open, open], states: { Ready } })
    expect(() => createRuntime(duplicate, Ready())).toThrow(/Duplicate input/)
  })

  test("announces effective input changes and preserves previous values", async () => {
    const changed = jest.fn()
    const Changing = state<ReturnType<typeof inputChanged>>(
      {
        InputChanged: (_, payload) => changed(payload),
      },
      { name: "Changing" },
    )
    const changingMachine = createMachine({
      actions: { inputChanged },
      inputs: [open],
      states: { Changing },
    })
    const runtime = createRuntime(changingMachine, Changing(), {
      inputs: { open: false },
    })
    await runtime.run(enter())
    runtime.setInputs({ open: true })
    await runtime.run(enter())
    expect(changed).toHaveBeenCalledWith({
      name: "open",
      previous: false,
      value: true,
    })

    runtime.setInputs({ open: true })
    await runtime.run(enter())
    expect(changed).toHaveBeenCalledTimes(1)
  })
})
