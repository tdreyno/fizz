---
"@tdreyno/fizz": major
---

Add composable interaction lifecycle APIs, input-change dispatch, snapshot inputs and timers, per-child composition concurrency, and declarative lifecycle transitions.

Migration: machines that already declare an action named `InputChanged` must rename it; `InputChanged` is now reserved by the runtime.
