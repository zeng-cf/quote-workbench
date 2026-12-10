"use client";

import { Activity, CirclePlay, Clock3, Database, Target } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Benchmark } from "@/lib/contracts";
import { postJson } from "@/lib/ui";

const percentage = (basis: number | null) => basis === null ? "—" : `${(basis / 100).toFixed(2)}%`;
const milliseconds = (value: number | null) => value === null ? "—" : `${value} ms`;

/** 对已落库样本显示同批汇总；每个样本准确率等权，延迟为耗时算术平均。 */
function mean(values: (number | null)[]) {
  const available = values.filter((value): value is number => value !== null);
  return available.length ? Math.round(available.reduce((total, value) => total + value, 0) / available.length) : null;
}

export function EvalBoard({ mode, samples }: { mode: string; samples: Benchmark[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const ran = samples.find((sample) => sample.lastRunAt);
  const accuracy = mean(samples.map((sample) => sample.lastRunAccuracy));
  const latency = mean(samples.map((sample) => sample.latencyMs));
  const previous = mean(samples.map((sample) => sample.previousLatencyMs));

  async function run() {
    setBusy(true); setNotice(""); setError("");
    try {
      const result = await postJson<{ count: number; failures: number; mode: string }>("/api/eval/run", {});
      setNotice(`已运行 ${result.count} 条用例（${result.mode}），${result.failures} 条抽取失败；失败计入准确率。`);
      startTransition(() => router.refresh());
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成评测。"); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:py-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow mb-2">工作区 / 03</p><h1 className="text-3xl font-semibold tracking-tight">解析准确率评测</h1><p className="mt-2 text-sm leading-6 text-zinc-600">用人工标注的合成用例检验规格抽取质量与耗时，不评判商业定价。</p></div>
      <Button disabled={busy || refreshing || !samples.length} onClick={run}><CirclePlay />{busy || refreshing ? "正在运行评测…" : "运行全部评测"}</Button></header>
    {notice && <p role="status" className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 text-sm">{notice}</p>}
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div className="mb-5 grid gap-3 md:grid-cols-3">
      {[{ icon: Database, label: "Gold Dataset", value: `${samples.length} 条`, note: "人工标注的合成询价" },
        { icon: Target, label: "字段级准确率", value: percentage(accuracy), note: ran ? `最近批次：${ran.lastRunMode}` : "尚未运行" },
        { icon: Clock3, label: "平均响应耗时", value: milliseconds(latency), note: `上次 ${milliseconds(previous)}${ran?.previousRunMode ? ` · ${ran.previousRunMode}` : ""}` }].map(({ icon: Icon, label, value, note }) => <article key={label} className="panel p-4 sm:p-5"><h2 className="flex items-center gap-2 text-sm text-zinc-600"><Icon size={16} aria-hidden />{label}</h2><p className="mt-2 font-mono text-2xl">{value}</p><p className="mt-2 text-xs text-zinc-500">{note}</p></article>)}
    </div>
    <section className="panel overflow-hidden" aria-labelledby="eval-heading"><div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5"><div><h2 id="eval-heading" className="flex items-center gap-2 text-base font-semibold"><Activity size={17} aria-hidden />标准测试用例</h2><p className="mt-2 text-xs leading-5 text-zinc-600">按原文行序比较品类、电压、电流、防护、认证、数量。缺行或多行按六项错误计入。</p></div><Badge>当前执行模式：{mode}</Badge></div>
      {samples.length ? <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的评测结果"><table className="grid-table min-w-160"><thead><tr>{["样本 / 原文", "预期行数", "字段级准确率", "本次耗时", "上次耗时", "结果"].map((name) => <th key={name} scope="col">{name}</th>)}</tr></thead>
        <tbody>{samples.map((sample) => <tr key={sample.id} className="hover:bg-zinc-50"><td><details><summary className="font-medium">{sample.sampleName}</summary><pre className="mt-2 max-w-80 whitespace-pre-wrap break-all font-mono text-xs leading-5 text-zinc-600">{sample.rawMessyInput}</pre></details></td><td>{sample.expectedCount}</td><td className="font-mono">{percentage(sample.lastRunAccuracy)}</td><td className="font-mono">{milliseconds(sample.latencyMs)}</td><td className="font-mono" title={sample.previousRunMode ?? undefined}>{milliseconds(sample.previousLatencyMs)}</td><td><Badge title={sample.lastRunError ?? undefined} variant={sample.lastRunError ? "warning" : sample.lastRunAccuracy === null ? "default" : "success"}>{sample.lastRunError ? "抽取失败" : sample.lastRunAccuracy === null ? "待运行" : "已完成"}</Badge></td></tr>)}</tbody></table></div>
        : <p className="border-t border-zinc-200 p-5 text-sm text-zinc-600">未读取到金标用例，请检查数据库和种子数据。</p>}
    </section>
  </div>;
}
