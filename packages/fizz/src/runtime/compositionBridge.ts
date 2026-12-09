import type { RuntimeAction, RuntimeDebugCommand } from "./runtimeContracts.js"
import type { RuntimeQueueBranch } from "./runtimeQueue.js"

export const COMPOSITION_BRIDGE = Symbol("composition runtime bridge")

export type RuntimeDispatchObservation = {
  matched: boolean
  branch?: RuntimeQueueBranch
}

export type CompositionBridge = {
  dispatch: (
    runtime: CompositionRuntime,
    action: RuntimeAction,
    observation?: RuntimeDispatchObservation,
  ) => Promise<void>
  output: (
    runtime: CompositionRuntime,
    action: RuntimeAction,
    branch?: RuntimeQueueBranch,
  ) => void
  detach: (runtime: CompositionRuntime) => void
  report: (error: unknown) => void
}

export type CompositionRuntime = {
  [COMPOSITION_BRIDGE]: {
    attach: (bridge: CompositionBridge) => void
    execute: (
      command: RuntimeDebugCommand,
      observation?: RuntimeDispatchObservation,
      branch?: RuntimeQueueBranch,
    ) => RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]>
    run: (
      command: RuntimeDebugCommand,
      observation?: RuntimeDispatchObservation,
      branch?: RuntimeQueueBranch,
    ) => Promise<void>
    started: (command: RuntimeDebugCommand, queueSize: number) => void
    completed: (
      command: RuntimeDebugCommand,
      generated: RuntimeDebugCommand[],
    ) => void
    failed: (command: RuntimeDebugCommand, error: unknown) => void
    flushOutputs: (activeBranches: ReadonlySet<RuntimeQueueBranch>) => void
    withholdOutputs: (branch: RuntimeQueueBranch, error: unknown) => void
    notify: (action?: RuntimeAction) => void
  }
}
