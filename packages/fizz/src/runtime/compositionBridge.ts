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
  output: (runtime: CompositionRuntime, action: RuntimeAction) => void
  detach: (runtime: CompositionRuntime) => void
  report: (error: unknown) => void
}

export type CompositionRuntime = {
  [COMPOSITION_BRIDGE]: {
    attach: (bridge: CompositionBridge) => void
    execute: (
      command: RuntimeDebugCommand,
      observation?: RuntimeDispatchObservation,
    ) => RuntimeDebugCommand[] | Promise<RuntimeDebugCommand[]>
    started: (command: RuntimeDebugCommand, queueSize: number) => void
    completed: (
      command: RuntimeDebugCommand,
      generated: RuntimeDebugCommand[],
    ) => void
    failed: (command: RuntimeDebugCommand, error: unknown) => void
    notify: (action?: RuntimeAction) => void
  }
}
