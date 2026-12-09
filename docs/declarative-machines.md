# Declarative machines

Use a declarative machine when a workflow definition needs to be stored as JSON,
edited by tools, or reimplemented by another host. This is an additive,
versioned subset of Fizz: `createMachine(...)` and function-based states remain
the full TypeScript API. Serialize the definition value itself; the compiled
machine still contains JavaScript handlers and is not a JSON document.

## Define a machine

The definition contains only JSON-compatible data. Named guards, updates, and
effects are supplied separately by the host that runs it:

```ts
import {
  action,
  createDeclarativeMachine,
  createRuntime,
  effect,
} from "@tdreyno/fizz"

const definition = {
  formatVersion: 1,
  id: "pressable",
  version: 1,
  name: "Pressable",
  initialState: "idle",
  initialData: { presses: 0 },
  actions: ["PressStart", "PressEnd"],
  outputs: ["activated"],
  states: {
    idle: {
      dataSchema: {
        type: "object",
        properties: { presses: { type: "integer" } },
      },
      on: {
        PressStart: {
          target: "pressing",
          guard: "enabled",
          update: "incrementPresses",
          updateArgs: { by: 1 },
          effects: [{ name: "track", args: { event: "press-start" } }],
        },
      },
    },
    pressing: {
      on: {
        PressEnd: {
          target: "idle",
          emit: "activated",
          emitPayload: { presses: 1 },
        },
      },
    },
  },
} as const

const machine = createDeclarativeMachine(definition, {
  guards: {
    enabled: ({ payload }) =>
      typeof payload === "object" &&
      payload !== null &&
      "enabled" in payload &&
      payload.enabled === true,
  },
  updates: {
    incrementPresses: ({ data, args }) => {
      if (
        typeof data !== "object" ||
        data === null ||
        !("presses" in data) ||
        typeof data.presses !== "number" ||
        typeof args !== "object" ||
        args === null ||
        !("by" in args) ||
        typeof args.by !== "number"
      ) {
        throw new Error("Invalid press count update")
      }

      return { presses: data.presses + args.by }
    },
  },
  effects: {
    track: ({ args }) => effect("track", args),
  },
})

const runtime = createRuntime(machine, machine.initialState)
await runtime.run(action("PressStart", { enabled: true }))
```

`formatVersion` versions the JSON format. The optional machine `version` is a
separate persisted-machine version, as with `createMachine`. `actions` and
`outputs` list the names the definition may use. A state's `dataSchema` is a
JSON Schema object describing that state's data.

States may also declare `entry`, `exit`, `after`, and `onInput` transitions.
`entry` runs for `Enter`, `exit` for `Exit`, `after` arms timeout effects
(`fizz:after:<index>`), and `onInput` reacts to an `InputChanged` payload.
Each lifecycle transition supports the same target, guard, update, effect,
emit, and `when` fields as an ordinary `on` transition, with `exit` restricted
from declaring `target` or `update`.

On a transition, Fizz checks the guard first. If it passes, the named update
computes the next data, then Fizz applies the target transition (or updates the
current state when there is no target), runs listed effects in order, and emits
the optional output with its static `emitPayload`. A target without an update
carries the current data. A
rejected guard does none of this. Effect implementations return Fizz `Effect`,
`Action`, or state-transition values, so those implementations are host code;
they are not part of the serialized definition. Effect factories run
synchronously; use Fizz's effect helpers for asynchronous work. For equivalent
behavior across hosts, action payloads should also be JSON values.

## Inputs and value references

For simple host-neutral behavior, a declarative machine can read current inputs
and action payloads without a named implementation:

```ts
import { action, createDeclarativeMachine, createRuntime } from "@tdreyno/fizz"
import type { DeclarativeMachineDefinition } from "@tdreyno/fizz"

const clickable = {
  formatVersion: 1,
  id: "clickable",
  initialState: "ready",
  initialData: null,
  inputs: {
    disabled: { schema: { type: "boolean" }, default: false },
  },
  actions: {
    Activate: { payloadSchema: { enum: ["pointer", "keyboard"] } },
  },
  outputs: {
    Activated: { payloadSchema: { enum: ["pointer", "keyboard"] } },
  },
  states: {
    ready: {
      on: {
        Activate: {
          when: { read: { from: "input", path: "/disabled" }, equals: false },
          emit: "Activated",
          emitPayloadFrom: { from: "payload", path: "" },
        },
      },
    },
  },
} satisfies DeclarativeMachineDefinition

const machine = createDeclarativeMachine(clickable)
const runtime = createRuntime(machine, machine.initialState)
runtime.onOutput(value => console.log(value.payload))
await runtime.run(action("Activate", "keyboard")) // emits "keyboard"
runtime.setInputs({ disabled: true })
await runtime.run(action("Activate", "pointer")) // emits nothing
```

Declare each input with a JSON Schema and either a `default` or
`required: true`. Required inputs must be supplied in the runtime's `inputs`
option and cannot be released by `replaceInputs`. Input values are read at
dispatch, so `setInputs` changes the next guard evaluation. Named guards still
work; if both `when` and `guard` are present, both must pass.

Value references use JSON Pointer: `""` selects the whole value, `/a~1b`
selects the `a/b` property, and `~0` represents `~`. Sources are `input`,
`data`, and `payload`. Missing paths throw instead of reading as false.
`data` always means pre-transition data, including for `emitPayloadFrom`.
`when.equals` uses structural JSON equality. Use either `emitPayload` or
`emitPayloadFrom`, not both.

Action and output arrays remain shorthand for names without payload schemas.
The map form above adds schemas to `describeMachine`'s contract.

## Validation and runtime behavior

`createDeclarativeMachine(...)` checks the format version, JSON-compatible
definition values, declared action/output names, initial and target states, and
registered guard/update/effect references. Errors include the relevant
definition path, such as `states.idle.on.PressStart.guard`.

The compiler rejects unknown fields and invalid combinations, validates input
defaults and initial data against their schemas, and uses the bundled Ajv
Draft 2020-12 validator. At runtime, input values, action/output payloads and
state data follow `contractViolation`: `"error"` rejects invalid values before
committing state or delivering outputs, `"warn"` reports them and continues,
and `"ignore"` skips validation. The default is warn outside production and
ignore in production. A runtime `contractSchemaValidator` overrides the bundled
validator. Ajv compiles schemas dynamically, so environments with a strict
Content Security Policy must permit dynamic code generation.

The returned machine uses Fizz's existing `createMachine` and runtime
transition machinery. State, input, and payload schemas are available through
`describeMachine`. The format does not define arbitrary JavaScript, nested
machines, lifecycle handlers, or asynchronous control flow. Fizz's reserved
runtime action names cannot be declared as ordinary actions. Use the existing
TypeScript API when a workflow needs those features.

## JSON Schema

The format schema uses JSON Schema Draft 2020-12. Import it from:

```text
@tdreyno/fizz/schemas/declarative-machine-v1.schema.json
```

The schema checks the definition's structure. Reference checks—such as whether
a target state exists or a guard has a registered implementation—are performed
by `createDeclarativeMachine(...)`, because those checks depend on the
definition and its host registry.
