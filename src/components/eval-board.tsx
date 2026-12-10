"use client";

import { Activity, CirclePlay } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Benchmark, EvalMeasurement } from "@/lib/contracts";

const percentage = (basis: number | null) => basis === null ? "—" : `${(basis / 100).toFixed(2)}%`;
const milliseconds = (value: number | null) => value === null ? "—" : `${value.toFixed(2)} ms`;

/** 对已落库样本显示同批汇总；每个样本准确率等权，延迟为耗时算术平均。 */
function mean(values: (number | null)[], precision: number) {
  const available = values.filter((value): value is number => value !== null);
  return available.length ? Math.round(available.reduce((total, value) => total + value, 0) * precision / available.length) / precision : null;
}

const groups = [{ key: "baseline", label: "纯本地规则" }, { key: "hybrid", label: "混合召回 + LLM" }] as const;

export function EvalBoard({ samples }: { samples: Benchmark[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [passcode, setPasscode] = useState("");
  const firstBaseline = samples.find((sample) => sample.baseline)?.baseline;
  const firstHybrid = samples.find((sample) => sample.hybrid)?.hybrid;

  async function run(compare: boolean) {
    setBusy(true); setNotice(""); setError("");
    try {
      const response = await fetch("/api/eval/run", { method: "POST", body: JSON.stringify({ compare }), headers: {
        "Content-Type": "application/json", ...(compare ? { "x-demo-passcode": passcode.trim() } : {}),
      } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "未能完成评测。");
      setNotice(`已运行 ${result.count} 条用例。规则组 ${result.baselineFailures} 条失败${compare ? `，混合组 ${result.hybridFailures} 条失败` : ""}；失败计零。`);
      startTransition(() => router.refresh());
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成评测。"); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:py-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow mb-2">工作区 / 03</p><h1 className="text-3xl font-semibold tracking-tight">解析准确率评测</h1><p className="mt-2 text-sm leading-6 text-zinc-600">用人工标注的合成用例检验规格抽取质量与耗时，不评判商业定价。</p></div>
      <div className="flex flex-wrap items-end gap-2"><label className="text-xs">对照评测口令<input className="field mt-1 block" type="password" autoComplete="off" maxLength={256} value={passcode} disabled={busy} onChange={(event) => setPasscode(event.target.value)} /></label>
        <Button variant="outline" disabled={busy || refreshing || !samples.length} onClick={() => run(false)}>只跑本地基线</Button>
        <Button disabled={busy || refreshing || !samples.length || !passcode.trim()} onClick={() => run(true)}><CirclePlay />{busy || refreshing ? "正在评测…" : "运行两组对照"}</Button></div></header>
    {notice && <p role="status" className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 text-sm">{notice}</p>}
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="mb-5 grid gap-3 md:grid-cols-2">
      {groups.map(({ key, label }) => {
        const values = samples.map((sample) => sample[key]);
        const recent = values.find((value) => value !== null);
        const average = (field: "fieldAccuracy" | "skuAccuracy" | "latencyMs") => mean(values.map((value) => value?.[field] ?? null), field === "latencyMs" ? 100 : 1);
        return <article key={key} className="panel p-4 sm:p-5"><h2 className="font-semibold">{label}</h2>
          <p className="mt-2 text-xs text-zinc-600">{recent ? `${recent.mode} · ${recent.completedAt.replace("T", " ").slice(0, 19)} UTC` : "尚未运行"}</p>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
            {[ ["字段级准确率", percentage(average("fieldAccuracy"))], ["SKU Top-1 命中率", percentage(average("skuAccuracy"))], ["平均响应耗时", milliseconds(average("latencyMs"))] ].map(([name, value]) =>
              <div key={name}><dt className="text-zinc-600">{name}</dt><dd className="mt-1 font-mono text-lg">{value}</dd></div>)}
          </dl></article>;
      })}
    </div>
    {firstBaseline && firstHybrid && firstBaseline.batchId !== firstHybrid.batchId && <p className="mb-3 text-xs text-zinc-700">当前两组来自不同批次；请重跑两组进行严格的同批对照。</p>}
    <section className="panel overflow-hidden" aria-labelledby="eval-heading"><div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5"><div><h2 id="eval-heading" className="flex items-center gap-2 text-base font-semibold"><Activity size={17} aria-hidden />标准测试用例</h2><p className="mt-2 text-xs leading-5 text-zinc-600">按原文行序比较 6 个字段及首选 SKU；缺行、多行和失败计错。不使用人工积累的现场别名。</p></div><Badge>Gold Dataset · {samples.length} 条</Badge></div>
      {samples.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的评测结果"><table className="grid-table min-w-160"><thead><tr>{["样本 / 原文", "预期行数", "纯本地规则：字段 / SKU / 耗时", "混合召回 + LLM：字段 / SKU / 耗时"].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{samples.map((sample) => <tr key={sample.id} className="hover:bg-zinc-50"><td><details><summary className="font-medium">{sample.sampleName}</summary><pre className="mt-2 max-w-80 whitespace-pre-wrap break-all font-mono text-xs leading-5 text-zinc-600">{sample.rawMessyInput}</pre></details></td><td>{sample.expectedCount}</td>
          {groups.map(({ key }) => <td key={key} className="font-mono"><MetricResult value={sample[key]} /></td>)}</tr>)}</tbody></table></div>
        : <p className="border-t border-zinc-200 p-5 text-sm text-zinc-600">未读取到金标用例，请检查数据库和种子数据。</p>}
    </section>
  </div>;
}

function MetricResult({ value }: { value: EvalMeasurement | null }) {
  if (!value) return <>—</>;
  return <>{percentage(value.fieldAccuracy)} / {percentage(value.skuAccuracy)} / {milliseconds(value.latencyMs)} {value.failed && <Badge variant="warning">失败</Badge>}</>;
}
