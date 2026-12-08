import type { Action, ActionBuilder } from "./action.js"
import { action } from "./action.js"
import type { CreatedMachineDefinition } from "./createMachine.js"
import { createMachine } from "./createMachine.js"
import { output } from "./effect.js"
import type { MachineContract } from "./machineContract.js"
import type { BoundStateFn, State, StateReturn } from "./state.js"
import { state } from "./state.js"

export type DeclarativeJsonValue =
  | null
  | boolean
  | number
  | string
  | ReadonlyArray<DeclarativeJsonValue>
  | { readonly [key: string]: DeclarativeJsonValue }

export type DeclarativeJsonSchema = Readonly<
  Record<string, DeclarativeJsonValue>
>

export type DeclarativeEffectReference = {
  name: string
  args?: DeclarativeJsonValue
}

export type DeclarativeTransitionDefinition = {
  target?: string
  guard?: string
  guardArgs?: DeclarativeJsonValue
  update?: string
  updateArgs?: DeclarativeJsonValue
  effects?: ReadonlyArray<DeclarativeEffectReference>
  emit?: string
  emitPayload?: DeclarativeJsonValue
}

export type DeclarativeStateDefinition = {
  dataSchema?: DeclarativeJsonSchema
  on?: Readonly<Record<string, DeclarativeTransitionDefinition>>
}

export type DeclarativeMachineDefinition = {
  formatVersion: 1
  id: string
  name?: string
  version?: number
  initialState: string
  initialData: DeclarativeJsonValue
  actions: ReadonlyArray<string>
  outputs?: ReadonlyArray<string>
  states: Readonly<Record<string, DeclarativeStateDefinition>>
}

export type DeclarativeHandlerContext = {
  data: unknown
  payload: unknown
  args: DeclarativeJsonValue | undefined
}

export type DeclarativeEffectReturn =
  | StateReturn
  | ReadonlyArray<StateReturn>
  | void

export type DeclarativeMachineImplementations = {
  guards?: Readonly<
    Record<string, (context: DeclarativeHandlerContext) => boolean>
  >
  updates?: Readonly<
    Record<string, (context: DeclarativeHandlerContext) => DeclarativeJsonValue>
  >
  effects?: Readonly<
    Record<
      string,
      (context: DeclarativeHandlerContext) => DeclarativeEffectReturn
    >
  >
}

type DeclarativeData = unknown
type DeclarativeAction = Action<string, unknown>
type DeclarativeState = BoundStateFn<string, DeclarativeAction, DeclarativeData>
type DeclarativeUtils = Parameters<
  State<string, DeclarativeAction, DeclarativeData>
>[2]
type DeclarativeHandler = (
  data: DeclarativeData,
  payload: unknown,
  utils: DeclarativeUtils,
) => void | StateReturn | ReadonlyArray<StateReturn>
type DeclarativeHandlerMap = Parameters<
  typeof state<DeclarativeAction, DeclarativeData>
>[0]
type DeclarativeCreatedMachine = CreatedMachineDefinition<
  Record<string, DeclarativeState>,
  Record<string, ActionBuilder<string>>,
  Record<string, ActionBuilder<string>>,
  unknown,
  Record<string, never>
>

const reservedActionNames = new Set([
  "AsyncCancelled",
  "BeforeEnter",
  "ConfirmAccepted",
  "ConfirmRejected",
  "Enter",
  "Exit",
  "IntervalCancelled",
  "IntervalStarted",
  "IntervalTriggered",
  "OnFrame",
  "PromptCancelled",
  "PromptSubmitted",
  "TimerCancelled",
  "TimerCompleted",
  "TimerStarted",
])

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }

  const prototype = Object.getPrototypeOf(value) as object | null
  return prototype === Object.prototype || prototype === null
}

const assertJsonValue: (
  value: unknown,
  path: string,
  ancestors?: WeakSet<object>,
) => asserts value is DeclarativeJsonValue = (
  value,
  path,
  ancestors = new WeakSet<object>(),
) => {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return
  }

  if (typeof value !== "object") {
    throw new Error(`${path} must contain only JSON values`)
  }

  if (!Array.isArray(value) && !isPlainObject(value)) {
    throw new Error(`${path} must contain only plain JSON objects`)
  }

  if (ancestors.has(value)) {
    throw new Error(`${path} must not contain circular references`)
  }

  ancestors.add(value)
  let entries: ReadonlyArray<readonly [string, unknown]>
  if (Array.isArray(value)) {
    if (
      Object.getPrototypeOf(value) !== Array.prototype ||
      Object.keys(value).length !== value.length ||
      Reflect.ownKeys(value).length !== value.length + 1
    ) {
      throw new Error(
        `${path} arrays must not contain holes or extra properties`,
      )
    }

    entries = Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
        throw new Error(`${path}[${index}] must contain a JSON value`)
      }

      return [String(index), descriptor.value] as const
    })
  } else {
    const keys = Object.keys(value)
    if (Reflect.ownKeys(value).length !== keys.length) {
      throw new Error(
        `${path} objects must contain only enumerable string keys`,
      )
    }

    entries = keys.map(key => {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (!descriptor || !descriptor.enumerable || !("value" in descriptor)) {
        throw new Error(`${path}.${key} must be a JSON value`)
      }

      return [key, descriptor.value] as const
    })
  }

  entries.forEach(([key, entry]) => {
    const entryPath = Array.isArray(value)
      ? `${path}[${key}]`
      : `${path}.${key}`
    assertJsonValue(entry, entryPath, ancestors)
  })

  ancestors.delete(value)
}

const cloneJsonValue = (value: unknown, path: string): DeclarativeJsonValue => {
  assertJsonValue(value, path)

  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      cloneJsonValue(entry, `${path}[${index}]`),
    )
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        cloneJsonValue(entry, `${path}.${key}`),
      ]),
    )
  }

  return value
}

const hasOwn = (record: object, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key)

const assertNames = (
  names: ReadonlyArray<string>,
  path: string,
  rejectReservedActions = false,
): void => {
  if (!Array.isArray(names)) {
    throw new Error(`${path} must be an array`)
  }

  const seen = new Set<string>()
  for (let index = 0; index < names.length; index += 1) {
    if (!Object.prototype.hasOwnProperty.call(names, index)) {
      throw new Error(`${path}[${index}] must contain a name`)
    }

    const name: unknown = names[index]
    if (typeof name !== "string" || name.length === 0) {
      throw new Error(`${path}[${index}] must be a non-empty string`)
    }

    if (rejectReservedActions && reservedActionNames.has(name)) {
      throw new Error(
        `${path}[${index}] uses reserved Fizz runtime action '${name}'`,
      )
    }

    if (seen.has(name)) {
      throw new Error(`${path}[${index}] duplicates '${name}'`)
    }

    seen.add(name)
  }
}

const getImplementation = <T>(
  implementations: Readonly<Record<string, T>> | undefined,
  name: string,
  path: string,
  kind: string,
): T => {
  if (!implementations || !hasOwn(implementations, name)) {
    throw new Error(`${path} references unknown ${kind} '${name}'`)
  }

  const implementation = implementations[name]
  if (typeof implementation !== "function") {
    throw new Error(`${path} must reference a callable ${kind} '${name}'`)
  }

  return implementation
}

const validateDefinition = (
  definition: DeclarativeMachineDefinition,
  implementations: DeclarativeMachineImplementations,
): void => {
  if (!isPlainObject(definition)) {
    throw new Error("definition must be a plain JSON object")
  }

  assertJsonValue(definition, "definition")

  if (definition.formatVersion !== 1) {
    throw new Error(
      `formatVersion must be 1; received '${String(definition.formatVersion)}'`,
    )
  }

  if (typeof definition.id !== "string" || definition.id.length === 0) {
    throw new Error("id must be a non-empty string")
  }

  if (
    definition.version !== undefined &&
    (!Number.isSafeInteger(definition.version) || definition.version < 0)
  ) {
    throw new Error("version must be a non-negative safe integer")
  }

  assertJsonValue(definition.initialData, "initialData")

  if (
    !isPlainObject(definition.states) ||
    Object.keys(definition.states).length === 0
  ) {
    throw new Error("states must be a non-empty object")
  }

  assertNames(definition.actions, "actions", true)
  if (definition.outputs !== undefined) {
    assertNames(definition.outputs, "outputs")
  }

  if (
    typeof definition.initialState !== "string" ||
    !hasOwn(definition.states, definition.initialState)
  ) {
    throw new Error(
      `initialState references unknown state '${definition.initialState}'`,
    )
  }

  const declaredActions = new Set(definition.actions)
  const declaredOutputs = new Set(definition.outputs ?? [])

  Object.entries(definition.states).forEach(([stateName, stateDefinition]) => {
    if (stateName.length === 0) {
      throw new Error("state names must be non-empty strings")
    }

    if (!isPlainObject(stateDefinition)) {
      throw new Error(`states.${stateName} must be an object`)
    }

    if (
      stateDefinition.dataSchema !== undefined &&
      !isPlainObject(stateDefinition.dataSchema)
    ) {
      throw new Error(
        `states.${stateName}.dataSchema must be a JSON Schema object`,
      )
    }

    if (
      stateDefinition.on !== undefined &&
      !isPlainObject(stateDefinition.on)
    ) {
      throw new Error(`states.${stateName}.on must be an object`)
    }

    Object.entries(stateDefinition.on ?? {}).forEach(
      ([actionName, transition]) => {
        const path = `states.${stateName}.on.${actionName}`

        if (actionName.length === 0 || !declaredActions.has(actionName)) {
          throw new Error(`${path} references unknown action '${actionName}'`)
        }

        if (!isPlainObject(transition)) {
          throw new Error(`${path} must be an object`)
        }

        if (
          transition.target !== undefined &&
          (typeof transition.target !== "string" ||
            !hasOwn(definition.states, transition.target))
        ) {
          throw new Error(
            `${path}.target references unknown state '${transition.target}'`,
          )
        }

        if (transition.guard !== undefined) {
          if (
            typeof transition.guard !== "string" ||
            transition.guard.length === 0
          ) {
            throw new Error(`${path}.guard must be a non-empty string`)
          }

          getImplementation(
            implementations.guards,
            transition.guard,
            `${path}.guard`,
            "guard",
          )
        }

        if (transition.update !== undefined) {
          if (
            typeof transition.update !== "string" ||
            transition.update.length === 0
          ) {
            throw new Error(`${path}.update must be a non-empty string`)
          }

          getImplementation(
            implementations.updates,
            transition.update,
            `${path}.update`,
            "update",
          )
        }

        if (transition.emit !== undefined) {
          if (
            typeof transition.emit !== "string" ||
            !declaredOutputs.has(transition.emit)
          ) {
            throw new Error(
              `${path}.emit references unknown output '${transition.emit}'`,
            )
          }
        }

        if (
          transition.emitPayload !== undefined &&
          transition.emit === undefined
        ) {
          throw new Error(`${path}.emitPayload requires an emit output`)
        }

        if (
          transition.effects !== undefined &&
          !Array.isArray(transition.effects)
        ) {
          throw new Error(`${path}.effects must be an array`)
        }

        const effectReferences = transition.effects ?? []
        effectReferences.forEach((reference, index) => {
          if (
            !isPlainObject(reference) ||
            typeof reference["name"] !== "string" ||
            reference["name"].length === 0
          ) {
            throw new Error(
              `${path}.effects[${index}].name must be a non-empty string`,
            )
          }

          getImplementation(
            implementations.effects,
            reference["name"],
            `${path}.effects[${index}].name`,
            "effect",
          )
        })
      },
    )
  })
}

const createActionMap = (names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map(name => [name, action(name)]))

const isStateReturnArray = (
  value: DeclarativeEffectReturn,
): value is ReadonlyArray<StateReturn> => Array.isArray(value)

export const createDeclarativeMachine = (
  definition: DeclarativeMachineDefinition,
  implementations: DeclarativeMachineImplementations = {},
): DeclarativeCreatedMachine => {
  validateDefinition(definition, implementations)

  const normalizedDefinition = cloneJsonValue(
    definition,
    "definition",
  ) as DeclarativeMachineDefinition
  const actions = createActionMap(normalizedDefinition.actions)
  const outputs = createActionMap(normalizedDefinition.outputs ?? [])
  const stateFactories = new Map<string, DeclarativeState>()
  const getStateFactory = (name: string): DeclarativeState => {
    const stateFactory = stateFactories.get(name)
    if (!stateFactory) {
      throw new Error(`Unknown declarative state '${name}'`)
    }
    return stateFactory
  }

  Object.entries(normalizedDefinition.states).forEach(
    ([stateName, stateDefinition]) => {
      const handlers = Object.fromEntries(
        Object.entries(stateDefinition.on ?? {}).map(
          ([actionName, transition]) => {
            const handler: DeclarativeHandler = (data, payload, utils) => {
              const context: DeclarativeHandlerContext = {
                args: transition.guardArgs,
                data,
                payload,
              }

              if (transition.guard !== undefined) {
                const guard = getImplementation(
                  implementations.guards,
                  transition.guard,
                  `states.${stateName}.on.${actionName}.guard`,
                  "guard",
                )
                if (!guard(context)) return undefined
              }

              const nextData =
                transition.update === undefined
                  ? data
                  : getImplementation(
                      implementations.updates,
                      transition.update,
                      `states.${stateName}.on.${actionName}.update`,
                      "update",
                    )({
                      ...context,
                      args: transition.updateArgs,
                    })

              const results: StateReturn[] = []
              if (transition.target !== undefined) {
                results.push(getStateFactory(transition.target)(nextData))
              } else if (transition.update !== undefined) {
                results.push(utils.update(nextData))
              }

              const effectReferences = transition.effects ?? []
              effectReferences.forEach(reference => {
                const effect = getImplementation(
                  implementations.effects,
                  reference.name,
                  `states.${stateName}.on.${actionName}.effects`,
                  "effect",
                )({
                  ...context,
                  args: reference.args,
                })

                if (effect === undefined) return
                if (isStateReturnArray(effect)) {
                  effect.forEach(item => results.push(item))
                } else {
                  results.push(effect)
                }
              })

              if (transition.emit !== undefined) {
                results.push(
                  output(action(transition.emit, transition.emitPayload)),
                )
              }

              return results
            }

            return [actionName, handler]
          },
        ),
      ) as DeclarativeHandlerMap

      stateFactories.set(
        stateName,
        state<DeclarativeAction, DeclarativeData>(handlers, {
          name: stateName,
        }),
      )
    },
  )

  const contract: MachineContract = {
    states: Object.fromEntries(
      Object.entries(normalizedDefinition.states)
        .filter(
          ([, stateDefinition]) => stateDefinition.dataSchema !== undefined,
        )
        .map(([stateName, stateDefinition]) => [
          stateName,
          stateDefinition.dataSchema!,
        ]),
    ),
    transitions: Object.entries(normalizedDefinition.states).flatMap(
      ([stateName, stateDefinition]) =>
        Object.entries(stateDefinition.on ?? {}).map(
          ([actionName, transition]) => ({
            action: actionName,
            from: stateName,
            to: transition.target ?? stateName,
          }),
        ),
    ),
  }

  const machine = createMachine({
    actions,
    contract,
    id: normalizedDefinition.id,
    ...(normalizedDefinition.name === undefined
      ? {}
      : { name: normalizedDefinition.name }),
    outputActions: outputs,
    states: Object.fromEntries(stateFactories),
    ...(normalizedDefinition.version === undefined
      ? {}
      : { version: normalizedDefinition.version }),
  })

  return machine.withInitialState(
    getStateFactory(normalizedDefinition.initialState)(
      normalizedDefinition.initialData,
    ),
  )
}
