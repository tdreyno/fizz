import { describe, expect, test } from "@jest/globals"

import { effect, goBack } from "../effect.js"
import type {
  AsyncRuntimeEffectHandlerRegistry,
  RuntimeEffectHandler,
} from "../runtime/effectDispatcher.js"
import {
  createEffectHandlerRegistry,
  dispatchEffect,
  registerEffectHandlers,
} from "../runtime/effectDispatcher.js"

describe("effect handler return types", () => {
  test("keeps built-in effect handlers synchronous", () => {
    const handler: RuntimeEffectHandler<string> = () => ["back"]
    const registry = createEffectHandlerRegistry<string, never>({
      handleGoBack: () => handler(goBack()),
    })
    const commands: string[] | undefined = registry.get("goBack")?.(goBack())

    expect(commands).toEqual(["back"])
  })

  test("combines synchronous built-ins with asynchronous capability handlers", async () => {
    const registry: AsyncRuntimeEffectHandlerRegistry<string> =
      createEffectHandlerRegistry<string, never>({
        handleGoBack: () => ["back"],
      })
    registerEffectHandlers(
      registry,
      new Map([["hostCapability", async () => ["host-result"]]]),
    )
    const options = {
      registry,
      runEffect: () => {
        throw new Error("Registered effects must not use the fallback")
      },
    }

    expect(dispatchEffect(goBack(), options)).toEqual(["back"])
    await expect(
      dispatchEffect(effect("hostCapability"), options),
    ).resolves.toEqual(["host-result"])
  })
})
