import { Context, History } from "./context.js"
import type { Input, InputValues } from "./inputs.js"
import type { ContractSchema, MachineContract } from "./machineContract.js"
import type { StateSelector } from "./selectors.js"
import { runStateSelector } from "./selectors.js"
import type { BoundStateFn, StateTransition } from "./state.js"

type PreviewStateFactory = BoundStateFn<string, any, any>
type PreviewSelectors = Record<string, StateSelector<any, any>>
type PreviewMachine = {
  states: Record<string, PreviewStateFactory>
  selectors?: PreviewSelectors
  inputs?: ReadonlyArray<Input<unknown>>
  contract?: MachineContract
}

export interface PreviewStateOptions {
  /** Effective input overrides; omitted keys use their declared defaults. */
  inputs?: InputValues
}

export type StatePreview<
  State extends PreviewStateFactory,
  Selectors extends PreviewSelectors = Record<string, never>,
> = {
  state: {
    name: ReturnType<State>["name"]
    data: ReturnType<State>["data"]
    schema: ContractSchema | undefined
  }
  selectors: {
    [Key in keyof Selectors]: ReturnType<Selectors[Key]["select"]> | undefined
  }
}

/**
 * Describe a state and evaluate pure selectors without creating a runtime.
 * No lifecycle, transition or effect handlers run, including child setup.
 */
export const previewState = <
  Machine extends PreviewMachine,
  State extends Machine["states"][keyof Machine["states"]],
>(
  machine: Machine,
  state: State,
  ...args: ReturnType<NoInfer<State>>["data"] extends undefined
    ? [data?: undefined, options?: PreviewStateOptions]
    : [data: ReturnType<NoInfer<State>>["data"], options?: PreviewStateOptions]
): StatePreview<State, NonNullable<Machine["selectors"]>> => {
  const entry = Object.entries(machine.states).find(
    ([, candidate]) => candidate === state,
  )
  if (!entry) {
    throw new Error(`Preview state "${state.name}" is not declared`)
  }

  const data = args[0]
  const options = args[1]
  const transition: StateTransition<string, any, unknown> = state(data)
  const definitions = new Map<string, Input<unknown>>()
  for (const input of machine.inputs ?? []) {
    if (definitions.has(input.name)) {
      throw new Error(`Duplicate input "${input.name}"`)
    }
    definitions.set(input.name, input)
  }
  for (const name of Object.keys(options?.inputs ?? {})) {
    if (!definitions.has(name)) {
      throw new Error(`Input "${name}" is not declared`)
    }
  }
  const inputs = {
    ...Object.fromEntries(
      [...definitions].map(([name, input]) => [name, input.defaultValue]),
    ),
    ...options?.inputs,
  }
  const context = new Context(
    new History([transition]),
    { enableLogging: false },
    inputs,
    definitions,
  )

  return {
    state: {
      name: transition.name,
      data: transition.data,
      schema:
        machine.contract?.states?.[state.name] ??
        machine.contract?.states?.[entry[0]],
    },
    selectors: Object.fromEntries(
      Object.entries(machine.selectors ?? {}).map(([name, selector]) => [
        name,
        runStateSelector(selector, transition, context),
      ]),
    ),
  } as StatePreview<State, NonNullable<Machine["selectors"]>>
}
