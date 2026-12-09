import { Ajv2020 } from "ajv/dist/2020.js"

import definitionSchema from "../schemas/declarative-machine-v1.schema.json" with { type: "json" }
import type { Action, ActionBuilder } from "./action.js"
import { action } from "./action.js"
import type { CreatedMachineDefinition } from "./createMachine.js"
import { createMachine } from "./createMachine.js"
import { output, startTimer } from "./effect.js"
import type { Input } from "./inputs.js"
import { defineInput } from "./inputs.js"
import type { ContractSchema, MachineContract } from "./machineContract.js"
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

export type DeclarativeValueReference = {
  from: "input" | "data" | "payload"
  path: string
}

export type DeclarativeInputDefinition =
  | { schema: DeclarativeJsonSchema; default: DeclarativeJsonValue }
  | { schema: DeclarativeJsonSchema; required: true }

export type DeclarativePayloadDeclarations =
  | ReadonlyArray<string>
  | Readonly<Record<string, { payloadSchema?: DeclarativeJsonSchema }>>

export type DeclarativeTransitionDefinition = {
  target?: string
  guard?: string
  guardArgs?: DeclarativeJsonValue
  when?: { read: DeclarativeValueReference; equals: DeclarativeJsonValue }
  update?: string
  updateArgs?: DeclarativeJsonValue
  effects?: ReadonlyArray<DeclarativeEffectReference>
  emit?: string
  emitPayload?: DeclarativeJsonValue
  emitPayloadFrom?: DeclarativeValueReference
}

export type DeclarativeStateDefinition = {
  dataSchema?: DeclarativeJsonSchema
  on?: Readonly<Record<string, DeclarativeTransitionDefinition>>
  entry?: DeclarativeTransitionDefinition
  exit?: DeclarativeTransitionDefinition
  after?: ReadonlyArray<
    DeclarativeTransitionDefinition & {
      delay: number | DeclarativeValueReference
    }
  >
  onInput?: Readonly<Record<string, DeclarativeTransitionDefinition>>
}

export type DeclarativeMachineDefinition = {
  formatVersion: 1
  id: string
  name?: string
  version?: number
  initialState: string
  initialData: DeclarativeJsonValue
  inputs?: Readonly<Record<string, DeclarativeInputDefinition>>
  actions: DeclarativePayloadDeclarations
  outputs?: DeclarativePayloadDeclarations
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

type DeclarativeAction = Action<string, unknown>
type DeclarativeState = BoundStateFn<string, DeclarativeAction, unknown>
type DeclarativeUtils = Parameters<State<string, DeclarativeAction, unknown>>[2]
type DeclarativeHandler = (
  data: unknown,
  payload: unknown,
  utils: DeclarativeUtils,
) => void | StateReturn | ReadonlyArray<StateReturn>
type DeclarativeHandlerMap = Parameters<
  typeof state<DeclarativeAction, unknown>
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
  "InputChanged",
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
    throw new TypeError(`${path} must contain only JSON values`)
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
  Object.hasOwn(record, key)

const schemaValidators = new WeakMap<object, ReturnType<Ajv2020["compile"]>>()

const getSchemaValidator = (schema: ContractSchema) => {
  const cached = schemaValidators.get(schema)
  if (cached) return cached
  const validator = new Ajv2020({
    addUsedSchema: false,
    allErrors: true,
    strict: false,
  }).compile(schema)
  if ("$async" in validator && validator.$async === true) {
    throw new Error("Declarative JSON Schemas must validate synchronously")
  }
  schemaValidators.set(schema, validator)
  return validator
}

const compileJsonSchema = (schema: ContractSchema) => {
  return getSchemaValidator(schema)
}

const validateJsonSchema = (schema: ContractSchema, value: unknown) => {
  const validate = compileJsonSchema(schema)
  return validate(value)
    ? undefined
    : (validate.errors ?? []).map(error => ({
        message: `${error.instancePath || "/"} ${error.message ?? "invalid value"}`,
      }))
}

const isNameArray = (
  declarations: DeclarativePayloadDeclarations,
): declarations is ReadonlyArray<string> => Array.isArray(declarations)

const declarationNames = (declarations: DeclarativePayloadDeclarations) => {
  if (isNameArray(declarations)) return declarations
  if (!isPlainObject(declarations)) {
    throw new TypeError(
      "action and output declarations must be an array or object",
    )
  }
  return Object.keys(declarations)
}

const assertNames = (
  names: ReadonlyArray<string>,
  path: string,
  rejectReservedActions = false,
): void => {
  if (!Array.isArray(names)) {
    throw new TypeError(`${path} must be an array`)
  }

  const seen = new Set<string>()
  for (let index = 0; index < names.length; index += 1) {
    if (!Object.hasOwn(names, index)) {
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
    throw new TypeError(`${path} must reference a callable ${kind} '${name}'`)
  }

  return implementation
}

const validateNamedImplementation = (
  name: string | undefined,
  implementations: Readonly<Record<string, unknown>> | undefined,
  path: string,
  kind: string,
): void => {
  if (name === undefined) return
  if (typeof name !== "string" || name.length === 0) {
    throw new Error(`${path} must be a non-empty string`)
  }
  getImplementation(implementations, name, path, kind)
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

  assertNames(declarationNames(definition.actions), "actions", true)
  if (definition.outputs !== undefined) {
    assertNames(declarationNames(definition.outputs), "outputs")
  }

  if (
    typeof definition.initialState !== "string" ||
    !hasOwn(definition.states, definition.initialState)
  ) {
    throw new Error(
      `initialState references unknown state '${definition.initialState}'`,
    )
  }

  const declaredActions = new Set(declarationNames(definition.actions))
  const declaredOutputs = new Set(declarationNames(definition.outputs ?? []))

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

        if (stateDefinition.exit !== undefined) {
          if (
            stateDefinition.exit.target !== undefined ||
            stateDefinition.exit.update !== undefined
          ) {
            throw new Error(
              `states.${stateName}.exit cannot declare target or update`,
            )
          }
        }

        Object.entries(stateDefinition.onInput ?? {}).forEach(
          ([inputName, transition]) => {
            if (
              definition.inputs === undefined ||
              !Object.hasOwn(definition.inputs, inputName)
            ) {
              throw new Error(
                `states.${stateName}.onInput.${inputName} references unknown input '${inputName}'`,
              )
            }
            if (!isPlainObject(transition)) {
              throw new Error(
                `states.${stateName}.onInput.${inputName} must be an object`,
              )
            }
          },
        )

        validateNamedImplementation(
          transition.guard,
          implementations.guards,
          `${path}.guard`,
          "guard",
        )
        validateNamedImplementation(
          transition.update,
          implementations.updates,
          `${path}.update`,
          "update",
        )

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

  const validateMachineSchema = getSchemaValidator(
    definitionSchema as ContractSchema,
  )
  if (!validateMachineSchema(definition)) {
    throw new Error(
      `Invalid declarative definition: ${JSON.stringify(validateMachineSchema.errors)}`,
    )
  }

  Object.entries(definition.states).forEach(([name, state]) => {
    if (state.dataSchema) {
      try {
        compileJsonSchema(state.dataSchema)
      } catch (error) {
        throw new Error(`states.${name}.dataSchema: ${String(error)}`, {
          cause: error,
        })
      }
    }
  })
  for (const [kind, declarations] of [
    ["actions", definition.actions],
    ["outputs", definition.outputs ?? []],
  ] as const) {
    Object.entries(payloadSchemas(declarations)).forEach(([name, schema]) => {
      try {
        compileJsonSchema(schema)
      } catch (error) {
        throw new Error(`${kind}.${name}.payloadSchema: ${String(error)}`, {
          cause: error,
        })
      }
    })
  }

  const initialSchema = definition.states[definition.initialState]?.dataSchema
  if (initialSchema) {
    const errors = validateJsonSchema(initialSchema, definition.initialData)
    if (errors?.length) {
      throw new Error(
        `initialData: ${errors.map(issue => issue.message).join(", ")}`,
      )
    }
  }
  Object.entries(definition.inputs ?? {}).forEach(([name, input]) => {
    if ("default" in input) {
      const errors = validateJsonSchema(input.schema, input.default)
      if (errors?.length) {
        throw new Error(
          `inputs.${name}.default: ${errors.map(issue => issue.message).join(", ")}`,
        )
      }
    } else {
      compileJsonSchema(input.schema)
    }
  })
}

const createActionMap = (names: ReadonlyArray<string>) =>
  Object.fromEntries(names.map(name => [name, action(name)]))

const payloadSchemas = (declarations: DeclarativePayloadDeclarations) =>
  isNameArray(declarations)
    ? {}
    : Object.fromEntries(
        Object.entries(declarations).flatMap(([name, contract]) =>
          contract.payloadSchema === undefined
            ? []
            : [[name, contract.payloadSchema]],
        ),
      )

const readReference = (
  reference: DeclarativeValueReference,
  sources: { input: Record<string, unknown>; data: unknown; payload: unknown },
): unknown => {
  let value: unknown = sources[reference.from]
  for (const encoded of reference.path === ""
    ? []
    : reference.path.slice(1).split("/")) {
    const key = encoded.replaceAll("~1", "/").replaceAll("~0", "~")
    if (
      typeof value !== "object" ||
      value === null ||
      (Array.isArray(value) && !/^(0|[1-9]\d*)$/.test(key)) ||
      !Object.hasOwn(value, key)
    ) {
      throw new Error(`Missing ${reference.from} value at '${reference.path}'`)
    }
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

const isJsonArray = (
  value: DeclarativeJsonValue,
): value is ReadonlyArray<DeclarativeJsonValue> => Array.isArray(value)

const jsonEquals = (left: unknown, right: DeclarativeJsonValue): boolean => {
  if (left === right) return true
  if (isJsonArray(right)) {
    return (
      Array.isArray(left) &&
      left.length === right.length &&
      right.every((item, index) => jsonEquals(left[index], item))
    )
  }
  if (right !== null && typeof right === "object") {
    return (
      isPlainObject(left) &&
      Object.keys(left).length === Object.keys(right).length &&
      Object.entries(right).every(
        ([key, value]) =>
          Object.hasOwn(left, key) && jsonEquals(left[key], value),
      )
    )
  }
  return false
}

const isStateReturnArray = (
  value: DeclarativeEffectReturn,
): value is ReadonlyArray<StateReturn> => Array.isArray(value)

const appendEffectResult = (
  results: StateReturn[],
  effect: DeclarativeEffectReturn,
): void => {
  if (effect === undefined) return
  if (isStateReturnArray(effect)) {
    effect.forEach(item => results.push(item))
  } else {
    results.push(effect)
  }
}

export const createDeclarativeMachine = (
  definition: DeclarativeMachineDefinition,
  implementations: DeclarativeMachineImplementations = {},
): DeclarativeCreatedMachine => {
  validateDefinition(definition, implementations)

  const normalizedDefinition = cloneJsonValue(
    definition,
    "definition",
  ) as DeclarativeMachineDefinition
  const actions = createActionMap(
    declarationNames(normalizedDefinition.actions),
  )
  const outputs = createActionMap(
    declarationNames(normalizedDefinition.outputs ?? []),
  )
  const inputs = Object.fromEntries(
    Object.entries(normalizedDefinition.inputs ?? {}).map(
      ([name, declaration]) => [
        name,
        "default" in declaration
          ? defineInput(name, declaration.default)
          : { ...defineInput(name, undefined), required: true },
      ],
    ),
  ) as Record<string, Input<unknown>>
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

              const sources = {
                input: Object.fromEntries(
                  Object.entries(inputs).map(([name, input]) => [
                    name,
                    utils.getInput(input),
                  ]),
                ),
                data,
                payload,
              }
              if (
                transition.when &&
                !jsonEquals(
                  readReference(transition.when.read, sources),
                  transition.when.equals,
                )
              )
                return undefined

              if (transition.guard !== undefined) {
                const guard = getImplementation(
                  implementations.guards,
                  transition.guard,
                  `states.${stateName}.on.${actionName}.guard`,
                  "guard",
                )
                if (!guard(context)) return undefined
              }

              const emittedPayload =
                transition.emitPayloadFrom === undefined
                  ? transition.emitPayload
                  : readReference(transition.emitPayloadFrom, sources)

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

                appendEffectResult(results, effect)
              })

              if (transition.emit !== undefined) {
                results.push(output(action(transition.emit, emittedPayload)))
              }

              return results
            }

            return [actionName, handler]
          },
        ),
      ) as DeclarativeHandlerMap

      const applyLifecycleTransition = (
        transition: DeclarativeTransitionDefinition,
        data: unknown,
        payload: unknown,
        utils: DeclarativeUtils,
      ): void | StateReturn | ReadonlyArray<StateReturn> => {
        const sources = {
          input: Object.fromEntries(
            Object.entries(inputs).map(([name, input]) => [
              name,
              utils.getInput(input),
            ]),
          ),
          data,
          payload,
        }
        if (
          transition.when &&
          !jsonEquals(
            readReference(transition.when.read, sources),
            transition.when.equals,
          )
        )
          return undefined

        const emittedPayload =
          transition.emitPayloadFrom === undefined
            ? transition.emitPayload
            : readReference(transition.emitPayloadFrom, sources)
        const nextData =
          transition.update === undefined
            ? data
            : getImplementation(
                implementations.updates,
                transition.update,
                `states.${stateName}.update`,
                "update",
              )({
                args: transition.updateArgs,
                data,
                payload,
              })
        const results: StateReturn[] = []
        if (transition.target !== undefined) {
          results.push(getStateFactory(transition.target)(nextData))
        } else if (transition.update !== undefined) {
          results.push(utils.update(nextData))
        }
        ;(transition.effects ?? []).forEach(reference => {
          const effect = getImplementation(
            implementations.effects,
            reference.name,
            `states.${stateName}.effects`,
            "effect",
          )({ args: reference.args, data, payload })
          appendEffectResult(results, effect)
        })
        if (transition.emit !== undefined) {
          results.push(output(action(transition.emit, emittedPayload)))
        }
        return results
      }

      if (stateDefinition.entry) {
        ;(handlers as Record<string, DeclarativeHandler>)["Enter"] = (
          data,
          payload,
          utils,
        ) => [
          ...(stateDefinition.after ?? []).map((after, index) => {
            const delay =
              typeof after.delay === "number"
                ? after.delay
                : readReference(after.delay, {
                    input: Object.fromEntries(
                      Object.entries(inputs).map(([name, input]) => [
                        name,
                        utils.getInput(input),
                      ]),
                    ),
                    data,
                    payload,
                  })
            if (typeof delay !== "number") {
              throw new Error(
                `states.${stateName}.after[${index}] delay must resolve to a number`,
              )
            }
            return startTimer(`fizz:after:${index}`, delay)
          }),
          ...((applyLifecycleTransition(
            stateDefinition.entry!,
            data,
            payload,
            utils,
          ) ?? []) as ReadonlyArray<StateReturn>),
        ]
      } else if (stateDefinition.after?.length) {
        ;(handlers as Record<string, DeclarativeHandler>)["Enter"] = (
          data,
          payload,
          utils,
        ) =>
          (stateDefinition.after ?? []).map((after, index) => {
            const delay =
              typeof after.delay === "number"
                ? after.delay
                : readReference(after.delay, {
                    input: Object.fromEntries(
                      Object.entries(inputs).map(([name, input]) => [
                        name,
                        utils.getInput(input),
                      ]),
                    ),
                    data,
                    payload,
                  })
            if (typeof delay !== "number") {
              throw new Error(
                `states.${stateName}.after[${index}] delay must resolve to a number`,
              )
            }
            return startTimer(`fizz:after:${index}`, delay)
          })
      }

      if (stateDefinition.exit) {
        ;(handlers as Record<string, DeclarativeHandler>)["Exit"] = (
          data,
          payload,
          utils,
        ) =>
          applyLifecycleTransition(stateDefinition.exit!, data, payload, utils)
      }

      Object.entries(stateDefinition.onInput ?? {}).forEach(
        ([inputName, transition]) => {
          const existing = (handlers as Record<string, DeclarativeHandler>)[
            "InputChanged"
          ]
          ;(handlers as Record<string, DeclarativeHandler>)["InputChanged"] = (
            data,
            payload,
            utils,
          ) => {
            const change = payload as { name?: unknown } | undefined
            if (change?.name !== inputName) {
              return existing?.(data, payload, utils)
            }
            return applyLifecycleTransition(transition, data, payload, utils)
          }
        },
      )
      ;(handlers as Record<string, DeclarativeHandler>)["TimerCompleted"] = (
        data,
        payload,
        utils,
      ) => {
        const timerPayload = payload as { timeoutId?: string }
        const index = (stateDefinition.after ?? []).findIndex(
          (_, candidate) =>
            `fizz:after:${candidate}` === timerPayload.timeoutId,
        )
        if (index < 0) return undefined
        return applyLifecycleTransition(
          stateDefinition.after![index]!,
          data,
          payload,
          utils,
        )
      }

      stateFactories.set(
        stateName,
        state<DeclarativeAction, unknown>(handlers, {
          name: stateName,
        }),
      )
    },
  )

  const contract: MachineContract = {
    ...(normalizedDefinition.inputs === undefined
      ? {}
      : {
          input: {
            type: "object",
            properties: Object.fromEntries(
              Object.entries(normalizedDefinition.inputs).map(
                ([name, input]) => [name, input.schema],
              ),
            ),
            required: Object.keys(normalizedDefinition.inputs),
          },
        }),
    actions: payloadSchemas(normalizedDefinition.actions),
    outputs: payloadSchemas(normalizedDefinition.outputs ?? []),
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
    contractSchemaValidator: validateJsonSchema,
    validateStateData: true,
    id: normalizedDefinition.id,
    inputs: Object.values(inputs),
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
