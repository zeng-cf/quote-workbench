import { test } from "node:test";
import assert from "node:assert/strict";
import { extractSpecs } from "./ai";
import { decide, direct } from "./confirmation";
import { matchQuoteSpecs } from "./quote-matching";
import { goldSamples } from "../db/demo-data";

test("规则臂不追问；外部臂缺电压时区分模型、校验拦截和漏行降级", async () => {
  const sample = goldSamples.find((entry) => entry.expectedNeedsConfirmation)!;
  const { matches } = await matchQuoteSpecs(sample.rawMessyInput, [], { external: false });
  assert.deepEqual(matches[0].decision, direct("baseline"));
  const spec = matches[0].spec;
  assert.equal(decide(spec).origin, "fallback");
  const blocked = decide(spec, direct("model"));
  assert.equal(blocked.needsConfirmation, true);
  assert.equal(blocked.origin, "guard");
  assert.deepEqual(blocked.missingFields, ["voltage"]);
  assert.match(blocked.confirmationQuestion!, /电压.*？$/);
});

test("同型号改版必须有现订电压原文；歧义、伪造证据和追问均不能携带建议 SKU", async (context) => {
  const previous = process.env;
  process.env = { ...previous, AI_PROVIDER: "openai", OPENAI_API_KEY: "fixture", OPENAI_BASE_URL: "https://example.test/v1" };
  context.after(() => { process.env = previous; });
  const sample = goldSamples.find((entry) => entry.caseType === "spec_complete")!;
  const item = { ...sample.expectedItems[0], raw: sample.rawMessyInput, voltageEvidence: "改造后只订230V", skuCode: sample.expectedSkuCodes[0],
    needsConfirmation: false, missingFields: [] as string[], confirmationQuestion: null as string | null };
  context.mock.method(globalThis, "fetch", async () => Response.json({ id: "fixture", model: "test-model", created: 1,
    choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ items: [item] }) }, finish_reason: "stop" }] }));
  const extract = async () => (await extractSpecs(item.raw, true, undefined, [{ top5: [] }]))[0];
  assert.equal((await extract()).voltage, 230);
  item.voltageEvidence = "新单230V";
  assert.equal((await extract()).decision?.origin, "guard");
  item.raw = "断路器 63A，400V 或 230V，IP20 CCC，4只";
  item.needsConfirmation = true;
  item.missingFields = ["voltage"];
  item.confirmationQuestion = "请确认本次断路器的额定电压是多少？";
  const pending = await extract();
  assert.equal(pending.decision?.origin, "model");
  assert.equal(pending.decision?.needsConfirmation, true);
  assert.equal(pending.suggestedSkuCode, undefined);
  assert.equal(pending.voltage, null);
  assert.equal(pending.raw, item.raw);
});
