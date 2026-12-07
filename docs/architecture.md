# Architecture

Fizz models a workflow as explicit state transitions. Instead of spreading logic across callbacks, component effects, timers, and request handlers, you describe how a current state responds to an action and what work should happen next.

At a high level, one transition step looks like this:

1. the runtime receives an action
2. the current state chooses a handler by action type
3. the handler returns transitions, outputs, and effects
4. the runtime applies those returns in order
5. the machine becomes ready for the next action

```text
Runtime transition cycle

[Action arrives]
  |
  v
[Select handler]
  |
  v
[Handler returns work]
  |
  v
[Apply transitions / outputs / effects]
  |
  v
[Next current state is ready]
  |
  +---- waits for the next action ----+
             |
             v
            [Action arrives]
```

## The core pieces

### States

A Fizz state is a mapping from action names to handlers.

```typescript
import { action, enter, state } from "@tdreyno/fizz"

const save = action().withPayload<{ content: string }>()

type Data = {
  content: string
}

const Editing = state<ReturnType<typeof save>, Data>({
  [enter]: data => data,
  [save]: (data, payload, { update }) =>
    update({
      ...data,
      content: payload.content,
    }),
})
```

Handlers are keyed by the action creator itself (using computed properties like `[save]`), which removes duplication and ties the dispatch API directly to the handler map. Alternatively, you can still use string keys for backward compatibility:

```typescript
const Editing = state<Enter | ReturnType<typeof save>, Data>({
  Enter: () => undefined,
  Save: (data, payload, { update }) =>
    update({
      ...data,
      content: payload.content,
    }),
})
```

The state definition is where the workflow lives. When you need a different mode, you transition to a different state instead of layering more flags onto one giant handler map.

### Actions

Actions are explicit events. They are values, not method names hidden inside callbacks.

```typescript
// Named action with label (optional, useful for debugging)
const save = action("Save").withPayload<{ content: string }>()
const cancel = action("Cancel")

// Unnamed action (process-local generated ID, still fully typed with withPayload)
const rename = action().withPayload<{ newName: string }>()
```

Naming is optional by default and primarily useful for readability and debugging. Generated IDs are process-local, not durable identifiers. Strict machines require explicit names; see [API Documentation](./api.md#createMachine). Whether named or unnamed, action creators can be used directly as handler keys in state definitions:

```typescript
state({
  [save]: (data, payload, { update }) => ...,
  [rename]: (data, payload, { update }) => ...,
})
```

This makes the machine easier to read and easier to test because every transition starts from a named action creator.

Fizz also generates lifecycle actions for scheduled work:

- timers: `TimerStarted`, `TimerCompleted`, `TimerCancelled`
- intervals: `IntervalStarted`, `IntervalTriggered`, `IntervalCancelled`
- async cancellation: `AsyncCancelled`
- frame loops: `OnFrame`

Those lifecycle actions are regular state inputs. They do not require a separate callback system.

### Data and context

Each bound state carries serializable data. That data is the machine-owned snapshot for the current state.

Handlers receive three values:

- `data`: the current state's data
- `payload`: the current action payload
- `utils`: helpers such as `update(...)`, `startAsync(...)`, `startTimer(...)`, and related runtime helpers

The runtime itself also holds a `Context`, which tracks state history and runtime options such as logging configuration. Most application logic should care about state data, not the runtime context internals.

### Controlled and uncontrolled inputs

Inputs describe values supplied by the host or owned by the runtime. They are
separate from state data, so an externally controlled value is not overwritten
by an ordinary state update.

```typescript
import {
  action,
  createMachine,
  createRuntime,
  defineInput,
  selectWhen,
  state,
} from "@tdreyno/fizz"

const open = defineInput("open", false)
const toggle = action("Toggle")
const Ready = state<ReturnType<typeof toggle>>(
  {
    Toggle: (_, __, { getInput, requestInputChange }) =>
      requestInputChange(open, !getInput(open)),
  },
  { name: "Ready" },
)

const machine = createMachine({
  actions: { toggle },
  inputs: [open],
  selectors: {
    isOpen: selectWhen(Ready, (_, __, context) => context.getInput(open)),
  },
  states: { Ready },
})

const runtime = createRuntime(machine, Ready(), { inputs: { open: false } })
const unsubscribe = runtime.onInputChange(open, next => console.log(next))
await runtime.run(toggle()) // requests true; effective open is still false
runtime.setInputs({ open: true }) // the host accepts the request
unsubscribe()
```

An input is controlled when its name is present in runtime `inputs`, including
when its value is `false`, `0`, or `undefined`. Otherwise it starts with the
declared default and a request updates its runtime-owned value. Requests emit to
`onInputChange` in both modes. `setInputs(partial)` makes the specified keys
controlled and preserves other keys; `setInput(token, value)` is the typed
single-key alternative. `replaceInputs(values)` replaces the controlled set;
removing a key restores its last uncontrolled value. Unknown or duplicate names
throw. Reads and requests must use the exact token declared on the machine,
not another token with the same name. Treat input values as immutable.

Input updates notify context and selector subscribers without dispatching an
action. `runtime.subscribeGuard(context => context.getInput(open), listener)`
re-evaluates a pure guard on context updates and notifies the listener when its
boolean result changes. `route` predicates receive an optional third `utils` argument, and
fluent `.when`/`.unless` predicates receive `utils` second; use
`utils.getInput(token)` to read the latest value when a guard runs. Updating an
input does not itself execute a handler or cause an eventless transition.
Input values are not part of runtime snapshots; provide controlled values again
when restoring a runtime.

### Transitions

Handlers return work instead of performing every side effect inline.

Common return values are:

- `update(nextData)` to stay in the same state
- a single plain object to mean `update(nextData)` for object data states
- `OtherState(nextData)` to transition to a different state
- `output(action)` to emit an action to the integration layer
- an effect such as `startAsync(...)`, `startTimer(...)`, or a custom `effect(...)`
- an array when one transition needs multiple results

Boundaries:

- shorthand applies only to single plain-object returns
- array data states still use explicit `update(...)`
- returned arrays keep existing semantics and do not reinterpret plain objects

This keeps the machine deterministic at decision time: given the same state data and the same action, you can see the intended next work in one place.

```text
Handler return shapes

handler(action, data)
  |
  +--> update(nextData) ----------> stay in same state
  |
  +--> OtherState(nextData) ------> move to another state
  |
  +--> output(action) ------------> notify integration layer
  |
  +--> effect(...) ---------------> runtime performs side effect
  |
  +--> [ ...many returns... ] ----> runtime applies each in order
```

## Effects versus outputs

Fizz uses two related but different concepts when a transition needs to touch the outside world.

### Outputs

`output(action)` emits an action to the runtime's output subscribers.

Use it when the machine wants to tell another layer that something happened, for example:

- analytics should record an event
- a UI host should open a modal
- an adapter should start a request outside the machine

Outputs are integration-facing. They are especially useful when you want the machine to stay pure about coordination while another layer decides how to react.

### Effects

Effects represent work the runtime should perform after the state transition is chosen.

Built-in examples include:

- `startAsync(...)`
- `cancelAsync(...)`
- `startTimer(...)`
- `startInterval(...)`
- `startFrame()` (one-shot)
- `startFrameLoop()` (continuous)
- `goBack()`
- `log(...)`, `warn(...)`, `error(...)`

The runtime understands some effect labels specially, such as `startTimer` or `output`. Any other custom effect label falls through to the effect executor you provide with `effect(...)`.

```text
Decision boundary

state handler
  |
  +--> returns output(action) -----> subscribers react outside the machine
  |
  +--> returns effect(...) --------> runtime executes effect after the decision
  |
  +--> returns state transition ----> runtime updates current state
```

## A complete step

This is the architectural shape to keep in mind when reading any Fizz machine:

```typescript
import { action, enter, output, state } from "@tdreyno/fizz"

const submit = action("Submit")
const submitted = action("Submitted")

type Data = {
  status: "editing" | "saving"
}

const Editing = state<ReturnType<typeof submit>, Data>({
  [enter]: data => data,

  [submit]: (data, _, { update }) => [
    update({
      ...data,
      status: "saving",
    }),
    output(submitted()),
  ],
})
```

When `Submit` arrives:

1. the runtime selects the handler keyed by `submit`
2. the handler returns updated state data plus an output
3. the runtime applies the state update
4. the runtime emits the output to subscribers

```text
Complete step for Submit

Submit
  |
  v
Editing.Submit
  |
  +--> update({ status: "saving" })
  |
  +--> output(submitted())
        |
        v
runtime applies state update first
        |
        v
runtime emits Submitted to output listeners
```

Nothing about that step requires hidden callbacks or external mutable bookkeeping.

## How complexity stays manageable

When a machine grows, keep the structure explicit:

- split different modes into separate states
- use a nested state machine when one parent mode owns a smaller workflow with a clear boundary
- use a parallel machine when several child workflows stay active together and should share a broadcast action surface
- keep action names explicit
- keep handlers focused on one transition step
- use lifecycle actions from async and scheduling helpers instead of custom callback plumbing
- use `whichTimeout(...)` and `whichInterval(...)` when scheduled actions branch by id
- use `debounce(...)` and `throttle(...)` around individual handlers or branches when that behavior belongs to the machine

If a single state starts collecting unrelated action families, the right move is often another state, not another layer of indirection.

See [Nested State Machines](./nested-state-machines.md) when one state should own a child workflow instead of flattening every step into the top-level machine.
See [Parallel State Machines](./parallel-state-machines.md) when a parent needs multiple active child machines instead of one nested child runtime.

## Where custom effects fit

Most app code should start with the built-in helpers. Reach for a custom effect when you need behavior that does not naturally fit:

- output emission
- async request helpers
- timers, intervals, or frame loops

Examples include clipboard access, local storage writes, analytics beacons, or host-specific commands.

See [Custom Effects](./custom-effects.md) for the public `effect(...)` primitive and guidance on when to use it.

## React Integration

When you are using React, `useMachine(...)` from `@tdreyno/fizz-react` hosts the runtime lifecycle for you and exposes `currentState`, `actions`, `context`, and `runtime` back to the component.

See [React Integration](./react-integration.md) for the hook parameters, return shape, bound action behavior, and component guidance.

## Dispatch semantics

Native event handlers sometimes need to decide `preventDefault()` before returning.
Use `runtime.dispatch(action)` for an immediate `{ status, state }` result.
`runtime.run(action)` still returns `Promise<void>` and rejects on queue failure;
use it when the caller needs to await completion rather than make a native-event decision.

```typescript
import { action, createMachine, createRuntime, state } from "@tdreyno/fizz"

const increment = action("Increment")
const Counting = state<ReturnType<typeof increment>, number>(
  { Increment: (count, _, { update }) => update(count + 1) },
  { name: "Counting" },
)
const runtime = createRuntime(
  createMachine({ actions: { increment }, states: { Counting } }),
  Counting(0),
  {
    monitor: event => {
      if (event.type === "runtime-error") console.error(event.error)
    },
  },
)

window.addEventListener("keydown", event => {
  if (event.key !== "ArrowUp") return
  const result = runtime.dispatch(increment())
  if (result.status === "handled") event.preventDefault()
  // result.state.data is already the incremented count.
})
```

| Status      | Meaning at return                                                                                                                                                   |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `handled`   | The action matched the active handler/executor and its generated command tree completed synchronously. `state` is the post-dispatch state.                          |
| `unhandled` | The action had no matching handler and completed without failure (`ignore` or `warn` policy).                                                                       |
| `failed`    | Dispatch failed synchronously, including validation, a thrown handler/effect, generated lifecycle work, or a processing limit. Applied changes are not rolled back. |
| `pending`   | The action is queued behind a running drain or its command tree suspended on a promise/thenable. `state` is only the state reached so far.                          |

These are execution results, not predictions from `canHandle` or declaration
membership. No-op handlers and guards that decline a transition still match.
Custom executors without inspectable handler maps count as handled. Built-in
initial-entry setup counts as work even if no user entry handler exists.
Failure takes precedence over matching; `unhandledAction: "throw"` produces
`failed`, not `unhandled`.

The result is a snapshot of the outcome at return, not a completion handle; a
`pending` result never changes its status later. Its state is the actual state
object, not a deep copy (nested runtimes remain live). For this host, pending
work deliberately leaves native behavior alone: calling `preventDefault()`
after an `await` is too late. Choose the host's pending policy explicitly.

### Immediate state progression and completion

When the queue is idle, both `dispatch(action)` and `run(action)` execute
synchronous commands before returning. Returned actions, transitions, effects,
and generated `Exit` / `BeforeEnter` / `Enter` commands execute in order,
depth-first. A transition is not complete just because its state has been
installed: an asynchronous entry handler can leave the result `pending` in
that new state. Even an already-resolved promise or an `async` handler without
an explicit `await` introduces a suspension.

```text
dispatch / run, idle queue
  -> handler -> generated commands -> generated lifecycle
       |                                  |
       +----------- synchronous ----------+ -> state visible before return
       |
       +-> promise -> pending at return -> resume command tree later
```

`await run(action)` waits for that action's generated command tree, including
awaited handlers and forwarders. It does **not** wait for every independent
action in a shared drain, or for background jobs to finish. Separate calls to
`run`/`dispatch` and later scheduler callbacks are separate branches. Synchronous
independent work may also have advanced the current state before the initiating
call returns; the returned state is the runtime's actual current state.

Scheduling `startAsync`, a timer, an interval, or a frame can itself finish
synchronously and yield `handled`. Their later callbacks and chained result
actions are not part of that dispatch's completion. Use `flushAsync(id)`,
controlled drivers, or `waitUntil...` to observe those outcomes. An awaited
handler promise is different: its continuation remains part of the command tree.

`stateWithNested` initialization and forwarding currently use async wrappers.
They run a synchronous child's transitions and entry effects immediately, but
publishing the child runtime in parent data, parent updates, and `afterForward`
occur after suspension. Similarly, parallel entry starts child runtimes
immediately but publishes the branch map later; parallel forwarding advances
synchronous children before return but awaits them before updating the parent.
Those parent dispatches are `pending` even when every child handler is
synchronous. If a child itself suspends, only its synchronous prefix is visible.
Do not assume an entire nested/parallel chain completes before return.

Keyed compositions use the same command-tree accounting across connected
children: synchronous output routes are included, and an asynchronous routed
handler keeps the originating dispatch pending. Dispatching while the shared
queue is already draining is pending until that queued action executes.

State inspection is immediate, but context/selector/path subscriptions retain
their promise-completion notification timing, not one notification per
intermediate update. `dispatch` does not synchronously flush those subscriptions.
Monitors still receive per-command events. Queue failures from `dispatch` are
observed internally to avoid unhandled rejected promises and reported through
`runtime-error` / `queue-failure` monitors, including failures after a `pending`
return. Install a monitor for diagnostics; use `run` instead when the calling
code needs the original rejection. Do not send the same action again through
`run` merely to await a pending dispatch.

### Queue failures

Each `run()` or `dispatch()` starts a queue branch. Commands produced by that action belong to
the same branch, including commands produced by other commands. If one fails,
the default `"isolate-branch"` policy rejects that dispatch with the original
error, drops and rejects its remaining queued commands, and continues other
branches. Already applied transitions and effects are not rolled back.
Separate calls to `run()`, including calls made while a command is running,
start independent branches; later scheduler callbacks also dispatch separately.

Set `queueFailurePolicy: "abort-drain"` when creating the runtime to discard
all work already queued at the failure instead. Those dispatches reject with
the same error rather than remaining pending. The runtime can accept new work
afterward.

Monitors receive the existing `runtime-error` and a `queue-failure` event.
The latter contains `failure: { failed, cause, causeChain, dropped }`, where
items contain `id`, `parentId`, and `command`, and the chain runs from the
root dispatch to the failed command. If independent work remains, a
`queue-work-retained` event lists it in `items`. With `"abort-drain"`, `dropped`
also includes independent queued dispatches.

### Unhandled actions

`createRuntime(machine, initialState, { unhandledAction })` controls actions
that have no handler in the active state: `"ignore"` (the default), `"warn"`
(using `console.warn`), or `"throw"` (rejecting the dispatch). Monitors receive
`action-unhandled` with the action and active state under every policy. A
thrown error follows the normal queue failure policy.

Matching uses the active state's handler keys, not the machine's declared
actions or `runtime.canHandle`. A handler that returns nothing, or a guarded
handler whose guard does not match, still counts as handled. `BeforeEnter`,
`Enter`, and `Exit` are exempt, as are internal wrapped-handler timer events
when their timer ID matches. Other scheduled actions are ordinary inputs. A
custom `stateWrapper` executor has no handler map to inspect and is treated as
handled. Nested forwarding counts as a parent handler; the child runtime uses
its own policy.

### Processing limits

The runtime stops runaway work with two per-runtime options:
`maxItemsPerDrain` (default 10,000 queue commands) and `maxCausalDepth`
(default 1,000 queue commands from the root, including the root). Both must be
positive safe integers. Raise them when a legitimate chain needs more work:

```typescript
const runtime = createRuntime(machine, Initial(), {
  maxItemsPerDrain: 50_000,
  maxCausalDepth: 5_000,
})
```

The next command beyond a limit is not executed. The rejected dispatch receives
`ProcessingLimitError` with `limitType`, `limit`, and `actionSequence`: up to
the last 100 action types, including the blocked action when applicable. The
sequence is diagnostic, not necessarily a detected cycle. A `processing-limit`
monitor event carries the same error, alongside the normal failure events.
Causal-depth failures follow `queueFailurePolicy`. A drain-wide limit rejects
all work remaining in that drain, regardless of the policy; a later `run()`
starts with a fresh budget. Already applied work is not rolled back.

## Related Docs

- [Getting Started](./getting-started.md)
- [React Integration](./react-integration.md)
- [Custom Effects](./custom-effects.md)
- [Complex Actions](./complex-actions.md)
- [Nested State Machines](./nested-state-machines.md)
- [Parallel State Machines](./parallel-state-machines.md)
- [Persistence](./persistence.md)
- [Async](./async.md)
- [Timers](./timers.md)
- [Intervals](./intervals.md)
- [Testing](./testing.md)
