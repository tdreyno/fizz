export type Input<Value> = {
  readonly name: string
  readonly defaultValue: Value
  readonly required?: boolean
}

export const defineInput = <Value>(
  name: string,
  defaultValue: Value,
): Input<Value> => ({ name, defaultValue })

export type InputValues = Readonly<Record<string, unknown>>

export type InputReader = {
  getInput: <Value>(input: Input<Value>) => Value
}
