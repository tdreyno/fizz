# Host capabilities

A machine shared by browser, native, and test hosts should request work without
choosing a platform API. Named capabilities separate that request from its
implementation. They are code-authored effects, not a JSON machine format.

Declare a typed capability, optionally attach a payload schema, and list it on
the machine. The host supplies implementations when creating the runtime:

```typescript
import {
  action,
  createMachine,
  createRuntime,
  defineCapability,
  describeMachine,
  state,
} from "@tdreyno/fizz"
import { z } from "zod"

const focus = defineCapability<{ target: string }>(
  "focus.request",
  z.object({ target: z.string() }),
)
const edit = action("Edit")
const Ready = state<ReturnType<typeof edit>>(
  { Edit: () => focus.effect({ target: "editor" }) },
  { name: "Ready" },
)
const machine = createMachine({
  actions: { edit },
  capabilities: [focus],
  states: { Ready },
})

const requestedTargets: string[] = []
const runtime = createRuntime(machine, Ready(), {
  capabilities: [
    focus.implement(payload => {
      requestedTargets.push(payload.target) // payload is { target: string }
    }),
  ],
  contractViolation: "error",
})

await runtime.run(edit())
describeMachine(machine).capabilities // { "focus.request": focus.schema }
runtime.disconnect()
```

This host needs no DOM objects or browser imports. A native host can call its
focus API inside the implementation instead of recording the target.
Implementations are matched by exact name, so hosts may implement the same
requirement differently.

## Validation and execution

Missing requirements throw during runtime construction, before modules or machine
work start, with a message such as `Missing host capability "focus.request"`.
This check always runs, including production and `contractViolation: "ignore"`.
Duplicate registrations or requirements are errors. Using a capability effect
not listed on the machine fails through the runtime queue.

Payload schemas use the existing [contract policies](./machine-contracts.md):
`"error"` prevents invocation, `"warn"` reports and continues, and `"ignore"`
skips validation. The default is warn outside production and ignore in production.
Standard Schema validators must be synchronous; JSON Schema requires the
runtime's `contractSchemaValidator`. Schema transformations do not replace the
payload. The machine declaration, not the host registration, owns the schema.

```text
handler -> capability effect -> payload validation -> host implementation
                                                        |
                                     returned effects <-+
                                            |
                                     existing dispatcher
```

`defineCapability<Payload>(name, schema?)` returns a declaration with
`.effect(payload)` and `.implement(implementation)`. An implementation returns
`void`, an `Effect`, a readonly array of effects, or a promise/thenable of those
values. Returned effects run in the same causal branch through existing
drivers, scheduling, and resource lifecycle handling. Synchronous implementations
complete synchronously; promise implementations suspend the queue, like awaited
state handlers. `run()` awaits them and rejects on synchronous throws or promise
rejections. `dispatch()` reports pending for asynchronous implementations;
`runtime-error` and `queue-failure` monitors expose failures. No output subscriber
is involved, so subscriber error isolation cannot swallow implementation errors.

For background jobs with cancellation and result actions, return `startAsync(...)`
instead of awaiting the job in the capability. For state-owned teardown, return
the existing resource helpers. Arbitrary host promises do not acquire an automatic
cancellation or disposal lifecycle.

## Browser registration

The core exports host-neutral standard declarations with built-in payload schemas:

| Declaration      | Name              | Payload                                       |
| ---------------- | ----------------- | --------------------------------------------- |
| `focusRequest`   | `focus.request`   | `{ target: string, preventScroll?: boolean }` |
| `pointerCapture` | `pointer.capture` | `{ target: string, pointerId: number }`       |
| `pointerRelease` | `pointer.release` | `{ target: string, pointerId: number }`       |
| `timerStart`     | `timer.start`     | `{ timeoutId: string, delay: number }`        |
| `timerCancel`    | `timer.cancel`    | `{ timeoutId: string }`                       |

Use them in handlers and list only those needed in the machine's `capabilities`.
The browser host can register all five in one call:

```typescript
import {
  createBrowserCapabilities,
  createBrowserDriver,
} from "@tdreyno/fizz/browser"

const browserRuntime = createRuntime(machine, Ready(), {
  capabilities: createBrowserCapabilities(),
  browserDriver: createBrowserDriver(),
})
```

Browser targets are element IDs resolved by the existing `dom.getElementById`
helper, honoring `defaultDomQueryScope` / driver scope. Focus and pointer work
delegate to `callMethod`; timers delegate to `startTimer` / `cancelTimer`, retaining
timer lifecycle actions, replacement, cancellation, and disconnect cleanup.
Missing elements and unsupported methods retain the existing DOM helper behavior.
Pointer capture is not automatically released on state exit; request
`pointerRelease` when needed, just as with a direct method call.

Other browser helpers remain available unchanged. Wrap any of them in a custom
capability implementation by returning their effects. Existing users need no
registration or migration: direct helpers and all default drivers still work.

## Related docs

- [Custom effects](./custom-effects.md)
- [Browser & DOM effects](./browser-dom.md)
- [State resources](./resources.md)
