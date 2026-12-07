# Core Runtime

Use this reference when the task is about modeling a Fizz machine, wiring a runtime, or reviewing how actions, effects, and transitions fit together.

## Export Surface

The main Fizz package exports its public surface from `packages/fizz/src/index.ts`:

- action helpers from `action.ts`
- machine definition helpers from `createMachine.ts`
- context helpers from `context.ts`
- effect helpers from `effect.ts`
- routing helpers (`route`, `getRouteMetadata`) from `routing.ts`
- runtime helpers from `runtime.ts`
- state helpers from `state.ts`
- selector helpers from `selectors.ts`
- parallel composition helpers from `parallelMachine.ts`
- external store wiring from `connectExternalSnapshot.ts`

When answering API questions, prefer the exported surface over internal implementation details.

## Machine identities and strict mode

`createMachine({ id?: string, version?: number, strict?: boolean, ... })`
can identify a machine and its persisted schema. `getSnapshot` records `id`
and `version` as `machineId` and `machineVersion`; restore rejects mismatches.
These are separate from the snapshot format version.

`strict: true` requires explicit action/output types, state names, timer and
interval IDs, and async IDs. Declared identities are checked on machine or
runtime creation; dynamic actions, transitions, outputs and effects are checked
when run. Nested runtimes inherit strict mode; parallel branches use their own
settings. `setStrictMode(true)` enables the default globally for subsequent
machines and runtimes; `setStrictMode(false)` disables that default. Generated
identities and legacy snapshots remain supported when strict mode is off.

## Machine contracts

`createMachine` accepts optional `contract` metadata: `input`, `actions`,
`outputs`, `selectors`, and `states` schemas plus `transitions` entries of
`{ from, action, to }`. Schemas may be Standard Schema or JSON Schema objects;
action/output keys are action types. `describeMachine(machine)` returns those
schemas, action/output and selector names, state names, the initial state name
when known, and explicitly declared transitions. It does not infer transition
targets from handlers; an omitted `transitions` field means unknown.

`createRuntime(..., { contractViolation, contractSchemaValidator })` validates
declared action and output payloads. Policies are `"warn"`, `"error"`, and
`"ignore"`; the default is warn outside production and ignore in production.
Standard Schema validation must be synchronous; JSON Schema validation requires
a synchronous adapter returning issue objects. Input, selector, and state
schemas are descriptive only. `fizz visualize --runtime <compiled-module>`
executes a trusted default-exported module and renders its declared transitions;
otherwise visualization falls back to static source analysis.

## Mental Model

A Fizz machine is built from these pieces:

- actions: named events with optional payloads
- states: handler maps keyed by action name
- effects: explicit side-effect descriptions returned from handlers
- runtime: the orchestrator that processes actions, transitions, and effects over time
- context: runtime state history and metadata

Fizz works best when handlers are easy to read and each accepted action has a clear outcome.

For output map aliases, command-channel emission APIs, and runtime output channel subscriptions, continue with `output-actions.md`.

For wiring an external store (Redux, Zustand, custom observable) into the runtime action stream with built-in distinct-until-changed and loop guard, use `connectExternalSnapshot` — continue with `store-sync-adapter.md`.

For saving a runtime's state and restoring it later (page reload, SSR handoff, offline storage), use `getSnapshot(...)` / `restoreRuntime(...)` — continue with `persistence.md`.

## State Design

### `state(...)`

Use `state(...)` for a normal state definition. A handler can return:

- a next state transition
- an action
- an effect
- a single plain object (treated as same-state `update(nextData)` for object data states)
- a list of state returns (flattened one level, so helpers that produce arrays
  of effects can be composed inline without `...` spreading)

Shorthand boundaries:

- applies only to a single plain-object return
- array data states still require explicit `update(...)`
- plain objects inside returned arrays are not reinterpreted

In practice, keep each handler focused on one concern:

- update machine data
- move to another state
- schedule follow-up work
- emit output actions

### `stateWithNested(...)`

Use `stateWithNested(...)` only when the machine genuinely benefits from nested composition. Do not introduce nesting just to avoid a couple of repeated handlers.

Nested state composition should make the machine easier to reason about, not harder.

Nested child handlers can read parent `stateWithNested(...)` resources via `utils.resources` fallback. If a child and parent define the same resource key, the child value wins for that handler execution.

The child's initial state (second argument) may be a `StateTransition` or a resolver `(data) => StateTransition`. Fizz calls the resolver with the parent's data when the parent enters, letting the child region start at a different leaf based on parent data instead of deep path targeting.

The optional fourth argument controls forwarding alongside `name`:

- `forward?: "all" | "none" | Array<keyof NestedActions>` — `"all"` (default) forwards every nested action, `"none"` forwards none, an array is an allowlist. Excluded actions can still be served by an explicit parent handler or fall through as a no-op.
- `mapPayload?: { [K]?: (payload, data) => payload }` — rewrite a forwarded action's payload before the child runtime receives it.
- `beforeForward?` / `afterForward?: (info: { action, payload, data }) => void` — side-effecting observers around the child `run(...)`; `payload` is the mapped payload. Observation only; they do not alter the transition.

### `getStatePath(...)`

Use `getStatePath(...)` to compose a hierarchical path string for a state and any nested child regions it owns (for logging, analytics, or debugging). Exported from both `@tdreyno/fizz` and `@tdreyno/fizz/nested`.

It accepts either a state transition or anything exposing a `currentState()` accessor (such as a runtime), walks the nested child runtimes stored under the `NESTED` symbol, and joins the state names with `options.separator` (default `"/"`). A flat state returns just its name; a non-state value returns `""`.

The runtime also exposes `runtime.currentStatePath(options?)` as a convenience for the runtime's own current state. This is a derived read-only view and does not change the shape of `currentState()`.

### `createParallelMachine(...)`

Use `createParallelMachine(...)` when several child workflows should stay active together and the parent should broadcast shared actions to every branch that can handle them.

Each branch must provide:

- a machine root returned from `createMachine(...)`
- that machine root's `initialState`

If the same machine shape needs different start values per branch, use `.withInitialState(...)` on the machine root before passing it to `createParallelMachine(...)`.

This keeps parallel composition inside the normal runtime model instead of introducing a separate orchestration layer.

If the task is primarily about parallel composition design, branch lifecycle, or `getParallelRuntimes(...)`, continue with `parallel-state-machines.md`.

### `getParallelRuntimes(...)`

Use `getParallelRuntimes(...)` to read the keyed child runtime map from a parallel machine state's data.

This is the preferred public helper for integrations that need branch inspection. Avoid reaching into the internal symbol directly.

### Matchers and state helpers

Fizz also exports helpers that keep state logic explicit and testable:

- `switch_(...)` to branch on the current state transition
- `route()` to build a declarative, ordered-guard handler (see below)
- `whichTimeout(...)` to dispatch by timeout id (missing branches resolve to a no-op)
- `whichInterval(...)` to dispatch by interval id (missing branches resolve to a no-op)
- `waitState(...)` to model request-on-enter and response-driven transitions
- `isStateTransition(...)` as a type guard when handling mixed values

Prefer these helpers when they make branching clearer than ad-hoc conditionals.

### `route(...)`

`route<Data, Payload>(options?)` builds an ordered-guard handler whose value is itself a state handler `(data, payload, utils) => HandlerReturn<Data>`. Use it in an `Enter` slot for a transient/eventless transition, or in any action slot for a guarded transition on an event.

- `.when(predicate, target, options?)`: `predicate` is a synchronous, pure `(data, payload) => boolean` (or a TS type guard `(data, payload) => data is Narrowed` that narrows `target`'s `data` locally). `target` receives `(data, payload, utils)` and may return a transition, effect/action array, bare data (implicit update), or a promise. A bare `BoundStateFn` is accepted directly and called with the current data. Branch `options?` is `{ id?, label? }`.
- `.otherwise(target, options?)`: optional final unconditional branch.
- Branches evaluate top to bottom, first match wins (short-circuit). No match and no `otherwise` returns `undefined` (stay put) by default; an empty `route()` always stays.
- Strict/unmatched handling via `route(options)`: `RouteOptions<Data, Payload>` is `{ strict?, onUnmatched? }`. `onUnmatched: RouteUnmatchedBehavior` is `"throw"` (throws `RouteUnmatchedError`), `"warn"` (`console.warn`, returns `undefined`), or `(context: RouteUnmatchedContext) => void`. `strict: true` ⇒ `onUnmatched: "throw"`; explicit `onUnmatched` wins. A matching `otherwise()` short-circuits before unmatched behavior. `RouteUnmatchedContext<Data, Payload>` is `{ data, payload, branches }`; `RouteUnmatchedError.context` exposes it.
- The builder is immutable: each `.when`/`.otherwise` returns a new builder.
- `getRouteMetadata(handler)` returns `{ branches }` (ordered `{ predicate?, id, label, index, otherwise }`) for tooling, or `undefined` for non-route handlers. Labels resolve from explicit `{ label }`, else `target.name`, else a positional fallback (`branch N`/`otherwise`); `id` defaults to `label`; `index` is zero-based declaration order.

`route()` keys on predicates and produces a transition handler — distinct from the fluent state `.when(...)` guard (gates one state definition) and `switch_(...)` (keys on state identity and returns a value).

### Selectors

Use `selectWhen(...)` to define read-only derived checks colocated with `createMachine(...)` roots.

Selector inputs and behavior:

- `when`: a state creator or readonly list of state creators
- second argument: either a selector function with shape `(data, state, context) => result` or a matcher object shorthand
- optional final `options` object: `{ equalityFn?, defaultValue? }`
- function selectors return `undefined` when non-matching
- matcher-object selectors return `true` when all matcher keys equal `state.data` values, otherwise `false`
- `defaultValue` (when provided) is returned on a non-match instead of `undefined`/`false`, normalizing the otherwise-mixed non-match shape

Selectors keep repeated `currentState.is(...)` branches out of component render code and make derivations discoverable on machine roots.

For complex nested matching, discriminated unions, or array/primitive matching, prefer `ts-pattern` and pass `isMatching(...)` directly to `selectWhen(...)`.

For non-React usage, evaluate selector definitions directly with `runStateSelector(selector, currentState, context)`. To react to selection changes over time, use `runtime.subscribeSelector(selector, listener, options?)`: the selection is re-evaluated on each context change and the `(next, previous)` listener fires only when the value changes by the equality function (resolved from `options.equalityFn`, then the selector's `equalityFn`, then `Object.is`). Pass `{ emitInitial: true }` to fire once with the current selection at subscribe time. This replaces manual `onContextChange(...)` + `runStateSelector(...)` plumbing.

### State identity checks

Always use `currentState.is(StateRef)` to check which state the machine is in. This is a type guard: it narrows `currentState.data` to the correct type and survives state renames.

```typescript
// Correct — type-safe, narrows data
if (currentState.is(Saving)) {
  // currentState.data is now typed as Saving's data
}

// Correct — colocated, reusable, works in both React and plain runtimes
const isSaving = selectWhen([Saving], () => true);

// Avoid — string comparison, no type narrowing, breaks silently on rename
if (currentState.name === 'NotesSaving') { ... }
if (snapshot.currentStateName === 'NotesSaving') { ... }
```

`currentState.isNamed(string)` exists on the interface but provides no TypeScript narrowing and is not the idiomatic check. Prefer `.is(StateRef)` or `selectWhen(...)` in all cases.

When imperative adapter code needs to dispatch and immediately read from the resulting state, use `runtime.runAndSelect(action, selectorOrProject)`. Prefer the selector form for reusable reads and the projection form only for narrow one-off adapter logic.

`runAndSelect(...)` resolves after the same synchronous transition/effect boundary as `runtime.run(...)`. It does not wait for async effect settlement.

When code needs to dispatch and await an outcome (a specific state, an output, or a predicate over either), use `runtime.runUntil(action, matcher, options?)` or the standalone `runtime.waitUntil(...)` family. They handle subscription, race-against-cancellation, and cleanup. Matchers come from `matchState`, `matchOutput`, and `matchAny`. Options support `signal`, `timeout`, and `includeCurrent`. Errors are `WaitUntilAbortError`, `WaitUntilTimeoutError`, and `RuntimeDisconnectedError`. See `docs/awaiting-conditions.md` for the full surface.

`matchOutput(...)` accepts an action creator, a predicate function, or a handler map keyed by action `type`. Handler-map entries can be either `(action) => value | undefined` or a direct value; direct values resolve the wait when the `type` matches, enabling predicate-style mappings like `matchOutput({ Saved: true, Failed: false })`.

## State Utils

Fizz state handlers receive a utilities object from `state.ts`. Important helpers include:

- `update(data)` to stay in the same state with new state data
- returning a single plain object is equivalent to `update(data)` for object data states
- `trigger(action)` when the runtime must receive a follow-up action
- `startAsync(...)` and `cancelAsync(...)`
- `startTimer(...)`, `cancelTimer(...)`, `restartTimer(...)`
- `startInterval(...)`, `cancelInterval(...)`, `restartInterval(...)`
- `startFrame()` (one-shot), `startFrameLoop()` (continuous loop), and `cancelFrame()`
- `resources` for state-scoped resource access

### State Resources

State resources and fluent resource-event bridging are documented in detail in `references/resources.md`.

Use that reference for helper signatures, lifecycle rules, bridge behavior, and usage examples.

## Browser Driver Effects

Fizz now includes built-in browser-oriented effect helpers and runtime driver support.

Browser effect helpers include:

- `confirm(message)`
- `prompt(message)`
- `alert(message)`
- `copyToClipboard(text)`
- `openUrl(url, target?, features?)`
- `printPage()`
- `locationAssign(url)`
- `locationReplace(url)`
- `locationReload()`
- `locationSetHash(hash)`
- `locationSetHref(href)`
- `locationSetHost(host)`
- `locationSetHostname(hostname)`
- `locationSetPathname(pathname)`
- `locationSetPort(port)`
- `locationSetProtocol(protocol)`
- `locationSetSearch(search)`
- `historyBack()`
- `historyForward()`
- `historyGo(delta)`
- `historyPushState(state, url?)`
- `historyReplaceState(state, url?)`
- `historySetScrollRestoration(value)`
- `postMessage(message, targetOrigin, transfer?)`

`dom.mutate(fn)` is available for imperative DOM writes that don't fit the resource model. The callback fires synchronously when the effect is dispatched and is scoped to the current state like all browser effects.

Browser DOM singleton builders include:

- `dom.window(resourceId?)`
- `dom.document(resourceId?)`
- `dom.visualViewport(resourceId?)`
- `dom.history(resourceId?)`
- `dom.location(resourceId?)`

Browser singleton guidance:

- `dom.history()` exposes readonly snapshots (`length`, `scrollRestoration`, `state`) and supports `listen("popstate", ...)`
- `dom.location()` exposes readonly URL fields (`hash`, `host`, `hostname`, `href`, `origin`, `pathname`, `port`, `protocol`, `search`) and supports `listen("hashchange", ...)`
- browser DOM builders are resource effects directly, so `dom.history()` and `dom.location()` can be returned from handlers without `.resource()`
- both behave as live runtime-backed resources; reads should happen inside handlers/selectors instead of being copied at machine creation time
- use effects for mutations (`historyPushState`, `historyReplaceState`, `historySetScrollRestoration`, `locationSet*`) and resources for reads/listening

Modeling guidance:

- treat `confirm(...)` and `prompt(...)` as persistent runtime-owned request/response primitives
- they resolve into built-in actions: `ConfirmAccepted`, `ConfirmRejected`, `PromptSubmitted`, `PromptCancelled`
- these pending requests remain active across normal machine state transitions
- one-way browser helpers (`alert`, copy, open, print, navigation, postMessage) are fire-and-forget and do not emit follow-up actions

Driver guidance:

- runtime creation accepts `browserDriver`
- runtime creation also accepts `defaultDomQueryScope` for unscoped DOM query effects
- import browser runtime drivers from `@tdreyno/fizz/browser`
- use `createBrowserDriver({ defaultQueryScope })` for Shadow DOM defaults
- `browserDriver` and `domDriver` are not exported from root `@tdreyno/fizz`

## Runtime Boot Sequence

When building a runtime manually, follow the same lifecycle used by the public examples and React hook:

```typescript
import { createInitialContext, createRuntime, enter } from "@tdreyno/fizz"

const context = createInitialContext([InitialState(initialData)])
const runtime = createRuntime(context, actions, outputActions)

await runtime.run(enter())
```

Machine-first runtime creation with browser support:

```typescript
import { createRuntime, enter } from "@tdreyno/fizz"
import { browserDriver } from "@tdreyno/fizz/browser"

const runtime = createRuntime(machine, machine.states.Ready(initialData), {
  browserDriver,
})

await runtime.run(enter())
```

For one-shot imperative reads after a dispatch:

```typescript
const nextRenderInputs = await runtime.runAndSelect(
  actions.localChanged({ value: "draft" }),
  machine.selectors.renderInputs,
)
```

Runtime teardown diagnostics:

```typescript
const snapshot = runtime.getDiagnosticsSnapshot()

runtime.assertCleanTeardown()

runtime.assertCleanTeardown({
  allow: {
    timers: true,
  },
})
```

`getDiagnosticsSnapshot()` returns active runtime diagnostics grouped by:

- `listeners`: normalized listener counts by target/type
- `resources`: active state resources with key/state name
- `timers`: active timeout/interval/frame entries
- `asyncOps`: active async/debounced operation ids
- `channelQueues`: active imperative command queue depth per channel

`assertCleanTeardown()` throws when non-allowed diagnostics groups still contain active entries. Use `allow` for expected exceptions in tests/migrations.

Runtime async introspection and flush:

```typescript
runtime.hasPendingAsync("save") // boolean
runtime.getPendingAsync("save") // { asyncId, phase: "debouncing" | "in-flight" } | undefined
runtime.getPendingAsyncCount() // number

const outcome = await runtime.flushAsync("save")
// { type: "nothing" | "succeeded" | "failed" | "aborted" }
```

`flushAsync(asyncId, options?)` fires a pending debounce immediately or awaits in-flight work, returning a `FlushAsyncOutcome`. Pass `timeoutMs` to resolve `{ type: "aborted" }` and cancel if the operation does not settle in time. See `docs/async.md` for the full surface.

Runtime transition observation and flow history:

```typescript
const unsubscribe = runtime.onTransition(({ state, previousState, action }) => {
  // fires only when the state name changes; action is the cause
  log(`${previousState?.name} -> ${state.name} via ${action?.type}`)
})

// fires when the composed state path changes, including nested child paths
// where the top-level name is unchanged (onTransition would not fire here)
const unsubscribePath = runtime.onPathTransition(
  ({ path, previousPath }) => log(`${previousPath} -> ${path}`),
  { separator: "/" },
)

runtime.lastAction()?.type // most recent triggering action, or undefined
runtime.getVisitedStateNames() // ordered oldest -> newest, composed nested paths
runtime.getFlow() // "Idle,Loading,Ready"
runtime.getFlow(" -> ") // custom separator
```

Use `onTransition(...)` (returns an unsubscribe) when you need the triggering `action` or the `previousState`; it fires only on state-name changes. Use `onPathTransition(...)` (returns an unsubscribe; accepts `StatePathOptions`) when you need to observe nested path changes that do not change the top-level name; it emits `{ state, previousState, action, path, previousPath }`. Use `onContextChange(...)` when you need every context change including same-state data updates. `getFlow(...)`/`getVisitedStateNames(...)` derive from history for telemetry and debugging. The `RuntimeTransitionInfo` and `RuntimePathTransitionInfo` types describe the `onTransition`/`onPathTransition` arguments.

If you want a declarative machine container first, build it with `createMachine(...)` and then create the runtime from the machine.

This matters because the first `enter()` automatically performs Fizz's pre-entry bootstrap before any `Enter` handlers run.

## Runtime Registry

For non-React integrations that need keyed runtime reuse and explicit teardown, use `createRuntimeRegistry(...)`.

```typescript
import { createRuntime, createRuntimeRegistry, enter } from "@tdreyno/fizz"

const registry = createRuntimeRegistry<string | object, Runtime<any, any>>()

const runtime = registry.getOrCreate("notes:1", () => {
  const created = createRuntime(machine, machine.states.Initial())

  void created.run(enter())

  return created
})

registry.dispose("notes:1")
```

Key points:

- `getOrCreate(key, init)` is the required creation path.
- `disposeRuntime` is optional. By default, the registry calls `disconnect()` if it exists on the value.
- `onLifecycleEvent` is optional and can be used for lightweight diagnostics.
- `removeOnFailure` defaults to `true` so failed disposal does not leave stale entries behind.

Use manual lifecycle control (`dispose`, `disposeAll`) in v1. TTL and automatic eviction should stay as follow-up concerns.

## Effects

Effects are explicit objects, not implicit side effects. The `Effect` class and helpers in `effect.ts` are how Fizz expresses work that should happen outside pure transition logic.

Use explicit effects when the machine needs to:

- log or warn
- emit output actions
- dispatch typed imperative adapter commands with `commandEffect(...).chainToAction(...)`
- run ordered imperative command groups with `effectBatch([...], options?)`
- reduce repeated channel wiring with `commandChannel(...).command(...)` and `commandChannel(...).batch(...)`
- schedule async or timed work
- represent a no-op intentionally

`commandChannel(...)` guidance:

- Bind one channel once for local machine ergonomics.
- Pass a scheduling policy as the second argument to control coalescing and cancellation:
  - `{ mode: "fifo" }` (default) — no coalescing
  - `{ mode: "replace-pending", keyPrefix: "..." }` — supersedes queued same-key commands
  - `{ mode: "replace-pending-and-cancel-running", keyPrefix: "..." }` — also aborts the running handler
- Use `command(type, payload?)` to create channel-scoped command effects. Payload may be omitted when the schema declares it as `void` or `undefined`.
- Use `batch(...)` to create channel-scoped `effectBatch(...)` calls without repeating `channel` options.
- All command handlers receive `(payload, { signal: AbortSignal })`. Check `signal.aborted` at async yield points when using `replace-pending-and-cancel-running`.

`effectBatch(...)` guidance:

- Use it for multi-step adapter sequences that must stay ordered.
- `channel` is optional; when provided, same-channel batches are serialized.
- `onError` defaults to `"failBatch"`; set `"continue"` to process remaining commands after a failure.
- Chain completion/failure with either:
  - `chainToAction(resolveAction, reject?)` for internal machine workflow
  - `chainToOutput(resolveOutputAction, reject?)` for integration-facing notifications

Do not describe handler behavior as “pure” if it directly performs IO inline instead of returning an effect or async helper result.

## Action Wiring

Define action creators once, then pass the runtime action map into `createRuntime(...)`. Keep the runtime map aligned with the actions the machine actually receives.

Prefer named, reusable actions instead of anonymous object literals so types stay precise and tests stay readable.

## Review Heuristics

When reviewing Fizz code, check these first:

- Does each state clearly state which actions it accepts?
- Are transitions explicit and easy to trace?
- Is side-effect work represented through effects or async helpers?
- Is nested state composition justified?
- Should this be a parallel machine instead of a nested child state?
- Is runtime bootstrapping done with `enter()`?

If the task shifts into async work or cancellation semantics, continue with `async-and-scheduling.md`.
