import { beforeEnter, enter, exit, inputChanged } from "./action.js"
import type {
  RuntimeBrowserDriver,
  RuntimeDomQueryScope,
} from "./browser/runtimeBrowserDriver.js"
import type {
  CapabilityRegistration,
  CapabilityRequirement,
} from "./capability.js"
import type { Context } from "./context.js"
import {
  createInitialContext,
  setContextInputDefinitions,
  setContextInputs,
} from "./context.js"
import type { MachineDefinition } from "./createMachine.js"
import type { Effect } from "./effect.js"
import {
  MissingCurrentState,
  ProcessingLimitError,
  UnknownStateReturnType,
} from "./errors.js"
import {
  hasGeneratedIdentity,
  isStrictMode,
  validateIdentities,
} from "./identity.js"
import type { Input, InputValues } from "./inputs.js"
import type {
  ContractSchemaValidator,
  ContractViolationPolicy,
  MachineContract,
} from "./machineContract.js"
import { validateContractPayload } from "./machineContract.js"
import type { RuntimeAsyncDriver } from "./runtime/asyncDriver.js"
import { createDefaultAsyncDriver } from "./runtime/asyncDriver.js"
import type {
  CompositionBridge,
  RuntimeDispatchObservation,
} from "./runtime/compositionBridge.js"
import { COMPOSITION_BRIDGE } from "./runtime/compositionBridge.js"
import type { AsyncRuntimeEffectHandlerRegistry } from "./runtime/effectDispatcher.js"
import { dispatchEffect } from "./runtime/effectDispatcher.js"
import type { RuntimeCommandHandlers } from "./runtime/runtimeCommandModule.js"
import type { SelectorWhen, StateSelector } from "./selectors.js"
import { runStateSelector } from "./selectors.js"
import type { BoundStateFn, StateReturn, StateTransition } from "./state.js"
import { STATE_ACTION_MATCHER } from "./state.js"
import type { StatePathOptions } from "./statePath.js"
import { getStatePath } from "./statePath.js"
export type {
  RuntimeChromeDebuggerRegistry,
  RuntimeChromeDebuggerRegistryEntry,
} from "./runtime/debugHook.js"
export {
  FIZZ_CHROME_DEBUGGER_REGISTRY_KEY,
  getOrCreateRuntimeChromeDebuggerRegistry,
  getRuntimeChromeDebuggerRegistry,
  listRuntimeChromeDebuggerRegistrations,
} from "./runtime/debugHook.js"
import {
  canQueueStartProcessing,
  createQueueMachine,
  markQueueEnteredInitialState,
  startQueueProcessing,
  stopQueueProcessing,
} from "./runtime/queueMachine.js"
import { createCapabilityRegistry } from "./runtime/runtimeCapabilityModule.js"
import {
  actionCommand,
  commandsFromStateReturns,
  effectCommand,
  toRuntimeCommand,
} from "./runtime/runtimeCommandFactory.js"
import type {
  FlushAsyncOptions,
  FlushAsyncOutcome,
  PendingAsyncSnapshot,
  RuntimeAction,
  RuntimeAssertCleanTeardownOptions,
  RuntimeDebugCommand,
  RuntimeDebugEvent,
  RuntimeDiagnosticsSnapshot,
  RuntimeDispatchResult,
  RuntimeMonitor,
  RuntimePathTransitionInfo,
  RuntimeQueueFailurePolicy,
  RuntimeState,
  RuntimeTransitionInfo,
} from "./runtime/runtimeContracts.js"
import type { RuntimeModuleSet } from "./runtime/runtimeModules.js"
import { createRuntimeModules } from "./runtime/runtimeModules.js"
import type {
  RuntimeQueueBranch,
  RuntimeQueueItem,
} from "./runtime/runtimeQueue.js"
import {
  createQueueItem,
  queueItemsFromCommands,
} from "./runtime/runtimeQueue.js"
import { processRuntimeQueueHead } from "./runtime/runtimeQueueRunner.js"
import type { RuntimeTimerDriver } from "./runtime/timerDriver.js"
import { createDefaultTimerDriver } from "./runtime/timerDriver.js"
import {
  buildGoBackCommands,
  buildStateTransitionCommands,
} from "./runtime/transitions.js"
import type { Matcher } from "./waitUntil/matcher.js"
import { coerceOutputMatcher, coerceStateMatcher } from "./waitUntil/matcher.js"
import type { WaitUntilOptions } from "./waitUntil/waitUntil.js"
import { waitUntil } from "./waitUntil/waitUntil.js"

export type { RuntimeBrowserDriver } from "./browser/runtimeBrowserDriver.js"
export type {
  ControlledAsyncDriver,
  RuntimeAsyncDriver,
} from "./runtime/asyncDriver.js"
export { createControlledAsyncDriver } from "./runtime/asyncDriver.js"
export type {
  RuntimeCommandHandlers,
  RuntimeCommandHandlersFromClients,
} from "./runtime/runtimeCommandModule.js"
export { commandHandlersFromClients } from "./runtime/runtimeCommandModule.js"
export type {
  FlushAsyncOptions,
  FlushAsyncOutcome,
  PendingAsyncSnapshot,
  RuntimeAssertCleanTeardownOptions,
  RuntimeDebugCancellationReason,
  RuntimeDebugCommand,
  RuntimeDebugEvent,
  RuntimeDebugResourceReleaseReason,
  RuntimeDiagnosticsSnapshot,
  RuntimeDispatchResult,
  RuntimeMissingCommandHandlerPolicy,
  RuntimeMonitor,
  RuntimePathTransitionInfo,
  RuntimeQueueFailure,
  RuntimeQueueFailurePolicy,
  RuntimeQueueItemInfo,
  RuntimeTransitionInfo,
} from "./runtime/runtimeContracts.js"
export type {
  ControlledTimerDriver,
  RuntimeTimerDriver,
} from "./runtime/timerDriver.js"
export { createControlledTimerDriver } from "./runtime/timerDriver.js"

export type RuntimeOptions = {
  capabilities?: ReadonlyArray<CapabilityRegistration>
  capabilityRequirements?: ReadonlyArray<CapabilityRequirement>
  asyncDriver?: RuntimeAsyncDriver
  browserDriver?: RuntimeBrowserDriver
  defaultDomQueryScope?: RuntimeDomQueryScope
  commandHandlers?: RuntimeCommandHandlers
  commandMissingHandler?: "error" | "noop" | "warn"
  clients?: Record<string, unknown>
  inputs?: InputValues
  inputDefinitions?: ReadonlyArray<Input<unknown>>
  contract?: MachineContract
  contractSchemaValidator?: ContractSchemaValidator
  contractViolation?: ContractViolationPolicy
  validateStateData?: boolean
  debugLabel?: string
  monitor?: RuntimeMonitor
  maxCausalDepth?: number
  maxItemsPerDrain?: number
  outputDelivery?: "inline" | "after-drain"
  queueFailurePolicy?: RuntimeQueueFailurePolicy
  timerDriver?: RuntimeTimerDriver
  unhandledAction?: "ignore" | "warn" | "throw"
  strict?: boolean
  machineId?: string
  machineVersion?: number
}

export type RuntimeContextOptions = {
  customLogger?: (
    msgs: readonly unknown[],
    level: "error" | "warn" | "log",
  ) => void
  enableLogging?: boolean
  maxHistory?: number
}

export type CreateRuntimeOptions = RuntimeContextOptions & RuntimeOptions

type ContextChangeSubscriber = (context: Context) => void
type TransitionSubscriber = (info: RuntimeTransitionInfo) => void
type PathTransitionSubscriber = (info: RuntimePathTransitionInfo) => void

type PathTransitionRegistration = {
  listener: PathTransitionSubscriber
  separator: string | undefined
  previousPath: string | undefined
  previousState: RuntimeState | undefined
}

export type SubscribeSelectorOptions<R> = {
  equalityFn?: (previous: R | undefined, next: R | undefined) => boolean
  emitInitial?: boolean
}

const LIFECYCLE_ACTION_TYPES = new Set<string>([
  beforeEnter.type,
  enter.type,
  exit.type,
  inputChanged.type,
])
type RuntimeActionMap = {
  [key: string]: (...args: Array<any>) => RuntimeAction
}
type RuntimeStateMap = {
  [key: string]: (...args: Array<any>) => StateTransition<string, any, any>
}
type RuntimeMachineSelectors<States extends RuntimeStateMap> = Record<
  string,
  StateSelector<States[keyof States] | ReadonlyArray<States[keyof States]>, any>
>
type PromiseBoundActions<AM extends RuntimeActionMap> = {
  [K in keyof AM]: (...args: Parameters<AM[K]>) => {
    asPromise: () => Promise<void>
  }
}

type OutputSubscriber<
  OAM extends RuntimeActionMap,
  OA extends RuntimeAction = ReturnType<OAM[keyof OAM]>,
> = (action: OA) => void | Promise<void>

type RuntimeOutputAction<OAM extends RuntimeActionMap> = ReturnType<
  OAM[keyof OAM]
>

type OutputTypeChannel<T extends string> =
  T extends `${infer Channel}.${string}` ? Channel : never

type OutputTypeCommand<
  T extends string,
  Channel extends string,
> = T extends `${Channel}.${infer CommandType}` ? CommandType : never

type OutputPayloadFor<
  OA extends RuntimeAction,
  Channel extends string,
  CommandType extends string,
> =
  Extract<OA, { type: `${Channel}.${CommandType}` }> extends {
    payload: infer Payload
  }
    ? Payload
    : never

type OutputChannelHandlers<OA extends RuntimeAction> = {
  [Channel in OutputTypeChannel<OA["type"]>]?: {
    [CommandType in OutputTypeCommand<OA["type"], Channel>]?: (
      payload: OutputPayloadFor<OA, Channel, CommandType>,
    ) => void | Promise<void>
  }
}

type RuntimeOutputChannelHandlers = Record<
  string,
  Record<string, (payload: unknown) => void | Promise<void>>
>

const toCommandStateReturns = (
  value: unknown,
): ReadonlyArray<StateReturn | ReadonlyArray<StateReturn>> => {
  if (value === undefined || value === null) {
    return []
  }

  if (Array.isArray(value)) {
    return [value as ReadonlyArray<StateReturn>]
  }

  return [value as StateReturn]
}

export class Runtime<
  AM extends RuntimeActionMap,
  OAM extends RuntimeActionMap,
> {
  readonly strict: boolean
  readonly machineId: string | undefined
  readonly machineVersion: number | undefined
  readonly #asyncDriver: RuntimeAsyncDriver
  readonly clients: Record<string, unknown>
  readonly #contextChangeSubscribers = new Set<ContextChangeSubscriber>()
  readonly #transitionSubscribers = new Set<TransitionSubscriber>()
  readonly #pathTransitionSubscribers = new Set<PathTransitionRegistration>()
  readonly #disconnectSubscribers = new Set<() => void>()
  readonly #effectHandlers: AsyncRuntimeEffectHandlerRegistry<RuntimeDebugCommand>
  #lastContextState: RuntimeState | undefined
  #lastAction: RuntimeAction | undefined
  #actionInFlight: RuntimeAction | undefined
  #lastTransitionState: RuntimeState | undefined
  readonly #modules: RuntimeModuleSet
  readonly #monitors = new Set<RuntimeMonitor>()
  readonly #outputSubscribers = new Set<OutputSubscriber<OAM>>()
  readonly #pendingOutputs: Array<{
    output: ReturnType<OAM[keyof OAM]>
    root: RuntimeQueueItem<RuntimeDebugCommand> | undefined
    branch: RuntimeQueueBranch | undefined
  }> = []
  #executingItem: RuntimeQueueItem<RuntimeDebugCommand> | undefined
  readonly #dispatches = new WeakMap<
    RuntimeQueueItem<RuntimeDebugCommand>,
    RuntimeDispatchObservation
  >()
  #compositionDispatch: RuntimeDispatchObservation | undefined
  #compositionBranch: RuntimeQueueBranch | undefined
  #compositionBridge: CompositionBridge | undefined
  readonly #validActions: Set<string>
  readonly #contract: MachineContract | undefined
  readonly #contractSchemaValidator: ContractSchemaValidator | undefined
  readonly #contractViolation: ContractViolationPolicy
  readonly #validateStateData: boolean
  readonly #inputDefinitions = new Map<string, Input<unknown>>()
  readonly #inputListeners = new Map<string, Set<(value: unknown) => void>>()
  #controlledInputs: Record<string, unknown> = {}
  #uncontrolledInputs: Record<string, unknown> = {}
  readonly #unhandledAction: "ignore" | "warn" | "throw"
  readonly #timerDriver: RuntimeTimerDriver
  #queueMachine = createQueueMachine()
  readonly #queue: RuntimeQueueItem<RuntimeDebugCommand>[] = []
  readonly #queueRunnerOptions!: Parameters<
    typeof processRuntimeQueueHead<RuntimeDebugCommand>
  >[0]

  constructor(
    public context: Context,
    public internalActions: AM = {} as AM,
    public outputActions: OAM = {} as OAM,
    options: RuntimeOptions = {},
  ) {
    for (const [name, value] of [
      ["maxCausalDepth", options.maxCausalDepth],
      ["maxItemsPerDrain", options.maxItemsPerDrain],
    ] as const) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
        throw new RangeError(`${name} must be a positive safe integer`)
      }
    }
    this.strict = options.strict === true || isStrictMode()
    this.machineId = options.machineId
    this.machineVersion = options.machineVersion
    if (this.strict) {
      validateIdentities(internalActions, "action")
      validateIdentities(outputActions, "output")
      if (
        hasGeneratedIdentity(context.currentState) ||
        !context.currentState.name
      ) {
        throw new Error("Strict mode requires an explicit ID for state.")
      }
    }
    this.#contract = options.contract
    this.#validateStateData = options.validateStateData === true
    this.#unhandledAction = options.unhandledAction ?? "ignore"
    this.#contractSchemaValidator = options.contractSchemaValidator
    this.#contractViolation =
      options.contractViolation ??
      (typeof process !== "undefined" &&
      process.env["NODE_ENV"] === "production"
        ? "ignore"
        : "warn")
    if (this.#validateStateData) {
      const state = context.currentState
      validateContractPayload(
        this.#contract?.states?.[state.name],
        state.data,
        `state ${state.name}`,
        this.#contractViolation,
        this.#contractSchemaValidator,
      )
    }
    const capabilityHandlers = createCapabilityRegistry(
      options.capabilityRequirements ?? [],
      options.capabilities ?? [],
      this.#contractViolation,
      this.#contractSchemaValidator,
    )
    for (const input of options.inputDefinitions ?? []) {
      if (this.#inputDefinitions.has(input.name)) {
        throw new Error(`Duplicate input "${input.name}"`)
      }
      this.#inputDefinitions.set(input.name, input)
      this.#uncontrolledInputs = {
        ...this.#uncontrolledInputs,
        [input.name]: input.defaultValue,
      }
    }
    setContextInputDefinitions(context, this.#inputDefinitions)
    if (
      options.inputDefinitions !== undefined ||
      options.inputs !== undefined
    ) {
      this.#applyInputs(options.inputs ?? {}, true, false)
    }
    this.#validActions = Object.keys(internalActions).reduce(
      (sum, action) => sum.add(action.toLowerCase()),
      new Set<string>(),
    )
    this.#asyncDriver = options.asyncDriver ?? createDefaultAsyncDriver()
    this.clients = options.clients ?? {}
    this.#lastContextState = context.currentState as RuntimeState | undefined
    this.#lastTransitionState = context.currentState as RuntimeState | undefined
    this.#timerDriver = options.timerDriver ?? createDefaultTimerDriver()

    if (options.monitor) {
      this.#monitors.add(options.monitor)
    }

    this.#modules = createRuntimeModules<ReturnType<OAM[keyof OAM]>>({
      actionCommand,
      capabilityHandlers,
      asyncDriver: this.#asyncDriver,
      ...(options.browserDriver === undefined
        ? {}
        : { browserDriver: options.browserDriver }),
      ...(options.defaultDomQueryScope === undefined
        ? {}
        : { defaultDomQueryScope: options.defaultDomQueryScope }),
      currentState: () => this.context.currentState as RuntimeState | undefined,
      ...(options.debugLabel === undefined
        ? {}
        : { debugLabel: options.debugLabel }),
      commandHandlers: options.commandHandlers ?? {},
      emitMonitor: event => this.#emitMonitor(event),
      emitOutput: output => {
        validateContractPayload(
          this.#contract?.outputs?.[output.type],
          output.payload,
          `output ${output.type}`,
          this.#contractViolation,
          this.#contractSchemaValidator,
        )
        if (this.#monitors.size > 0) {
          this.#emitMonitor({
            output,
            type: "output-emitted",
          })
        }

        this.#compositionBridge?.output(this, output, this.#compositionBranch)

        if (options.outputDelivery !== "inline") {
          let root = this.#executingItem
          while (root?.parent) root = root.parent
          this.#pendingOutputs.push({
            output,
            root,
            branch: this.#compositionBranch,
          })
          if (
            !this.#compositionBridge &&
            !root &&
            canQueueStartProcessing(this.#queueMachine)
          ) {
            this.#queueMachine = startQueueProcessing(this.#queueMachine)
            void this.#processQueueHead()
          }
        } else {
          this.#deliverOutput(output)
        }
      },
      getContext: () => this.context,
      handleGoBack: () => this.#handleGoBack(),
      missingCommandHandlerPolicy: options.commandMissingHandler ?? "noop",
      runAction: action => {
        const pending = this.run(action)
        const bridge = this.#compositionBridge
        if (bridge) void pending.catch(bridge.report)
        return pending
      },
      runBackgroundAction: action => {
        const pending = this.run(action)
        const bridge = this.#compositionBridge
        return bridge ? pending.catch(bridge.report) : pending
      },
      runtime: this as Runtime<any, any>,
      timerDriver: this.#timerDriver,
    })
    this.#effectHandlers = this.#modules.effectHandlers

    this.#queueRunnerOptions = {
      actionType: command =>
        command.kind === "action" ? command.action.type : undefined,
      executeCommand: item => {
        this.#executingItem = item
        try {
          return this.#executeCommand(item.item)
        } finally {
          this.#executingItem = undefined
        }
      },
      failurePolicy: options.queueFailurePolicy ?? "isolate-branch",
      maxCausalDepth: options.maxCausalDepth ?? 1000,
      maxItemsPerDrain: options.maxItemsPerDrain ?? 10000,
      onBeforeAwait: item => {
        const roots = new Set(
          [item, ...this.#queue].map(queued => {
            while (queued.parent) queued = queued.parent
            return queued
          }),
        )
        while (this.#pendingOutputs.length > 0) {
          const entry = this.#pendingOutputs[0]!
          if (entry.root && roots.has(entry.root)) break
          this.#pendingOutputs.shift()
          this.#deliverOutput(entry.output)
        }
      },
      onCommandCompleted: (command, generatedCommands) => {
        this.#detectTransition()

        if (this.#monitors.size > 0) {
          this.#emitMonitor({
            command,
            generatedCommands,
            type: "command-completed",
          })
        }
      },
      onCommandStarted: (command, queueSize) => {
        this.#validateCurrentState()

        if (
          command.kind === "action" &&
          !LIFECYCLE_ACTION_TYPES.has(command.action.type)
        ) {
          this.#actionInFlight = command.action
        }

        if (this.#monitors.size > 0) {
          this.#emitMonitor({
            command,
            queueSize,
            type: "command-started",
          })
        }
      },
      onQueueEmpty: () => {
        this.#flushOutputs()
        if (this.#queue.length > 0 || this.#pendingOutputs.length > 0)
          return false
        this.#queueMachine = stopQueueProcessing(this.#queueMachine)
        return true
      },
      onRuntimeError: (command, error) => {
        if (this.#monitors.size > 0) {
          if (error instanceof ProcessingLimitError) {
            this.#emitMonitor({ error, type: "processing-limit" })
          }
          this.#emitMonitor({
            command,
            error,
            type: "runtime-error",
          })
        }
      },
      onQueueFailure: (failed, cause, dropped, retained) => {
        const roots = new Set(
          [failed, ...dropped].map(item => {
            while (item.parent) item = item.parent
            return item
          }),
        )
        const withheld = this.#pendingOutputs.filter(
          entry => entry.root !== undefined && roots.has(entry.root),
        )
        for (const entry of withheld) {
          this.#pendingOutputs.splice(this.#pendingOutputs.indexOf(entry), 1)
          this.#emitMonitor({
            type: "output-withheld",
            output: entry.output,
            error: cause,
          })
        }
        if (this.#monitors.size === 0) return
        const info = (item: RuntimeQueueItem<RuntimeDebugCommand>) => ({
          command: item.item,
          id: item.id,
          parentId: item.parent?.id,
        })
        const causeChain = []
        let current: RuntimeQueueItem<RuntimeDebugCommand> | undefined = failed
        while (current) {
          causeChain.unshift(info(current))
          current = current.parent
        }
        this.#emitMonitor({
          failure: {
            cause,
            causeChain,
            dropped: dropped.map(info),
            failed: info(failed),
          },
          type: "queue-failure",
        })
        if (retained.length > 0) {
          this.#emitMonitor({
            items: retained.map(info),
            type: "queue-work-retained",
          })
        }
      },
      queue: this.#queue,
      toQueueItems: (commands, parent) =>
        this.#commandsToQueueItems(commands, parent),
    }
  }

  currentState(): RuntimeState {
    return this.context.currentState as RuntimeState
  }

  setInputs(inputs: InputValues): void {
    this.#applyInputs(inputs, false, true)
  }

  get controlledInputs(): InputValues {
    return this.#controlledInputs
  }

  get uncontrolledInputs(): InputValues {
    return this.#uncontrolledInputs
  }

  getPendingTimers(): Array<{ id: string; delay: number; remaining: number }> {
    return this.#modules.getPendingTimers()
  }

  restoreTimers(
    timers: ReadonlyArray<{ id: string; delay: number; remaining: number }>,
  ): void {
    this.#modules.restoreTimers(timers)
  }

  previewInputs(inputs: InputValues): InputValues {
    return { ...this.#uncontrolledInputs, ...inputs }
  }

  setInput<Value>(input: Input<Value>, value: NoInfer<Value>): void {
    this.#assertInputToken(input)
    this.setInputs({ [input.name]: value })
  }

  replaceInputs(inputs: InputValues): void {
    this.#applyInputs(inputs, true, true)
  }

  restoreInputs(controlled: InputValues, uncontrolled: InputValues): void {
    Object.keys(controlled).forEach(name => this.#assertInput(name))
    Object.keys(uncontrolled).forEach(name => this.#assertInput(name))
    this.#controlledInputs = { ...controlled }
    this.#uncontrolledInputs = { ...uncontrolled }
    setContextInputs(this.context, { ...uncontrolled, ...controlled })
  }

  onInputChange<Value>(
    input: Input<Value>,
    listener: (value: Value) => void,
  ): () => void {
    this.#assertInputToken(input)
    const listeners = this.#inputListeners.get(input.name) ?? new Set()
    const wrapped = (value: unknown) => listener(value as Value)
    listeners.add(wrapped)
    this.#inputListeners.set(input.name, listeners)
    return () => listeners.delete(wrapped)
  }

  requestInputChange<Value>(input: Input<Value>, value: NoInfer<Value>): void {
    this.#assertInputToken(input)
    this.#validateInputs({ ...this.context.inputs, [input.name]: value })
    if (!Object.hasOwn(this.#controlledInputs, input.name)) {
      const previous = this.context.inputs[input.name]
      const next = { ...this.#uncontrolledInputs, [input.name]: value }
      const effective = { ...next, ...this.#controlledInputs }
      this.#uncontrolledInputs = next
      setContextInputs(this.context, effective)
      if (!Object.is(previous, value)) {
        if (!this.#executingItem) this.#contextDidChange()
        this.#announceInputChange({ name: input.name, value, previous })
      }
    }
    this.#inputListeners.get(input.name)?.forEach(listener => listener(value))
  }

  #assertInput(name: string): void {
    if (!this.#inputDefinitions.has(name)) {
      throw new Error(`Input "${name}" is not declared`)
    }
  }

  #announceInputChange(payload: Parameters<typeof inputChanged>[0]): void {
    const action = inputChanged(payload)
    if (this.currentState()[STATE_ACTION_MATCHER]?.(action) !== true) return
    void this.run(action)
  }

  #assertInputToken(input: Input<unknown>): void {
    if (this.#inputDefinitions.get(input.name) !== input) {
      throw new Error(`Input "${input.name}" is not declared`)
    }
  }

  #validateInputs(inputs: InputValues): void {
    validateContractPayload(
      this.#contract?.input,
      inputs,
      "input",
      this.#contractViolation,
      this.#contractSchemaValidator,
    )
  }

  #applyInputs(inputs: InputValues, replace: boolean, notify: boolean): void {
    Object.keys(inputs).forEach(name => this.#assertInput(name))
    const controlled = replace
      ? { ...inputs }
      : { ...this.#controlledInputs, ...inputs }
    this.#inputDefinitions.forEach(input => {
      if (input.required && !Object.hasOwn(controlled, input.name)) {
        throw new Error(`Input "${input.name}" requires a host binding`)
      }
    })
    const effective = { ...this.#uncontrolledInputs, ...controlled }
    this.#validateInputs(effective)
    const previous = this.context.inputs
    const changed =
      Object.keys(effective).some(
        key =>
          !Object.hasOwn(previous, key) ||
          !Object.is(previous[key], effective[key]),
      ) || Object.keys(previous).some(key => !Object.hasOwn(effective, key))
    this.#controlledInputs = controlled
    if (changed) {
      setContextInputs(this.context, effective)
      if (notify) {
        this.#contextDidChange()
        Object.keys(effective).forEach(name => {
          if (
            !Object.is(previous[name], effective[name]) &&
            (!replace ||
              Object.hasOwn(inputs, name) ||
              !Object.hasOwn(previous, name))
          ) {
            this.#announceInputChange({
              name,
              value: effective[name],
              previous: previous[name],
            })
          }
        })
        Object.keys(previous).forEach(name => {
          if (
            !Object.hasOwn(effective, name) &&
            !Object.is(previous[name], effective[name])
          ) {
            this.#announceInputChange({
              name,
              value: undefined,
              previous: previous[name],
            })
          }
        })
      }
    }
  }

  currentHistory() {
    return this.context.history
  }

  currentStatePath(options?: StatePathOptions): string {
    return getStatePath(this.currentState(), options)
  }

  lastAction(): RuntimeAction | undefined {
    return this.#lastAction
  }

  getVisitedStateNames(options?: StatePathOptions): string[] {
    return this.context.history
      .toArray()
      .reverse()
      .map(state => getStatePath(state, options))
  }

  getFlow(separator = ","): string {
    return this.getVisitedStateNames().join(separator)
  }

  onTransition(fn: TransitionSubscriber): () => void {
    this.#transitionSubscribers.add(fn)

    return () => this.#transitionSubscribers.delete(fn)
  }

  onPathTransition(
    fn: PathTransitionSubscriber,
    options?: StatePathOptions,
  ): () => void {
    const registration: PathTransitionRegistration = {
      listener: fn,
      separator: options?.separator,
      previousPath: this.currentStatePath(options),
      previousState: this.currentState(),
    }

    this.#pathTransitionSubscribers.add(registration)

    return () => this.#pathTransitionSubscribers.delete(registration)
  }

  onContextChange(fn: ContextChangeSubscriber): () => void {
    this.#contextChangeSubscribers.add(fn)

    return () => this.#contextChangeSubscribers.delete(fn)
  }

  subscribeGuard(
    guard: (context: Context) => boolean,
    listener: (next: boolean, previous: boolean | undefined) => void,
    options?: { emitInitial?: boolean },
  ): () => void {
    let previous = guard(this.context)
    if (options?.emitInitial === true) listener(previous, undefined)
    return this.onContextChange(context => {
      const next = guard(context)
      if (next === previous) return
      const prior = previous
      previous = next
      listener(next, prior)
    })
  }

  subscribeSelector<W extends SelectorWhen, R>(
    selector: StateSelector<W, R>,
    listener: (next: R | undefined, previous: R | undefined) => void,
    options?: SubscribeSelectorOptions<R>,
  ): () => void {
    const equalityFn = options?.equalityFn ?? selector.equalityFn ?? Object.is

    const evaluate = (): R | undefined =>
      runStateSelector(selector, this.currentState(), this.context)

    let previous = evaluate()

    if (options?.emitInitial === true) {
      listener(previous, undefined)
    }

    return this.onContextChange(() => {
      const next = evaluate()

      if (equalityFn(previous, next)) {
        return
      }

      const prior = previous
      previous = next
      listener(next, prior)
    })
  }

  onOutput(fn: OutputSubscriber<OAM>): () => void {
    this.#outputSubscribers.add(fn)

    return () => this.#outputSubscribers.delete(fn)
  }

  onOutputType<OA extends ReturnType<OAM[keyof OAM]>, T extends OA["type"]>(
    type: T,
    handler: (
      payload: Extract<OA, { type: T }>["payload"],
    ) => void | Promise<void>,
  ): () => void {
    return this.onOutput(async output => {
      if (output.type === type) {
        await handler((output as Extract<OA, { type: T }>).payload)
      }
    })
  }

  connectOutputChannel<
    Handlers extends OutputChannelHandlers<RuntimeOutputAction<OAM>>,
  >(handlers: Handlers): () => void {
    const typedHandlers = handlers as unknown as RuntimeOutputChannelHandlers

    return this.onOutput(async output => {
      const separatorIndex = output.type.indexOf(".")

      if (separatorIndex < 1 || separatorIndex === output.type.length - 1) {
        return
      }

      const channel = output.type.slice(0, separatorIndex)
      const commandType = output.type.slice(separatorIndex + 1)
      const channelHandlers = typedHandlers[channel]

      if (channelHandlers === undefined) {
        return
      }

      const commandHandler = channelHandlers[commandType]

      if (commandHandler === undefined) {
        return
      }

      await commandHandler(output.payload)
    })
  }

  onDisconnect(fn: () => void): () => void {
    this.#disconnectSubscribers.add(fn)

    return () => this.#disconnectSubscribers.delete(fn)
  }

  addMonitor(fn: RuntimeMonitor): () => void {
    this.#monitors.add(fn)

    return () => this.#monitors.delete(fn)
  }

  respondToOutput<
    OA extends ReturnType<OAM[keyof OAM]>,
    T extends OA["type"],
    A extends ReturnType<AM[keyof AM]>,
  >(
    type: T,
    handler: (
      payload: Extract<OA, { type: T }>["payload"],
    ) => Promise<A> | A | void,
  ): () => void {
    return this.onOutput(async output => {
      if (output.type === type) {
        const maybeAction = await handler(
          (output as Extract<OA, { type: T }>).payload,
        )

        if (maybeAction) {
          await this.run(maybeAction)
        }
      }
    })
  }

  waitUntil<T>(matcher: Matcher<T>, options?: WaitUntilOptions): Promise<T> {
    return waitUntil<T>(
      {
        currentState: () =>
          this.context.currentState as RuntimeState | undefined,
        emitMonitor: event => this.#emitMonitor(event),
        onContextChange: fn => this.onContextChange(fn),
        onDisconnect: fn => this.onDisconnect(fn),
        onOutput: fn => this.onOutput(fn),
      },
      matcher,
      options,
    )
  }

  waitUntilState<S extends BoundStateFn<any, any, any>>(
    matcher: S | Matcher<ReturnType<S>>,
    options?: WaitUntilOptions,
  ): Promise<ReturnType<S>> {
    return this.waitUntil(coerceStateMatcher(matcher), options)
  }

  waitUntilOutput<T>(
    matcher:
      | { is(action: RuntimeAction): boolean }
      | Record<string, (action: any) => T | undefined>
      | ((output: RuntimeAction) => T | undefined)
      | Matcher<T>,
    options?: WaitUntilOptions,
  ): Promise<T> {
    return this.waitUntil(coerceOutputMatcher(matcher as never), options)
  }

  runUntil<T>(
    action: RuntimeAction,
    matcher: Matcher<T>,
    options?: WaitUntilOptions,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      // subscribe synchronously before dispatching the action
      this.waitUntil(matcher, options).then(resolve, reject)
      this.run(action).catch(reject)
    })
  }

  disconnect(): void {
    this.#compositionBridge?.detach(this)
    this.#compositionBridge = undefined
    this.#modules.disconnect()
    this.#contextChangeSubscribers.clear()
    this.#transitionSubscribers.clear()
    this.#pathTransitionSubscribers.clear()
    this.#outputSubscribers.clear()
    this.#inputListeners.clear()

    this.#disconnectSubscribers.forEach(disconnect => {
      disconnect()
    })
    this.#disconnectSubscribers.clear()
  }

  getDiagnosticsSnapshot(): RuntimeDiagnosticsSnapshot {
    return this.#modules.getDiagnostics()
  }

  flushAsync(
    asyncId: string,
    options?: FlushAsyncOptions,
  ): Promise<FlushAsyncOutcome> {
    return this.#modules.flushAsync(asyncId, options)
  }

  hasPendingAsync(asyncId: string): boolean {
    return this.#modules.hasPendingAsync(asyncId)
  }

  getPendingAsyncCount(): number {
    return this.#modules.getPendingAsyncCount()
  }

  getPendingAsync(asyncId: string): PendingAsyncSnapshot | undefined {
    return this.#modules.getPendingAsync(asyncId)
  }

  assertCleanTeardown(options: RuntimeAssertCleanTeardownOptions = {}): void {
    const diagnostics = this.getDiagnosticsSnapshot()
    const allow = options.allow ?? {}

    const failingBuckets = (
      Object.keys(diagnostics) as Array<keyof RuntimeDiagnosticsSnapshot>
    )
      .filter(bucket => allow[bucket] !== true)
      .filter(bucket => diagnostics[bucket].length > 0)

    if (failingBuckets.length === 0) {
      return
    }

    const details = failingBuckets
      .map(bucket => {
        const entries = diagnostics[bucket]

        return `${bucket}: ${entries.length} active (${JSON.stringify(entries.slice(0, 5))})`
      })
      .join("; ")

    throw new Error(`Runtime teardown is not clean. ${details}`)
  }

  canHandle(action: RuntimeAction): boolean {
    return this.#validActions.has(action.type.toLowerCase())
  }

  bindActions<PM = PromiseBoundActions<AM>>(actions: AM): PM {
    const boundActions = {} as PromiseBoundActions<AM>

    ;(Object.keys(actions) as Array<keyof AM>).forEach(key => {
      const actionCreator = actions[key]

      if (!actionCreator) {
        return
      }

      boundActions[key] = ((...args: Parameters<typeof actionCreator>) => {
        const promise = this.run(actionCreator(...args))

        return {
          asPromise: () => promise,
        }
      }) as PromiseBoundActions<AM>[typeof key]
    })

    return boundActions as PM
  }

  async run(action: RuntimeAction): Promise<void> {
    if (this.#compositionBridge) {
      await this.#compositionBridge.dispatch(this, action)
      return
    }

    await this.#enqueueAction(action)
    this.#contextDidChange(action)
  }

  /**
   * Dispatch with an immediate outcome. Pending work still runs to completion;
   * use run() instead when completion or rejection must be awaited.
   */
  dispatch(action: RuntimeAction): RuntimeDispatchResult {
    const observation: RuntimeDispatchObservation = {
      matched: true,
    }
    const bridge = this.#compositionBridge
    if (bridge) {
      void bridge.dispatch(this, action, observation).catch(bridge.report)
      return this.#dispatchResult(observation)
    }

    const promise = this.#enqueueAction(action, observation)
    // Queue failures are reported through runtime-error / queue-failure monitors.
    // Observe rejection even when the caller only needs a native-event decision.
    void promise.then(
      () => {
        try {
          this.#contextDidChange(action)
        } catch (error) {
          this.#queueRunnerOptions.onRuntimeError(actionCommand(action), error)
        }
      },
      () => undefined,
    )
    return this.#dispatchResult(observation)
  }

  #dispatchResult(
    observation: RuntimeDispatchObservation,
  ): RuntimeDispatchResult {
    const status = observation.branch?.status ?? "failed"
    return {
      status:
        status === "completed"
          ? observation.matched
            ? "handled"
            : "unhandled"
          : status,
      state: this.currentState(),
    }
  }

  #enqueueAction(
    action: RuntimeAction,
    observation?: RuntimeDispatchObservation,
  ): Promise<void> {
    return this.#enqueueCommand(toRuntimeCommand(action), observation)
  }

  #enqueueCommand(
    command: RuntimeDebugCommand,
    observation?: RuntimeDispatchObservation,
  ): Promise<void> {
    const promise = new Promise<void>((resolve, reject) => {
      const item = createQueueItem(command, resolve, reject)
      if (observation) {
        observation.branch = item.branch
        this.#dispatches.set(item, observation)
      }
      this.#queue.push(item)

      if (this.#monitors.size > 0 && command.kind === "action") {
        this.#emitMonitor({
          action: command.action,
          queueSize: this.#queue.length,
          type: "action-enqueued",
        })
      }
    })

    if (canQueueStartProcessing(this.#queueMachine)) {
      this.#queueMachine = startQueueProcessing(this.#queueMachine)
      void this.#processQueueHead()
    }

    return promise
  }

  async runAndSelect<W extends SelectorWhen, R>(
    action: RuntimeAction,
    selector: StateSelector<W, R>,
  ): Promise<R | undefined>

  async runAndSelect<R>(
    action: RuntimeAction,
    select: (state: RuntimeState, context: Context) => R,
  ): Promise<R>

  async runAndSelect<W extends SelectorWhen, R>(
    action: RuntimeAction,
    selectOrSelector:
      | StateSelector<W, R>
      | ((state: RuntimeState, context: Context) => R),
  ): Promise<R | undefined> {
    await this.run(action)

    const currentState = this.currentState()

    if (typeof selectOrSelector === "function") {
      return selectOrSelector(currentState, this.context)
    }

    return runStateSelector(selectOrSelector, currentState, this.context)
  }

  async #processQueueHead(): Promise<void> {
    await processRuntimeQueueHead(this.#queueRunnerOptions)
  }

  [COMPOSITION_BRIDGE] = {
    attach: (bridge: CompositionBridge) => {
      if (this.#compositionBridge) {
        throw new Error("Runtime already belongs to a composition")
      }
      this.#compositionBridge = bridge
    },
    execute: (
      command: RuntimeDebugCommand,
      observation?: RuntimeDispatchObservation,
      branch?: RuntimeQueueBranch,
    ) => {
      const previousBranch = this.#compositionBranch
      this.#compositionDispatch = observation
      this.#compositionBranch = branch
      try {
        return this.#executeCommand(command)
      } finally {
        this.#compositionDispatch = undefined
        this.#compositionBranch = previousBranch
      }
    },
    run: async (
      command: RuntimeDebugCommand,
      observation?: RuntimeDispatchObservation,
      branch?: RuntimeQueueBranch,
    ) => {
      const previousBranch = this.#compositionBranch
      this.#compositionDispatch = observation
      this.#compositionBranch = branch
      try {
        await this.#enqueueCommand(command, observation)
      } finally {
        this.#compositionDispatch = undefined
        this.#compositionBranch = previousBranch
      }
    },
    started: (command: RuntimeDebugCommand, queueSize: number) =>
      this.#queueRunnerOptions.onCommandStarted(command, queueSize),
    completed: (
      command: RuntimeDebugCommand,
      generated: RuntimeDebugCommand[],
    ) => this.#queueRunnerOptions.onCommandCompleted(command, generated),
    failed: (command: RuntimeDebugCommand, error: unknown) =>
      this.#queueRunnerOptions.onRuntimeError(command, error),
    flushOutputs: (activeBranches: ReadonlySet<RuntimeQueueBranch>) =>
      this.#flushComposedOutputs(activeBranches),
    withholdOutputs: (branch: RuntimeQueueBranch, error: unknown) =>
      this.#withholdComposedOutputs(branch, error),
    notify: (action?: RuntimeAction) => this.#contextDidChange(action),
  }

  #executeCommand(
    item: RuntimeQueueItem<RuntimeDebugCommand>["item"],
  ): RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]> {
    if (item.kind === "action") {
      return this.#executeAction(item.action)
    }

    if (item.kind === "state") {
      return this.#handleState(item.state)
    }

    if (item.kind === "effect") {
      return this.#handleEffectItem(item.effect)
    }

    throw new UnknownStateReturnType(item)
  }

  #handleEffectItem(
    item: Effect<unknown>,
  ): RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]> {
    if (this.strict) {
      const data = item.data
      if (
        item.label === "output" &&
        (typeof data !== "object" ||
          data === null ||
          hasGeneratedIdentity(data) ||
          !("type" in data) ||
          !data.type)
      ) {
        throw new Error("Strict mode requires an explicit ID for output.")
      }
      if (
        (item.label === "startAsync" || item.label === "debounceAsync") &&
        (typeof data !== "object" ||
          data === null ||
          !("asyncId" in data) ||
          !data.asyncId)
      ) {
        throw new Error("Strict mode requires an explicit ID for async job.")
      }
      if (
        (item.label === "startTimer" || item.label === "restartTimer") &&
        (typeof data !== "object" ||
          data === null ||
          !("timeoutId" in data) ||
          !data.timeoutId)
      ) {
        throw new Error("Strict mode requires an explicit ID for timer.")
      }
      if (
        (item.label === "startInterval" || item.label === "restartInterval") &&
        (typeof data !== "object" ||
          data === null ||
          !("intervalId" in data) ||
          !data.intervalId)
      ) {
        throw new Error("Strict mode requires an explicit ID for interval.")
      }
    }
    return dispatchEffect(item, {
      registry: this.#effectHandlers,
      runEffect: effectItem => this.#runEffect(effectItem),
    })
  }

  #commandsToQueueItems(
    commands: RuntimeDebugCommand[],
    parent: RuntimeQueueItem<RuntimeDebugCommand>,
  ): {
    items: RuntimeQueueItem<RuntimeDebugCommand>[]
    promise: Promise<void[]>
  } {
    return queueItemsFromCommands(commands, parent)
  }

  #detectTransition() {
    const currentState = this.currentState()
    const previousState = this.#lastTransitionState

    if (previousState?.name === currentState.name) {
      return
    }

    this.#lastTransitionState = currentState

    if (this.#transitionSubscribers.size === 0) {
      return
    }

    const action = this.#actionInFlight

    this.#transitionSubscribers.forEach(sub =>
      sub({ action, previousState, state: currentState }),
    )
  }

  #contextDidChange(action?: RuntimeAction) {
    const currentState = this.currentState()
    const previousState = this.#lastContextState

    if (action) {
      this.#lastAction = action
    }

    if (this.#monitors.size > 0) {
      this.#emitMonitor({
        context: this.context,
        currentState,
        previousState,
        type: "context-changed",
      })
    }

    this.#lastContextState = currentState

    this.#contextChangeSubscribers.forEach(sub => sub(this.context))

    this.#detectPathTransitions(currentState, action)
  }

  #detectPathTransitions(
    currentState: RuntimeState,
    action: RuntimeAction | undefined,
  ) {
    if (this.#pathTransitionSubscribers.size === 0) {
      return
    }

    this.#pathTransitionSubscribers.forEach(registration => {
      const path = getStatePath(
        currentState,
        registration.separator === undefined
          ? undefined
          : { separator: registration.separator },
      )

      if (path === registration.previousPath) {
        return
      }

      const previousPath = registration.previousPath
      const previousState = registration.previousState

      registration.previousPath = path
      registration.previousState = currentState

      registration.listener({
        action,
        path,
        previousPath,
        previousState,
        state: currentState,
      })
    })
  }

  #emitMonitor(event: RuntimeDebugEvent) {
    if (this.#monitors.size === 0) {
      return
    }

    this.#monitors.forEach(monitor => {
      monitor(event)
    })
  }

  #flushOutputs() {
    const outputs = this.#pendingOutputs.splice(0)
    outputs.forEach(({ output }) => this.#deliverOutput(output))
  }

  #flushComposedOutputs(activeBranches: ReadonlySet<RuntimeQueueBranch>) {
    while (this.#pendingOutputs.length > 0) {
      const entry = this.#pendingOutputs[0]!
      if (
        entry.branch
          ? activeBranches.has(entry.branch)
          : activeBranches.size > 0
      ) {
        break
      }
      this.#pendingOutputs.shift()
      this.#deliverOutput(entry.output)
    }
  }

  #withholdComposedOutputs(branch: RuntimeQueueBranch, error: unknown) {
    const withheld = this.#pendingOutputs.filter(
      entry => entry.branch === branch,
    )
    withheld.forEach(entry => {
      this.#pendingOutputs.splice(this.#pendingOutputs.indexOf(entry), 1)
      this.#emitMonitor({
        type: "output-withheld",
        output: entry.output,
        error,
      })
    })
  }

  #deliverOutput(output: ReturnType<OAM[keyof OAM]>) {
    const report = (error: unknown) =>
      this.#emitMonitor({ type: "output-subscriber-error", output, error })
    this.#outputSubscribers.forEach(subscriber => {
      try {
        const result = subscriber(output)
        if (result !== undefined) void Promise.resolve(result).catch(report)
      } catch (error) {
        report(error)
      }
    })
  }

  #validateCurrentState() {
    const runCurrentState = this.currentState()

    if (!runCurrentState) {
      throw new Error(
        `Fizz could not find current state to run action on. History: ${JSON.stringify(
          this.currentHistory()
            .toArray()
            .map(({ name }) => name)
            .join(" -> "),
        )}`,
      )
    }
  }

  #runEffect(effectItem: Effect<unknown>) {
    effectItem.executor(this.context)
  }

  #executeAction<A extends RuntimeAction>(
    action: A,
  ): RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]> {
    if (this.strict && (hasGeneratedIdentity(action) || !action.type)) {
      throw new Error("Strict mode requires an explicit ID for action.")
    }
    validateContractPayload(
      this.#contract?.actions?.[action.type],
      action.payload,
      `action ${action.type}`,
      this.#contractViolation,
      this.#contractSchemaValidator,
    )
    if (
      action.type === enter.type &&
      !this.#queueMachine.hasEnteredInitialState
    ) {
      this.#queueMachine = markQueueEnteredInitialState(this.#queueMachine)

      return [actionCommand(beforeEnter(this)), actionCommand(action)]
    }

    const targetState = this.context.currentState as RuntimeState | undefined

    if (!targetState) {
      throw new MissingCurrentState("Must provide a current state")
    }

    const matched = targetState[STATE_ACTION_MATCHER]?.(action) !== false
    const observation = this.#executingItem
      ? this.#dispatches.get(this.#executingItem)
      : this.#compositionDispatch
    if (observation) observation.matched = matched
    if (!LIFECYCLE_ACTION_TYPES.has(action.type) && !matched) {
      this.#emitMonitor({
        type: "action-unhandled",
        action,
        state: targetState,
      })
      const message = `Unhandled action "${action.type}" in state "${targetState.name}"`
      if (this.#unhandledAction === "throw") throw new Error(message)
      if (this.#unhandledAction === "warn") console.warn(message)
    }

    const result = targetState.executor(action, this)

    if (
      result !== null &&
      typeof result === "object" &&
      typeof (result as { then?: unknown }).then === "function"
    ) {
      return (result as Promise<unknown>).then(resolved =>
        commandsFromStateReturns(toCommandStateReturns(resolved)),
      )
    }

    return commandsFromStateReturns(toCommandStateReturns(result))
  }

  #handleState(targetState: RuntimeState): RuntimeDebugCommand[] {
    if (
      this.strict &&
      (hasGeneratedIdentity(targetState) || !targetState.name)
    ) {
      throw new Error("Strict mode requires an explicit ID for state.")
    }
    if (this.#validateStateData) {
      validateContractPayload(
        this.#contract?.states?.[targetState.name],
        targetState.data,
        `state ${targetState.name}`,
        this.#contractViolation,
        this.#contractSchemaValidator,
      )
    }
    return buildStateTransitionCommands({
      actionCommand,
      context: this.context,
      effectCommand,
      prepareForTransition: nextState =>
        this.#modules.prepareForTransition(nextState),
      runtime: this,
      targetState,
    })
  }

  #handleGoBack(): RuntimeDebugCommand[] {
    return buildGoBackCommands({
      actionCommand,
      context: this.context,
      effectCommand,
      prepareForGoBack: () => this.#modules.prepareForGoBack(),
      runtime: this,
    })
  }
}

const splitCreateRuntimeOptions = (options: CreateRuntimeOptions = {}) => {
  const context: RuntimeContextOptions = {}
  const runtime: RuntimeOptions = {}
  if (options.capabilities !== undefined)
    runtime.capabilities = options.capabilities
  if (options.capabilityRequirements !== undefined) {
    runtime.capabilityRequirements = options.capabilityRequirements
  }

  if (options.customLogger) {
    context.customLogger = options.customLogger
  }

  if ("enableLogging" in options) {
    context.enableLogging = options.enableLogging
  }

  if ("maxHistory" in options) {
    context.maxHistory = options.maxHistory
  }

  if (options.asyncDriver) {
    runtime.asyncDriver = options.asyncDriver
  }

  if (options.browserDriver) {
    runtime.browserDriver = options.browserDriver
  }

  if (options.defaultDomQueryScope) {
    runtime.defaultDomQueryScope = options.defaultDomQueryScope
  }

  if (options.commandHandlers) {
    runtime.commandHandlers = options.commandHandlers
  }

  if (options.commandMissingHandler) {
    runtime.commandMissingHandler = options.commandMissingHandler
  }

  if (options.clients) {
    runtime.clients = options.clients
  }
  if (options.inputs !== undefined) runtime.inputs = options.inputs

  if (options.contractSchemaValidator) {
    runtime.contractSchemaValidator = options.contractSchemaValidator
  }

  if (options.contractViolation) {
    runtime.contractViolation = options.contractViolation
  }

  if (options.validateStateData !== undefined) {
    runtime.validateStateData = options.validateStateData
  }

  if (options.debugLabel) {
    runtime.debugLabel = options.debugLabel
  }

  if (options.monitor) {
    runtime.monitor = options.monitor
  }

  if (options.maxCausalDepth !== undefined) {
    runtime.maxCausalDepth = options.maxCausalDepth
  }

  if (options.maxItemsPerDrain !== undefined) {
    runtime.maxItemsPerDrain = options.maxItemsPerDrain
  }

  if (options.outputDelivery) {
    runtime.outputDelivery = options.outputDelivery
  }

  if (options.queueFailurePolicy) {
    runtime.queueFailurePolicy = options.queueFailurePolicy
  }

  if (options.timerDriver) {
    runtime.timerDriver = options.timerDriver
  }

  if (options.unhandledAction) {
    runtime.unhandledAction = options.unhandledAction
  }

  return {
    context,
    runtime,
  }
}

export function createRuntime<
  SM extends RuntimeStateMap,
  AM extends RuntimeActionMap,
  OAM extends RuntimeActionMap,
  Selectors extends RuntimeMachineSelectors<SM> = Record<string, never>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, Selectors, Clients>,
  initialState: ReturnType<SM[keyof SM]>,
  options?: CreateRuntimeOptions & { clients?: Clients },
): Runtime<AM, OAM>

export function createRuntime<
  SM extends RuntimeStateMap,
  AM extends RuntimeActionMap,
  OAM extends RuntimeActionMap,
  Selectors extends RuntimeMachineSelectors<SM> = Record<string, never>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, Selectors, Clients>,
  initialState: ReturnType<SM[keyof SM]>,
  options?: CreateRuntimeOptions & { clients?: Clients },
): Runtime<AM, OAM> {
  if (!initialState) {
    throw new Error(
      "createRuntime(machine, initialState) requires an initial state",
    )
  }

  return createRuntimeFromHistory(machine, [initialState], options)
}

/**
 * Create a runtime seeded with a full state history (newest-first) instead
 * of a single initial state. Used by snapshot restore.
 */
export function createRuntimeFromHistory<
  SM extends RuntimeStateMap,
  AM extends RuntimeActionMap,
  OAM extends RuntimeActionMap,
  Selectors extends RuntimeMachineSelectors<SM> = Record<string, never>,
  Clients extends Record<string, unknown> = Record<string, unknown>,
>(
  machine: MachineDefinition<SM, AM, OAM, unknown, Selectors, Clients>,
  history: Array<ReturnType<SM[keyof SM]>>,
  options?: CreateRuntimeOptions & { clients?: Clients },
): Runtime<AM, OAM> {
  if (history.length === 0) {
    throw new Error(
      "createRuntimeFromHistory(machine, history) requires at least one state",
    )
  }

  const { context, runtime } = splitCreateRuntimeOptions(options)
  runtime.strict =
    machine.strict === true || options?.strict === true || isStrictMode()
  if (runtime.strict) {
    validateIdentities(machine.states, "state")
  }
  if (machine.id !== undefined) runtime.machineId = machine.id
  if (machine.version !== undefined) runtime.machineVersion = machine.version
  if (machine.contract) {
    runtime.contract = machine.contract
  }
  if (!runtime.contractSchemaValidator && machine.contractSchemaValidator) {
    runtime.contractSchemaValidator = machine.contractSchemaValidator
  }
  if (
    runtime.validateStateData === undefined &&
    machine.validateStateData !== undefined
  ) {
    runtime.validateStateData = machine.validateStateData
  }
  if (machine.inputs !== undefined) runtime.inputDefinitions = machine.inputs
  if (machine.capabilities !== undefined) {
    runtime.capabilityRequirements = machine.capabilities
  }

  return new Runtime(
    createInitialContext(history, context),
    (machine.actions ?? {}) as AM,
    (machine.outputActions ?? machine.outputs ?? {}) as OAM,
    machine.name === undefined
      ? runtime
      : {
          ...runtime,
          debugLabel: machine.name,
        },
  )
}
