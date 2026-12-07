import type {
  CapabilityRegistration,
  CapabilityRequirement,
  CapabilityResult,
} from "../capability.js"
import type {
  ContractSchemaValidator,
  ContractViolationPolicy,
} from "../machineContract.js"
import { validateContractPayload } from "../machineContract.js"
import type { AsyncRuntimeEffectHandlerRegistry } from "./effectDispatcher.js"
import { effectCommand } from "./runtimeCommandFactory.js"
import type { RuntimeDebugCommand } from "./runtimeContracts.js"

export const createCapabilityRegistry = (
  requirements: ReadonlyArray<CapabilityRequirement>,
  registrations: ReadonlyArray<CapabilityRegistration>,
  policy: ContractViolationPolicy,
  validator?: ContractSchemaValidator,
): AsyncRuntimeEffectHandlerRegistry<RuntimeDebugCommand> => {
  const implementations = new Map<string, CapabilityRegistration>()
  for (const registration of registrations) {
    if (implementations.has(registration.name)) {
      throw new Error(`Duplicate host capability "${registration.name}"`)
    }
    implementations.set(registration.name, registration)
  }
  const declarations = new Map<string, CapabilityRequirement>()
  for (const requirement of requirements) {
    if (declarations.has(requirement.name)) {
      throw new Error(`Duplicate capability requirement "${requirement.name}"`)
    }
    if (!implementations.has(requirement.name)) {
      throw new Error(`Missing host capability "${requirement.name}"`)
    }
    declarations.set(requirement.name, requirement)
  }

  const toCommands = (result: CapabilityResult): RuntimeDebugCommand[] =>
    result === undefined
      ? []
      : (Array.isArray(result) ? result : [result]).map(effectCommand)

  return new Map([
    [
      "hostCapability",
      item => {
        const { name, payload } = item.data as {
          name: string
          payload: unknown
        }
        const requirement = declarations.get(name)
        const registration = implementations.get(name)
        if (!requirement || !registration) {
          throw new Error(`Undeclared host capability "${name}"`)
        }
        validateContractPayload(
          requirement.schema,
          payload,
          `capability ${name}`,
          policy,
          validator,
        )
        const result = registration.execute(payload)
        return result !== undefined && "then" in result
          ? Promise.resolve(result).then(toCommands)
          : toCommands(result)
      },
    ],
  ])
}
