import type {
  Action,
  ActionCreator,
  ActionCreatorType,
  ActionName,
  ActionPayload,
  AsyncCancelled,
  BeforeEnter,
  ConfirmAccepted,
  ConfirmRejected,
  Enter,
  GetActionCreatorType,
  InputChanged,
  IntervalCancelled,
  IntervalPayload,
  IntervalStarted,
  IntervalTriggered,
  PromptCancelled,
  PromptSubmitted,
  TimerCancelled,
  TimerCompleted,
  TimerPayload,
  TimerStarted,
} from "./action.js"
import { action, isAction } from "./action.js"
import type { StartAsyncEffectCreator } from "./effect.js"
import {
  cancelAsync as cancelAsyncEffect,
  cancelFrame as cancelFrameEffect,
  cancelInterval as cancelIntervalEffect,
  cancelTimer as cancelTimerEffect,
  Effect,
  effect,
  isEffect,
  noop,
  output,
  restartInterval as restartIntervalEffect,
  restartTimer as restartTimerEffect,
  startAsync as startAsyncEffect,
  startFrame as startFrameEffect,
  startFrameLoop as startFrameLoopEffect,
  startInterval as startIntervalEffect,
  startTimer as startTimerEffect,
} from "./effect.js"
import { markGeneratedIdentity } from "./identity.js"
import type { Input } from "./inputs.js"
import type { Runtime } from "./runtime.js"
import type { WrappedHandlerMachine } from "./runtime/wrappedHandlerMachine.js"
import {
  activateWrappedHandler,
  createWrappedHandlerMachine,
  fireAndResetWrappedHandler,
  fireAndRestartWrappedHandler,
  isWrappedHandlerIdle,
  isWrappedHandlerPending,
  resetWrappedHandler,
  setPendingWrappedHandler,
} from "./runtime/wrappedHandlerMachine.js"
import { getStateResources } from "./stateResources.js"

/**
 * States can return either:
 *
 * - An effect to run async
 * - An action to run async
 * - The next state to enter
 */
export type StateReturn =
  | Effect
  | Action<string, unknown>
  | StateTransition<any, any, any>

/**
 * Items that may appear inside a handler's returned array. Handler return
 * arrays are flattened one level, so an entry can either be a single
 * {@link StateReturn} or a sub-array of {@link StateReturn}s. This lets
 * helpers that produce groups of effects (for example DOM builders like
 * `dom.listen(...)` or scheduled-payload matchers returned from
 * `whichTimeout` / `whichInterval`) be composed inline without spreading.
 */
export type NestedStateReturn = StateReturn | ReadonlyArray<StateReturn>

type ImplicitUpdateReturn<Data> = Data extends readonly unknown[]
  ? never
  : Data extends object
    ? Data
    : never

type TimerActions<TimeoutId extends string> =
  | TimerStarted<TimeoutId>
  | TimerCompleted<TimeoutId>
  | TimerCancelled<TimeoutId>

type IntervalActions<IntervalId extends string> =
  | IntervalStarted<IntervalId>
  | IntervalTriggered<IntervalId>
  | IntervalCancelled<IntervalId>

type AsyncActions<AsyncId extends string> = AsyncCancelled<AsyncId>

type BrowserResolutionActions =
  | ConfirmAccepted
  | ConfirmRejected
  | PromptSubmitted
  | PromptCancelled

type ScheduledActions<
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> =
  | TimerActions<TimeoutId>
  | IntervalActions<IntervalId>
  | AsyncActions<AsyncId>
  | BrowserResolutionActions
  | InputChanged

type WithScheduledActions<
  Actions extends Action<string, unknown>,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = Actions | ScheduledActions<TimeoutId, IntervalId, AsyncId>

type StateUtils<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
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
    WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
    Data
  >
  parentRuntime?: InternalRuntime
  trigger: (
    action: WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
  ) => void
  cancelAsync: (asyncId: AsyncId) => Effect
  startAsync: StartAsyncEffectCreator<AsyncId>
  startTimer: (timeoutId: TimeoutId, delay: number) => Effect
  cancelTimer: (timeoutId: TimeoutId) => Effect
  restartTimer: (timeoutId: TimeoutId, delay: number) => Effect
  startInterval: (intervalId: IntervalId, delay: number) => Effect
  cancelInterval: (intervalId: IntervalId) => Effect
  restartInterval: (intervalId: IntervalId, delay: number) => Effect
  startFrame: () => Effect
  startFrameLoop: () => Effect
  cancelFrame: () => Effect
  clients: Clients
  resources: Resources
}

type Handler<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
  A extends WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId> =
    WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
> = (
  data: Data,
  payload: ActionPayload<A>,
  utils: StateUtils<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients
  >,
) => HandlerReturn<Data>

type WrappedHandlerMode = "debounce" | "throttle"

type DebounceHandlerOptions = {
  delay: number
}

type ThrottleHandlerOptions = {
  delay: number
  leading?: boolean
  trailing?: boolean
}

type NormalizedWrappedHandlerOptions = {
  delay: number
  leading: boolean
  trailing: boolean
}

type InternalRuntime = Runtime<any, any>

type LooseHandler = (
  data: any,
  payload: any,
  utils: StateUtils<
    string,
    Action<string, unknown>,
    unknown,
    string,
    string,
    string
  >,
  runtime?: InternalRuntime,
) => HandlerReturn

// WrappedHandlerRuntimeState is now WrappedHandlerMachine<Payload> from wrappedHandlerMachine.ts

const wrappedHandlerSymbol = Symbol("wrapped handler")
const scheduledMatcherSymbol = Symbol("scheduled matcher")

type WrappedHandler<T extends LooseHandler> = {
  kind: "wrapped-handler"
  handler: T
  mode: WrappedHandlerMode
  options: NormalizedWrappedHandlerOptions
  [wrappedHandlerSymbol]: {
    id: number
    runtimeStates: WeakMap<
      InternalRuntime,
      WrappedHandlerMachine<Parameters<T>[1]>
    >
  }
}

type AnyWrappedHandler = WrappedHandler<LooseHandler>

type AnyHandlerValue = LooseHandler | AnyWrappedHandler

type HandlerValue<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
  A extends WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId> =
    WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
> =
  | Handler<
      Name,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      AsyncId,
      Resources,
      Clients,
      A
    >
  | WrappedHandler<
      Handler<
        Name,
        Actions,
        Data,
        TimeoutId,
        IntervalId,
        AsyncId,
        Resources,
        Clients,
        A
      > &
        LooseHandler
    >

type StateHandlers<
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
> = {
  [A in Actions as ActionName<A>]: HandlerValue<
    string,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients,
    A
  >
} & {
  [A in ScheduledActions<
    TimeoutId,
    IntervalId,
    AsyncId
  > as ActionName<A>]?: HandlerValue<
    string,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients,
    A
  >
}

type TimeoutScheduledPayload<
  TimeoutId extends string,
  K extends TimeoutId = TimeoutId,
> = TimerPayload<K>

type IntervalScheduledPayload<
  IntervalId extends string,
  K extends IntervalId = IntervalId,
> = IntervalPayload<K>

type ScheduledBranch<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  Payload,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = (
  data: Data,
  payload: Payload,
  utils: StateUtils<Name, Actions, Data, TimeoutId, IntervalId, AsyncId>,
) => HandlerReturn<Data>

type TimeoutScheduledBranchValue<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
  K extends Id,
> =
  | ScheduledBranch<
      Name,
      Actions,
      Data,
      TimeoutScheduledPayload<Id, K>,
      TimeoutId,
      IntervalId,
      AsyncId
    >
  | WrappedHandler<
      ScheduledBranch<
        Name,
        Actions,
        Data,
        TimeoutScheduledPayload<Id, K>,
        TimeoutId,
        IntervalId,
        AsyncId
      > &
        LooseHandler
    >

type TimeoutScheduledBranchMap<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = {
  [K in Id]?: TimeoutScheduledBranchValue<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    K
  >
}

type IntervalScheduledBranchValue<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
  K extends Id,
> =
  | ScheduledBranch<
      Name,
      Actions,
      Data,
      IntervalScheduledPayload<Id, K>,
      TimeoutId,
      IntervalId,
      AsyncId
    >
  | WrappedHandler<
      ScheduledBranch<
        Name,
        Actions,
        Data,
        IntervalScheduledPayload<Id, K>,
        TimeoutId,
        IntervalId,
        AsyncId
      > &
        LooseHandler
    >

type IntervalScheduledBranchMap<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = {
  [K in Id]?: IntervalScheduledBranchValue<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    K
  >
}

type TimeoutScheduledHandler<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = ScheduledBranch<
  Name,
  Actions,
  Data,
  TimeoutScheduledPayload<Id>,
  TimeoutId,
  IntervalId,
  AsyncId
>

type IntervalScheduledHandler<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = ScheduledBranch<
  Name,
  Actions,
  Data,
  IntervalScheduledPayload<Id>,
  TimeoutId,
  IntervalId,
  AsyncId
>

type SyncHandlerReturn<Data = unknown> =
  | void
  | StateReturn
  | ReadonlyArray<NestedStateReturn>
  | ImplicitUpdateReturn<Data>
export type HandlerReturn<Data = unknown> =
  | SyncHandlerReturn<Data>
  | Promise<SyncHandlerReturn<Data>>

let wrappedHandlerCounter = 1

const normalizeDebounceOptions = (
  options: number | DebounceHandlerOptions,
): NormalizedWrappedHandlerOptions => ({
  delay: typeof options === "number" ? options : options.delay,
  leading: false,
  trailing: true,
})

const normalizeThrottleOptions = (
  options: number | ThrottleHandlerOptions,
): NormalizedWrappedHandlerOptions => {
  if (typeof options === "number") {
    return {
      delay: options,
      leading: true,
      trailing: true,
    }
  }

  return {
    delay: options.delay,
    leading: options.leading ?? true,
    trailing: options.trailing ?? true,
  }
}

const createWrappedHandler = <T extends LooseHandler>(
  handler: T,
  mode: WrappedHandlerMode,
  options: NormalizedWrappedHandlerOptions,
): WrappedHandler<T> => ({
  kind: "wrapped-handler",
  handler,
  mode,
  options,
  [wrappedHandlerSymbol]: {
    id: wrappedHandlerCounter++,
    runtimeStates: new WeakMap<
      InternalRuntime,
      WrappedHandlerMachine<Parameters<T>[1]>
    >(),
  },
})

export const debounce = <T extends LooseHandler>(
  handler: T,
  options: number | DebounceHandlerOptions,
): WrappedHandler<T> =>
  createWrappedHandler(handler, "debounce", normalizeDebounceOptions(options))

export const throttle = <T extends LooseHandler>(
  handler: T,
  options: number | ThrottleHandlerOptions,
): WrappedHandler<T> =>
  createWrappedHandler(handler, "throttle", normalizeThrottleOptions(options))

const isWrappedHandler = (
  handler: AnyHandlerValue,
): handler is AnyWrappedHandler =>
  typeof handler === "object" &&
  handler !== null &&
  "kind" in handler &&
  handler.kind === "wrapped-handler"

type ScheduledMatcherMetadata = {
  wrappedHandlers: AnyWrappedHandler[]
}

type TimeoutScheduledMatcher<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = TimeoutScheduledHandler<
  Id,
  Name,
  Actions,
  Data,
  TimeoutId,
  IntervalId,
  AsyncId
> & {
  [scheduledMatcherSymbol]?: ScheduledMatcherMetadata
}

type IntervalScheduledMatcher<
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
> = IntervalScheduledHandler<
  Id,
  Name,
  Actions,
  Data,
  TimeoutId,
  IntervalId,
  AsyncId
> & {
  [scheduledMatcherSymbol]?: ScheduledMatcherMetadata
}

type AnyScheduledMatcher =
  | TimeoutScheduledMatcher<
      string,
      string,
      Action<string, unknown>,
      unknown,
      string,
      string,
      string
    >
  | IntervalScheduledMatcher<
      string,
      string,
      Action<string, unknown>,
      unknown,
      string,
      string,
      string
    >

const isScheduledMatcher = (
  handler: AnyHandlerValue,
): handler is AnyScheduledMatcher =>
  typeof handler === "function" && scheduledMatcherSymbol in handler

const hasWrappedTimerPayload = (
  payload: unknown,
): payload is { timeoutId: string } =>
  typeof payload === "object" && payload !== null && "timeoutId" in payload

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }

  const proto = Object.getPrototypeOf(value) as object | null

  return proto === Object.prototype || proto === null
}

const isImplicitUpdateData = (
  value: unknown,
): value is Record<string, unknown> =>
  isPlainObject(value) &&
  !isAction(value) &&
  !isEffect(value) &&
  !isStateTransition(value)

const toStateReturns = <Data>(
  result: SyncHandlerReturn<Data>,
  update: (
    data: Data,
  ) => StateTransition<string, Action<string, unknown>, Data>,
): StateReturn[] => {
  if (!result) {
    return []
  }

  if (!Array.isArray(result)) {
    if (isImplicitUpdateData(result)) {
      return [update(result)]
    }

    return [result as StateReturn]
  }

  return result.flat(1) as StateReturn[]
}

const prependStateReturns = <Data>(
  result: HandlerReturn<Data>,
  update: (
    data: Data,
  ) => StateTransition<string, Action<string, unknown>, Data>,
  ...prefix: StateReturn[]
): HandlerReturn =>
  result instanceof Promise
    ? result.then(resolved => [...prefix, ...toStateReturns(resolved, update)])
    : [...prefix, ...toStateReturns(result, update)]

const getWrappedHandlerTimeoutId = (handler: AnyWrappedHandler) =>
  `__fizz_wrapped_handler__${handler[wrappedHandlerSymbol].id}`

const getWrappedHandlerRuntimeState = <T extends LooseHandler>(
  handler: WrappedHandler<T>,
  runtime: InternalRuntime,
): WrappedHandlerMachine<Parameters<T>[1]> => {
  const current = handler[wrappedHandlerSymbol].runtimeStates.get(runtime)

  if (current) {
    return current
  }

  const created = createWrappedHandlerMachine<Parameters<T>[1]>()

  handler[wrappedHandlerSymbol].runtimeStates.set(runtime, created)

  return created
}

const resetWrappedHandlerRuntimeState = (
  handler: AnyWrappedHandler,
  runtime: InternalRuntime,
) => {
  handler[wrappedHandlerSymbol].runtimeStates.delete(runtime)
}

const collectWrappedHandlers = (
  handlers: Record<string, AnyHandlerValue>,
): AnyWrappedHandler[] =>
  Object.values(handlers).reduce<AnyWrappedHandler[]>((wrapped, handler) => {
    if (isWrappedHandler(handler)) {
      return [...wrapped, handler]
    }

    if (typeof handler === "function" && isScheduledMatcher(handler)) {
      const scheduledMatcher = handler as AnyScheduledMatcher

      return [
        ...wrapped,
        ...(scheduledMatcher[scheduledMatcherSymbol]?.wrappedHandlers ?? []),
      ]
    }

    return wrapped
  }, [])

const runWrappedHandler = <T extends LooseHandler>(
  handler: WrappedHandler<T>,
  data: Parameters<T>[0],
  payload: Parameters<T>[1],
  utils: Parameters<T>[2],
  runtime?: InternalRuntime,
): HandlerReturn => {
  if (!runtime) {
    return handler.handler(data, payload, utils)
  }

  const machine = getWrappedHandlerRuntimeState(handler, runtime)
  const timerId = getWrappedHandlerTimeoutId(handler)
  const runtimeStates = handler[wrappedHandlerSymbol].runtimeStates

  if (handler.mode === "debounce") {
    runtimeStates.set(runtime, setPendingWrappedHandler(machine, payload))

    return restartTimerEffect(timerId, handler.options.delay)
  }

  if (isWrappedHandlerIdle(machine)) {
    if (handler.options.leading) {
      runtimeStates.set(runtime, activateWrappedHandler(machine))

      return prependStateReturns(
        handler.handler(data, payload, utils),
        utils.update,
        startTimerEffect(timerId, handler.options.delay),
      )
    }

    if (handler.options.trailing) {
      runtimeStates.set(runtime, setPendingWrappedHandler(machine, payload))
    } else {
      runtimeStates.set(runtime, activateWrappedHandler(machine))
    }

    return startTimerEffect(timerId, handler.options.delay)
  }

  if (handler.options.trailing) {
    runtimeStates.set(runtime, setPendingWrappedHandler(machine, payload))
  }

  return undefined
}

const runWrappedHandlerTimerAction = <T extends LooseHandler>(
  handler: WrappedHandler<T>,
  actionType: string,
  data: Parameters<T>[0],
  utils: Parameters<T>[2],
  runtime?: InternalRuntime,
): HandlerReturn => {
  if (actionType !== "TimerCompleted" || !runtime) {
    return undefined
  }

  const machine = getWrappedHandlerRuntimeState(handler, runtime)
  const runtimeStates = handler[wrappedHandlerSymbol].runtimeStates

  if (handler.mode === "debounce") {
    if (!isWrappedHandlerPending(machine)) {
      runtimeStates.set(runtime, resetWrappedHandler(machine))
      return undefined
    }

    const [nextMachine, pendingPayload] = fireAndResetWrappedHandler(machine)
    runtimeStates.set(runtime, nextMachine)

    return handler.handler(data, pendingPayload, utils)
  }

  if (!isWrappedHandlerPending(machine)) {
    runtimeStates.set(runtime, resetWrappedHandler(machine))
    return undefined
  }

  const [nextMachine, pendingPayload] = fireAndRestartWrappedHandler(machine)
  runtimeStates.set(runtime, nextMachine)

  return prependStateReturns(
    handler.handler(data, pendingPayload, utils),
    utils.update,
    startTimerEffect(
      getWrappedHandlerTimeoutId(handler),
      handler.options.delay,
    ),
  )
}

const runHandlerValue = <T extends LooseHandler>(
  handler: T | WrappedHandler<T>,
  data: Parameters<T>[0],
  payload: Parameters<T>[1],
  utils: Parameters<T>[2],
  runtime?: InternalRuntime,
): HandlerReturn => {
  const toNormalizedResult = <Data>(
    result: HandlerReturn<Data>,
    update: (
      data: Data,
    ) => StateTransition<string, Action<string, unknown>, Data>,
  ): HandlerReturn =>
    result instanceof Promise
      ? result.then(resolved => toStateReturns(resolved, update))
      : toStateReturns(result, update)

  if (isWrappedHandler(handler as AnyHandlerValue)) {
    return toNormalizedResult(
      runWrappedHandler(
        handler as WrappedHandler<T>,
        data,
        payload,
        utils,
        runtime,
      ),
      utils.update,
    )
  }

  return toNormalizedResult(
    (handler as T)(data, payload, utils, runtime),
    utils.update,
  )
}

/**
 * State handlers are objects which contain a serializable list of bound
 * arguments and an executor function which is curried to contain those
 * args locked in. The executor can return 1 or more value StateReturn
 * value and can do so synchronously or async.
 */
export const STATE_ACTION_MATCHER = Symbol("state action matcher")

export interface StateTransition<
  Name extends string,
  A extends Action<string, unknown>,
  Data,
> {
  name: Name
  data: Data
  isStateTransition: true
  mode: "append" | "update"
  executor: (action: A, runtime?: InternalRuntime) => HandlerReturn
  [STATE_ACTION_MATCHER]?: (action: A) => boolean
  is<T extends BoundStateFn<any, A, any>>(state: T): this is ReturnType<T>
  isNamed(name: string): boolean
}

export type StateTransitionToBoundStateFn<
  S extends StateTransition<string, any, any>,
  N = S extends StateTransition<infer N, any, any> ? N : never,
  A = S extends StateTransition<any, infer A, any> ? A : never,
  D = S extends StateTransition<any, any, infer D> ? D : never,
> = BoundStateFn<N & string, A & Action<string, unknown>, D>

export const isStateTransition = (
  a: unknown,
): a is StateTransition<any, any, any> =>
  typeof a === "object" &&
  a !== null &&
  "isStateTransition" in a &&
  (a as { isStateTransition?: unknown }).isStateTransition === true

export const isState = <T extends BoundStateFn<any, any, any>>(
  current: StateTransition<any, any, any>,
  state: T,
): current is ReturnType<T> => current.is(state)

/**
 * A State function as written by the user. It accepts
 * the action to run and an arbitrary number of serializable
 * arguments.
 */
export type State<
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string = string,
  IntervalId extends string = TimeoutId,
  AsyncId extends string = string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
> = (
  action: WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
  data: Data,
  utils: StateUtils<
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients
  >,
) => HandlerReturn<Data>

export interface BoundStateFn<
  Name extends string,
  A extends Action<string, unknown>,
  Data = undefined,
> {
  (
    ...data: Data extends undefined ? [] : [Data]
  ): StateTransition<Name, A, Data>
  name: Name
}

export type GetStateData<
  S extends BoundStateFn<any, any, any>,
  D = S extends BoundStateFn<any, any, infer D> ? D : never,
> = D

export const PARENT_RUNTIME = Symbol("Parent runtime")

export const NESTED = Symbol("Nested runtime")

export const PARALLEL_RUNTIMES = Symbol("PARALLEL_RUNTIMES")

const getMergedResources = (options: {
  parentRuntime?: InternalRuntime
  transition: StateTransition<string, Action<string, unknown>, unknown>
}) => {
  const stateResources = getStateResources(options.transition)

  if (!options.parentRuntime) {
    return stateResources
  }

  const parentState = options.parentRuntime.currentState() as
    | StateTransition<string, Action<string, unknown>, unknown>
    | undefined

  if (!parentState) {
    return stateResources
  }

  return {
    ...getStateResources(parentState),
    ...stateResources,
  }
}

export const stateWrapper = <
  Name extends string,
  A extends Action<string, unknown>,
  Data = undefined,
  TimeoutId extends string = string,
  IntervalId extends string = TimeoutId,
  AsyncId extends string = string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
>(
  name: Name,
  executor: (
    action: A,
    data: Data,
    utils: {
      getInput: <Value>(input: Input<Value>) => Value
      requestInputChange: <Value>(
        input: Input<Value>,
        value: NoInfer<Value>,
      ) => Effect
      update: (data: Data) => StateTransition<Name, A, Data>
      parentRuntime?: InternalRuntime
      trigger: (action: A) => void
      cancelAsync: (asyncId: AsyncId) => Effect
      startAsync: StartAsyncEffectCreator<AsyncId>
      startTimer: (timeoutId: TimeoutId, delay: number) => Effect
      cancelTimer: (timeoutId: TimeoutId) => Effect
      restartTimer: (timeoutId: TimeoutId, delay: number) => Effect
      startInterval: (intervalId: IntervalId, delay: number) => Effect
      cancelInterval: (intervalId: IntervalId) => Effect
      restartInterval: (intervalId: IntervalId, delay: number) => Effect
      startFrame: () => Effect
      startFrameLoop: () => Effect
      cancelFrame: () => Effect
      clients: Clients
      resources: Resources
    },
    runtime?: InternalRuntime,
  ) => HandlerReturn<Data>,
  generated = false,
  matchesAction?: (action: A) => boolean,
): BoundStateFn<Name, A, Data> => {
  const fn = (data: Data) => {
    const transition: StateTransition<Name, A, Data> = {
      name,
      data,
      isStateTransition: true,
      mode: "append",
      ...(matchesAction ? { [STATE_ACTION_MATCHER]: matchesAction } : {}),

      is<T extends BoundStateFn<any, A, any>>(
        testState: T,
      ): this is ReturnType<T> {
        return testState === fn
      },

      executor: (action: A, runtime?: InternalRuntime): HandlerReturn => {
        const parentRuntimeFromData: InternalRuntime | undefined =
          typeof data === "object" && data !== null && PARENT_RUNTIME in data
            ? ((data as { [PARENT_RUNTIME]?: ActionPayload<BeforeEnter> })[
                PARENT_RUNTIME
              ] as InternalRuntime | undefined)
            : undefined

        const parentRuntime: InternalRuntime | undefined =
          parentRuntimeFromData ??
          ((runtime as { [PARENT_RUNTIME]?: ActionPayload<BeforeEnter> })?.[
            PARENT_RUNTIME
          ] as InternalRuntime | undefined)

        // Run state executor
        return executor(
          action,
          data,
          {
            getInput: input => {
              if (!runtime) throw new Error("Input access requires a runtime")
              return runtime.context.getInput(input)
            },
            requestInputChange: (input, value) =>
              effect("requestInputChange", value, () => {
                if (!runtime) throw new Error("Input changes require a runtime")
                runtime.requestInputChange(input, value)
              }),
            update,
            trigger: (a: A) => {
              void runtime?.run(a)
            },
            cancelAsync: cancelAsyncEffect,
            startAsync: startAsyncEffect,
            startTimer: startTimerEffect,
            cancelTimer: cancelTimerEffect,
            restartTimer: restartTimerEffect,
            startInterval: startIntervalEffect,
            cancelInterval: cancelIntervalEffect,
            restartInterval: restartIntervalEffect,
            startFrame: startFrameEffect,
            startFrameLoop: startFrameLoopEffect,
            cancelFrame: cancelFrameEffect,
            clients: (runtime?.clients ?? {}) as Clients,
            resources: getMergedResources({
              transition: transition as unknown as StateTransition<
                string,
                Action<string, unknown>,
                unknown
              >,
              ...(parentRuntime === undefined ? {} : { parentRuntime }),
            }) as Resources,
            ...(parentRuntime === undefined ? {} : { parentRuntime }),
          },
          runtime,
        ) as HandlerReturn
      },

      isNamed: (testName: string): boolean => testName === name,
    }

    return generated ? markGeneratedIdentity(transition) : transition
  }

  Object.defineProperty(fn, "name", { value: name })

  const update = (data: Data): StateTransition<Name, A, Data> => {
    const bound = fn(data)
    bound.mode = "update"
    return bound as unknown as StateTransition<Name, A, Data>
  }

  return fn as unknown as BoundStateFn<Name, A, Data>
}

const findWrappedTimerHandler = (
  handlers: Record<string, AnyHandlerValue>,
  action: Action<string, unknown>,
) => {
  if (
    (action.type !== "TimerStarted" &&
      action.type !== "TimerCancelled" &&
      action.type !== "TimerCompleted") ||
    !hasWrappedTimerPayload(action.payload)
  ) {
    return undefined
  }
  const { timeoutId } = action.payload
  return collectWrappedHandlers(handlers).find(
    handler => getWrappedHandlerTimeoutId(handler) === timeoutId,
  )
}

const matchAction =
  <
    Actions extends Action<string, unknown>,
    Data,
    TimeoutId extends string,
    IntervalId extends string,
    AsyncId extends string,
    Resources extends Record<string, unknown> = Record<string, unknown>,
    Clients extends Record<string, unknown> = Record<string, unknown>,
  >(
    handlers: StateHandlers<
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      AsyncId,
      Resources,
      Clients
    >,
  ) =>
  (
    action: WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
    data: Data,
    utils: StateUtils<
      string,
      Actions,
      Data,
      TimeoutId,
      IntervalId,
      AsyncId,
      Resources,
      Clients
    >,
    runtime?: InternalRuntime,
  ): HandlerReturn => {
    const wrappedHandlers = collectWrappedHandlers(
      handlers as Record<string, AnyHandlerValue>,
    )

    if (runtime && (action.type === "Enter" || action.type === "BeforeEnter")) {
      wrappedHandlers.forEach(handler => {
        resetWrappedHandlerRuntimeState(handler, runtime)
      })
    }

    if (
      action.type === "TimerStarted" ||
      action.type === "TimerCancelled" ||
      action.type === "TimerCompleted"
    ) {
      const wrappedHandler = findWrappedTimerHandler(
        handlers as Record<string, AnyHandlerValue>,
        action,
      )

      if (wrappedHandler) {
        return runWrappedHandlerTimerAction(
          wrappedHandler,
          action.type,
          data,
          utils as never,
          runtime,
        )
      }
    }

    const handler = (handlers as never)[action.type] as
      | AnyHandlerValue
      | undefined

    if (!handler) {
      return undefined
    }

    return runHandlerValue(
      handler,
      data,
      action.payload as never,
      utils as never,
      runtime,
    )
  }

let counter = 1

export const state = <
  Actions extends Action<string, unknown>,
  Data = undefined,
  TimeoutId extends string = string,
  IntervalId extends string = TimeoutId,
  AsyncId extends string = string,
  Resources extends Record<string, unknown> = Record<string, unknown>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
>(
  handlers: StateHandlers<
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients
  >,
  options?: { name?: string },
): BoundStateFn<
  string,
  WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
  Data
> => {
  const result = stateWrapper<
    string,
    WithScheduledActions<Actions, TimeoutId, IntervalId, AsyncId>,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId,
    Resources,
    Clients
  >(
    options?.name ?? `AnonymousState${counter++}`,
    matchAction(handlers),
    !options?.name,
    action =>
      Boolean(
        (handlers as Record<string, AnyHandlerValue>)[action.type] ??
        findWrappedTimerHandler(
          handlers as Record<string, AnyHandlerValue>,
          action,
        ),
      ),
  )
  if (!options?.name) {
    markGeneratedIdentity(result)
  }
  return result
}

type AnyStateTransition = StateTransition<string, any, any>
type MatcherStateKey = BoundStateFn<any, any, any>
type MatcherStoredHandler<T> = (data: unknown) => T

class Matcher<S extends AnyStateTransition, T> {
  private readonly handlers = new Map<
    MatcherStateKey,
    MatcherStoredHandler<T>
  >()

  constructor(private readonly state: S) {}

  case_<S2 extends StateTransitionToBoundStateFn<S>>(
    state: S2,
    handler: (data: GetStateData<S2>) => T,
  ) {
    this.handlers.set(
      state as MatcherStateKey,
      handler as MatcherStoredHandler<T>,
    )
    return this
  }

  run(): T | undefined {
    const entry = [...this.handlers.entries()].find(([state]) =>
      this.state.is(state),
    )

    if (!entry) {
      return
    }

    const [, handler] = entry

    return handler(this.state.data)
  }
}

export const switch_ = <T, S extends AnyStateTransition>(state: S) =>
  new Matcher<S, T>(state)

const createTimeoutMatcher = <
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
>(
  handlers: TimeoutScheduledBranchMap<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId
  >,
): TimeoutScheduledMatcher<
  Id,
  Name,
  Actions,
  Data,
  TimeoutId,
  IntervalId,
  AsyncId
> => {
  const matcher = ((
    data: Data,
    payload: TimeoutScheduledPayload<Id>,
    utils: StateUtils<Name, Actions, Data, TimeoutId, IntervalId, AsyncId>,
    runtime?: InternalRuntime,
  ) => {
    const handler = handlers[payload.timeoutId]

    if (!handler) {
      return undefined
    }

    return runHandlerValue(
      handler as unknown as LooseHandler,
      data,
      payload,
      utils as unknown as Parameters<LooseHandler>[2],
      runtime,
    )
  }) as TimeoutScheduledMatcher<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId
  >

  matcher[scheduledMatcherSymbol] = {
    wrappedHandlers: collectWrappedHandlers(
      handlers as Record<string, AnyHandlerValue>,
    ),
  }

  return matcher
}

const createIntervalMatcher = <
  Id extends string,
  Name extends string,
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  IntervalId extends string,
  AsyncId extends string,
>(
  handlers: IntervalScheduledBranchMap<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId
  >,
): IntervalScheduledMatcher<
  Id,
  Name,
  Actions,
  Data,
  TimeoutId,
  IntervalId,
  AsyncId
> => {
  const matcher = ((
    data: Data,
    payload: IntervalScheduledPayload<Id>,
    utils: StateUtils<Name, Actions, Data, TimeoutId, IntervalId, AsyncId>,
    runtime?: InternalRuntime,
  ) => {
    const handler = handlers[payload.intervalId]

    if (!handler) {
      return undefined
    }

    return runHandlerValue(
      handler as unknown as LooseHandler,
      data,
      payload,
      utils as unknown as Parameters<LooseHandler>[2],
      runtime,
    )
  }) as IntervalScheduledMatcher<
    Id,
    Name,
    Actions,
    Data,
    TimeoutId,
    IntervalId,
    AsyncId
  >

  matcher[scheduledMatcherSymbol] = {
    wrappedHandlers: collectWrappedHandlers(
      handlers as Record<string, AnyHandlerValue>,
    ),
  }

  return matcher
}

export const whichTimeout = <TimeoutId extends string>(
  handlers: TimeoutScheduledBranchMap<
    TimeoutId,
    string,
    any,
    any,
    TimeoutId,
    any,
    any
  >,
): (<
  Actions extends Action<string, unknown>,
  Data,
  IntervalId extends string,
  AsyncId extends string,
>(
  data: Data,
  payload: TimeoutScheduledPayload<TimeoutId>,
  utils: StateUtils<string, Actions, Data, TimeoutId, IntervalId, AsyncId>,
) => HandlerReturn<Data>) => createTimeoutMatcher(handlers as never) as never

export const whichInterval = <IntervalId extends string>(
  handlers: IntervalScheduledBranchMap<
    IntervalId,
    string,
    any,
    any,
    any,
    IntervalId,
    any
  >,
): (<
  Actions extends Action<string, unknown>,
  Data,
  TimeoutId extends string,
  AsyncId extends string,
>(
  data: Data,
  payload: IntervalScheduledPayload<IntervalId>,
  utils: StateUtils<string, Actions, Data, TimeoutId, IntervalId, AsyncId>,
) => HandlerReturn<Data>) => createIntervalMatcher(handlers as never) as never

const timedOut = action("TimedOut")
type TimedOut = ActionCreatorType<typeof timedOut>

export type WaitStateTimeout =
  | number
  | {
      delay: number
      id?: string
    }

export const waitState = <
  Data,
  ReqAC extends ActionCreator<string, any>,
  ReqA extends ActionCreatorType<ReqAC>,
  RespAC extends ActionCreator<string, any> & GetActionCreatorType<string>,
  RespA extends ActionCreatorType<RespAC>,
>(
  requestAction: ReqAC,
  responseActionCreator: RespAC,
  transition: (data: Data, payload: RespA["payload"]) => HandlerReturn<Data>,
  options?: {
    name?: string
    timeout?: WaitStateTimeout
    onTimeout?: (data: Data) => HandlerReturn<Data>
  },
) => {
  const name = options?.name
  const timeoutOption = options?.timeout
  let schedulerTimeout: Exclude<WaitStateTimeout, number> | undefined

  if (timeoutOption && typeof timeoutOption === "object") {
    schedulerTimeout = timeoutOption
  }

  const schedulerTimeoutId = schedulerTimeout
    ? (schedulerTimeout.id ??
      `wait-state:${name ?? responseActionCreator.type}`)
    : undefined

  return state<Enter | TimedOut, [Data, ReqA["payload"]]>(
    {
      Enter: ([, payload], _, { trigger, startTimer }) => {
        if (typeof timeoutOption === "number" && timeoutOption > 0) {
          setTimeout(() => {
            trigger(timedOut())
          }, timeoutOption)
        }

        if (schedulerTimeout && schedulerTimeoutId) {
          return [
            startTimer(schedulerTimeoutId, schedulerTimeout.delay),
            output(requestAction(payload)),
          ]
        }

        return output(requestAction(payload))
      },

      TimerCompleted: ([data], payload: TimerPayload<string>) => {
        if (!schedulerTimeoutId || payload.timeoutId !== schedulerTimeoutId) {
          return noop()
        }

        if (options?.onTimeout) {
          return options.onTimeout(data) as HandlerReturn<
            [Data, ReqA["payload"]]
          >
        }

        return noop()
      },

      TimedOut: ([data]) => {
        if (options?.onTimeout) {
          return options.onTimeout(data) as HandlerReturn<
            [Data, ReqA["payload"]]
          >
        }

        return noop()
      },

      [responseActionCreator.type]: (
        [data]: [Data],
        payload: RespA["payload"],
      ) => {
        return transition(data, payload) as HandlerReturn<
          [Data, ReqA["payload"]]
        >
      },
    },
    name ? { name } : {},
  )
}
