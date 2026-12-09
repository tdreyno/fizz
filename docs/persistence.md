# Persistence

State machines are often the longest-lived part of an app's logic, but the runtime that hosts them dies with the page. Reloads, SSR handoffs, and offline-first flows all need a way to capture where a machine is and put it back later. Fizz's snapshot API solves this: `getSnapshot` captures a runtime's current state plus bounded history as a plain JSON-safe object, and `restoreRuntime` rebuilds a live runtime from it.

```text
running runtime                          fresh process
┌────────────────┐   getSnapshot    ┌──────────────────┐
│ Runtime        │ ───────────────▶ │ RuntimeSnapshot   │
│  history:      │                  │  { version: 1,    │
│   [Cur, Prev]  │                  │    history: [...] │──▶ serializeSnapshot ──▶ storage
└────────────────┘                  └──────────────────┘
                                             │
storage ──▶ parseSnapshot ──▶ restoreRuntime(machine, snapshot)
                                             │
                                             ▼
                                    live Runtime at Cur
                                    (enter() re-run by default)
```

## What a snapshot contains

`getSnapshot(runtime)` walks the runtime's history (newest first) and records each entry's state `name`, its `data`, and its `mode` (`"append"` vs `"update"`), so `goBack()` behavior survives a round-trip. Live handles — nested runtimes, parallel branch runtimes, state resources — are never serialized directly; nested and parallel children are recursively captured as child snapshots instead.

Snapshots also record effective input bindings and pending timeout timers when a
timer driver provides a clock. Restore applies recorded inputs without
dispatching `InputChanged`. Pass `restoreRuntime(..., { inputs: { name: value } })`
to rebind selected controlled inputs; pass `{ inputs: false }` or
`{ timers: false }` to getSnapshot to opt out of that portion of the snapshot.

```ts
interface RuntimeSnapshot {
  version: 1
  machineId?: string
  machineVersion?: number
  machineName?: string
  history: StateSnapshot[] // newest first; history[0] is the current state
}

interface StateSnapshot {
  name: string
  data: unknown
  mode: "append" | "update"
  nested?: RuntimeSnapshot
  parallel?: Record<string, RuntimeSnapshot>
}
```

Because restore looks up states by name, persistence effectively requires **named states**: pass `{ name: "..." }` to `state(...)` (auto-generated `AnonymousState` names are not stable across processes).

Set `id` and `version` on `createMachine(...)` to identify a machine and its persisted schema. These optional values are recorded as `machineId` and `machineVersion`; restore rejects a mismatch, including when a value exists on only one side. Snapshots and machines without either field remain compatible with the legacy behavior. Parallel branches carry and validate their own identities.

Keyed compositions use `composition.snapshot()` and
`restoreComposition(options, snapshot)` rather than `getSnapshot` and
`restoreRuntime`. Their snapshots contain ordered child keys, definition names,
and child snapshots; supply the code-authored definitions and connections again
when restoring. See [Parallel State Machines](./parallel-state-machines.md#keyed-children-and-output-connections).

## Preview a state without starting it

Storybook fixtures, server-rendered views, and inspectors often need selector
values without starting timers, opening resources, or notifying a host.
`previewState(machine, State, data, options?)` returns a synchronous description
and selector results instead of a live runtime:

```ts
import type { Enter } from "@tdreyno/fizz"
import {
  createMachine,
  defineInput,
  previewState,
  selectWhen,
  state,
} from "@tdreyno/fizz"

const currency = defineInput("currency", "USD")
const Shopping = state<Enter, { total: number }>(
  {
    Enter: (_, __, { startTimer }) => startTimer("refresh", 30_000),
  },
  { name: "Shopping" },
)
const cart = createMachine({
  inputs: [currency],
  states: { Shopping },
  selectors: {
    summary: selectWhen(
      Shopping,
      (data, _, context) => `${data.total} ${context.getInput(currency)}`,
    ),
  },
})

const preview = previewState(
  cart,
  Shopping,
  { total: 25 },
  {
    inputs: { currency: "EUR" },
  },
)
preview.state // { name: "Shopping", data: { total: 25 }, schema: undefined }
preview.selectors.summary // "25 EUR"; no refresh timer starts
```

Pass the machine's bound state factory, not a transition or a state name.
State data and selector result types are inferred. For data-less states, omit
data, or pass `undefined` before the options argument. Input overrides use
declared names; missing keys use defaults, while an explicit `undefined`
overrides the default. Unknown input names, duplicate declarations, foreign
state factories, and selector errors throw.

The description contains `name`, `data`, and the state's optional contract
`schema`, using the same name-then-map-key lookup as `describeMachine`. Schemas
are metadata only; preview does not invoke validators. All colocated machine
selectors are evaluated with the usual matching, default, and matcher rules.
Their context contains only the preview state as a one-entry history, plus
effective inputs; it is not the history or inputs of an existing runtime.

Preview never creates a runtime, checks host capabilities, acquires drivers,
or invokes lifecycle, transition, or effect handlers. Nested and parallel
states are **parent-only descriptions**: no children are initialized or
restored. Selectors requiring live child handles or resources are therefore
not suitable for previews.

Selectors must be pure. Preview runs user-authored selector functions and
cannot prevent them from causing side effects. It does not clone or mutate
the supplied data, add restore markers, or expose dispatch methods; treat the
shared data and input values as immutable inside selectors and consumers.
It does not accept a `RuntimeSnapshot` or interpret serialized machine code.
Normal `restoreRuntime` behavior is unchanged: it creates a live runtime and
enters by default, even though its separate `runLifecycle: false` option can
skip entry.

## Worked example: save on change, restore on boot

This example persists a small cart machine to `localStorage` whenever its context changes, and restores it on the next page load.

```ts
import type { ActionCreatorType, Enter } from "@tdreyno/fizz"
import {
  action,
  createMachine,
  createRuntime,
  enter,
  getSnapshot,
  parseSnapshot,
  restoreRuntime,
  serializeSnapshot,
  state,
} from "@tdreyno/fizz"

const addItem = action("AddItem").withPayload<string>()
type AddItem = ActionCreatorType<typeof addItem>

const Shopping = state<Enter | AddItem, { items: string[] }>(
  {
    Enter: () => undefined,
    AddItem: (data, item) => Shopping({ items: [...data.items, item] }),
  },
  { name: "Shopping" },
)

const CartMachine = createMachine({
  actions: { addItem },
  id: "cart",
  initialState: Shopping({ items: [] }),
  states: { Shopping },
  version: 1,
})

const STORAGE_KEY = "cart-snapshot"

const boot = async () => {
  const saved = localStorage.getItem(STORAGE_KEY)

  const runtime = saved
    ? await restoreRuntime(CartMachine, parseSnapshot(saved))
    : createRuntime(CartMachine, CartMachine.initialState)

  if (!saved) {
    await runtime.run(enter())
  }

  runtime.onContextChange(() => {
    localStorage.setItem(
      STORAGE_KEY,
      serializeSnapshot(getSnapshot(runtime, { maxHistory: 10 })),
    )
  })

  return runtime
}
```

`maxHistory: 10` caps how many history entries are captured (newest first). Omit it to capture everything the runtime kept.

## Restore lifecycle semantics

By default `restoreRuntime` re-runs the restored state's `enter()` lifecycle after rebuilding history:

```text
restoreRuntime(machine, snapshot)
  1. validate version + look up each history entry's state by name
  2. rebuild transitions:  machine.states[name](data)  (mode preserved)
  3. construct runtime from rebuilt history
  4. runLifecycle !== false ?  await runtime.run(enter())  : done
```

Re-running `enter()` is what re-establishes everything a snapshot cannot carry: timers, intervals, subscriptions, DOM listeners, in-flight fetches, and state resources. Pass `runLifecycle: false` only when the restored state's `Enter` handler has side effects you must not repeat — and be aware nested/parallel children are rebuilt _during_ enter, so they require the lifecycle run.

`restoreRuntime` also accepts the usual `createRuntime` options, including `maxHistory` to bound the restored runtime's ongoing history:

```ts
const runtime = await restoreRuntime(CartMachine, snapshot, {
  maxHistory: 10,
  runLifecycle: true,
})
```

If the snapshot references a state name the machine doesn't know, or the snapshot format version, machine ID, or machine version doesn't match, restore throws `SnapshotRestoreError`.

## Nested machines

Snapshots recurse into a nested child runtime automatically. To restore, `stateWithNested` needs a way to look child states up by name — pass the child `states` map in its options:

```ts
const Parent = stateWithNested<Enter, ParentData>(
  {
    Enter: noop,
  },
  ChildA({ step: 0 }), // initial nested state
  { Advance: advance }, // forwarded actions
  {
    name: "Parent",
    states: { ChildA, ChildB }, // enables snapshot restore by name
  },
)
```

During restore, the parent's enter lifecycle rebuilds the child from the snapshotted child state (recursively) instead of `initialNestedState`. Without the `states` option, restoring a nested snapshot throws `SnapshotRestoreError` with guidance.

## Parallel machines

Parallel machines need no extra configuration: each branch is a full machine definition, so `getSnapshot` captures every branch runtime under `parallel`, and restore rebuilds each branch to its snapshotted state during the parallel state's enter. Actions broadcast to all branches as usual afterward.

## JSON helpers

`serializeSnapshot` / `parseSnapshot` wrap `JSON.stringify` / `JSON.parse` with shape and version validation. For non-JSON-safe state data (Maps, Sets, custom classes), pass a `replacer`/`reviver` pair:

```ts
const json = serializeSnapshot(snapshot, {
  replacer: (_key, value) =>
    value instanceof Map ? { __map: [...value.entries()] } : value,
})

const restored = parseSnapshot(json, {
  reviver: (_key, value) =>
    value !== null && typeof value === "object" && "__map" in value
      ? new Map((value as { __map: [unknown, unknown][] }).__map)
      : value,
})
```

Note: `Date` values are converted by `Date.prototype.toJSON` _before_ a replacer sees them — revive them by key in the reviver, or store timestamps as numbers.

## What snapshots do not capture (v1)

- **In-flight async, pending timers/intervals/debounces** — re-derived by re-running `enter()` on restore
- **State resources** (`setStateResource`) — re-created by lifecycle
- **Storage adapters** — where and when to persist is the caller's job (see the example above)

If you want continuous two-way sync with an external store rather than save/restore checkpoints, see [Store Sync Adapter](./store-sync-adapter.md) (`connectExternalSnapshot`).

## Related Docs

- [Architecture](./architecture.md) — transition semantics and lifecycle ordering
- [Nested State Machines](./nested-state-machines.md)
- [Parallel State Machines](./parallel-state-machines.md)
- [Store Sync Adapter](./store-sync-adapter.md) — continuous external-store sync
- [API Documentation](./api.md) — exact signatures
