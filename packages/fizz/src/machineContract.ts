import type { CapabilityRequirement } from "./capability.js"

type StandardSchemaResult =
  | { readonly value: unknown; readonly issues?: undefined }
  | { readonly issues: ReadonlyArray<{ readonly message: string }> }

export type StandardSchema = {
  readonly "~standard": {
    readonly version: 1
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult | PromiseLike<StandardSchemaResult>
  }
}

export type ContractSchema = StandardSchema | Readonly<Record<string, unknown>>

export type MachineContractTransition = {
  action: string
  from: string
  to: string
}

export type MachineContract = {
  input?: ContractSchema
  actions?: Readonly<Record<string, ContractSchema>>
  outputs?: Readonly<Record<string, ContractSchema>>
  selectors?: Readonly<Record<string, ContractSchema>>
  states?: Readonly<Record<string, ContractSchema>>
  transitions?: ReadonlyArray<MachineContractTransition>
}

export type ContractViolationPolicy = "error" | "ignore" | "warn"

export type ContractSchemaValidator = (
  schema: ContractSchema,
  value: unknown,
) => ReadonlyArray<{ readonly message: string }> | undefined

type DescribableMachine = {
  actions?: object
  capabilities?: ReadonlyArray<CapabilityRequirement>
  contract?: MachineContract
  initialState?: unknown
  name?: string
  outputActions?: object
  outputs?: object
  selectors?: object
  states: Record<string, { name: string }>
}

const namesWithSchemas = (
  entries: object | undefined,
  schemas: Readonly<Record<string, ContractSchema>> | undefined,
): Record<string, ContractSchema | undefined> => {
  const names = (Object.entries(entries ?? {}) as Array<[string, unknown]>).map(
    ([key, value]) => {
      if (typeof value !== "function" || !("type" in value)) return key
      return typeof value.type === "string" ? value.type : key
    },
  )

  return Object.fromEntries(
    [...new Set([...names, ...Object.keys(schemas ?? {})])].map(name => [
      name,
      schemas?.[name],
    ]),
  )
}

export const describeMachine = (machine: DescribableMachine) => {
  const contract = machine.contract
  const initialState = machine.initialState
  const entry =
    typeof initialState === "object" &&
    initialState !== null &&
    "name" in initialState &&
    typeof initialState.name === "string"
      ? initialState.name
      : undefined

  return {
    name: machine.name,
    capabilities: Object.fromEntries(
      (machine.capabilities ?? []).map(({ name, schema }) => [name, schema]),
    ),
    input: contract?.input,
    actions: namesWithSchemas(machine.actions, contract?.actions),
    outputs: namesWithSchemas(
      machine.outputActions ?? machine.outputs,
      contract?.outputs,
    ),
    selectors: Object.fromEntries(
      [
        ...new Set([
          ...Object.keys(machine.selectors ?? {}),
          ...Object.keys(contract?.selectors ?? {}),
        ]),
      ].map(name => [name, contract?.selectors?.[name]]),
    ),
    states: Object.fromEntries(
      Object.entries(machine.states).map(([key, value]) => [
        value.name,
        contract?.states?.[value.name] ?? contract?.states?.[key],
      ]),
    ),
    entry,
    transitions: contract?.transitions,
  }
}

export const validateContractPayload = (
  schema: ContractSchema | undefined,
  value: unknown,
  label: string,
  policy: ContractViolationPolicy,
  validator?: ContractSchemaValidator,
): void => {
  if (!schema || policy === "ignore") return

  let issues: ReadonlyArray<{ readonly message: string }> | undefined
  if (validator) {
    issues = validator(schema, value)
  } else if ("~standard" in schema) {
    const standard = schema["~standard"]
    if (
      typeof standard !== "object" ||
      standard === null ||
      !("validate" in standard) ||
      typeof standard.validate !== "function"
    ) {
      throw new Error(`Invalid Standard Schema for ${label}`)
    }
    const validate = standard.validate as (value: unknown) => unknown
    const result = validate.call(standard, value)
    if (typeof result !== "object" || result === null || "then" in result) {
      throw new Error(
        `Contract schema for ${label} must validate synchronously`,
      )
    }
    if ("issues" in result) {
      issues = result.issues as
        | ReadonlyArray<{ readonly message: string }>
        | undefined
    }
  } else {
    throw new Error(
      `JSON Schema for ${label} requires a contractSchemaValidator`,
    )
  }

  if (!issues?.length) return

  const message = `Fizz contract violation for ${label}: ${issues.map(issue => issue.message).join(", ")}`
  if (policy === "error") throw new Error(message)
  console.warn(message)
}
