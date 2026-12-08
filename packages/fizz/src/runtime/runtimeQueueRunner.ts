import { ProcessingLimitError } from "../errors.js"
import type { RuntimeQueueItem } from "./runtimeQueue.js"

type MaybePromise<T> = T | Promise<T>

type RuntimeQueueProcessorOptions<Command> = {
  executeCommand: (item: RuntimeQueueItem<Command>) => MaybePromise<Command[]>
  onCommandCompleted: (command: Command, generatedCommands: Command[]) => void
  onCommandStarted: (command: Command, queueSize: number) => void
  onBeforeAwait: (item: RuntimeQueueItem<Command>) => void
  onQueueEmpty: () => boolean
  onRuntimeError: (command: Command, error: unknown) => void
  onQueueFailure: (
    failed: RuntimeQueueItem<Command>,
    error: unknown,
    dropped: RuntimeQueueItem<Command>[],
    retained: RuntimeQueueItem<Command>[],
  ) => void
  failurePolicy: "isolate-branch" | "abort-drain"
  maxItemsPerDrain: number
  maxCausalDepth: number
  actionType: (command: Command) => string | undefined
  isFailureBoundary?: (command: Command) => boolean
  queue: RuntimeQueueItem<Command>[]
  toQueueItems: (
    commands: Command[],
    parent: RuntimeQueueItem<Command>,
  ) => {
    items: RuntimeQueueItem<Command>[]
    promise: Promise<void[]>
  }
}

const isThenable = <T>(value: MaybePromise<T>): value is Promise<T> =>
  value !== null &&
  typeof value === "object" &&
  typeof (value as { then?: unknown }).then === "function"

export const processRuntimeQueueHead = async <Command>(
  options: RuntimeQueueProcessorOptions<Command>,
): Promise<void> => {
  let processed = 0
  const recentActions: string[] = []
  while (true) {
    const head = options.queue.shift()

    if (!head) {
      if (options.onQueueEmpty()) return
      continue
    }

    const { item, onComplete, onError } = head
    let drainLimitExceeded = false

    try {
      const actionType = options.actionType(item)
      if (actionType !== undefined) {
        recentActions.push(actionType)
        if (recentActions.length > 100) recentActions.shift()
      }
      if (processed >= options.maxItemsPerDrain) {
        drainLimitExceeded = true
        throw new ProcessingLimitError(
          "items-per-drain",
          options.maxItemsPerDrain,
          [...recentActions],
        )
      }
      if (head.depth > options.maxCausalDepth) {
        const actionSequence: string[] = []
        let current: RuntimeQueueItem<Command> | undefined = head
        while (current && actionSequence.length < 100) {
          const type = options.actionType(current.item)
          if (type !== undefined) actionSequence.push(type)
          current = current.parent
        }
        throw new ProcessingLimitError(
          "causal-depth",
          options.maxCausalDepth,
          actionSequence.reverse(),
        )
      }
      processed += 1
      options.onCommandStarted(item, options.queue.length)
      const result = options.executeCommand(head)
      if (isThenable(result)) options.onBeforeAwait(head)
      const commands = isThenable(result) ? await result : result

      options.onCommandCompleted(item, commands)

      const { items, promise } = options.toQueueItems(commands, head)

      if (items.length > 0) {
        options.queue.unshift(...items)
      }

      // Track actual command execution separately from promise bookkeeping.
      head.branch.remaining += items.length - 1
      if (head.branch.remaining === 0) head.branch.status = "completed"
      void promise.then(onComplete, onError)
    } catch (e) {
      head.branch.status = "failed"
      let root = head
      while (root.parent) {
        root = root.parent
      }
      let failedBoundary: RuntimeQueueItem<Command> | undefined = head
      while (
        failedBoundary &&
        !options.isFailureBoundary?.(failedBoundary.item)
      ) {
        failedBoundary = failedBoundary.parent
      }
      const dropped: RuntimeQueueItem<Command>[] = []
      const retained: RuntimeQueueItem<Command>[] = []
      for (const queued of options.queue) {
        let ancestor = queued
        let queuedBoundary: RuntimeQueueItem<Command> | undefined
        let dependsOnFailedBoundary = false
        while (ancestor.parent) {
          if (!queuedBoundary && options.isFailureBoundary?.(ancestor.item)) {
            queuedBoundary = ancestor
          }
          if (ancestor === failedBoundary) dependsOnFailedBoundary = true
          ancestor = ancestor.parent
        }
        let sharedBoundary = false
        let failedAncestor = head.parent
        while (failedAncestor && queuedBoundary) {
          if (failedAncestor === queuedBoundary) sharedBoundary = true
          failedAncestor = failedAncestor.parent
        }
        const independentRoute =
          failedBoundary &&
          queuedBoundary &&
          queuedBoundary !== failedBoundary &&
          !dependsOnFailedBoundary &&
          !sharedBoundary
        if (
          options.failurePolicy === "abort-drain" ||
          drainLimitExceeded ||
          (ancestor === root && !independentRoute)
        ) {
          dropped.push(queued)
        } else {
          retained.push(queued)
        }
      }
      options.queue.splice(0, options.queue.length, ...retained)
      dropped.forEach(queued => {
        queued.branch.status = "failed"
        queued.onError(e)
      })
      onError(e)
      options.onRuntimeError(item, e)
      options.onQueueFailure(head, e, dropped, retained)
    }
  }
}
