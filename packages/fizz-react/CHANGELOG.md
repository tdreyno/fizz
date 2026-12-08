# @tdreyno/fizz-react

## 7.10.0

### Minor Changes

- c549cb4: Add controlled and uncontrolled machine inputs and synchronize React props with existing runtimes.

### Patch Changes

- Updated dependencies [c77ab54]
- Updated dependencies [cb1f6a4]
- Updated dependencies [c549cb4]
- Updated dependencies [9eff3a0]
- Updated dependencies [2078c49]
- Updated dependencies [4456e08]
- Updated dependencies [a5aff9e]
- Updated dependencies [1079f2d]
- Updated dependencies [d72a05d]
- Updated dependencies [db63eb6]
- Updated dependencies [4bd2c31]
  - @tdreyno/fizz@8.23.0

## 7.9.0

### Minor Changes

- acd6247: Add the `useTransition(machine, listener)` hook for observing state transitions.

  The listener receives `{ state, previousState, action, context }`, where `action` is the action that caused the transition (XState `state.event` parity). It is wired to the runtime's new `onTransition` subscription and fires only when the state name changes. The existing `useMachineSubscription(...)` hook is unchanged.

### Patch Changes

- Updated dependencies [5a99ffc]
- Updated dependencies [46464ec]
- Updated dependencies [acd6247]
  - @tdreyno/fizz@8.20.0

## 7.8.0

### Minor Changes

- 18a870e: Add `runtime.waitUntil` and friends for awaiting state/output conditions.

  The runtime now exposes a small awaitable predicate API so consumers can
  stop reinventing `Promise + resolver + onOutput + cleanup` plumbing every
  time a state machine has a request/response surface:
  - `runtime.waitUntil(matcher, options?)` — primitive that resolves on the
    first match across state transitions and outputs.
  - `runtime.waitUntilState(stateOrMatcher, options?)` — sugar for matching
    a target state, with optional `where` predicate over state data.
  - `runtime.waitUntilOutput(matcher, options?)` — sugar for matching the
    next output. Accepts an action creator, a handler map keyed by action
    `type`, or a predicate.
  - `runtime.runUntil(action, matcher, options?)` — subscribes before
    dispatching so synchronous transitions are not missed.

  Matchers come from `matchState`, `matchOutput`, and `matchAny`. All four
  runtime methods accept the same options:
  - `signal?: AbortSignal` — rejects with `WaitUntilAbortError`.
  - `timeout?: number` — rejects with `WaitUntilTimeoutError`.
  - `includeCurrent?: boolean` — defaults to `true` for state matchers and
    resolves via microtask when the current state already matches.

  Pending waits reject with `RuntimeDisconnectedError` if the runtime
  disconnects. Each wait emits `wait-until-registered`, `wait-until-resolved`,
  and `wait-until-rejected` monitor events for debugger visibility.

  `@tdreyno/fizz-react` ships matching hooks that take the runtime returned
  from `useMachine(...)` and abort on unmount:
  - `useWaitUntilState(runtime, matcher, options?)` →
    `{ status, value, error }`
  - `useWaitUntilOutput(runtime, matcher, options?)` →
    `{ status, value, error }`
  - `useRunUntil(runtime)` → stable callback that aborts the previous wait
    when called again.

  See `docs/awaiting-conditions.md` for the full surface.

### Patch Changes

- Updated dependencies [18a870e]
  - @tdreyno/fizz@8.13.0

## 7.7.0

### Minor Changes

- 45b32d3: Add typed machine clients support via runtime options and state handler utilities, including `utils.clients` access in handlers.

  Add a no-build fluent machine API with `machine(name?)` and chainable `withStates`, `withActions`, `withOutputActions`, `withSelectors`, and `withClients` methods.

  Expose fluent state `withClients<...>()` typing so service dependencies are easy to inject and mock in tests.

### Patch Changes

- Updated dependencies [73e07f7]
- Updated dependencies [ecd14d7]
- Updated dependencies [1a1606a]
- Updated dependencies [45b32d3]
- Updated dependencies [63c683b]
- Updated dependencies [51481e7]
  - @tdreyno/fizz@8.6.0

## 7.6.0

### Minor Changes

- 43c7087: # Browser Runtime Support

  Adds first-class browser runtime support across core and React integration.
  - `@tdreyno/fizz`
    - Added browser effect helpers: `confirm(...)`, `prompt(...)`, `alert(...)`, `copyToClipboard(...)`, `openUrl(...)`, `printPage()`, `locationAssign(...)`, `locationReplace(...)`, `locationReload()`, `historyBack()`, `historyForward()`, `historyGo(...)`, and `postMessage(...)`.
    - Added built-in actions for browser request/response flows: `ConfirmAccepted`, `ConfirmRejected`, `PromptSubmitted`, and `PromptCancelled`.
    - Added runtime `browserDriver` support to execute browser effects.
    - Added a new public subpath export: `@tdreyno/fizz/browser`.
  - `@tdreyno/fizz-react`
    - `useMachine(...)` now accepts `driver` and forwards it to runtime `browserDriver`.
    - Runtime cleanup now calls `runtime.disconnect()` during stop/unmount lifecycle.

  Usage:
  - Import the browser implementation from `@tdreyno/fizz/browser` and pass it via React `useMachine(..., { driver: browserDriver })` or core `createRuntime(..., { browserDriver })`.
  - Model browser confirmation and prompt flows as machine state transitions that handle `ConfirmAccepted` / `ConfirmRejected` and `PromptSubmitted` / `PromptCancelled`.

### Patch Changes

- Updated dependencies [43c7087]
  - @tdreyno/fizz@8.5.0

## 7.5.0

### Minor Changes

- a338ffe: Adds first-class machine selectors across core and React integrations.
  - `@tdreyno/fizz`
    - Added `selectWhen(...)` for colocated machine selectors with typed state narrowing.
    - Added matcher shorthand support (`selectWhen(State, { key: value })`) for boolean checks over `state.data`.
    - Added `runStateSelector(...)` and `matchesSelectorWhen(...)` utilities to evaluate selectors outside React runtimes.
    - Added selector exports and selector-aware `createMachine(...)` typing so selectors can be defined on machine roots.
    - Function selectors return `undefined` when `currentState` does not match; matcher selectors return `false` when not matched.
  - `@tdreyno/fizz-react`
    - `useMachine(...)` and `createMachineContext(...).useMachineContext()` now expose `machine.selectors` from machine-defined selectors.
    - Selector values recompute on context changes and support per-selector `equalityFn` reuse to avoid selected-value churn.
    - Added optimized selector mode via `disableAutoSelectors: true`, intended for pairing `useMachine(...)` with `useSelector(...)` in render-critical components.
    - Added selector coverage in React integration tests for type behavior, context-provider usage, and equality handling.

### Patch Changes

- Updated dependencies [0a8f15d]
- Updated dependencies [a338ffe]
- Updated dependencies [848c6d8]
  - @tdreyno/fizz@8.4.0

## 7.4.0

### Minor Changes

- 514ae3e: # Breaking Change

  Replace the React-specific `useParallelMachines(...)` hook with the runtime-first `createParallelMachine(...)` shape and host it through `useMachine(...)`.

  `@tdreyno/fizz` now exports `getParallelRuntimes(...)` so React and other integrations can read the keyed child runtime map from the parent parallel machine state.

  `createParallelMachine(...)` now accepts a map of `createMachine(...)` results that already carry their own `initialState`, instead of `{ machine, initialState }` branch wrappers.

  Created machine roots now expose `.withInitialState(...)` so callers can override startup state with runtime values while reusing the same machine definition, including branch overrides in `createParallelMachine(...)`.

  This is a breaking API change in `@tdreyno/fizz-react`: callers should construct the parallel machine in core, pass `parallel.machine` and `parallel.initialState` into `useMachine(...)`, dispatch through `machine.actions`, and read branch runtimes with `getParallelRuntimes(machine.currentState.data)`.

### Patch Changes

- Updated dependencies [ea19e4b]
- Updated dependencies [b74dd00]
- Updated dependencies [1223ce6]
- Updated dependencies [3abddb4]
- Updated dependencies [6535706]
- Updated dependencies [514ae3e]
  - @tdreyno/fizz@8.3.0

## 7.3.0

### Minor Changes

- 9cddc3f: Add new runtime ergonomics and React subscription helpers.

  For `@tdreyno/fizz`:
  - Add test harness helpers: `settle(...)`, `waitForState(...)`, and `waitForOutput(...)` in `@tdreyno/fizz/test`.
  - Extend `waitState(...)` timeout options with an object form (`{ delay, id? }`) for scheduler-driven timeout behavior while preserving numeric timeout compatibility.
  - Export `WaitStateTimeout` from the package root.

  For `@tdreyno/fizz-react`:
  - Add `useMachineSubscription(...)` to simplify imperative runtime subscriptions with optional immediate replay via `{ emitCurrent: true }`.
  - Ensure the helper works with both `useMachine(...)` and `createMachineContext(...).useMachineContext()` return values.

### Patch Changes

- Updated dependencies [9cddc3f]
  - @tdreyno/fizz@8.2.0

## 7.2.0

### Minor Changes

- 8af4e47: Add `createMachineContext(...)` so React components can share one machine runtime through a typed Provider and consumer hook.
- 0ff3327: Introduce a new public state-identity API on runtime states: `currentState.is(machine.states.SomeState)`.

  For `@tdreyno/fizz`:
  - Added `currentState.is(...)` on state transitions.
  - Removed the `isState(...)` export from the package root.
  - Removed `currentState.state` from the public `StateTransition` interface.

  For `@tdreyno/fizz-react`:
  - Hook/context values now expose `states`, so UI code can compare identity with `machine.currentState.is(machine.states.SomeState)`.

  Migration notes:
  - Replace `isState(currentState, SomeState)` with `currentState.is(SomeState)`.
  - Replace `currentState.state === SomeState` with `currentState.is(SomeState)`.

### Patch Changes

- 52a16e7: Remove the old `createRuntime(context, actions, outputActions, options?)` signature.

  `createRuntime(...)` now requires `createRuntime(machine, initialState, options?)`, and low-level context-based callers should construct `new Runtime(...)` directly.

  Update the React integration to use the machine-first runtime entrypoint.

- e47ab94: Tighten the core root API surface by removing `LoadingMachine`, `beforeEnter`, `stateWrapper`, and deprecated `createAction` from the `@tdreyno/fizz` root barrel.

  Fizz now bootstraps the initial state on the first `runtime.run(enter())`, so React, test helpers, and manual runtime setup no longer need a separate `beforeEnter(runtime)` call.

  Refresh the core API reference and repository skills/docs to match the cleaned-up runtime lifecycle and public exports.

- Updated dependencies [5aecfb8]
- Updated dependencies [124270c]
- Updated dependencies [79377a7]
- Updated dependencies [52a16e7]
- Updated dependencies [1f6a234]
- Updated dependencies [39c2944]
- Updated dependencies [0ff3327]
- Updated dependencies [d85d87c]
- Updated dependencies [e47ab94]
- Updated dependencies [d33c279]
- Updated dependencies [80c97b4]
- Updated dependencies [62086f1]
- Updated dependencies [3a30517]
- Updated dependencies [c6be9c3]
  - @tdreyno/fizz@8.0.0

## 7.1.0

### Minor Changes

- ab3a829: Tighten types

### Patch Changes

- 8f2c70a: Fix peerDeps range for react
- Updated dependencies [ab3a829]
  - @tdreyno/fizz@7.1.0

## 7.0.2

### Patch Changes

- f9d73dc: Add license to package
- Updated dependencies [f9d73dc]
  - @tdreyno/fizz@7.0.3

## 7.0.1

### Patch Changes

- 5cdd4d0: Ignore turbo files in npm package
- Updated dependencies [5cdd4d0]
  - @tdreyno/fizz@7.0.2

## 7.0.0

### Major Changes

- 63a0efb: Node 20 now the minimum version. Add React 19 support

### Patch Changes

- Updated dependencies [63a0efb]
  - @tdreyno/fizz@7.0.0

## 6.0.1

### Patch Changes

- 9baacf4: Turborepo + GH release test
- Updated dependencies [9baacf4]
  - @tdreyno/fizz@6.0.1

## 6.0.0

### Major Changes

- cb9fdcf: Separate packages

### Patch Changes

- Updated dependencies [cb9fdcf]
  - @tdreyno/fizz@6.0.0
