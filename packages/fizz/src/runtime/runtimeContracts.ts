import type { Action } from "../action.js"
import type { Context } from "../context.js"
import type { Effect } from "../effect.js"
import type { ProcessingLimitError } from "../errors.js"
import type { StateTransition } from "../state.js"

export type RuntimeAction = Action<string, unknown>

export type RuntimeState = StateTransition<
  string,
  Action<string, unknown>,
  unknown
>

export type RuntimeDispatchResult = {
  status: "handled" | "unhandled" | "failed" | "pending"
  state: RuntimeState
}

/**
 * Information about a state transition delivered to {@link RuntimeTransitionInfo}
 * subscribers registered through `Runtime#onTransition(...)`.
 *
 * `action` is the action that caused the transition (XState `state.event` parity).
 * `previousState` is the state the machine was in before the transition, or
 * `undefined` for the first transition.
 */
export type RuntimeTransitionInfo = {
  state: RuntimeState
  previousState: RuntimeState | undefined
  action: RuntimeAction | undefined
}

/**
 * Information about a state-path transition delivered to subscribers registered
 * through `Runtime#onPathTransition(...)`.
 *
 * Extends {@link RuntimeTransitionInfo} with the composed hierarchical state
 * paths (for example `"Connected/Live"`). Unlike `onTransition(...)`, which
 * fires only when the top-level state name changes, path transitions also fire
 * when a nested child path changes while the top-level name stays the same.
 *
 * `previousPath` is the path before the transition, or `undefined` for the
 * first path transition.
 */
export type RuntimePathTransitionInfo = RuntimeTransitionInfo & {
  path: string
  previousPath: string | undefined
}

export type RuntimeDebugCommand =
  | {
      kind: "action"
      action: RuntimeAction
    }
  | {
      kind: "state"
      state: RuntimeState
    }
  | {
      kind: "effect"
      effect: Effect<unknown>
    }

export type RuntimeDebugCancellationReason = "cleanup" | "effect" | "restart"
export type RuntimeDebugResourceReleaseReason = "cleanup" | "effect"
export type RuntimeMissingCommandHandlerPolicy = "error" | "noop" | "warn"
export type RuntimeQueueFailurePolicy = "isolate-branch" | "abort-drain"
export type RuntimeQueueItemInfo = {
  id: number
  parentId: number | undefined
  command: RuntimeDebugCommand
}
export type RuntimeQueueFailure = {
  failed: RuntimeQueueItemInfo
  cause: unknown
  causeChain: RuntimeQueueItemInfo[]
  dropped: RuntimeQueueItemInfo[]
}

export type RuntimeDiagnosticsSnapshot = {
  listeners: Array<{ target: string; type: string; count: number }>
  resources: Array<{ key: string; stateName: string }>
  timers: Array<{ id: string; kind: "timeout" | "interval" | "frame" }>
  asyncOps: Array<{ id: string; status: string }>
  channelQueues: Array<{ channel: string; queued: number }>
}

export type RuntimeAssertCleanTeardownOptions = {
  allow?: Partial<Record<keyof RuntimeDiagnosticsSnapshot, boolean>>
}

export type FlushAsyncOutcome =
  | { type: "nothing" }
  | { type: "succeeded"; value: unknown }
  | { type: "failed"; error: unknown }
  | { type: "aborted" }

export type FlushAsyncOptions = {
  timeoutMs?: number
}

export type PendingAsyncSnapshot = {
  asyncId: string
  phase: "debouncing" | "in-flight"
}

export type RuntimeDebugEvent =
  | {
      action: RuntimeAction
      queueSize: number
      type: "action-enqueued"
    }
  | {
      action: RuntimeAction
      state: RuntimeState
      type: "action-unhandled"
    }
  | {
      command: RuntimeDebugCommand
      queueSize: number
      type: "command-started"
    }
  | {
      command: RuntimeDebugCommand
      generatedCommands: RuntimeDebugCommand[]
      type: "command-completed"
    }
  | {
      output: RuntimeAction
      type: "output-emitted"
    }
  | {
      error: unknown
      output: RuntimeAction
      type: "output-subscriber-error"
    }
  | {
      error: unknown
      output: RuntimeAction
      type: "output-withheld"
    }
  | {
      context: Context
      currentState: RuntimeState
      previousState: RuntimeState | undefined
      type: "context-changed"
    }
  | {
      command: RuntimeDebugCommand
      error: unknown
      type: "runtime-error"
    }
  | {
      error: ProcessingLimitError
      type: "processing-limit"
    }
  | {
      failure: RuntimeQueueFailure
      type: "queue-failure"
    }
  | {
      items: RuntimeQueueItemInfo[]
      type: "queue-work-retained"
    }
  | {
      asyncId: string
      type: "async-started"
    }
  | {
      asyncId: string
      value: unknown
      type: "async-resolved"
    }
  | {
      asyncId: string
      error: unknown
      type: "async-rejected"
    }
  | {
      asyncId: string
      reason: RuntimeDebugCancellationReason
      type: "async-cancelled"
    }
  | {
      delay: number
      timeoutId: string
      type: "timer-started"
    }
  | {
      delay: number
      timeoutId: string
      type: "timer-completed"
    }
  | {
      delay: number
      reason: RuntimeDebugCancellationReason
      timeoutId: string
      type: "timer-cancelled"
    }
  | {
      delay: number
      intervalId: string
      type: "interval-started"
    }
  | {
      delay: number
      intervalId: string
      type: "interval-triggered"
    }
  | {
      delay: number
      intervalId: string
      reason: RuntimeDebugCancellationReason
      type: "interval-cancelled"
    }
  | {
      type: "frame-started"
    }
  | {
      timestamp: number
      type: "frame-triggered"
    }
  | {
      reason: RuntimeDebugCancellationReason
      type: "frame-cancelled"
    }
  | {
      resourceKey: string
      stateName: string
      type: "resource-registered"
    }
  | {
      reason: RuntimeDebugResourceReleaseReason
      resourceKey: string
      stateName: string
      type: "resource-released"
    }
  | {
      error: unknown
      reason: RuntimeDebugResourceReleaseReason
      resourceKey: string
      stateName: string
      type: "resource-release-failed"
    }
  | {
      channel: string
      commandType: string
      payload: unknown
      type: "imperative-command-started"
    }
  | {
      channel: string
      commandType: string
      result: unknown
      type: "imperative-command-completed"
    }
  | {
      channel: string
      commandType: string
      policy: RuntimeMissingCommandHandlerPolicy
      type: "imperative-command-missing-handler"
    }
  | {
      channel: string
      commandType: string
      error: unknown
      type: "imperative-command-failed"
    }
  | {
      channel: string
      commandType: string
      latestOnlyKey: string
      type: "imperative-command-replaced"
    }
  | {
      channels: ReadonlyArray<"state" | "output">
      hasAbortSignal: boolean
      hasTimeout: boolean
      type: "wait-until-registered"
      waitUntilId: string
    }
  | {
      channel: "state" | "output"
      durationMs: number
      type: "wait-until-resolved"
      waitUntilId: string
    }
  | {
      durationMs: number
      reason: "abort" | "timeout" | "disconnect" | "other"
      type: "wait-until-rejected"
      waitUntilId: string
    }

export type RuntimeMonitor = (event: RuntimeDebugEvent) => void
