/**
 * @jest-environment jsdom
 */

import { jest } from "@jest/globals"
import {
  action,
  createMachine,
  defineInput,
  effect,
  selectWhen,
  state,
} from "@tdreyno/fizz"
import { act, render, renderHook, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import {
  createElement,
  memo,
  startTransition,
  StrictMode,
  Suspense,
  useRef,
} from "react"

import { createMachineContext } from "../createMachineContext.js"
import { useMachine } from "../useMachine.js"
import { useSelector } from "../useMachineSubscription.js"

const open = defineInput("open", false)
const items = defineInput<readonly string[]>("items", [])
const selected = defineInput<ReadonlySet<string>>("selected", new Set())
const toggle = action("Toggle")
const Ready = state<ReturnType<typeof toggle>, { id: number }>(
  {
    Toggle: (_, __, { getInput, requestInputChange }) =>
      requestInputChange(open, !getInput(open)),
  },
  { name: "Ready" },
)
const machine = createMachine({
  actions: { toggle },
  inputs: [open, items, selected],
  selectors: {
    isOpen: selectWhen(Ready, (_, __, context) => context.getInput(open)),
    itemCount: selectWhen(
      Ready,
      (_, __, context) => context.getInput(items).length,
    ),
  },
  states: { Ready },
})

describe("React inputs", () => {
  test("syncs committed props without replacing the runtime or looping on equivalent values", async () => {
    let renders = 0
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(StrictMode, null, children)
    const { result, rerender } = renderHook(
      ({ value }: { value: boolean }) => {
        renders += 1
        return useMachine(machine, Ready({ id: 1 }), {
          inputs: { open: value, items: [], selected: new Set<string>() },
        })
      },
      { initialProps: { value: false }, wrapper },
    )
    const runtime = result.current.runtime!
    const requested = jest.fn<(value: boolean) => void>()
    runtime.onInputChange(open, requested)
    await act(async () => {
      await result.current.actions.toggle().asPromise()
    })
    expect(requested).toHaveBeenCalledWith(true)
    expect(result.current.selectors.isOpen).toBe(false)
    rerender({ value: true })
    expect(result.current.runtime).toBe(runtime)
    expect(result.current.selectors.isOpen).toBe(true)
    expect(result.current.selectors.itemCount).toBe(0)
    expect(renders).toBeLessThan(20)
  })

  test("updates optimized selectors after a prop change", async () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: boolean }) => {
        const handle = useMachine(machine, Ready({ id: 1 }), {
          disableAutoSelectors: true,
          inputs: { open: value },
        })
        return {
          handle,
          value: useSelector(handle, snapshot => snapshot.selectors.isOpen),
        }
      },
      { initialProps: { value: false } },
    )
    const runtime = result.current.handle.runtime
    await act(async () => {
      rerender({ value: true })
    })
    expect(result.current.handle.runtime).toBe(runtime)
    expect(result.current.value).toBe(true)
  })

  test("keeps supplied props authoritative after an imperative input update", async () => {
    const { result } = renderHook(() =>
      useMachine(machine, Ready({ id: 1 }), { inputs: { open: false } }),
    )
    await act(async () => {
      result.current.runtime!.setInputs({ open: true })
      await Promise.resolve()
    })
    expect(result.current.selectors.isOpen).toBe(false)
    expect(result.current.runtime!.context.getInput(open)).toBe(false)
  })

  test("releases a removed controlled prop to the last uncontrolled value", async () => {
    const { result, rerender } = renderHook(
      ({ controlled }: { controlled: boolean }) =>
        useMachine(machine, Ready({ id: 1 }), {
          inputs: controlled ? { open: false } : {},
        }),
      { initialProps: { controlled: false } },
    )
    await act(async () => {
      await result.current.actions.toggle().asPromise()
    })
    expect(result.current.selectors.isOpen).toBe(true)
    rerender({ controlled: true })
    expect(result.current.selectors.isOpen).toBe(false)
    rerender({ controlled: false })
    expect(result.current.selectors.isOpen).toBe(true)
  })

  test("synchronizes inputs through a shared provider", async () => {
    const { Provider, useMachineContext } = createMachineContext(machine)
    const Screen = ({ value }: { value: boolean }) =>
      createElement(
        Provider,
        {
          initialState: Ready({ id: 1 }),
          options: { inputs: { open: value } },
        },
        createElement(Label),
      )
    const Label = () =>
      createElement("span", null, String(useMachineContext().selectors.isOpen))
    const { rerender } = render(createElement(Screen, { value: false }))
    await act(async () => {
      rerender(createElement(Screen, { value: true }))
      await Promise.resolve()
    })
    expect(screen.getByText("true")).toBeTruthy()
  })

  test("exposes incoming values in the render that receives new props", async () => {
    const seen: boolean[] = []
    const { rerender } = renderHook(
      ({ value }: { value: boolean }) => {
        const current = useMachine(machine, Ready({ id: 1 }), {
          inputs: { open: value },
        })
        seen.push(current.context.getInput(open))
        return current
      },
      { initialProps: { value: false } },
    )
    await act(async () => {
      await Promise.resolve()
    })
    seen.length = 0
    rerender({ value: true })
    expect(seen).toEqual([true])
  })

  test("accepts fresh callback input values without a render loop", async () => {
    const callback = defineInput("callback", () => 0)
    const CallbackState = state({}, { name: "CallbackState" })
    const callbackMachine = createMachine({
      inputs: [callback],
      selectors: {
        callback: selectWhen(CallbackState, (_, __, context) =>
          context.getInput(callback),
        ),
      },
      states: { CallbackState },
    })
    const { result, rerender } = renderHook(
      ({ value }: { value: number }) =>
        useMachine(callbackMachine, CallbackState(), {
          inputs: { callback: () => value },
        }),
      { initialProps: { value: 1 } },
    )
    expect(result.current.selectors.callback!()).toBe(1)
    await act(async () => {
      rerender({ value: 2 })
    })
    expect(result.current.selectors.callback!()).toBe(2)
  })

  test("notifies an optimized subscriber retaining an earlier handle", async () => {
    const Child = memo(({ handle }: { handle: ReturnType<typeof usePanel> }) =>
      createElement(
        "span",
        null,
        String(useSelector(handle, snapshot => snapshot.selectors.isOpen)),
      ),
    )
    function usePanel(value: boolean) {
      return useMachine(machine, Ready({ id: 1 }), {
        disableAutoSelectors: true,
        inputs: { open: value },
      })
    }
    const Parent = ({ value }: { value: boolean }) => {
      const handle = usePanel(value)
      const firstHandle = useRef(handle)
      return createElement(Child, { handle: firstHandle.current })
    }
    const { rerender } = render(createElement(Parent, { value: false }))
    await act(async () => {
      rerender(createElement(Parent, { value: true }))
      await Promise.resolve()
    })
    expect(screen.getByText("true")).toBeTruthy()
  })

  test("accepts fresh callback inputs with optimized selectors", async () => {
    const callback = defineInput("callback", () => 0)
    const CallbackState = state({}, { name: "CallbackState" })
    const callbackMachine = createMachine({
      inputs: [callback],
      selectors: {
        callback: selectWhen(CallbackState, (_, __, context) =>
          context.getInput(callback),
        ),
      },
      states: { CallbackState },
    })
    const { result, rerender } = renderHook(
      ({ value }: { value: number }) => {
        const handle = useMachine(callbackMachine, CallbackState(), {
          disableAutoSelectors: true,
          inputs: { callback: () => value },
        })
        return useSelector(handle, snapshot => snapshot.selectors.callback)
      },
      { initialProps: { value: 1 } },
    )
    expect(result.current!()).toBe(1)
    await act(async () => {
      rerender({ value: 2 })
      await Promise.resolve()
    })
    expect(result.current!()).toBe(2)
  })

  test("does not loop when an optimized selector returns a fresh equivalent collection", async () => {
    const List = state({}, { name: "List" })
    const listMachine = createMachine({
      inputs: [items],
      selectors: {
        items: selectWhen(List, (_, __, context) => context.getInput(items)),
      },
      states: { List },
    })
    let renders = 0
    const { result, rerender } = renderHook(
      ({ value }: { value: number }) => {
        renders += 1
        const handle = useMachine(listMachine, List(), {
          disableAutoSelectors: true,
          inputs: { items: [] },
        })
        return {
          value,
          items: useSelector(handle, snapshot => snapshot.selectors.items),
        }
      },
      { initialProps: { value: 1 } },
    )
    await act(async () => {
      rerender({ value: 2 })
      await Promise.resolve()
    })
    expect(result.current.items).toEqual([])
    expect(renders).toBeLessThan(20)
  })

  test("does not loop when an optimized selector derives an object from a fresh callback", async () => {
    const callback = defineInput("callback", () => 0)
    const Active = state({}, { name: "Active" })
    const other = createMachine({
      inputs: [callback],
      selectors: {
        model: selectWhen(Active, (_, __, context) => ({
          callback: context.getInput(callback),
        })),
      },
      states: { Active },
    })
    const { result, rerender } = renderHook(
      ({ value }: { value: number }) => {
        const handle = useMachine(other, Active(), {
          disableAutoSelectors: true,
          inputs: { callback: () => value },
        })
        return useSelector(handle, snapshot => snapshot.selectors.model)
      },
      { initialProps: { value: 1 } },
    )
    await act(async () => {
      rerender({ value: 2 })
      await Promise.resolve()
    })
    expect(result.current!.callback()).toBe(2)
  })

  test("does not publish input values from an abandoned suspended render", async () => {
    const never = new Promise<void>(() => undefined)
    let readCommitted: (() => boolean) | undefined
    const Panel = ({
      value,
      suspend,
    }: {
      value: boolean
      suspend: boolean
    }) => {
      const current = useMachine(machine, Ready({ id: 1 }), {
        inputs: { open: value },
      })
      // Suspense expects a thrown promise.
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      if (suspend) throw never
      readCommitted = () => current.runtime!.context.getInput(open)
      return createElement("span", null, String(current.selectors.isOpen))
    }
    const show = (value: boolean, suspend: boolean) =>
      createElement(
        Suspense,
        { fallback: "loading" },
        createElement(Panel, { value, suspend }),
      )
    const { rerender } = render(show(false, false))
    const committed = readCommitted!
    await act(async () => {
      startTransition(() => rerender(show(true, true)))
    })
    expect(screen.getByText("false")).toBeTruthy()
    expect(committed()).toBe(false)
    rerender(show(false, false))
    expect(committed()).toBe(false)
  })

  test("does not publish an abandoned optimized selector view", async () => {
    const never = new Promise<void>(() => undefined)
    let readCommitted: (() => boolean) | undefined
    const Panel = ({
      value,
      suspend,
    }: {
      value: boolean
      suspend: boolean
    }) => {
      const handle = useMachine(machine, Ready({ id: 1 }), {
        disableAutoSelectors: true,
        inputs: { open: value },
      })
      const isOpen = useSelector(handle, snapshot => snapshot.selectors.isOpen)
      // eslint-disable-next-line @typescript-eslint/only-throw-error
      if (suspend) throw never
      readCommitted = () => handle.runtime.context.getInput(open)
      return createElement("span", null, String(isOpen))
    }
    const show = (value: boolean, suspend: boolean) =>
      createElement(
        Suspense,
        { fallback: "loading" },
        createElement(Panel, { value, suspend }),
      )
    const { rerender } = render(show(false, false))
    const committed = readCommitted!
    await act(async () => {
      startTransition(() => rerender(show(true, true)))
      await Promise.resolve()
    })
    expect(screen.getByText("false")).toBeTruthy()
    expect(committed()).toBe(false)
    rerender(show(false, false))
    expect(screen.getByText("false")).toBeTruthy()
    expect(committed()).toBe(false)
  })

  test("restarts only for a semantically changed initial state and disconnects the old runtime", async () => {
    const entered = jest.fn()
    const Initial = state<
      { type: "Enter"; payload: undefined },
      { id: number }
    >(
      { Enter: () => effect("entered", undefined, entered) },
      { name: "Initial" },
    )
    const restartable = createMachine({ states: { Initial } })
    const { result, rerender, unmount } = renderHook(
      ({ id }: { id: number }) =>
        useMachine(restartable, Initial({ id }), {
          restartOnInitialStateChange: true,
        }),
      { initialProps: { id: 1 } },
    )
    await act(async () => {
      await Promise.resolve()
    })
    const first = result.current.runtime!
    const disconnected = jest.fn()
    first.onDisconnect(disconnected)
    rerender({ id: 1 })
    expect(result.current.runtime).toBe(first)
    expect(disconnected).not.toHaveBeenCalled()
    await act(async () => {
      rerender({ id: 2 })
    })
    expect(result.current.runtime).not.toBe(first)
    expect(result.current.currentState.data.id).toBe(2)
    expect(disconnected).toHaveBeenCalledTimes(1)
    const secondDisconnected = jest.fn()
    result.current.runtime!.onDisconnect(secondDisconnected)
    unmount()
    expect(secondDisconnected).toHaveBeenCalledTimes(1)
    expect(entered).toHaveBeenCalledTimes(2)
  })

  test("does not restart on initial state changes by default", async () => {
    const { result, rerender } = renderHook(
      ({ id }: { id: number }) => useMachine(machine, Ready({ id })),
      { initialProps: { id: 1 } },
    )
    const first = result.current.runtime
    await act(async () => {
      rerender({ id: 2 })
      await Promise.resolve()
    })
    expect(result.current.runtime).toBe(first)
    expect(result.current.currentState.data.id).toBe(1)
  })

  test("does not restart indefinitely when initial data contains a fresh callback", async () => {
    const Initial = state<never, { id: number; callback: () => number }>(
      {},
      { name: "Initial" },
    )
    const restartable = createMachine({ states: { Initial } })
    let renders = 0
    const { result, rerender } = renderHook(
      ({ id }: { id: number }) => {
        renders += 1
        return useMachine(restartable, Initial({ id, callback: () => id }), {
          restartOnInitialStateChange: true,
        })
      },
      { initialProps: { id: 1 } },
    )
    await act(async () => {
      rerender({ id: 2 })
      await Promise.resolve()
    })
    expect(result.current.currentState.data.id).toBe(2)
    expect(renders).toBeLessThan(20)
  })
})
