import type {
  RuntimeDebugCommand,
  RuntimeDebugEvent,
  RuntimeMonitor,
} from "./runtime.js"

export type RuntimeDebugConsoleLevel = "error" | "log" | "warn"

export type RuntimeDebugConsoleEntry = {
  args: readonly unknown[]
  level: RuntimeDebugConsoleLevel
}

export type RuntimeDebugConsole = Pick<Console, RuntimeDebugConsoleLevel>

export type RuntimeDebugConsoleOptions = {
  console?: RuntimeDebugConsole
  prefix?: string
}

type RuntimeDebugEventByType<T extends RuntimeDebugEvent["type"]> = Extract<
  RuntimeDebugEvent,
  { type: T }
>

const defaultPrefix = "[Fizz]"

const withPrefix = (prefix: string, message: string): string =>
  `${prefix} ${message}`

const commandLabel = (command: RuntimeDebugCommand): string => {
  if (command.kind === "action") {
    return `action ${command.action.type}`
  }

  if (command.kind === "state") {
    return `state ${command.state.name}`
  }

  return `effect ${command.effect.label}`
}

const toSerializableValue = (
  value: unknown,
  seen: WeakSet<object>,
): unknown => {
  if (value instanceof Error) {
    return {
      ...Object.fromEntries(
        Object.entries(value).map(([key, entry]) => [
          key,
          toSerializableValue(entry, seen),
        ]),
      ),
      message: value.message,
      name: value.name,
      stack: value.stack,
    }
  }

  if (typeof value !== "object" || value === null) {
    return value
  }

  if (seen.has(value)) {
    return "[Circular]"
  }

  seen.add(value)

  if (Array.isArray(value)) {
    return value.map(entry => toSerializableValue(entry, seen))
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      toSerializableValue(entry, seen),
    ]),
  )
}

const toDefaultConsoleArg = (value: unknown): unknown => {
  if (typeof value !== "object" || value === null) {
    return value
  }

  return JSON.stringify(toSerializableValue(value, new WeakSet()), null, 2)
}

const toLoggedState = (
  state: RuntimeDebugEventByType<"context-changed">["currentState"] | undefined,
): { data: unknown; name: string } | undefined =>
  state === undefined
    ? undefined
    : {
        data: state.data,
        name: state.name,
      }

const eventFormatters = {
  "action-enqueued": (
    event: RuntimeDebugEventByType<"action-enqueued">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Enqueue action ${event.action.type}`),
      {
        payload: event.action.payload,
        queueSize: event.queueSize,
      },
    ],
    level: "log",
  }),
  "action-unhandled": (
    event: RuntimeDebugEventByType<"action-unhandled">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Unhandled action ${event.action.type}`),
      { payload: event.action.payload, state: event.state.name },
    ],
    level: "log",
  }),
  "async-cancelled": (
    event: RuntimeDebugEventByType<"async-cancelled">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Async cancelled ${event.asyncId}`),
      { reason: event.reason },
    ],
    level: "log",
  }),
  "async-rejected": (
    event: RuntimeDebugEventByType<"async-rejected">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, `Async rejected ${event.asyncId}`), event.error],
    level: "error",
  }),
  "async-resolved": (
    event: RuntimeDebugEventByType<"async-resolved">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, `Async resolved ${event.asyncId}`), event.value],
    level: "log",
  }),
  "async-started": (
    event: RuntimeDebugEventByType<"async-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, `Async started ${event.asyncId}`)],
    level: "log",
  }),
  "command-completed": (
    event: RuntimeDebugEventByType<"command-completed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Complete ${commandLabel(event.command)}`),
      {
        generatedCommands: event.generatedCommands.map(commandLabel),
      },
    ],
    level: "log",
  }),
  "command-started": (
    event: RuntimeDebugEventByType<"command-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Start ${commandLabel(event.command)}`),
      {
        queueSize: event.queueSize,
      },
    ],
    level: "log",
  }),
  "context-changed": (
    event: RuntimeDebugEventByType<"context-changed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Context ${event.previousState?.name ?? "none"} -> ${event.currentState.name}`,
      ),
      {
        currentState: toLoggedState(event.currentState),
        previousState: toLoggedState(event.previousState),
      },
    ],
    level: "log",
  }),
  "frame-cancelled": (
    event: RuntimeDebugEventByType<"frame-cancelled">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, "Frame cancelled"), { reason: event.reason }],
    level: "log",
  }),
  "frame-started": (
    _event: RuntimeDebugEventByType<"frame-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, "Frame started")],
    level: "log",
  }),
  "frame-triggered": (
    event: RuntimeDebugEventByType<"frame-triggered">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, "Frame triggered"),
      { timestamp: event.timestamp },
    ],
    level: "log",
  }),
  "imperative-command-completed": (
    event: RuntimeDebugEventByType<"imperative-command-completed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Imperative command completed ${event.channel}.${event.commandType}`,
      ),
      event.result,
    ],
    level: "log",
  }),
  "imperative-command-failed": (
    event: RuntimeDebugEventByType<"imperative-command-failed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Imperative command failed ${event.channel}.${event.commandType}`,
      ),
      event.error,
    ],
    level: "error",
  }),
  "imperative-command-missing-handler": (
    event: RuntimeDebugEventByType<"imperative-command-missing-handler">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Imperative command missing handler ${event.channel}.${event.commandType}`,
      ),
      { policy: event.policy },
    ],
    level: "warn",
  }),
  "imperative-command-started": (
    event: RuntimeDebugEventByType<"imperative-command-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Imperative command started ${event.channel}.${event.commandType}`,
      ),
      event.payload,
    ],
    level: "log",
  }),
  "imperative-command-replaced": (
    event: RuntimeDebugEventByType<"imperative-command-replaced">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(
        prefix,
        `Imperative command replaced ${event.channel}.${event.commandType}`,
      ),
      { latestOnlyKey: event.latestOnlyKey },
    ],
    level: "log",
  }),
  "interval-cancelled": (
    event: RuntimeDebugEventByType<"interval-cancelled">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Interval cancelled ${event.intervalId}`),
      { delay: event.delay, reason: event.reason },
    ],
    level: "log",
  }),
  "interval-started": (
    event: RuntimeDebugEventByType<"interval-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Interval started ${event.intervalId}`),
      { delay: event.delay },
    ],
    level: "log",
  }),
  "interval-triggered": (
    event: RuntimeDebugEventByType<"interval-triggered">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Interval triggered ${event.intervalId}`),
      { delay: event.delay },
    ],
    level: "log",
  }),
  "output-subscriber-error": (
    event: RuntimeDebugEventByType<"output-subscriber-error">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Output subscriber failed ${event.output.type}`),
      event.error,
    ],
    level: "error",
  }),
  "output-withheld": (
    event: RuntimeDebugEventByType<"output-withheld">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Output withheld ${event.output.type}`),
      event.error,
    ],
    level: "warn",
  }),
  "output-emitted": (
    event: RuntimeDebugEventByType<"output-emitted">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, `Output ${event.output.type}`), event.output],
    level: "log",
  }),
  "processing-limit": (event, prefix: string): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, "Processing limit exceeded"), event.error],
    level: "error",
  }),
  "resource-registered": (
    event: RuntimeDebugEventByType<"resource-registered">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Resource registered ${event.resourceKey}`),
      { stateName: event.stateName },
    ],
    level: "log",
  }),
  "resource-release-failed": (
    event: RuntimeDebugEventByType<"resource-release-failed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Resource release failed ${event.resourceKey}`),
      {
        reason: event.reason,
        stateName: event.stateName,
      },
      event.error,
    ],
    level: "error",
  }),
  "resource-released": (
    event: RuntimeDebugEventByType<"resource-released">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Resource released ${event.resourceKey}`),
      {
        reason: event.reason,
        stateName: event.stateName,
      },
    ],
    level: "log",
  }),
  "runtime-error": (
    event: RuntimeDebugEventByType<"runtime-error">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Runtime error in ${commandLabel(event.command)}`),
      event.error,
    ],
    level: "error",
  }),
  "queue-failure": (event, prefix: string): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, "Queue branch failed"), event.failure],
    level: "error",
  }),
  "queue-work-retained": (event, prefix: string): RuntimeDebugConsoleEntry => ({
    args: [withPrefix(prefix, "Queue work retained"), event.items],
    level: "log",
  }),
  "timer-cancelled": (event, prefix: string): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Timer cancelled ${event.timeoutId}`),
      { delay: event.delay, reason: event.reason },
    ],
    level: "log",
  }),
  "timer-completed": (
    event: RuntimeDebugEventByType<"timer-completed">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Timer completed ${event.timeoutId}`),
      { delay: event.delay },
    ],
    level: "log",
  }),
  "timer-started": (
    event: RuntimeDebugEventByType<"timer-started">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `Timer started ${event.timeoutId}`),
      { delay: event.delay },
    ],
    level: "log",
  }),
  "wait-until-registered": (
    event: RuntimeDebugEventByType<"wait-until-registered">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `WaitUntil registered ${event.waitUntilId}`),
      {
        channels: event.channels,
        hasAbortSignal: event.hasAbortSignal,
        hasTimeout: event.hasTimeout,
      },
    ],
    level: "log",
  }),
  "wait-until-resolved": (
    event: RuntimeDebugEventByType<"wait-until-resolved">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `WaitUntil resolved ${event.waitUntilId}`),
      { channel: event.channel, durationMs: event.durationMs },
    ],
    level: "log",
  }),
  "wait-until-rejected": (
    event: RuntimeDebugEventByType<"wait-until-rejected">,
    prefix: string,
  ): RuntimeDebugConsoleEntry => ({
    args: [
      withPrefix(prefix, `WaitUntil rejected ${event.waitUntilId}`),
      { durationMs: event.durationMs, reason: event.reason },
    ],
    level: "warn",
  }),
} satisfies {
  [T in RuntimeDebugEvent["type"]]: (
    event: RuntimeDebugEventByType<T>,
    prefix: string,
  ) => RuntimeDebugConsoleEntry
}

export const formatRuntimeDebugEvent = (
  event: RuntimeDebugEvent,
  options: Pick<RuntimeDebugConsoleOptions, "prefix"> = {},
): RuntimeDebugConsoleEntry => {
  const prefix = options.prefix ?? defaultPrefix
  const formatter = eventFormatters[event.type] as (
    event: RuntimeDebugEvent,
    prefix: string,
  ) => RuntimeDebugConsoleEntry

  return formatter(event, prefix)
}

export const createRuntimeConsoleMonitor = (
  options: RuntimeDebugConsoleOptions = {},
): RuntimeMonitor => {
  const runtimeConsole = options.console ?? console
  const useDefaultConsole = options.console === undefined

  return event => {
    const entry = formatRuntimeDebugEvent(event, options)

    if (useDefaultConsole) {
      runtimeConsole[entry.level](
        ...entry.args.map(arg => toDefaultConsoleArg(arg)),
      )

      return
    }

    runtimeConsole[entry.level](...entry.args)
  }
}
