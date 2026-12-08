# Machine contracts

Machine contracts let integrations inspect the shape of an existing
`createMachine(...)` machine without reading its source. Metadata is optional:
machines without contracts continue to work as before.

```ts
import {
  action,
  createMachine,
  createRuntime,
  describeMachine,
  selectWhen,
  state,
} from "@tdreyno/fizz"
import type { Action } from "@tdreyno/fizz"
import { z } from "zod"

const submit = action("Submit").withPayload<{ value: string }>()
const saved = action("Saved").withPayload<{ value: string }>()
const valueSchema = z.object({ value: z.string() })
const Editing = state<Action<string, unknown>, { value: string }>(
  { Submit: (_, payload) => Complete(valueSchema.parse(payload)) },
  { name: "Editing" },
)
const Complete = state<Action<string, unknown>, { value: string }>(
  {},
  { name: "Complete" },
)

const machine = createMachine({
  name: "Editor",
  actions: { submit },
  outputs: { saved },
  selectors: { currentValue: selectWhen(Editing, data => data.value) },
  states: { Editing, Complete },
  initialState: Editing({ value: "" }),
  contract: {
    input: valueSchema,
    actions: { Submit: valueSchema },
    outputs: { Saved: valueSchema },
    selectors: { currentValue: z.string() },
    states: { Editing: valueSchema },
    transitions: [{ from: "Editing", action: "Submit", to: "Complete" }],
  },
})

const description = describeMachine(machine)
const runtime = createRuntime(machine, Editing({ value: "" }), {
  contractViolation: "error",
})
```

`input`, `actions`, `outputs`, `selectors`, and `states` accept Standard Schema
objects or JSON Schema-compatible objects. Action and output keys are action
**types**, not necessarily the property names in the action maps. State keys
are state names (or keys in `states`). Selector keys are selector names.
Selector and state schemas are descriptive metadata by default. A machine can
set `validateStateData: true` to validate the initial state and each state
transition under the runtime contract policy, before committing the transition.
Input metadata validates
the complete effective input object when a machine declares inputs: at runtime
creation, on external updates, and before a change request is emitted. A
machine without input declarations retains the previous descriptive-only input
contract behavior. Action and output payloads are validated as before.

`describeMachine` returns names and their schemas, the initial state name when
available, and declared transitions. Action/output names come from creator
types (falling back to map keys), plus any contract entries. Selectors and
states are taken from the machine. Fizz cannot infer arbitrary handler return
values without executing handlers or analyzing source: supply `transitions`
explicitly and keep them in sync with the code. An omitted transition list is
unknown, not an empty graph.

Standard Schema validators must be synchronous. JSON Schema is metadata unless
you provide `contractSchemaValidator(schema, value)` to the runtime or machine; it must
return an array of `{ message }` issues, or `undefined` when valid. If an
enabled JSON Schema has no validator, Fizz throws rather than silently accepting
the payload. An invalid action is checked before its handler runs, and an
invalid output before subscribers are notified. Schema transformations are not
applied to payloads.

The runtime option overrides a validator declared on the machine. Declarative
machines supply a bundled JSON Schema validator and enable state-data
validation automatically; see [Declarative machines](./declarative-machines.md).

`contractViolation` accepts `"warn"`, `"error"`, or `"ignore"`. The default is
`"warn"` outside production and `"ignore"` when `NODE_ENV` is `"production"`;
set the option explicitly to choose a production policy. Warnings do not stop
dispatch. Errors reject the runtime drain.

For diagrams from a compiled, default-exported machine, see
[CLI](./cli.md). Use only trusted modules: loading one executes its module
initialization.

Machines can also declare [host capabilities](./host-capabilities.md) with payload
schemas. `describeMachine(machine).capabilities` maps required names to their
schemas. Runtime creation checks availability independently of the contract
policy; capability payloads use the same schema adapter and violation policy.

For a single state's schema, data, and selector results without runtime work,
see [inert state previews](./persistence.md#preview-a-state-without-starting-it).
