import type { RuntimeQueueItem } from "./runtimeQueue.js"

type MaybePromise<T> = T | Promise<T>

type RuntimeQueueProcessorOptions<Command> = {
  executeCommand: (item: Command) => MaybePromise<Command[]>
  onCommandCompleted: (command: Command, generatedCommands: Command[]) => void
  onCommandStarted: (command: Command, queueSize: number) => void
  onQueueEmpty: () => void
  onRuntimeError: (command: Command, error: unknown) => void
  onQueueFailure: (
    failed: RuntimeQueueItem<Command>,
    error: unknown,
    dropped: RuntimeQueueItem<Command>[],
    retained: RuntimeQueueItem<Command>[],
  ) => void
  failurePolicy: "isolate-branch" | "abort-drain"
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
  while (true) {
    const head = options.queue.shift()

    if (!head) {
      options.onQueueEmpty()

      return
    }

    const { item, onComplete, onError } = head

    try {
      options.onCommandStarted(item, options.queue.length)
      const result = options.executeCommand(item)
      const commands = isThenable(result) ? await result : result

      options.onCommandCompleted(item, commands)

      const { items, promise } = options.toQueueItems(commands, head)

      if (items.length > 0) {
        options.queue.unshift(...items)
      }

      void promise.then(onComplete, onError)
    } catch (e) {
      let root = head
      while (root.parent) {
        root = root.parent
      }
      const dropped: RuntimeQueueItem<Command>[] = []
      const retained: RuntimeQueueItem<Command>[] = []
      for (const queued of options.queue) {
        let ancestor = queued
        while (ancestor.parent) {
          ancestor = ancestor.parent
        }
        if (options.failurePolicy === "abort-drain" || ancestor === root) {
          dropped.push(queued)
        } else {
          retained.push(queued)
        }
      }
      options.queue.splice(0, options.queue.length, ...retained)
      dropped.forEach(queued => queued.onError(e))
      onError(e)
      options.onRuntimeError(item, e)
      options.onQueueFailure(head, e, dropped, retained)
    }
  }
}
