const generatedIdentities = new WeakSet<object>()

let globalStrictMode = false

export const setStrictMode = (enabled: boolean): void => {
  globalStrictMode = enabled
}

export const isStrictMode = (): boolean => globalStrictMode

export const markGeneratedIdentity = <T extends object>(value: T): T => {
  generatedIdentities.add(value)
  return value
}

export const hasGeneratedIdentity = (value: object): boolean =>
  generatedIdentities.has(value)

export const validateIdentities = (values: unknown, kind: string): void => {
  if (values === undefined) return
  if (typeof values !== "object" || values === null) {
    throw new Error(`Strict mode requires explicit ${kind} IDs.`)
  }
  Object.entries(values as Record<string, unknown>).forEach(([key, value]) => {
    if (
      typeof value !== "function" ||
      hasGeneratedIdentity(value) ||
      (kind === "state" ? !value.name : !("type" in value) || !value.type)
    ) {
      throw new Error(
        `Strict mode requires an explicit ID for ${kind} "${key}".`,
      )
    }
  })
}
