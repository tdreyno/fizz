import { pathToFileURL } from "node:url"

import { describeMachine } from "../../machineContract.js"
import type { MachineGraph } from "./machineGraph.js"

export const loadRuntimeGraph = async (
  path: string,
): Promise<MachineGraph | undefined> => {
  const module: { default?: unknown } = (await import(
    pathToFileURL(path).href
  )) as { default?: unknown }
  const machine = module.default
  if (
    typeof machine !== "object" ||
    machine === null ||
    !("states" in machine) ||
    typeof machine.states !== "object" ||
    machine.states === null
  ) {
    throw new Error(`Runtime module ${path} must default-export a machine`)
  }
  const states = Object.entries(machine.states) as Array<[string, unknown]>
  if (states.some(([, state]) => typeof state !== "function" || !state.name)) {
    throw new Error(`Runtime module ${path} has invalid machine states`)
  }
  const description = describeMachine(
    machine as Parameters<typeof describeMachine>[0],
  )
  if (description.transitions === undefined) return undefined

  return {
    entryState: description.entry ?? "Unknown",
    name: description.name ?? "Machine",
    outputs: Object.keys(description.outputs),
    sourceFilePath: path,
    stateIndexPath: path,
    states: Object.keys(description.states).map(name => ({
      filePath: path,
      kind: "state",
      name,
      notes: [],
      outputs: [],
      transitions: description
        .transitions!.filter(transition => transition.from === name)
        .map(transition => ({
          action: transition.action,
          kind: transition.to === name ? "self" : "normal",
          target: transition.to,
        })),
    })),
  }
}
