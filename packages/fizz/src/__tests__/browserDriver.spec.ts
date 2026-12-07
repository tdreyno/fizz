/** @jest-environment jsdom */
import { describe, expect, test } from "@jest/globals"

import type { Enter } from "../action.js"
import { enter } from "../action.js"
import { createBrowserDriver, dom } from "../browser/index.js"
import { createMachine } from "../createMachine.js"
import { createRuntime } from "../runtime.js"
import { state } from "../state.js"
import { getStateResources } from "../stateResources.js"

describe("browser query scopes", () => {
  test("uses native shadow ID lookup and falls back to scoped name queries", () => {
    const host = document.createElement("section")
    const shadow = host.attachShadow({ mode: "open" })
    const input = document.createElement("input")
    input.id = "contact:email"
    input.name = "contact"
    shadow.append(input)
    const driver = createBrowserDriver({ defaultQueryScope: shadow })

    expect(driver.getElementById?.("contact:email")).toBe(input)
    expect(driver.getElementsByName?.("contact")).toEqual([input])
  })

  test("keeps document and element name queries within their scopes", () => {
    const scopedDocument = document.implementation.createHTMLDocument()
    const section = scopedDocument.createElement("section")
    const inside = scopedDocument.createElement("input")
    const outside = scopedDocument.createElement("input")
    inside.id = "contact:email"
    inside.name = outside.name = "contact"
    section.append(inside)
    scopedDocument.body.append(section, outside)
    const driver = createBrowserDriver({ defaultQueryScope: scopedDocument })

    expect(driver.getElementById?.("contact:email")).toBe(inside)
    expect(driver.getElementsByName?.("contact")).toEqual([inside, outside])
    expect(driver.getElementsByName?.("contact", section)).toEqual([inside])
  })

  test.each(["document", "shadow"] as const)(
    "creates the runtime's default driver for a %s scope",
    async scope => {
      const host = document.createElement("section")
      const shadow = host.attachShadow({ mode: "open" })
      const documentInput = document.createElement("input")
      const shadowInput = document.createElement("input")
      documentInput.id = shadowInput.id = "target"
      document.body.append(host, documentInput)
      shadow.append(shadowInput)
      const Ready = state<Enter>(
        { Enter: () => dom.getElementById("target", "selected") },
        { name: "Ready" },
      )
      const runtime = createRuntime(
        createMachine({ states: { Ready } }),
        Ready(),
        scope === "shadow" ? { defaultDomQueryScope: shadow } : {},
      )
      try {
        await runtime.run(enter())
        expect(getStateResources(runtime.currentState())["selected"]).toBe(
          scope === "shadow" ? shadowInput : documentInput,
        )
      } finally {
        runtime.disconnect()
        host.remove()
        documentInput.remove()
      }
    },
  )
})
