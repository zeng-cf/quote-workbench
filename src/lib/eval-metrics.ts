import type { Benchmark, EvalLine, EvalMeasurement } from "./contracts";

/** SKU Top-1 命中率按原文行序比较；缺行、多行、未匹配都是错误。 */
export function skuAccuracy(expected: readonly string[], actual: readonly (string | null)[]) {
  const total = Math.max(expected.length, actual.length);
  const hits = expected.filter((sku, index) => actual[index] === sku).length;
  return total ? Math.round(hits * 10_000 / total) : 0;
}

export type Verdict = "模型胜" | "规则胜" | "平" | "都错" | "都应确认";
export type Arm = "baseline" | "hybrid";

export function correct(sample: Benchmark, result: EvalMeasurement) {
  const lines = result.lines;
  if (result.failed || !lines || lines.length !== sample.expectedCount) return false;
  return lines.every((line, index) => sample.expectedNeedsConfirmation
    ? line.needsConfirmation && line.skuCode === null
    : !line.needsConfirmation && line.skuCode !== null && line.skuCode === sample.expectedSkuCodes[index]);
}

export function verdict(rule: boolean, model: boolean, expectConfirmation: boolean): Verdict {
  if (rule && model) return expectConfirmation ? "都应确认" : "平";
  return rule ? "规则胜" : model ? "模型胜" : "都错";
}

export function isMock(mode: string) {
  return /mock|fixture|test-model|模拟/i.test(mode);
}

export function comparable(sample: Benchmark) {
  const { baseline, hybrid } = sample;
  return !!(baseline?.lines && hybrid?.lines && !baseline.failed && !hybrid.failed && baseline.batchId === hybrid.batchId &&
    baseline.lines.every((line) => line.origin === "baseline") && hybrid.lines.every((line) => line.origin === "model") &&
    hybrid.mode.startsWith("AI · ") && !isMock(hybrid.mode) && !hybrid.mode.includes("降级"));
}

export function judge(sample: Benchmark) {
  if (!sample.baseline || !sample.hybrid || !comparable(sample)) return null;
  return verdict(correct(sample, sample.baseline), correct(sample, sample.hybrid), sample.expectedNeedsConfirmation);
}

const ratio = (count: number, total: number) => total ? Math.round(count * 10000 / total) : null;

export function armSummary(samples: Benchmark[], arm: Arm) {
  const results = samples.flatMap((sample) => {
    const result = sample[arm];
    return result?.lines && !result.failed ? [{ sample, result, lines: result.lines }] : [];
  });
  if (!results.length || new Set(results.map(({ result }) => result.batchId)).size !== 1) return null;
  const targets = results.filter(({ sample }) => !sample.expectedNeedsConfirmation);
  const insufficient = results.filter(({ sample }) => sample.expectedNeedsConfirmation);
  let selected = 0;
  let wrong = 0;
  for (const { sample, lines } of results) {
    lines.forEach(({ skuCode }, index) => {
      if (skuCode === null) return;
      selected++;
      if (sample.expectedNeedsConfirmation || sample.expectedSkuCodes[index] !== skuCode) wrong++;
    });
  }
  const active = (line: EvalLine) => line.needsConfirmation && (arm === "baseline" || line.origin === "model");
  const hits = insufficient.filter(({ sample, result, lines }) => correct(sample, result) && lines.every(active)).length;
  const falseAsks = targets.filter(({ lines }) => lines.some(active)).length;
  return { count: results.length, selected, wrong, hits, falseAsks, targets: targets.length, insufficient: insufficient.length,
    skuHitRate: ratio(targets.reduce((sum, { result }) => sum + result.skuAccuracy, 0), targets.length * 10000),
    wrongRate: ratio(wrong, selected), confirmationRate: ratio(hits, insufficient.length), falseConfirmationRate: ratio(falseAsks, targets.length) };
}

export function attribution(samples: Benchmark[]) {
  const counts = { modelWins: 0, ruleWins: 0, bothWrong: 0, bothRight: 0, excluded: 0 };
  const wins: Benchmark[] = [];
  for (const sample of samples) {
    switch (judge(sample)) {
      case "模型胜": counts.modelWins++; wins.push(sample); break;
      case "规则胜": counts.ruleWins++; break;
      case "都错": counts.bothWrong++; break;
      case "平": case "都应确认": counts.bothRight++; break;
      default: counts.excluded++;
    }
  }
  return { counts, wins };
}

export function explainWin(sample: Benchmark) {
  const index = sample.baseline?.lines?.findIndex((line, position) => line.skuCode !== sample.expectedSkuCodes[position]) ?? -1;
  const rule = sample.baseline?.lines?.[index];
  const model = sample.hybrid?.lines?.[Math.max(0, index)];
  if (!model) return "缺少行级记录";
  const { spec } = model;
  const why = sample.baseline?.failed ? "规则执行失败" : !rule?.skuCode ? "规则漏行或未匹配" :
    model.needsConfirmation ? "缺关键规格仍选了 " + rule.skuCode :
      rule.spec.category === spec.category && rule.spec.current === spec.current ? "同品类同电流，规则选了异规格 " + rule.skuCode : "规则选错版本 " + rule.skuCode;
  const evidence = [spec.category, spec.current !== null && spec.current + "A", spec.voltage !== null && spec.voltage + "V", spec.protection, ...spec.certifications ?? []].filter(Boolean).join("、");
  return why + "；" + (model.needsConfirmation ? "模型主动追问：" + model.confirmationQuestion :
    "混合臂依据「" + spec.raw + "」中的 " + evidence + " 匹配 " + model.skuCode + "。");
}
