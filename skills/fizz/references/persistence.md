# Persistence (Snapshot / Restore)

Use this reference when the task involves saving a runtime's state and restoring it later: page reload, SSR handoff, offline storage, or checkpoint/undo systems.

## Export Surface

```typescript
import {
  getSnapshot,
  parseSnapshot,
  previewState,
  restoreRuntime,
  serializeSnapshot,
  SnapshotRestoreError,
  type GetSnapshotOptions,
  type ParseSnapshotOptions,
  type PreviewStateOptions,
  type RestoreRuntimeOptions,
  type RuntimeSnapshot,
  type SerializeSnapshotOptions,
  type StateSnapshot,
  type StatePreview,
} from "@tdreyno/fizz"
```

## Mental Model

A snapshot is a plain JSON-safe capture of the runtime's history, newest-first (`history[0]` is the current state). Each entry stores `{ name, data, mode }` so `goBack()` semantics survive a round-trip. Live handles (nested runtimes, parallel branch runtimes, resources, timers, in-flight async) are **never** serialized — nested and parallel children are recursively captured as child snapshots; everything else is re-derived by re-running `enter()` on restore.

```typescript
interface RuntimeSnapshot {
  version: 1
  machineId?: string
  machineVersion?: number
  machineName?: string
  history: StateSnapshot[] // newest first
  inputs?: {
    controlled: Record<string, unknown>
    uncontrolled: Record<string, unknown>
  }
  timers?: Array<{ id: string; delay: number; remaining: number }>
}

interface StateSnapshot {
  name: string
  data: unknown
  mode: "append" | "update"
  nested?: RuntimeSnapshot
  parallel?: Record<string, RuntimeSnapshot>
}
```

## API

### `previewState(machine, State, data, options?): StatePreview`

Synchronous, typed parent-state preview for fixtures, SSR views, and inspectors.
Pass a bound factory from `machine.states`, not a transition or name. Data is
required when the state requires it. For data-less states, use
`previewState(machine, Idle)` or `previewState(machine, Idle, undefined, options)`.

Returns `{ state: { name, data, schema }, selectors: { ...results } }`.
`StatePreview<State, Selectors>` preserves the factory's name/data types and
each selector's return type (including `undefined` for nonmatches). `schema`
is contract state metadata, looked up by state name then machine map key, as
in `describeMachine`; validators never run.

`PreviewStateOptions` contains only `inputs?: InputValues`. Overrides are
merged over declared defaults, including explicit `undefined`. Undeclared
input names, duplicate declarations, foreign state factories, and selector
errors throw. Selectors receive a one-entry `Context` with effective inputs
and use normal `runStateSelector` matching/default rules.

No runtime, host capability registration, driver, child runtime, resource,
timer, output, or lifecycle/transition/effect handler runs. Nested/parallel
previews describe only the parent; selectors requiring live children are not
supported. Data and input values are shared, not deep-cloned; preview itself
does not mutate them or plant restore symbols. Require pure selectors:
arbitrary user-authored selector code can still side-effect or mutate data.
This API neither accepts `RuntimeSnapshot` nor interprets serialized code.
Live restore remains separate and unchanged.

See the worked [inert preview example](../../../docs/persistence.md#preview-a-state-without-starting-it).

### `getSnapshot(runtime, options?): RuntimeSnapshot`

| Option        | Type     | Default | Description                                 |
| ------------- | -------- | ------- | ------------------------------------------- |
| `maxHistory`  | `number` | all     | Cap captured history entries (newest first) |
| `machineName` | `string` | none    | Label stored on the snapshot for consumers  |

### `restoreRuntime(machine, snapshot, options?): Promise<Runtime>`

Rebuilds each history entry via the machine's `states` map (lookup by state name), constructs a runtime, then re-runs `enter()` unless `runLifecycle: false`. Accepts all `createRuntime` options (e.g. `maxHistory` to bound the restored runtime's ongoing history).

| Option         | Type      | Default | Description                           |
| -------------- | --------- | ------- | ------------------------------------- |
| `runLifecycle` | `boolean` | `true`  | Re-run the restored state's `enter()` |
| `maxHistory`   | `number`  | none    | Bound the restored runtime's history  |
| ...            |           |         | Any other `createRuntime` option      |

Throws `SnapshotRestoreError` on unknown state name, snapshot format version,
machine ID/version mismatch, or shape problems. Set `id` and `version` on
`createMachine` to record durable metadata. A value present on only one side
is a mismatch; snapshots and machines without these fields retain legacy behavior.
Parallel branches record and check their own machine metadata.

### `serializeSnapshot(snapshot, options?): string` / `parseSnapshot(json, options?): RuntimeSnapshot`

JSON helpers with shape + version validation. Options: `replacer`/`space` for serialize, `reviver` for parse — use them for Maps/Sets/custom classes. `Date.prototype.toJSON` runs _before_ a replacer sees the value; revive dates by key or store timestamps as numbers.

## Rules

- **States must be named**: restore looks up `machine.states` by name; auto-generated `AnonymousState` names are not stable across processes. Always pass `{ name: "..." }` to `state(...)`.
- **Nested restore requires a `states` lookup**: pass `states: { ChildA, ChildB }` in the `stateWithNested(...)` options object; otherwise restoring a snapshot with a `nested` entry throws `SnapshotRestoreError`.
- **Parallel machines need no configuration**: branches are full machine definitions, so branch restore works by name automatically.
- **Keyed compositions use their own snapshot**: `composition.snapshot()` and
  `restoreComposition(options, snapshot)` preserve ordered keys and child
  snapshots. Supply the original code-authored machine definitions and
  connections again; no runtime or callback is serialized. All child entries
  run before outputs emitted during restore are routed.
- **Nested/parallel restore happens during `enter()`**: do not pass `runLifecycle: false` for machines with nested or parallel states.
- **Storage is the caller's job**: persist via `runtime.onContextChange(...)` + `serializeSnapshot(getSnapshot(runtime))`; no built-in adapters.

## Decision Tree

- Save/restore checkpoints across page loads or processes → this API (`getSnapshot` / `restoreRuntime`)
- Continuous two-way sync with a live external store (Redux, Zustand) → `connectExternalSnapshot` (see [store-sync-adapter.md](store-sync-adapter.md))
- Only need to re-read current state in-process → `runtime.currentState()`; no snapshot needed

## Minimal Pattern

```typescript
// save
runtime.onContextChange(() => {
  localStorage.setItem(
    "snap",
    serializeSnapshot(getSnapshot(runtime, { maxHistory: 10 })),
  )
})

// restore on boot
const saved = localStorage.getItem("snap")
const runtime = saved
  ? await restoreRuntime(Machine, parseSnapshot(saved))
  : createRuntime(Machine, Machine.initialState)
if (!saved) await runtime.run(enter())
```

## Error Handling

Wrap `parseSnapshot` + `restoreRuntime` in try/catch for `SnapshotRestoreError` and fall back to a fresh runtime — snapshots from older app versions may reference renamed states.
