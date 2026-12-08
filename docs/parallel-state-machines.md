# Parallel State Machines

Parallel state machines let one machine host multiple child machines that can respond to the same action independently.

Use `createParallelMachine(...)` when you have multiple active workflows at the same time and they should all stay alive together. A good example is a screen with separate sidebar, editor, and inspector workflows where one action may affect one, some, or all branches.

If one parent mode owns a smaller temporary workflow that should disappear when the parent changes, use [Nested State Machines](./nested-state-machines.md) instead.

## When parallel helps

Reach for a parallel machine when:

- multiple workflows are active at the same time
- one dispatched action should fan out to every branch that can handle it
- each branch should keep its own current state and data
- you want to reuse normal `createMachine(...)`, `createRuntime(...)`, `runtime.run(...)`, and debugger flows

## The shape of `createParallelMachine(...)`

`createParallelMachine(...)` takes a map of labels to machine roots created with `createMachine(...)`.

Each machine root should carry its own `initialState`. You can override that per usage with `.withInitialState(...)`.

```typescript
import {
  action,
  createMachine,
  createParallelMachine,
  createRuntime,
  enter,
  state,
} from "@tdreyno/fizz"

const world = action("World")

const ReadyA = state(
  {
    Enter: () => undefined,
  },
  { name: "ReadyA" },
)

const InitA = state(
  {
    Enter: () => undefined,
    World: () => ReadyA(),
  },
  { name: "InitA" },
)

const BranchA = createMachine({
  actions: { world },
  initialState: InitA(),
  states: { InitA, ReadyA },
})

const ReadyB = state(
  {
    Enter: () => undefined,
  },
  { name: "ReadyB" },
)

const InitB = state(
  {
    Enter: () => undefined,
    World: () => ReadyB(),
  },
  { name: "InitB" },
)

const BranchB = createMachine({
  actions: { world },
  initialState: InitB(),
  states: { InitB, ReadyB },
})

const parallel = createParallelMachine(
  {
    left: BranchA.withInitialState(InitA()),
    right: BranchB.withInitialState(InitB()),
  },
  { name: "ParallelExample" },
)

const runtime = createRuntime(parallel.machine, parallel.initialState)

await runtime.run(enter())
await runtime.run(parallel.actions.world())
```

That last line is the important part: one dispatch against the parent parallel machine fans the action out to each child runtime that can handle it.

## Mental model

The parent machine is still a normal Fizz machine. It just owns a map of child runtimes in its current state's data.

```text
Parallel machine runtime flow

runtime.run(parallel.actions.world())
  |
  v
[ParallelRunning.World]
  |
  +--> child runtime: left.run(World)
  |
  +--> child runtime: right.run(World)
  |
  v
parent state updates with latest child runtime states
```

This keeps the feature inside normal Fizz concepts:

- the parent is still built with `createMachine(...)`
- the parent still runs through `createRuntime(...)`
- actions still go through `runtime.run(...)`
- debug and monitor behavior still comes from the existing runtime pipeline

## How it differs from nested machines

Nested and parallel composition solve different problems.

Use [Nested State Machines](./nested-state-machines.md) when:

- one parent state owns one smaller child workflow
- the child only exists while that parent state is active
- parent-to-child forwarding should stay explicit through `nestedActions`

Use `createParallelMachine(...)` when:

- several child workflows are active together
- the parent should broadcast shared actions to all matching branches
- branch lifecycles should all begin when the parallel parent enters

## Keyed children and output connections

Use `createComposition` when children are added or removed by key, or when one
child's output should become another child's action rather than a broadcast.
The composition owns the live runtimes outside state data.

```typescript
import type { ActionCreatorType } from "@tdreyno/fizz"
import {
  action,
  connect,
  createComposition,
  createMachine,
  output,
  state,
} from "@tdreyno/fizz"

const send = action("Send").withPayload<number>()
const sent = action("Sent").withPayload<number>()
const receive = action("Receive").withPayload<string>()

const Sender = state<ActionCreatorType<typeof send>>(
  { Send: (_, value) => output(sent(value)) },
  { name: "Sender" },
)
const Receiver = state<ActionCreatorType<typeof receive>, string[]>(
  { Receive: (messages, value, { update }) => update([...messages, value]) },
  { name: "Receiver" },
)
const sender = createMachine({
  actions: { send },
  outputs: { sent },
  initialState: Sender(),
  states: { Sender },
})
const receiver = createMachine({
  actions: { receive },
  initialState: Receiver([]),
  states: { Receiver },
})

const options = {
  machines: { sender, receiver },
  connections: [
    connect("left", sent, "right", receive, {
      filter: value => value > 0,
      map: value => String(value),
    }),
  ],
}
const composition = createComposition(options)
await composition.spawn("left", "sender")
await composition.spawn("right", "receiver")
await composition.run("left", send(2))
// ["2"]
console.log(composition.child("right").currentState().data)
await composition.reorder(["right", "left"])
await composition.stop("left")
```

`connect` checks output and input payload types; a `map` is required when they
are incompatible. `composition.describe()` lists declared source, output,
target, action and whether a filter or map is present. It does not infer
connections from handlers. A connection is active only while both keyed
children exist: outputs emitted before a target is spawned or after it stops
are not replayed. Reusing the key reconnects it. Duplicate keys and invalid
reorder lists reject; reordering does not recreate children.

Connected actions share the composition's queue, causal-depth and per-drain
limits, and `queueFailurePolicy` (`"isolate-branch"` by default). A `run`
rejects if a filter, map, or forwarded action fails. Timer and asynchronous
callbacks start new queue branches; errors from those background dispatches are
also reported to `onError` (default: `console.error`). Child options such as
drivers and monitors can be supplied through `childOptions`; queue limits and
failure policy belong to the composition. Public output subscribers retain
their normal isolated failure behavior. Existing nested and parallel machines
retain their own child-runtime behavior and limits.

When a forwarded action fails under `"isolate-branch"`, its remaining work is
discarded, but independent connections from the same output can still run. The
originating `run` still rejects with the failure. With `"abort-drain"`, all
queued work is discarded instead.

`composition.snapshot()` returns a plain composition snapshot with keys,
registered definition names, and child runtime snapshots, not live runtimes.
Capture it after awaiting outstanding operations. Restore using the same
code-authored `machines` and `connections`:

```typescript
import { restoreComposition } from "@tdreyno/fizz"

const snapshot = composition.snapshot()
composition.disconnect()
const restored = await restoreComposition(options, snapshot)
restored.disconnect()
```

Restore validates each machine's ID/version and state names, creates all
children from registered definitions, then re-runs their entry lifecycles.
Outputs from those entry lifecycles are routed after all children enter.
Callbacks and machine definitions are never serialized. Stopping a child or
disconnecting the composition releases its resources and currently active
nested and parallel descendants; it does not cancel an already executing
user-written async handler.

## Related Docs

- [Architecture](./architecture.md)
- [Nested State Machines](./nested-state-machines.md)
- [Persistence](./persistence.md)
- [API Documentation](./api.md)
