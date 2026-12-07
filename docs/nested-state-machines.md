# Nested State Machines

Nested state machines let one state own a smaller workflow without flattening every transition into the top-level machine.

Use `stateWithNested(...)` when a parent state remains one coherent mode but includes its own step-by-step interaction. Common examples are forms, wizards, and setup flows that only exist while the parent state is active.

If nesting only hides logic that should be split into separate top-level states, prefer another plain `state(...)`.
If you actually need multiple child workflows active together, prefer [Parallel State Machines](./parallel-state-machines.md) instead of forcing them through one nested child runtime.

## When nesting helps

Reach for a nested machine when:

- one parent mode owns a smaller workflow with its own transitions
- the child flow should disappear when the parent state changes
- the parent still needs to react when the child reaches a milestone
- forwarding a small, explicit set of actions is clearer than duplicating handlers across top-level states

This keeps the parent focused on the larger workflow while the child handles local details.

## The shape of `stateWithNested(...)`

`stateWithNested(...)` takes four arguments:

1. a handler map for actions the parent state owns
2. the child's initial state
3. a map of action creators that should be forwarded to the child runtime
4. optional state metadata such as the state name

```typescript
const Entry = stateWithNested(
  {
    // Parent-owned handlers that run on the parent state.
    CompletedForm: () => Complete(),
  },
  // The child's initial state when the parent state enters.
  FormInvalid({ name: "" }),
  {
    // Actions forwarded from the parent runtime into the child runtime.
    SetName: setName,
  },
  // Optional metadata for the parent state definition.
  { name: "Entry" },
)
```

When the parent state enters, Fizz creates the child runtime and enters the child's initial state automatically.

The second argument can also be a resolver function `(data) => StateTransition` instead of a fixed transition. Fizz calls it with the parent's data when the parent enters, so the parent can start the child region at a different leaf based on its own data, without deep path targeting.

```typescript
const Connected = stateWithNested(
  { Tick: data => Connected(data) },
  // Resolve the child's starting state from the parent's data.
  data => (data.resumed ? Stale({ since: 0 }) : Live({ since: 0 })),
  { Tick: tick },
  { name: "Connected" },
)
```

Passing a bare `StateTransition` (as in the form example above) continues to work unchanged.

### Controlling which actions forward

By default every action creator in the third argument is forwarded to the child runtime. The optional fourth argument accepts forwarding controls alongside `name`:

Each forwarded map key must equal its creator's action type (for example,
`{ SetName: setName }` when `setName.type` is `"SetName"`). Fizz checks
this when the parent state is defined, using creator type metadata or string
coercion without calling the creator. Excluded keys are not checked. Custom
creators must expose a string `type` or custom string coercion.

```typescript
const Connected = stateWithNested(
  {},
  () => Live({ since: 0 }),
  { Tick: tick, Reset: reset },
  {
    name: "Connected",
    // "all" (default) | "none" | an allowlist of action names
    forward: ["Tick"],
    // Transform a payload before it reaches the child runtime
    mapPayload: { Tick: (payload, data) => ({ ...payload, at: data.since }) },
    // Observe forwarding without changing it (logging, metrics)
    beforeForward: ({ action, payload }) => log(action, payload),
    afterForward: ({ action }) => metrics.increment(action),
  },
)
```

- `forward: "all"` (the default) forwards every action in the map; `"none"` forwards nothing; an array forwards only the listed action names. Actions you exclude can still be handled by an explicit parent handler in the first argument, or otherwise fall through as a no-op.
- `mapPayload` lets you rewrite a forwarded action's payload using the original payload and the parent's data. The mapped payload is what the child runtime receives.
- `beforeForward` and `afterForward` are side-effecting observers invoked around the child `run(...)`. Each receives `{ action, payload, data }`, where `payload` is the mapped payload. They are for observation only and do not change the transition.

```text
Top-level machine

[Previous State] ---> [Entry] -----------------------> [Complete]
          |  ^                               ^
          |  | CompletedForm                |
          |  +------------------------------+
          |
          +--> nested child runtime
            [FormInvalid] ---> [FormValid]
              ^               |
              |               |
              +--- SetName ---+
```

## A working example

This example mirrors the nested machine fixture used in the Fizz test suite. The parent `Entry` state owns a small form. The child machine validates the form name and tells the parent when the form is complete.

```text
Parent state boundary

+--------------------------------------------------+
| Entry                                             |
|                                                   |
|  nested child runtime                             |
|                                                   |
|  [FormInvalid] -- SetName(valid) --> [FormValid]  |
|       ^                                           |
|       |                                           |
|       +-- SetName(invalid) keeps same state       |
+--------------------------------------------------+

CompletedForm from child moves parent to [Complete]
```

### Define the actions

```typescript
import { action } from "@tdreyno/fizz"

export const completedForm = action("CompletedForm").withPayload<string>()
export const setName = action("SetName").withPayload<string>()
```

### Build the child states

`FormInvalid` owns the local form data. It can also read parent data through `parentRuntime`.

```typescript
import { state } from "@tdreyno/fizz"

type EntryData = {
  targetName: string
}

type FormData = {
  name: string
}

const FormInvalid = state<ReturnType<typeof setName>, FormData>(
  {
    SetName(data, name, { update, parentRuntime }) {
      const targetName = (parentRuntime?.currentState().data as EntryData)
        .targetName

      if (name === targetName) {
        return FormValid({ ...data, name })
      }

      return update({ ...data, name })
    },
  },
  { name: "FormInvalid" },
)
```

When the child reaches the valid state, it tells the parent by running a parent action.

```typescript
import { Enter, state } from "@tdreyno/fizz"

const FormValid = state<Enter, FormData>(
  {
    Enter(data, _, { parentRuntime }) {
      void parentRuntime?.run(completedForm(data.name))
    },
  },
  { name: "FormValid" },
)
```

### Wrap the top-level root

The nested child states stay plain `state(...)` values. Once the parent machine is assembled, wrap the top-level states and actions in `createMachine(...)` so integrations and CLI tools can consume a single root value.

```typescript
import { createMachine } from "@tdreyno/fizz"

const EntryMachine = createMachine(
  {
    actions: {
      completedForm,
      setName,
    },
    states: {
      Complete,
      Entry,
    },
  },
  "EntryMachine",
)

export default EntryMachine
```

### Build the parent state

The parent owns the larger workflow. It forwards only the actions listed in the third argument.

```typescript
import { state, stateWithNested } from "@tdreyno/fizz"

const Complete = state({}, { name: "Complete" })

const Entry = stateWithNested<ReturnType<typeof completedForm>, EntryData>(
  {
    CompletedForm() {
      return Complete()
    },
  },
  FormInvalid({ name: "" }),
  {
    SetName: setName,
  },
  { name: "Entry" },
)
```

In this setup:

- the parent starts in `Entry`
- the child runtime starts in `FormInvalid`
- `SetName(...)` is forwarded from the parent runtime to the child runtime
- the child transitions to `FormValid` when the input matches the parent's `targetName`
- `FormValid` triggers `CompletedForm(...)` on the parent runtime
- the parent transitions to `Complete`

```text
State progression for the example

parent: [Entry] -----------------------------------> [Complete]
          |
          | owns child runtime
          v
child:  [FormInvalid] -- SetName(correct name) --> [FormValid]
            |
            +-- SetName(wrong name) --> [FormInvalid]
```

## Parent and child communication

Nested machines stay predictable when communication rules are explicit.

### Shared resources across substates

Nested child handlers can read resources created by the parent `stateWithNested(...)` state through `utils.resources`.

This is useful for long-lived resources such as DOM listeners, subscriptions, or handles that should stay mounted while the parent state is active, even as nested substates change.

Resource lookup precedence is:

- child state resources first
- parent `stateWithNested` resources second

That means a child resource key intentionally overrides a parent key with the same name.

### Parent to child

Only the action creators listed in the `nestedActions` object are forwarded to the child runtime.

This keeps boundary control in the parent. If an action should not affect the child workflow, do not forward it.

```text
Parent-to-child forwarding

SetName("Fizz")
  |
  v
parent runtime in [Entry]
  |
  +-- nestedActions includes SetName
  |
  v
child runtime handles SetName
  |
  +-- stays in [FormInvalid]
  |
  +-- or transitions to [FormValid]
```

### Child to parent

Child handlers receive `parentRuntime` in their handler utils. Use it when the child needs to notify the parent that something meaningful happened.

Keep that communication milestone-oriented. Good examples are “completed”, “cancelled”, or “needs retry”. Avoid turning the child into a thin wrapper that constantly calls back into the parent for every small decision.

```text
Child-to-parent milestone flow

[FormValid] enters
  |
  v
parentRuntime.run(CompletedForm(name))
  |
  v
parent [Entry] handles CompletedForm
  |
  v
transition to [Complete]
```

## Reading the composed state path

A nested machine has a current state at every level: the parent state and the active child state. For logging, analytics, or debugging it is often useful to capture that whole stack as a single string instead of reaching into `data[NESTED]` by hand.

`getStatePath(...)` builds that composed path. It accepts either a state transition or anything exposing a `currentState()` accessor (such as a runtime), walks the nested child runtimes, and joins the state names. The default separator is `/`.

```typescript
import { getStatePath } from "@tdreyno/fizz"

getStatePath(runtime.currentState()) // "Entry/FormInvalid"
getStatePath(runtime) // "Entry/FormInvalid"
getStatePath(runtime.currentState(), { separator: "." }) // "Entry.FormInvalid"
```

A flat (non-nested) state returns just its name with no separator, so the same call works regardless of whether a state happens to own a child region.

```typescript
getStatePath(Complete()) // "Complete"
```

The runtime exposes the same value through a convenience accessor, which is handy in observers or logging middleware that already hold the runtime:

```typescript
runtime.currentStatePath() // "Entry/FormInvalid"
runtime.currentStatePath({ separator: "." }) // "Entry.FormInvalid"
```

This is a derived, read-only view. It does not change the shape of `currentState()`; it only walks the existing nested runtimes to compose the path.

## Practical tradeoffs

Nested state machines are a composition tool, not a default.

They work well when a parent state owns a local workflow with a clear boundary. They work poorly when they are used to hide an oversized parent state or when most actions need to bounce back and forth between parent and child.

If the child starts looking like a separate mode in the main app workflow, it is often clearer to promote that logic into top-level states instead.

## Related Docs

- [Architecture](./architecture.md)
- [Complex Actions](./complex-actions.md)
- [Persistence](./persistence.md)
- [API](./api.md)
- [Testing](./testing.md)
