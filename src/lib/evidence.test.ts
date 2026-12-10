import assert from "node:assert/strict";
import { test } from "node:test";
import { extractSpecs, extractStreaming } from "./ai";
import type { ExtractedItem, ParseProgress } from "./contracts";

test("本地、非流式和 SSE 都回查完整来源行：同一组否定、区间和并列规格均不得自动采纳", async (context) => {
  const previous = process.env;
  process.env = { ...previous, AI_PROVIDER: "openai", OPENAI_API_KEY: "test-fixture", OPENAI_BASE_URL: "https://example.test/v1", OPENAI_MODEL: "test-model" };
  context.after(() => { process.env = previous; });
  const cases = [
    { text: "断路器 400V 32A，不要求：CE、未通过 UL，非 IP65，2台", snippet: "IP65", voltage: 400, current: 32, protection: "IP65", certifications: ["CE", "UL"], blocked: ["protection", "certifications"] },
    { text: "断路器 230V 或 400V 32A IP54/IP65，WITHOUT CE，2台", snippet: "400V 32A", voltage: 400, current: 32, protection: "IP54", certifications: ["CE"], blocked: ["voltage", "protection", "certifications"] },
    { text: "断路器 230V-400V，16~32A，CE OR UL，2台", snippet: "400V", voltage: 400, current: 32, protection: null, certifications: ["CE"], blocked: ["voltage", "current", "certifications"] },
    { text: "断路器 400V 32A，无需认证，不要求防护等级，2台", snippet: "400V 32A", voltage: 400, current: 32, protection: "IP65", certifications: ["CE"], blocked: ["protection", "certifications"] },
  ] as const;
  let item: Omit<ExtractedItem, "needsConfirmation">;
  context.mock.method(globalThis, "fetch", async (_url: string, init?: RequestInit) => {
    const content = JSON.stringify({ items: [item] });
    const base = { id: "fixture", model: "test-model", created: 1 };
    if (JSON.parse(String(init?.body)).stream) {
      const chunk = { ...base, choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
    }
    return Response.json({ ...base, choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }] });
  });
  for (const scenario of cases) {
    item = { raw: scenario.snippet, category: "断路器", voltage: scenario.voltage, current: scenario.current,
      protection: scenario.protection, certifications: [...scenario.certifications], quantity: 2 };
    const events: ParseProgress[] = [];
    const local = await extractSpecs(scenario.text);
    const model = await extractSpecs(scenario.text, true);
    const stream = await extractStreaming(scenario.text, true, (event) => events.push(event));
    assert.deepEqual(model, local);
    assert.deepEqual(stream, local);
    assert.deepEqual(events.map(({ status }) => status), ["streaming", "verified"]);
    assert.deepEqual(new Set(local[0].needsConfirmation), new Set(scenario.blocked));
    assert.equal(local[0].raw, scenario.text);
    for (const field of scenario.blocked) assert.equal(local[0][field], null);
  }
});
