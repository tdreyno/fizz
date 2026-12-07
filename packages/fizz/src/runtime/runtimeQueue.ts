import { externalPromise } from "../util.js"

export type RuntimeQueueBranch = {
  remaining: number
  status: "pending" | "completed" | "failed"
}

export type RuntimeQueueItem<Command> = {
  id: number
  item: Command
  parent: RuntimeQueueItem<Command> | undefined
  depth: number
  branch: RuntimeQueueBranch
  onComplete: () => void
  onError: (e: unknown) => void
}

let nextQueueItemId = 0

export const createQueueItem = <Command>(
  item: Command,
  onComplete: () => void,
  onError: (error: unknown) => void,
  parent?: RuntimeQueueItem<Command>,
): RuntimeQueueItem<Command> => ({
  id: ++nextQueueItemId,
  item,
  parent,
  depth: (parent?.depth ?? 0) + 1,
  branch: parent?.branch ?? { remaining: 1, status: "pending" },
  onComplete,
  onError,
})

const EMPTY_ITEMS: ReadonlyArray<RuntimeQueueItem<unknown>> = []
const EMPTY_PROMISE: Promise<void[]> = Promise.resolve([])
const toEmptyArray = (): void[] => []

export const queueItemsFromCommands = <Command>(
  commands: ReadonlyArray<Command>,
  parent?: RuntimeQueueItem<Command>,
): {
  items: RuntimeQueueItem<Command>[]
  promise: Promise<void[]>
} => {
  const length = commands.length

  // Fast path: most commands return no children at all.
  if (length === 0) {
    return {
      items: EMPTY_ITEMS as RuntimeQueueItem<Command>[],
      promise: EMPTY_PROMISE,
    }
  }

  // Single-item fast path skips Promise.all allocation.
  if (length === 1) {
    const { promise, reject, resolve } = externalPromise<void>()

    return {
      items: [createQueueItem(commands[0]!, resolve, reject, parent)],
      promise: promise.then(toEmptyArray),
    }
  }

  const items = new Array<RuntimeQueueItem<Command>>(length)
  const promises = new Array<Promise<void>>(length)

  for (let index = 0; index < length; index += 1) {
    const { promise, reject, resolve } = externalPromise<void>()

    items[index] = createQueueItem(commands[index]!, resolve, reject, parent)
    promises[index] = promise
  }

  return { items, promise: Promise.all(promises) }
}
