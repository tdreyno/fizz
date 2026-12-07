import type { Effect } from "./effect.js"
import { effect } from "./effect.js"
import type { ContractSchema, StandardSchema } from "./machineContract.js"

export type CapabilityRequirement = {
  readonly name: string
  readonly schema?: ContractSchema
}

export type CapabilityResult =
  | void
  | Effect<unknown>
  | ReadonlyArray<Effect<unknown>>

export type CapabilityImplementation<Payload> = (
  payload: Payload,
) => CapabilityResult | PromiseLike<CapabilityResult>

export type CapabilityRegistration = {
  readonly name: string
  readonly execute: CapabilityImplementation<unknown>
}

export type Capability<Payload> = CapabilityRequirement & {
  effect: (payload: Payload) => Effect<{ name: string; payload: Payload }>
  implement: (
    implementation: CapabilityImplementation<Payload>,
  ) => CapabilityRegistration
}

export const defineCapability = <Payload>(
  name: string,
  schema?: ContractSchema,
): Capability<Payload> => {
  if (!name.trim()) throw new Error("A host capability requires a name")
  return {
    name,
    ...(schema === undefined ? {} : { schema }),
    effect: payload => effect("hostCapability", { name, payload }),
    implement: implementation => ({
      name,
      execute: payload => implementation(payload as Payload),
    }),
  }
}

const payloadSchema = (
  fields: Readonly<Record<string, "string" | "number">>,
  optional: Readonly<Record<string, "boolean">> = {},
): StandardSchema => ({
  "~standard": {
    version: 1,
    validate: value => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return { issues: [{ message: "Expected a capability payload object" }] }
      }
      const issues = Object.entries({ ...fields, ...optional }).flatMap(
        ([key, type]) =>
          key in optional && Reflect.get(value, key) === undefined
            ? []
            : typeof Reflect.get(value, key) === type
              ? []
              : [{ message: `Expected ${key} to be ${type}` }],
      )
      return issues.length > 0 ? { issues } : { value }
    },
  },
})

// Logical target IDs keep these declarations usable by non-DOM hosts.
export const focusRequest = defineCapability<{
  target: string
  preventScroll?: boolean
}>(
  "focus.request",
  payloadSchema({ target: "string" }, { preventScroll: "boolean" }),
)

export const pointerCapture = defineCapability<{
  target: string
  pointerId: number
}>("pointer.capture", payloadSchema({ target: "string", pointerId: "number" }))

export const pointerRelease = defineCapability<{
  target: string
  pointerId: number
}>("pointer.release", payloadSchema({ target: "string", pointerId: "number" }))

export const timerStart = defineCapability<{
  timeoutId: string
  delay: number
}>("timer.start", payloadSchema({ timeoutId: "string", delay: "number" }))

export const timerCancel = defineCapability<{
  timeoutId: string
}>("timer.cancel", payloadSchema({ timeoutId: "string" }))
