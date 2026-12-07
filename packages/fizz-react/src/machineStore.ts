import type {
  Action,
  InputValues,
  MachineDefinition,
  RuntimeBrowserDriver,
  StateSelector,
} from "@tdreyno/fizz"
import {
  Context,
  createRuntime,
  enter,
  runStateSelector,
  Runtime,
} from "@tdreyno/fizz"
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

export type AnyBoundState = {
  (...data: Array<any>): any
  name: string
}

export type ActionMap = {
  [key: string]: (...args: Array<any>) => Action<string, unknown>
}

export type SelectorMap<SM extends { [key: string]: AnyBoundState }> = Record<
  string,
  StateSelector<SM[keyof SM] | ReadonlyArray<SM[keyof SM]>, any>
>

type SelectorResult<S extends StateSelector<any, any>> =
  S extends StateSelector<any, infer Result> ? Result : never

export type BoundSelectors<Selectors extends SelectorMap<any>> = {
  [K in keyof Selectors]: SelectorResult<Selectors[K]>
}

type PromiseActions<AM extends ActionMap> = {
  [K in keyof AM]: (...args: Parameters<AM[K]>) => {
    asPromise: () => Promise<void>
  }
}

export interface ContextValue<
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
  PM = PromiseActions<AM>,
> {
  currentState: ReturnType<SM[keyof SM]>
  states: SM
  context: Context
  actions: PM
  selectors: BoundSelectors<SEL>
  runtime?: Runtime<AM, OAM>
}

export interface Options {
  clients?: Record<string, unknown>
  inputs?: InputValues
  driver?: RuntimeBrowserDriver
  maxHistory: number
  restartOnInitialStateChange?: boolean
  enableLogging?: boolean
  disableAutoSelectors?: boolean
}

type MachineStore<
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM>,
> = {
  getSnapshot: () => ContextValue<SM, AM, OAM, SEL>
  getHostSnapshot: () => ContextValue<SM, AM, OAM, SEL>
  getRenderSnapshot: (
    inputs: InputValues | undefined,
  ) => ContextValue<SM, AM, OAM, SEL>
  promoteRenderSnapshot: (
    snapshot: ContextValue<SM, AM, OAM, SEL>,
    version: ContextValue<SM, AM, OAM, SEL>,
  ) => void
  start: () => void
  stop: () => void
  syncInputs: (inputs: InputValues | undefined) => void
  subscribe: (listener: () => void) => () => void
  subscribeHost: (listener: () => void) => () => void
}

const noopSubscribe = () => () => undefined

export interface MachineHandle<
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
> {
  actions: PromiseActions<AM>
  context: ContextValue<SM, AM, OAM, SEL>["context"]
  currentState: ReturnType<SM[keyof SM]>
  getSnapshot: () => ContextValue<SM, AM, OAM, SEL>
  runtime: Runtime<AM, OAM>
  selectors: BoundSelectors<SEL>
  states: SM
  __store: MachineStore<SM, AM, OAM, SEL>
  __getRenderSnapshot: () => ContextValue<SM, AM, OAM, SEL>
  __commitRender: () => void
}

const createMachineRuntime = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, SEL>,
  initialState: ReturnType<SM[keyof SM]>,
  options: Partial<Options>,
) => {
  const {
    maxHistory = 5,
    enableLogging = false,
    driver,
    clients,
    inputs,
  } = options

  const runtime = createRuntime(
    machine as MachineDefinition<SM, AM, OAM>,
    initialState,
    {
      ...(driver === undefined ? {} : { browserDriver: driver }),
      ...(clients === undefined ? {} : { clients }),
      ...(inputs === undefined ? {} : { inputs }),
      enableLogging,
      maxHistory,
    },
  )

  return {
    defaultContext: runtime.context,
    runtime,
    boundActions: runtime.bindActions((machine.actions ?? {}) as AM),
  }
}

const bindSelectors = <
  SM extends { [key: string]: AnyBoundState },
  SEL extends SelectorMap<SM>,
>(
  selectors: SEL,
  context: Context,
  previous?: BoundSelectors<SEL>,
): BoundSelectors<SEL> => {
  const next = {} as BoundSelectors<SEL>

  for (const key of Object.keys(selectors) as Array<keyof SEL>) {
    const selector = selectors[key]

    if (!selector) {
      continue
    }

    const previousValue = previous?.[key] as SelectorResult<SEL[typeof key]>
    const nextValue = runStateSelector(
      selector,
      context.currentState as ReturnType<SM[keyof SM]>,
      context,
    ) as SelectorResult<SEL[typeof key]>

    if (
      previous !== undefined &&
      selector.equalityFn?.(previousValue, nextValue) === true
    ) {
      next[key] = previousValue as BoundSelectors<SEL>[typeof key]
      continue
    }

    next[key] = nextValue as BoundSelectors<SEL>[typeof key]
  }

  return next
}

const createMachineValue = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM>,
>(
  states: SM,
  context: Context,
  runtime: Runtime<AM, OAM>,
  actions: PromiseActions<AM>,
  selectors: BoundSelectors<SEL>,
): ContextValue<SM, AM, OAM, SEL> => ({
  states,
  context,
  currentState: context.currentState as ReturnType<SM[keyof SM]>,
  actions,
  selectors,
  runtime,
})

const createMachineStore = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, SEL>,
  initialState: ReturnType<SM[keyof SM]>,
  options: Partial<Options>,
): MachineStore<SM, AM, OAM, SEL> => {
  const { defaultContext, runtime, boundActions } = createMachineRuntime<
    SM,
    AM,
    OAM,
    SEL
  >(machine, initialState, options)

  const selectorDefinitions = (machine.selectors ?? {}) as SEL
  let currentSnapshot = createMachineValue<SM, AM, OAM, SEL>(
    machine.states,
    defaultContext,
    runtime,
    boundActions,
    bindSelectors<SM, SEL>(selectorDefinitions, defaultContext),
  )
  let hostSnapshot = currentSnapshot

  let unsubscribeRuntime: (() => void) | undefined
  let committedInputs = options.inputs
  let syncingInputs = false
  let inputNotificationPending = false
  const listeners = new Set<() => void>()
  const hostListeners = new Set<() => void>()

  const emit = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  const refresh = (context: Context) => {
    currentSnapshot = {
      ...currentSnapshot,
      context,
      currentState: context.currentState as ReturnType<SM[keyof SM]>,
      selectors: bindSelectors<SM, SEL>(
        selectorDefinitions,
        context,
        currentSnapshot.selectors,
      ),
    }
    if (syncingInputs) {
      if (!inputNotificationPending) {
        inputNotificationPending = true
        queueMicrotask(() => {
          inputNotificationPending = false
          emit()
        })
      }
    } else {
      emit()
      hostSnapshot = currentSnapshot
      hostListeners.forEach(listener => listener())
    }
  }

  return {
    getSnapshot: () => currentSnapshot,
    getHostSnapshot: () => hostSnapshot,
    getRenderSnapshot: inputs => {
      if (inputs === undefined && committedInputs === undefined)
        return currentSnapshot
      const preview = runtime.previewInputs(inputs ?? {})
      const currentInputs = runtime.context.inputs
      if (equalValues(preview, currentInputs)) return currentSnapshot
      const reconciled = Object.fromEntries(
        Object.entries(preview).map(([key, value]) => [
          key,
          Object.prototype.hasOwnProperty.call(currentInputs, key) &&
          equalValues(value, currentInputs[key])
            ? currentInputs[key]
            : value,
        ]),
      )
      const context = runtime.context.withInputs(reconciled)
      return createMachineValue(
        machine.states,
        context,
        runtime,
        boundActions,
        bindSelectors<SM, SEL>(
          selectorDefinitions,
          context,
          currentSnapshot.selectors,
        ),
      )
    },
    promoteRenderSnapshot: (snapshot, version) => {
      if (
        hostSnapshot === version &&
        snapshot.currentState === currentSnapshot.currentState &&
        snapshot.selectors !== currentSnapshot.selectors &&
        equalValues(snapshot.context.inputs, runtime.context.inputs)
      ) {
        currentSnapshot = { ...currentSnapshot, selectors: snapshot.selectors }
      }
    },
    start: () => {
      if (unsubscribeRuntime) {
        return
      }

      unsubscribeRuntime = runtime.onContextChange(refresh)

      void runtime.run(enter())
    },
    stop: () => {
      unsubscribeRuntime?.()
      unsubscribeRuntime = undefined
      runtime.disconnect()
    },
    syncInputs: inputs => {
      if (inputs === undefined && committedInputs === undefined) return
      if (
        equalValues(committedInputs, inputs) &&
        equalValues(runtime.controlledInputs, inputs ?? {})
      )
        return
      syncingInputs = true
      try {
        runtime.replaceInputs(inputs ?? {})
        if (!unsubscribeRuntime) refresh(runtime.context)
      } finally {
        syncingInputs = false
      }
      committedInputs = inputs
    },
    subscribe: listener => {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
    subscribeHost: listener => {
      hostListeners.add(listener)
      return () => hostListeners.delete(listener)
    },
  }
}

const equalValues = (
  left: unknown,
  right: unknown,
  seen = new WeakMap<object, object>(),
  ignoreOpaqueIdentity = false,
): boolean => {
  if (Object.is(left, right)) return true
  if (
    ignoreOpaqueIdentity &&
    typeof left === "function" &&
    typeof right === "function"
  )
    return true
  if (
    typeof left !== "object" ||
    left === null ||
    typeof right !== "object" ||
    right === null ||
    Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)
  )
    return false
  const prior = seen.get(left)
  if (prior !== undefined) return prior === right
  seen.set(left, right)
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime())
  }
  if (left instanceof Set && right instanceof Set) {
    return equalValues(
      Array.from(left),
      Array.from(right),
      seen,
      ignoreOpaqueIdentity,
    )
  }
  if (left instanceof Map && right instanceof Map) {
    return equalValues(
      Array.from(left),
      Array.from(right),
      seen,
      ignoreOpaqueIdentity,
    )
  }
  const prototype: unknown = Object.getPrototypeOf(left)
  if (
    prototype !== Object.prototype &&
    prototype !== null &&
    prototype !== Array.prototype
  ) {
    return ignoreOpaqueIdentity
  }
  if (
    Array.isArray(left) &&
    Array.isArray(right) &&
    left.length !== right.length
  ) {
    return false
  }
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  return leftKeys.every(
    key =>
      Object.prototype.hasOwnProperty.call(rightRecord, key) &&
      equalValues(
        leftRecord[key],
        rightRecord[key],
        seen,
        ignoreOpaqueIdentity,
      ),
  )
}

export const useMachineStore = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, SEL>,
  initialState: ReturnType<SM[keyof SM]>,
  options: Partial<Options> = {},
): MachineStore<SM, AM, OAM, SEL> => {
  const [store, setStore] = useState(() =>
    createMachineStore<SM, AM, OAM, SEL>(machine, initialState, options),
  )
  const committedInitial = useRef(initialState)

  useLayoutEffect(() => {
    const previous = committedInitial.current
    committedInitial.current = initialState
    if (
      options.restartOnInitialStateChange === true &&
      (previous.name !== initialState.name ||
        !equalValues(previous.data, initialState.data, new WeakMap(), true))
    ) {
      setStore(
        createMachineStore<SM, AM, OAM, SEL>(machine, initialState, options),
      )
      return
    }
    store.syncInputs(options.inputs)
  })

  useEffect(() => {
    store.start()

    return () => {
      store.stop()
    }
  }, [store])

  return store
}

export const createMachineHandleFromStore = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
>(
  store: MachineStore<SM, AM, OAM, SEL>,
  renderView?: ContextValue<SM, AM, OAM, SEL>,
  version?: ContextValue<SM, AM, OAM, SEL>,
): MachineHandle<SM, AM, OAM, SEL> => {
  const snapshot = store.getSnapshot()
  let committed = false

  return {
    actions: snapshot.actions,
    get context() {
      return store.getSnapshot().context
    },
    get currentState() {
      return store.getSnapshot().currentState
    },
    getSnapshot: store.getSnapshot,
    runtime: snapshot.runtime!,
    get selectors() {
      return store.getSnapshot().selectors
    },
    states: snapshot.states,
    __store: store,
    __getRenderSnapshot: () =>
      committed ? store.getSnapshot() : (renderView ?? store.getSnapshot()),
    __commitRender: () => {
      if (renderView !== undefined && version !== undefined) {
        store.promoteRenderSnapshot(renderView, version)
      }
      committed = true
    },
  }
}

export const useMachineValue = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, SEL>,
  initialState: ReturnType<SM[keyof SM]>,
  options: Partial<Options> = {},
): ContextValue<SM, AM, OAM, SEL> => {
  const store = useMachineStore<SM, AM, OAM, SEL>(
    machine,
    initialState,
    options,
  )

  const version = useSyncExternalStore(
    store.subscribeHost,
    store.getHostSnapshot,
    store.getHostSnapshot,
  )
  const renderSnapshot = store.getRenderSnapshot(options.inputs)
  useLayoutEffect(() => {
    store.promoteRenderSnapshot(renderSnapshot, version)
  })
  return renderSnapshot
}

export const useMachineHandle = <
  SM extends { [key: string]: AnyBoundState },
  AM extends ActionMap,
  OAM extends ActionMap,
  SEL extends SelectorMap<SM> = Record<string, never>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, SEL>,
  initialState: ReturnType<SM[keyof SM]>,
  options: Partial<Options> = {},
): MachineHandle<SM, AM, OAM, SEL> => {
  const store = useMachineStore<SM, AM, OAM, SEL>(machine, initialState, {
    ...options,
    disableAutoSelectors: true,
  })

  const version = store.getHostSnapshot()
  const renderSnapshot = store.getRenderSnapshot(options.inputs)
  const handle = useMemo(
    () => createMachineHandleFromStore(store, renderSnapshot, version),
    [store, renderSnapshot, version],
  )
  useLayoutEffect(() => handle.__commitRender(), [handle])
  return handle
}

export const subscribeIfEnabled = (
  enabled: boolean,
  subscribe: (listener: () => void) => () => void,
) => (enabled ? subscribe : noopSubscribe)
