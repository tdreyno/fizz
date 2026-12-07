import type {
  Action,
  ActionCreator,
  ActionCreatorType,
  ActionPayload,
  Enter,
  Exit,
  GetActionCreatorType,
  IntervalPayload,
  IntervalTriggered,
  TimerCompleted,
  TimerPayload,
} from "./action.js"
import {
  action as createAction,
  enter,
  exit,
  intervalTriggered,
  timerCompleted,
} from "./action.js"
import type { CreatedMachineDefinition } from "./createMachine.js"
import { createMachine } from "./createMachine.js"
import type { Effect, RetryPolicy } from "./effect.js"
import { retryAsync } from "./effect.js"
import type { Input, InputReader } from "./inputs.js"
import type { StateSelector } from "./selectors.js"
import type {
  BoundStateFn,
  GetStateData,
  HandlerReturn,
  StateTransition,
} from "./state.js"
import { debounce, state as createObjectState, throttle } from "./state.js"

type FluentConfigErrorCode =
  | "DUPLICATE_ACTION_HANDLER"
  | "DUPLICATE_TIMEOUT_HANDLER"
  | "DUPLICATE_INTERVAL_HANDLER"
  | "MISSING_PREVIOUS_HANDLER"
  | "UNSUPPORTED_GUARD_TARGET"
  | "CONFLICTING_SCHEDULED_ROUTING"

export type FluentActionCreator<
  T extends string = string,
  P = unknown,
> = ActionCreator<T, P> & GetActionCreatorType<T>

type AnyFluentActionCreator = ((...args: never[]) => Action<string, unknown>) &
  GetActionCreatorType<string>

let fluentActionCounter = 0

const createFluentActionType = (debugLabel?: string) => {
  const trimmedLabel = debugLabel?.trim()
  const normalizedLabel =
    trimmedLabel && trimmedLabel.length > 0 ? trimmedLabel : "action"

  fluentActionCounter += 1

  return `FluentAction:${normalizedLabel}:${fluentActionCounter}`
}

export const action = <P = undefined>(
  debugLabel?: string,
): FluentActionCreator<string, P> => {
  const type = createFluentActionType(debugLabel)

  return createAction(type).withPayload<P>() as FluentActionCreator<string, P>
}

type AnyHandler = (
  data: unknown,
  payload: unknown,
  utils: unknown,
) => HandlerReturn

type HandlerLike = AnyHandler | ReturnType<typeof debounce>

type FluentStateUtils<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
> = {
  getInput: <Value>(input: Input<Value>) => Value
  requestInputChange: <Value>(
    input: Input<Value>,
    value: NoInfer<Value>,
  ) => Effect
  update: (
    data: Data,
  ) => StateTransition<
    Name,
    Actions | TimerCompleted<TimeoutId> | IntervalTriggered<IntervalId>,
    Data
  >
  trigger: (
    action: Actions | TimerCompleted<TimeoutId> | IntervalTriggered<IntervalId>,
  ) => void
  cancelAsync: (asyncId: string) => unknown
  startAsync: (...args: unknown[]) => unknown
  startTimer: (timeoutId: TimeoutId, delay: number) => unknown
  cancelTimer: (timeoutId: TimeoutId) => unknown
  restartTimer: (timeoutId: TimeoutId, delay: number) => unknown
  startInterval: (intervalId: IntervalId, delay: number) => unknown
  cancelInterval: (intervalId: IntervalId) => unknown
  restartInterval: (intervalId: IntervalId, delay: number) => unknown
  startFrame: () => unknown
  cancelFrame: () => unknown
  clients: Clients
  parentRuntime?: unknown
  resources: Resources
}

type FluentHandler<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
  A extends Action<string, unknown> = Action<string, unknown>,
> = (
  data: Data,
  payload: ActionPayload<A>,
  utils: FluentStateUtils<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >,
) => HandlerReturn<Data>

export type FluentStateDescription = {
  name: string
  actionTypes: string[]
  timeoutIds: string[]
  intervalIds: string[]
}

type FluentStateBase<Name extends string, Data> = BoundStateFn<
  Name,
  Action<string, unknown>,
  Data
>

export interface FluentState<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string = string,
  IntervalId extends string = string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
> extends FluentStateBase<Name, Data> {
  withClients<C extends Record<string, unknown>>(): FluentState<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    C
  >

  withResources<R extends Record<string, unknown>>(): FluentState<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    R,
    Clients
  >

  on<C extends AnyFluentActionCreator>(
    actionCreator: C,
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      Resources,
      Clients,
      ActionCreatorType<C>
    >,
  ): FluentState<
    Name,
    Actions | ActionCreatorType<C>,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >

  onDebounce<C extends AnyFluentActionCreator>(
    actionCreator: C,
    options: Parameters<typeof debounce>[1],
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      Resources,
      Clients,
      ActionCreatorType<C>
    >,
  ): FluentState<
    Name,
    Actions | ActionCreatorType<C>,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >

  onThrottle<C extends AnyFluentActionCreator>(
    actionCreator: C,
    options: Parameters<typeof throttle>[1],
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      Resources,
      Clients,
      ActionCreatorType<C>
    >,
  ): FluentState<
    Name,
    Actions | ActionCreatorType<C>,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >

  onEnter(
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      Resources,
      Clients,
      Enter
    >,
  ): FluentState<
    Name,
    Actions | Enter,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >

  onExit(
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      Resources,
      Clients,
      Exit
    >,
  ): FluentState<
    Name,
    Actions | Exit,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >

  onTimeout<Id extends string>(
    timeoutId: Id,
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId | Id,
      IntervalId,
      Resources,
      Clients,
      TimerCompleted<Id>
    >,
  ): FluentState<
    Name,
    Actions,
    Data,
    TimeoutId | Id,
    IntervalId,
    Resources,
    Clients
  >

  onInterval<Id extends string>(
    intervalId: Id,
    handler: FluentHandler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId | Id,
      Resources,
      Clients,
      IntervalTriggered<Id>
    >,
  ): FluentState<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId | Id,
    Resources,
    Clients
  >

  when(
    predicate: (data: Data, utils: InputReader) => boolean,
  ): FluentState<Name, Actions, Data, TimeoutId, IntervalId, Resources, Clients>
  unless(
    predicate: (data: Data, utils: InputReader) => boolean,
  ): FluentState<Name, Actions, Data, TimeoutId, IntervalId, Resources, Clients>
  describe(): FluentStateDescription
}

type FluentConfigError = Error & {
  code: FluentConfigErrorCode
  stateName: string
  metadata?: Record<string, unknown>
}

const createFluentConfigError = (
  code: FluentConfigErrorCode,
  stateName: string,
  message: string,
  metadata?: Record<string, unknown>,
): FluentConfigError => {
  const error = new Error(`[${stateName}] ${message}`) as FluentConfigError

  error.name = "FluentStateDefinitionError"
  error.code = code
  error.stateName = stateName

  if (metadata !== undefined) {
    error.metadata = metadata
  }

  return error
}

const timeoutRoutingSymbol = Symbol("fluent timeout routing")
const intervalRoutingSymbol = Symbol("fluent interval routing")

const isPlainHandler = (
  handler: HandlerLike | undefined,
): handler is AnyHandler => typeof handler === "function"

export const state = <Data = undefined, Name extends string = string>(
  name: Name,
): FluentState<Name, never, Data> => {
  const handlers: Record<string, HandlerLike> = {}
  const timeoutHandlers = new Map<string, AnyHandler>()
  const intervalHandlers = new Map<string, AnyHandler>()
  const registrationCursor: { lastActionType: string | undefined } = {
    lastActionType: undefined,
  }

  const stateFn = createObjectState<Action<string, unknown>, Data>(
    handlers as never,
    { name },
  ) as unknown as FluentState<Name, never, Data>

  const registerHandler = (
    actionType: string,
    handler: HandlerLike,
    source: string,
  ) => {
    if (actionType in handlers) {
      throw createFluentConfigError(
        "DUPLICATE_ACTION_HANDLER",
        name,
        `Received duplicate handler registration for action "${actionType}" from ${source}.`,
        { actionType, source },
      )
    }

    handlers[actionType] = handler
    registrationCursor.lastActionType = actionType

    return stateFn
  }

  const applyGuard = (
    predicate: (data: Data, utils: InputReader) => boolean,
    invert: boolean,
  ) => {
    if (!registrationCursor.lastActionType) {
      throw createFluentConfigError(
        "MISSING_PREVIOUS_HANDLER",
        name,
        "Cannot apply when/unless without a previously registered action handler.",
      )
    }

    const previousActionType = registrationCursor.lastActionType
    const previousHandler = handlers[previousActionType]

    if (!isPlainHandler(previousHandler)) {
      throw createFluentConfigError(
        "UNSUPPORTED_GUARD_TARGET",
        name,
        `Cannot apply when/unless to non-function handler "${previousActionType}".`,
        { actionType: previousActionType },
      )
    }

    handlers[previousActionType] = ((data, payload, utils) => {
      const shouldRun = invert
        ? !predicate(data as Data, utils as InputReader)
        : predicate(data as Data, utils as InputReader)

      if (!shouldRun) {
        return
      }

      return previousHandler(data, payload, utils)
    }) as AnyHandler

    return stateFn
  }

  const ensureTimeoutRouting = () => {
    const currentTimerHandler = handlers[timerCompleted.type] as
      | (AnyHandler & { [timeoutRoutingSymbol]?: true })
      | undefined

    if (
      currentTimerHandler &&
      currentTimerHandler[timeoutRoutingSymbol] !== true
    ) {
      throw createFluentConfigError(
        "CONFLICTING_SCHEDULED_ROUTING",
        name,
        "Cannot combine on(timerCompleted, ...) with onTimeout(...). Use one timeout routing style per state.",
        { actionType: timerCompleted.type },
      )
    }

    const timeoutRoutingHandler = ((data, payload, utils) => {
      const typedPayload = payload as TimerPayload<string>
      const timeoutHandler = timeoutHandlers.get(typedPayload.timeoutId)

      if (!timeoutHandler) {
        return
      }

      return timeoutHandler(data, payload, utils)
    }) as AnyHandler & { [timeoutRoutingSymbol]?: true }

    timeoutRoutingHandler[timeoutRoutingSymbol] = true

    handlers[timerCompleted.type] = timeoutRoutingHandler
    registrationCursor.lastActionType = timerCompleted.type

    return stateFn
  }

  const ensureIntervalRouting = () => {
    const currentIntervalHandler = handlers[intervalTriggered.type] as
      | (AnyHandler & { [intervalRoutingSymbol]?: true })
      | undefined

    if (
      currentIntervalHandler &&
      currentIntervalHandler[intervalRoutingSymbol] !== true
    ) {
      throw createFluentConfigError(
        "CONFLICTING_SCHEDULED_ROUTING",
        name,
        "Cannot combine on(intervalTriggered, ...) with onInterval(...). Use one interval routing style per state.",
        { actionType: intervalTriggered.type },
      )
    }

    const intervalRoutingHandler = ((data, payload, utils) => {
      const typedPayload = payload as IntervalPayload<string>
      const intervalHandler = intervalHandlers.get(typedPayload.intervalId)

      if (!intervalHandler) {
        return
      }

      return intervalHandler(data, payload, utils)
    }) as AnyHandler & { [intervalRoutingSymbol]?: true }

    intervalRoutingHandler[intervalRoutingSymbol] = true

    handlers[intervalTriggered.type] = intervalRoutingHandler
    registrationCursor.lastActionType = intervalTriggered.type

    return stateFn
  }

  stateFn.on = (actionCreator, handler) =>
    registerHandler(actionCreator.type, handler as AnyHandler, "on") as never

  stateFn.withClients = () => stateFn as never

  stateFn.withResources = () => stateFn as never

  stateFn.onDebounce = (actionCreator, options, handler) =>
    registerHandler(
      actionCreator.type,
      debounce(handler as AnyHandler, options),
      "onDebounce",
    ) as never

  stateFn.onThrottle = (actionCreator, options, handler) =>
    registerHandler(
      actionCreator.type,
      throttle(handler as AnyHandler, options),
      "onThrottle",
    ) as never

  stateFn.onEnter = handler => stateFn.on(enter, handler as never) as never
  stateFn.onExit = handler => stateFn.on(exit, handler as never) as never

  stateFn.onTimeout = (timeoutId, handler) => {
    if (timeoutHandlers.has(timeoutId)) {
      throw createFluentConfigError(
        "DUPLICATE_TIMEOUT_HANDLER",
        name,
        `Received duplicate timeout handler for timeout id "${timeoutId}".`,
        { timeoutId },
      )
    }

    timeoutHandlers.set(timeoutId, handler as AnyHandler)

    return ensureTimeoutRouting() as never
  }

  stateFn.onInterval = (intervalId, handler) => {
    if (intervalHandlers.has(intervalId)) {
      throw createFluentConfigError(
        "DUPLICATE_INTERVAL_HANDLER",
        name,
        `Received duplicate interval handler for interval id "${intervalId}".`,
        { intervalId },
      )
    }

    intervalHandlers.set(intervalId, handler as AnyHandler)

    return ensureIntervalRouting() as never
  }

  stateFn.when = predicate => applyGuard(predicate, false) as never
  stateFn.unless = predicate => applyGuard(predicate, true) as never

  stateFn.describe = () => ({
    name,
    actionTypes: Object.keys(handlers).sort((a, b) => a.localeCompare(b)),
    timeoutIds: [...timeoutHandlers.keys()].sort((a, b) => a.localeCompare(b)),
    intervalIds: [...intervalHandlers.keys()].sort((a, b) =>
      a.localeCompare(b),
    ),
  })

  return stateFn
}

export const describeState = (stateValue: {
  describe?: () => FluentStateDescription
}): FluentStateDescription | undefined => stateValue.describe?.()

export type StateData<T extends BoundStateFn<any, any, any>> = GetStateData<T>

export type ActionFromCreator<C extends AnyFluentActionCreator> =
  ActionCreatorType<C>

export type PayloadFromCreator<C extends AnyFluentActionCreator> =
  ActionPayload<ActionCreatorType<C>>

export const withDebouncedAction = <
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  Resources extends Record<string, unknown>,
  Clients extends Record<string, unknown>,
  C extends AnyFluentActionCreator,
>(
  stateValue: FluentState<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients
  >,
  actionCreator: C,
  options: Parameters<typeof debounce>[1],
  handler: FluentHandler<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    Resources,
    Clients,
    ActionCreatorType<C>
  >,
) => stateValue.onDebounce(actionCreator, options, handler as never)

type RetryOptions = RetryPolicy

export const withRetry = <Args extends unknown[], Result>(
  run: (...args: Args) => Promise<Result>,
  options: RetryOptions = {},
) => {
  return (...args: Args): Promise<Result> =>
    retryAsync<Result>({
      retry: options,
      run: async () => run(...args),
    })
}

type OptimisticUpdateConfig<Data, Payload> = {
  apply: (data: Data, payload: Payload) => Data
  rollback: (data: Data, payload: Payload, error: unknown) => Data
}

export const withOptimisticUpdate = <Data, Payload>(
  config: OptimisticUpdateConfig<Data, Payload>,
) => config

type FluentMachineStates = Record<
  string,
  {
    (...data: Array<any>): any
    name: string
  }
>

type FluentMachineSelectors<States extends FluentMachineStates> = Record<
  string,
  StateSelector<
    States[keyof States] | ReadonlyArray<States[keyof States]>,
    unknown
  >
>

type FluentMachineConfig<
  States extends FluentMachineStates,
  Actions,
  OutputActions,
  Selectors extends FluentMachineSelectors<States>,
> = {
  actions?: Actions
  name?: string
  outputActions?: OutputActions
  outputs?: OutputActions
  selectors?: Selectors
  states: States
}

type FluentMachineDefinition<
  States extends FluentMachineStates,
  Actions,
  OutputActions,
  Selectors extends FluentMachineSelectors<States>,
  Clients extends Record<string, unknown>,
> = CreatedMachineDefinition<
  States,
  Actions,
  OutputActions,
  unknown,
  Selectors,
  Clients
> & {
  withActions: <NextActions>(
    actions: NextActions,
  ) => FluentMachineDefinition<
    States,
    NextActions,
    OutputActions,
    Selectors,
    Clients
  >
  withClients: <
    NextClients extends Record<string, unknown>,
  >() => FluentMachineDefinition<
    States,
    Actions,
    OutputActions,
    Selectors,
    NextClients
  >
  withOutputActions: <NextOutputActions>(
    outputActions: NextOutputActions,
  ) => FluentMachineDefinition<
    States,
    Actions,
    NextOutputActions,
    Selectors,
    Clients
  >
  withOutputs: <NextOutputActions>(
    outputs: NextOutputActions,
  ) => FluentMachineDefinition<
    States,
    Actions,
    NextOutputActions,
    Selectors,
    Clients
  >
  withSelectors: <NextSelectors extends FluentMachineSelectors<States>>(
    selectors: NextSelectors,
  ) => FluentMachineDefinition<
    States,
    Actions,
    OutputActions,
    NextSelectors,
    Clients
  >
  withStates: <NextStates extends FluentMachineStates>(
    states: NextStates,
  ) => FluentMachineDefinition<
    NextStates,
    Actions,
    OutputActions,
    Record<string, never>,
    Clients
  >
}

export type FluentMachineBuilder<
  Actions = Record<string, never>,
  OutputActions = Record<string, never>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
> = {
  withActions: <NextActions>(
    actions: NextActions,
  ) => FluentMachineBuilder<NextActions, OutputActions, Clients>
  withClients: <
    NextClients extends Record<string, unknown>,
  >() => FluentMachineBuilder<Actions, OutputActions, NextClients>
  withOutputActions: <NextOutputActions>(
    outputActions: NextOutputActions,
  ) => FluentMachineBuilder<Actions, NextOutputActions, Clients>
  withOutputs: <NextOutputActions>(
    outputs: NextOutputActions,
  ) => FluentMachineBuilder<Actions, NextOutputActions, Clients>
  withStates: <States extends FluentMachineStates>(
    states: States,
  ) => FluentMachineDefinition<
    States,
    Actions,
    OutputActions,
    Record<string, never>,
    Clients
  >
}

const createFluentMachine = <
  States extends FluentMachineStates,
  Actions,
  OutputActions,
  Selectors extends FluentMachineSelectors<States>,
  Clients extends Record<string, unknown>,
>(
  config: FluentMachineConfig<States, Actions, OutputActions, Selectors>,
): FluentMachineDefinition<
  States,
  Actions,
  OutputActions,
  Selectors,
  Clients
> => {
  const createdMachine = createMachine<
    States,
    Actions,
    OutputActions,
    unknown,
    Selectors,
    Clients
  >({
    ...(config.actions === undefined ? {} : { actions: config.actions }),
    ...(config.name === undefined ? {} : { name: config.name }),
    ...(config.outputActions === undefined
      ? {}
      : { outputActions: config.outputActions }),
    ...(config.outputs === undefined ? {} : { outputs: config.outputs }),
    ...(config.selectors === undefined ? {} : { selectors: config.selectors }),
    states: config.states,
  })

  const withStates = <NextStates extends FluentMachineStates>(
    states: NextStates,
  ) =>
    createFluentMachine<
      NextStates,
      Actions,
      OutputActions,
      Record<string, never>,
      Clients
    >({
      ...(config.actions === undefined ? {} : { actions: config.actions }),
      ...(config.name === undefined ? {} : { name: config.name }),
      ...(config.outputActions === undefined
        ? {}
        : { outputActions: config.outputActions }),
      ...(config.outputs === undefined ? {} : { outputs: config.outputs }),
      states,
    })

  const withActions = <NextActions>(actions: NextActions) =>
    createFluentMachine<States, NextActions, OutputActions, Selectors, Clients>(
      {
        ...config,
        actions,
      },
    )

  const withOutputActions = <NextOutputActions>(
    outputActions: NextOutputActions,
  ) => {
    const { outputs: _outputs, ...nextConfig } = config
    void _outputs

    return createFluentMachine<
      States,
      Actions,
      NextOutputActions,
      Selectors,
      Clients
    >({
      ...nextConfig,
      outputActions,
    })
  }

  const withOutputs = <NextOutputActions>(outputs: NextOutputActions) => {
    const { outputActions: _outputActions, ...nextConfig } = config
    void _outputActions

    return createFluentMachine<
      States,
      Actions,
      NextOutputActions,
      Selectors,
      Clients
    >({
      ...nextConfig,
      outputs,
    })
  }

  const withSelectors = <NextSelectors extends FluentMachineSelectors<States>>(
    selectors: NextSelectors,
  ) =>
    createFluentMachine<States, Actions, OutputActions, NextSelectors, Clients>(
      {
        ...config,
        selectors,
      },
    )

  const withClients = <NextClients extends Record<string, unknown>>() =>
    createFluentMachine<States, Actions, OutputActions, Selectors, NextClients>(
      config,
    )

  return Object.assign(createdMachine, {
    withActions,
    withClients,
    withOutputActions,
    withOutputs,
    withSelectors,
    withStates,
  }) as FluentMachineDefinition<
    States,
    Actions,
    OutputActions,
    Selectors,
    Clients
  >
}

const createFluentMachineBuilder = <
  Actions,
  OutputActions,
  Clients extends Record<string, unknown>,
>(config: {
  actions?: Actions
  name?: string
  outputActions?: OutputActions
  outputs?: OutputActions
}): FluentMachineBuilder<Actions, OutputActions, Clients> => {
  const withStates = <States extends FluentMachineStates>(states: States) =>
    createFluentMachine<
      States,
      Actions,
      OutputActions,
      Record<string, never>,
      Clients
    >({
      ...(config.actions === undefined ? {} : { actions: config.actions }),
      ...(config.name === undefined ? {} : { name: config.name }),
      ...(config.outputActions === undefined
        ? {}
        : { outputActions: config.outputActions }),
      ...(config.outputs === undefined ? {} : { outputs: config.outputs }),
      states,
    })

  const withActions = <NextActions>(actions: NextActions) =>
    createFluentMachineBuilder<NextActions, OutputActions, Clients>({
      ...config,
      actions,
    })

  const withOutputActions = <NextOutputActions>(
    outputActions: NextOutputActions,
  ) => {
    const { outputs: _outputs, ...nextConfig } = config
    void _outputs

    return createFluentMachineBuilder<Actions, NextOutputActions, Clients>({
      ...nextConfig,
      outputActions,
    })
  }

  const withOutputs = <NextOutputActions>(outputs: NextOutputActions) => {
    const { outputActions: _outputActions, ...nextConfig } = config
    void _outputActions

    return createFluentMachineBuilder<Actions, NextOutputActions, Clients>({
      ...nextConfig,
      outputs,
    })
  }

  const withClients = <NextClients extends Record<string, unknown>>() =>
    createFluentMachineBuilder<Actions, OutputActions, NextClients>(config)

  return {
    withActions,
    withClients,
    withOutputActions,
    withOutputs,
    withStates,
  }
}

export const machine = (name?: string) =>
  createFluentMachineBuilder<
    Record<string, never>,
    Record<string, never>,
    Record<string, unknown>
  >(name === undefined ? {} : { name })
