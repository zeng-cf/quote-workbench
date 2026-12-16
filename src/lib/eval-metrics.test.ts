import { test } from "node:test";
import assert from "node:assert/strict";
import { goldSamples, products } from "../db/demo-data";
import { direct } from "./confirmation";
import type { Benchmark, EvalLine } from "./contracts";
import { armSummary, attribution, judge, skuAccuracy, verdict } from "./eval-metrics";

function pair(expected: string | null, rule: string | null, model: string | null): Benchmark {
  const sample = goldSamples[1];
  const measurement = (origin: EvalLine["origin"], skuCode: string | null) => ({
    batchId: "one", completedAt: "", mode: origin === "model" ? "AI · external" : "local", latencyMs: 1, failed: false,
    fieldAccuracy: 10000, skuAccuracy: skuAccuracy(expected ? [expected] : [], [skuCode]),
    lines: [{ ...direct(origin), skuCode, spec: sample.expectedItems[0], needsConfirmation: skuCode === null }],
  });
  return { ...sample, id: "sample", expectedCount: 1, expectedNeedsConfirmation: expected === null, expectedSkuCodes: expected ? [expected] : [],
    baseline: measurement("baseline", rule), hybrid: measurement("model", model) };
}

test("八组近邻均覆盖三类；金标引用有效目录，原样本保留多行", () => {
  const groups = new Map<string, Set<string>>();
  for (const [,, category,, current] of products) {
    const key = category + current;
    if (products.filter((product) => product[2] === category && product[4] === current).length > 1) groups.set(key, new Set());
  }
  assert.equal(groups.size, 8);
  assert.equal(new Set(goldSamples.map((sample) => sample.sampleName)).size, 34);
  assert.equal(goldSamples[0].expectedItems.length, 4);
  for (const sample of goldSamples.slice(10)) {
    const spec = sample.expectedItems[0];
    groups.get(String(spec.category) + spec.current)?.add(sample.caseType);
    assert.equal(sample.expectedSkuCodes.length, sample.expectedNeedsConfirmation ? 0 : 1);
    for (const code of sample.expectedSkuCodes) assert.ok(products.some((product) => "DEMO-" + product[0] === code && product[3] === spec.voltage));
  }
  for (const types of groups.values()) assert.deepEqual(types, new Set(["control", "spec_complete", "insufficient"]));
});

test("错选按选出的 SKU；主动确认按信息不足样本；误确认按有目标样本", () => {
  const samples = [pair("A", "B", "A"), pair(null, "A", null), pair("B", "B", null), pair(null, "A", "B"), pair("C", "C", "B")];
  const result = armSummary(samples, "hybrid")!;
  assert.deepEqual([result.wrongRate, result.confirmationRate, result.falseConfirmationRate, result.skuHitRate], [6667, 5000, 3333, 3333]);
  assert.equal(armSummary([samples[1]], "hybrid")?.wrongRate, null);
  assert.equal(armSummary([], "hybrid"), null);
  samples[1].hybrid!.lines![0].origin = "guard";
  assert.equal(armSummary(samples, "hybrid")?.confirmationRate, 0);
  assert.equal(judge(samples[1]), null);
});

test("五类判定；保留真实错选，排除执行失败、跨批次及模拟", () => {
  const samples = [pair("A", "B", "A"), pair("A", "A", "B"), pair("A", "A", "A"), pair("A", "B", "B"), pair(null, null, null)];
  assert.deepEqual(samples.map(judge), ["模型胜", "规则胜", "平", "都错", "都应确认"]);
  assert.equal(verdict(false, false, true), "都错");
  assert.deepEqual(attribution(samples).counts, { modelWins: 1, ruleWins: 1, bothRight: 2, bothWrong: 1, excluded: 0 });
  samples[2].hybrid!.failed = true;
  assert.equal(judge(samples[2]), null);
  assert.deepEqual(attribution(samples).counts, { modelWins: 1, ruleWins: 1, bothRight: 1, bothWrong: 1, excluded: 1 });
  samples[2].hybrid!.failed = false;
  samples[0].hybrid!.batchId = "other";
  samples[1].hybrid!.mode = "AI · mock";
  assert.equal(attribution(samples).counts.excluded, 2);
  samples[2].hybrid!.mode = "AI · test-model";
  assert.equal(judge(samples[2]), null);
  assert.equal(armSummary(samples, "hybrid"), null);
});

test("超时及格式失败不进入模型对错、四项比率或独立贡献，仍保留对应规则观测", () => {
  const valid = pair("A", "A", "A");
  const timeout = pair("B", "B", "C");
  const malformed = pair(null, "A", "B");
  for (const sample of [timeout, malformed]) {
    Object.assign(sample.hybrid!, { failed: true, lines: [], skuAccuracy: 0 });
  }
  const samples = [valid, timeout, malformed];
  assert.deepEqual(armSummary(samples, "hybrid"), armSummary([valid], "hybrid"));
  assert.equal(armSummary([timeout, malformed], "hybrid"), null);
  assert.equal(armSummary(samples, "baseline")?.count, 3);
  assert.deepEqual(attribution(samples).counts, { modelWins: 0, ruleWins: 0, bothWrong: 0, bothRight: 1, excluded: 2 });
  valid.baseline!.failed = true;
  assert.equal(judge(valid), null);
});
