import type { Action } from "./action.js"
import { enter } from "./action.js"
import type { InputValues } from "./inputs.js"
import type { CreateRuntimeOptions, Runtime } from "./runtime.js"
import { createRuntime, createRuntimeFromHistory } from "./runtime.js"
import type {
  CompositionBridge,
  CompositionRuntime,
  RuntimeDispatchObservation,
} from "./runtime/compositionBridge.js"
import { COMPOSITION_BRIDGE } from "./runtime/compositionBridge.js"
import { actionCommand } from "./runtime/runtimeCommandFactory.js"
import type {
  RuntimeAction,
  RuntimeDebugCommand,
  RuntimeQueueFailurePolicy,
  RuntimeState,
} from "./runtime/runtimeContracts.js"
import type { RuntimeQueueItem } from "./runtime/runtimeQueue.js"
import {
  createQueueItem,
  queueItemsFromCommands,
} from "./runtime/runtimeQueue.js"
import { processRuntimeQueueHead } from "./runtime/runtimeQueueRunner.js"
import type { RuntimeSnapshot } from "./snapshot.js"
import {
  assertSnapshotMachine,
  getSnapshot,
  rebuildSnapshotHistory,
} from "./snapshot.js"
import { isStateTransition, NESTED, PARALLEL_RUNTIMES } from "./state.js"

type Creator = ((...args: never[]) => Action<string, unknown>) & {
  type: string
}

type ConnectionOptions<Source extends Creator, Target extends Creator> = {
  filter?: (payload: ReturnType<Source>["payload"]) => boolean
} & (ReturnType<Source>["payload"] extends ReturnType<Target>["payload"]
  ? {
      map?: (
        payload: ReturnType<Source>["payload"],
      ) => ReturnType<Target>["payload"]
    }
  : {
      map: (
        payload: ReturnType<Source>["payload"],
      ) => ReturnType<Target>["payload"]
    })

export type CompositionConnection = {
  source: string
  output: string
  target: string
  action: string
  filter: boolean
  map: boolean
  route: (output: RuntimeAction) => RuntimeAction | undefined
}

export const connect = <Source extends Creator, Target extends Creator>(
  source: string,
  output: Source,
  target: string,
  action: Target,
  ...[
    options,
  ]: ReturnType<Source>["payload"] extends ReturnType<Target>["payload"]
    ? [options?: ConnectionOptions<Source, Target>]
    : [options: ConnectionOptions<Source, Target>]
): CompositionConnection => ({
  source,
  output: output.type,
  target,
  action: action.type,
  filter: options?.filter !== undefined,
  map: options?.map !== undefined,
  route: value => {
    if (value.type !== output.type) return undefined
    const payload = value.payload as ReturnType<Source>["payload"]
    if (options?.filter && !options.filter(payload)) return undefined
    const mapped = options?.map ? options.map(payload) : payload
    return action(mapped as never)
  },
})

type ChildRuntime = Runtime<
  Record<string, (...args: Array<unknown>) => Action<string, unknown>>,
  Record<string, (...args: Array<unknown>) => Action<string, unknown>>
>

type Child = {
  definition: string
  runtime: ChildRuntime
}

type DisconnectableRuntime = {
  currentState: () => { data: unknown }
  disconnect: () => void
}

const isDisconnectableRuntime = (
  value: unknown,
): value is DisconnectableRuntime =>
  typeof value === "object" &&
  value !== null &&
  "currentState" in value &&
  typeof value.currentState === "function" &&
  "disconnect" in value &&
  typeof value.disconnect === "function"

const disconnectChildren = (runtimes: ReadonlyArray<ChildRuntime>): void => {
  const errors: unknown[] = []
  const seen = new Set<DisconnectableRuntime>()
  const disconnect = (runtime: DisconnectableRuntime) => {
    if (seen.has(runtime)) return
    seen.add(runtime)
    const data = runtime.currentState().data
    if (typeof data === "object" && data !== null) {
      if (NESTED in data && isDisconnectableRuntime(data[NESTED])) {
        disconnect(data[NESTED])
      }
      if (PARALLEL_RUNTIMES in data) {
        const branches: unknown = data[PARALLEL_RUNTIMES]
        if (typeof branches === "object" && branches !== null) {
          Object.values(branches)
            .filter(isDisconnectableRuntime)
            .forEach(disconnect)
        }
      }
    }
    try {
      runtime.disconnect()
    } catch (error) {
      errors.push(error)
    }
  }
  runtimes.forEach(disconnect)
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1)
    throw new AggregateError(errors, "Child teardown failed")
}

type Command =
  | {
      kind: "runtime"
      runtime: ChildRuntime
      command: RuntimeDebugCommand
      connectedDelivery?: true
    }
  | { kind: "operation"; execute: () => Command[]; onFailure?: () => void }

export type CompositionSnapshot = {
  version: 1
  children: Array<{
    key: string
    definition: string
    snapshot: RuntimeSnapshot
  }>
}

export type CompositionMachine = Parameters<typeof assertSnapshotMachine>[0]

export type CompositionOptions<
  Machines extends Record<string, CompositionMachine>,
> = {
  machines: Machines
  connections?: ReadonlyArray<CompositionConnection>
  maxCausalDepth?: number
  maxItemsPerDrain?: number
  queueFailurePolicy?: RuntimeQueueFailurePolicy
  childOptions?: Omit<
    CreateRuntimeOptions,
    | "maxCausalDepth"
    | "maxItemsPerDrain"
    | "outputDelivery"
    | "queueFailurePolicy"
  >
  onError?: (error: unknown) => void
  concurrency?: "serial" | "per-child"
}

export type CompositionSpawnOptions = {
  inputs?: InputValues
}

export type CompositionRestoreOptions = {
  inputs?: Readonly<Record<string, InputValues>>
}

export const createComposition = <
  Machines extends Record<string, CompositionMachine>,
>(
  options: CompositionOptions<Machines>,
) => {
  for (const [name, value] of [
    ["maxCausalDepth", options.maxCausalDepth],
    ["maxItemsPerDrain", options.maxItemsPerDrain],
  ] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) {
      throw new RangeError(`${name} must be a positive safe integer`)
    }
  }
  if (
    options.concurrency === "per-child" &&
    (options.queueFailurePolicy ?? "isolate-branch") !== "isolate-branch"
  ) {
    throw new Error(
      'Per-child concurrency requires queueFailurePolicy "isolate-branch"',
    )
  }
  const children = new Map<string, Child>()
  const keys = new Map<CompositionRuntime, string>()
  const connections = [...(options.connections ?? [])]
  const queue: RuntimeQueueItem<Command>[] = []
  const dirty = new Map<ChildRuntime, RuntimeAction | undefined>()
  let processing = false
  let closed = false
  let notifyRetainedRoutes = false
  let generated: Command[] | undefined
  let restoringOutputs: Command[] | undefined

  const notifyChanges = () => {
    const pending = [...dirty]
    dirty.clear()
    pending.forEach(([runtime, action]) =>
      runtime[COMPOSITION_BRIDGE].notify(action),
    )
  }

  const observations = new WeakMap<
    RuntimeQueueItem<Command>,
    RuntimeDispatchObservation
  >()
  const lanes = new Map<ChildRuntime, Promise<void>>()
  const enqueue = (
    command: Command,
    observation?: RuntimeDispatchObservation,
  ): Promise<void> => {
    if (closed) return Promise.reject(new Error("Composition is disconnected"))
    if (options.concurrency === "per-child" && command.kind === "runtime") {
      if (!keys.has(command.runtime)) {
        return Promise.reject(new Error("Composition child is stopped"))
      }
      const previous = lanes.get(command.runtime) ?? Promise.resolve()
      const run = previous
        .catch(() => undefined)
        .then(async () => {
          dirty.set(
            command.runtime,
            command.command.kind === "action"
              ? command.command.action
              : dirty.get(command.runtime),
          )
          await command.runtime[COMPOSITION_BRIDGE].execute(
            command.command,
            observation,
            undefined,
          )
        })
      lanes.set(command.runtime, run)
      void run.finally(() => {
        if (lanes.get(command.runtime) === run) lanes.delete(command.runtime)
      })
      return run.then(() => notifyChanges())
    }
    const promise = new Promise<void>((resolve, reject) => {
      const item = createQueueItem(command, resolve, reject)
      if (observation) {
        observation.branch = item.branch
        observations.set(item, observation)
      }
      queue.push(item)
    })
    if (!processing) {
      processing = true
      void processRuntimeQueueHead({
        queue,
        failurePolicy: options.queueFailurePolicy ?? "isolate-branch",
        maxCausalDepth: options.maxCausalDepth ?? 1000,
        maxItemsPerDrain: options.maxItemsPerDrain ?? 10000,
        actionType: item =>
          item.kind === "runtime" && item.command.kind === "action"
            ? item.command.action.type
            : undefined,
        isFailureBoundary: item =>
          item.kind === "runtime" && item.connectedDelivery === true,
        executeCommand: item => {
          if (closed) throw new Error("Composition is disconnected")
          if (item.item.kind === "operation") return item.item.execute()
          const { runtime, command } = item.item
          if (!keys.has(runtime))
            throw new Error("Composition child is stopped")
          dirty.set(
            runtime,
            command.kind === "action" ? command.action : dirty.get(runtime),
          )
          const outputs: Command[] = []
          generated = outputs
          let result: RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]>
          try {
            result = runtime[COMPOSITION_BRIDGE].execute(
              command,
              observations.get(item),
              item.branch,
            )
          } finally {
            generated = undefined
          }
          const wrap = (commands: RuntimeDebugCommand[]) => [
            ...commands.map(
              next =>
                ({ kind: "runtime", runtime, command: next }) satisfies Command,
            ),
            ...outputs,
          ]
          return result instanceof Promise ? result.then(wrap) : wrap(result)
        },
        onCommandCompleted: (item, generatedCommands) => {
          if (item.kind !== "runtime") return
          item.runtime[COMPOSITION_BRIDGE].completed(
            item.command,
            generatedCommands.flatMap(next =>
              next.kind === "runtime" && next.runtime === item.runtime
                ? [next.command]
                : [],
            ),
          )
        },
        onCommandStarted: (item, queueSize) => {
          if (item.kind === "runtime") {
            item.runtime[COMPOSITION_BRIDGE].started(item.command, queueSize)
          }
        },
        onBeforeAwait: item => {
          const activeBranches = new Set(
            [item, ...queue].map(queued => queued.branch),
          )
          for (const { runtime } of children.values()) {
            runtime[COMPOSITION_BRIDGE].flushOutputs(activeBranches)
          }
        },
        onQueueEmpty: () => {
          const noActiveBranches = new Set<
            RuntimeQueueItem<Command>["branch"]
          >()
          for (const { runtime } of children.values()) {
            runtime[COMPOSITION_BRIDGE].flushOutputs(noActiveBranches)
          }
          if (queue.length) return false
          processing = false
          if (notifyRetainedRoutes) {
            notifyRetainedRoutes = false
            void Promise.resolve().then(notifyChanges).catch(bridge.report)
          }
          return true
        },
        onRuntimeError: (item, error) => {
          if (item.kind === "runtime") {
            item.runtime[COMPOSITION_BRIDGE].failed(item.command, error)
          }
        },
        onQueueFailure: (failed, error, _dropped, retained) => {
          notifyRetainedRoutes ||= retained.some(item => {
            let current: RuntimeQueueItem<Command> | undefined = item
            while (current) {
              if (
                current.item.kind === "runtime" &&
                current.item.connectedDelivery
              ) {
                return true
              }
              current = current.parent
            }
            return false
          })
          for (const { runtime } of children.values()) {
            runtime[COMPOSITION_BRIDGE].withholdOutputs(failed.branch, error)
          }
          let root = failed
          while (root.parent) root = root.parent
          if (root.item.kind === "operation") {
            try {
              root.item.onFailure?.()
            } catch (error) {
              bridge.report(error)
            }
          }
        },
        toQueueItems: (commands, parent) =>
          queueItemsFromCommands(commands, parent),
      })
    }
    return promise.then(() => notifyChanges())
  }

  const bridge: CompositionBridge = {
    report: options.onError ?? (error => console.error(error)),
    dispatch: (runtime, action, observation) =>
      enqueue(
        {
          kind: "runtime",
          runtime: runtime as ChildRuntime,
          command: actionCommand(action),
        },
        observation,
      ),
    output: (runtime, value) => {
      const source = keys.get(runtime)
      const matching = connections.filter(
        connection =>
          connection.source === source && connection.output === value.type,
      )
      if (matching.length === 0) return
      const delivery: Command = {
        kind: "operation",
        execute: () => {
          if (keys.get(runtime) !== source || source === undefined) return []
          return matching.reduce<Command[]>((commands, connection) => {
            const target = children.get(connection.target)
            if (!target) return commands
            try {
              const action = connection.route(value)
              if (!action) return commands
              commands.push({
                kind: "runtime",
                runtime: target.runtime,
                command: actionCommand(action),
                connectedDelivery: true,
              })
            } catch (error) {
              commands.push({
                kind: "operation",
                execute: () => {
                  throw error
                },
              })
            }
            return commands
          }, [])
        },
      }
      if (generated) {
        ;(restoringOutputs ?? generated).push(delivery)
      } else {
        void enqueue(delivery).catch(bridge.report)
      }
    },
    detach: runtime => {
      const key = keys.get(runtime)
      if (key !== undefined) children.delete(key)
      keys.delete(runtime)
    },
  }

  const createChild = (
    key: string,
    definition: keyof Machines & string,
    snapshot?: RuntimeSnapshot,
    spawnOptions?: CompositionSpawnOptions,
  ): ChildRuntime => {
    if (children.has(key)) throw new Error(`Duplicate child "${key}"`)
    const machine = options.machines[definition]
    if (!machine) throw new Error(`Unknown machine definition "${definition}"`)
    if (!isStateTransition(machine.initialState)) {
      throw new Error(
        `Machine definition "${definition}" requires an initial state`,
      )
    }
    if (snapshot) assertSnapshotMachine(machine, snapshot)
    const initial = machine.initialState
    const initialState = Object.values(machine.states).find(state =>
      initial.is(state),
    )
    if (!initialState) {
      throw new Error(
        `Machine definition "${definition}" does not include its initial state`,
      )
    }
    const initialData: unknown = initial.data
    const freshInitial = initialState(initialData) as RuntimeState
    freshInitial.mode = initial.mode
    const childOptions = spawnOptions?.inputs
      ? {
          ...options.childOptions,
          inputs: {
            ...options.childOptions?.inputs,
            ...spawnOptions.inputs,
          },
        }
      : options.childOptions
    const runtime: ChildRuntime = snapshot
      ? (createRuntimeFromHistory(
          machine,
          rebuildSnapshotHistory(machine.states, snapshot) as RuntimeState[],
          childOptions,
        ) as ChildRuntime)
      : (createRuntime(machine, freshInitial, childOptions) as ChildRuntime)
    if (snapshot?.inputs) {
      runtime.restoreInputs(
        {
          ...snapshot.inputs.controlled,
          ...spawnOptions?.inputs,
        },
        snapshot.inputs.uncontrolled,
      )
    } else if (spawnOptions?.inputs) {
      runtime.setInputs(spawnOptions.inputs)
    }
    runtime[COMPOSITION_BRIDGE].attach(bridge)
    children.set(key, { definition, runtime })
    keys.set(runtime, key)
    return runtime
  }

  const spawn = (
    key: string,
    definition: keyof Machines & string,
    spawnOptions?: CompositionSpawnOptions,
  ) => {
    let runtime: ChildRuntime | undefined
    return enqueue({
      kind: "operation",
      execute: () => {
        runtime = createChild(key, definition, undefined, spawnOptions)
        return [{ kind: "runtime", runtime, command: actionCommand(enter()) }]
      },
      onFailure: () => {
        if (runtime) disconnectChildren([runtime])
      },
    })
  }

  const child = (key: string) => {
    const found = children.get(key)
    if (!found) throw new Error(`Unknown composition child "${key}"`)
    return found.runtime
  }

  const restore = (
    snapshot: CompositionSnapshot,
    restoreOptions?: CompositionRestoreOptions,
  ) => {
    const created: ChildRuntime[] = []
    return enqueue({
      kind: "operation",
      execute: () => {
        if (children.size)
          throw new Error("Restore requires an empty composition")
        if (snapshot.version !== 1 || !Array.isArray(snapshot.children)) {
          throw new Error("Invalid composition snapshot")
        }
        const childKeys = new Set(
          snapshot.children.map(entry =>
            typeof entry === "object" &&
            entry !== null &&
            typeof entry.key === "string"
              ? entry.key
              : "",
          ),
        )
        Object.keys(restoreOptions?.inputs ?? {}).forEach(key => {
          if (!childKeys.has(key)) {
            throw new Error(`Unknown composition child "${key}"`)
          }
        })
        snapshot.children.forEach(entry => {
          if (
            typeof entry !== "object" ||
            entry === null ||
            typeof entry.key !== "string" ||
            typeof entry.definition !== "string" ||
            typeof entry.snapshot !== "object" ||
            entry.snapshot === null ||
            !Array.isArray(entry.snapshot.history)
          ) {
            throw new Error("Invalid composition child snapshot")
          }
          if (
            restoreOptions?.inputs &&
            !Object.hasOwn(restoreOptions.inputs, entry.key)
          ) {
            // Unknown keys are rejected after validating child entries.
          }
          created.push(
            createChild(
              entry.key,
              entry.definition,
              entry.snapshot,
              restoreOptions?.inputs?.[entry.key] === undefined
                ? undefined
                : { inputs: restoreOptions.inputs[entry.key]! },
            ),
          )
        })
        restoringOutputs = []
        return [
          ...created.map(runtime => ({
            kind: "runtime" as const,
            runtime,
            command: actionCommand(enter()),
          })),
          {
            kind: "operation" as const,
            execute: () => {
              const outputs = restoringOutputs ?? []
              restoringOutputs = undefined
              return outputs
            },
          },
        ]
      },
      onFailure: () => {
        restoringOutputs = undefined
        disconnectChildren(created)
      },
    })
  }

  return {
    spawn,
    child,
    run: (key: string, action: RuntimeAction) =>
      enqueue({
        kind: "operation",
        execute: () => [
          {
            kind: "runtime",
            runtime: child(key),
            command: actionCommand(action),
          },
        ],
      }),
    stop: (key: string) =>
      enqueue({
        kind: "operation",
        execute: () => {
          disconnectChildren([child(key)])
          return []
        },
      }),
    reorder: (order: ReadonlyArray<string>) =>
      enqueue({
        kind: "operation",
        execute: () => {
          if (
            order.length !== children.size ||
            new Set(order).size !== children.size ||
            order.some(key => !children.has(key))
          ) {
            throw new Error(
              "Composition order must contain each child key exactly once",
            )
          }
          const reordered = order.map(key => [key, children.get(key)!] as const)
          children.clear()
          reordered.forEach(([key, value]) => children.set(key, value))
          return []
        },
      }),
    snapshot: (): CompositionSnapshot => ({
      version: 1,
      children: [...children].map(([key, value]) => ({
        key,
        definition: value.definition,
        snapshot: getSnapshot(value.runtime),
      })),
    }),
    restore,
    describe: () => ({
      connections: connections.map(
        ({ source, output, target, action, filter, map }) => ({
          source,
          output,
          target,
          action,
          filter,
          map,
        }),
      ),
    }),
    disconnect: () => {
      closed = true
      disconnectChildren([...children.values()].map(({ runtime }) => runtime))
    },
  }
}

export const restoreComposition = async <
  Machines extends Record<string, CompositionMachine>,
>(
  options: CompositionOptions<Machines>,
  snapshot: CompositionSnapshot,
  restoreOptions?: CompositionRestoreOptions,
) => {
  const composition = createComposition(options)
  try {
    await composition.restore(snapshot, restoreOptions)
    return composition
  } catch (error) {
    composition.disconnect()
    throw error
  }
}
