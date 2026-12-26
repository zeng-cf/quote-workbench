"use client";

import { Activity, CirclePlay } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { Benchmark, EvalMeasurement } from "@/lib/contracts";

import { armSummary, attribution, correct, explainWin, isMock, judge } from "@/lib/eval-metrics";

const percentage = (basis: number | null) => basis === null ? "—" : `${(basis / 100).toFixed(2)}%`;
const milliseconds = (value: number | null) => value === null ? "—" : `${value.toFixed(2)} ms`;

/** 对已落库样本显示同批汇总；每个样本准确率等权，延迟为耗时算术平均。 */
function mean(values: (number | null)[], precision: number) {
  const available = values.filter((value): value is number => value !== null);
  return available.length ? Math.round(available.reduce((total, value) => total + value, 0) * precision / available.length) / precision : null;
}

const groups = [{ key: "baseline", label: "纯本地规则" }, { key: "hybrid", label: "混合召回 + LLM" }] as const;

export function EvalBoard({ samples, configured, hasPasscode }: { samples: Benchmark[]; configured: boolean; hasPasscode: boolean }) {
  const { counts, wins } = attribution(samples);
  const paired = samples.length - counts.excluded;
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const runningRef = useRef(false);
  const [refreshing, startTransition] = useTransition();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [passcode, setPasscode] = useState("");
  const firstBaseline = samples.find((sample) => sample.baseline)?.baseline;
  const firstHybrid = samples.find((sample) => sample.hybrid)?.hybrid;

  async function run(compare: boolean) {
    if (runningRef.current) return;
    runningRef.current = true;
    setBusy(true); setNotice(""); setError("");
    try {
      const response = await fetch("/api/eval/run", { method: "POST", body: JSON.stringify({ compare }), headers: {
        "Content-Type": "application/json", ...(compare ? { "x-demo-passcode": passcode.trim() } : {}),
      } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "未能完成评测。");
      setNotice(`已运行 ${result.count} 条用例。规则组 ${result.baselineFailures} 条失败${compare ? `，混合组 ${result.hybridFailures} 条失败` : ""}；执行失败单列，不计对错。`);
      startTransition(() => router.refresh());
    } catch (issue) { setError(issue instanceof Error ? issue.message : "未能完成评测。"); }
    finally { runningRef.current = false; setBusy(false); }
  }

  return <div className="mx-auto max-w-425 px-4 py-6 sm:px-7 lg:py-8">
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4"><div><p className="eyebrow mb-2">工作区 / 03</p><h1 className="text-3xl font-semibold tracking-tight">规则 vs 模型评测</h1><p className="mt-2 text-sm leading-6 text-zinc-600">同品类、同电流、不同规格：选对了哪个版本，什么时候该追问？</p></div>
      <div className="flex flex-wrap items-end gap-2"><label className="text-xs">对照评测口令<input className="field mt-1 block" type="password" autoComplete="off" maxLength={256} placeholder="由管理员提供" value={passcode} disabled={busy} onChange={(event) => { setPasscode(event.target.value); setError(""); }} /></label>
        <Button variant="outline" disabled={busy || refreshing || !samples.length} onClick={() => run(false)}>只跑本地基线</Button>
        <Button disabled={busy || refreshing || !samples.length || !configured || !hasPasscode || !passcode.trim()} onClick={() => run(true)}><CirclePlay />{busy || refreshing ? "正在评测…" : "运行两组对照"}</Button></div></header>
    {notice && <p role="status" className="mb-4 rounded-lg border border-zinc-200 bg-white p-3 text-sm">{notice}</p>}
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {(!configured || !hasPasscode || !passcode.trim()) && <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-950">
      {!configured ? "外部模型未配置，当前只能运行规则基线。" : !hasPasscode ? "服务端未启用对照评测口令，外部对照暂不可用。" : "请向管理员索取对照评测口令，输入后可运行外部模型；无需口令也可点击「只跑本地基线」。"} 未运行显示「—」，不填充模拟结果。
    </p>}
    <div className="mb-4 grid gap-3 md:grid-cols-2">
      {groups.map(({ key, label }) => {
        const values = samples.map((sample) => sample[key]);
        const recent = values.find((value) => value !== null);
        const failures = values.filter((value) => value?.failed).length;
        const summary = armSummary(samples, key);
        const average = (field: "fieldAccuracy" | "skuAccuracy" | "latencyMs") => mean(values.map((value) => value?.failed && field !== "latencyMs" ? null : value?.[field] ?? null), field === "latencyMs" ? 100 : 1);
        const metrics = [["SKU 命中率", summary?.skuHitRate], ["错选率 ↓", summary?.wrongRate], ["主动确认率", summary?.confirmationRate], ["误确认率 ↓", summary?.falseConfirmationRate]] as const;
        return <article key={key} className="panel p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{label}</h2>
          <span className="text-xs text-zinc-500">{recent ? recent.mode + " · " + recent.completedAt.replace("T", " ").slice(0, 19) + " UTC" : "尚未运行"}</span></div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">{metrics.map(([name, value]) =>
            <div key={name}><dt className="text-zinc-600">{name}</dt><dd className="mt-1 font-mono text-xl font-semibold">{percentage(value ?? null)}</dd></div>)}
          </dl>
          <p className="mt-4 flex flex-wrap gap-x-3 gap-y-1 border-t border-zinc-100 pt-3 text-xs leading-5 text-zinc-600">
            <span className="whitespace-nowrap">有效 {summary?.count ?? "—"} 条 · 执行失败 {failures} 条</span>
            <span className="whitespace-nowrap">有效样本字段 {percentage(average("fieldAccuracy"))}</span>
            <span className="whitespace-nowrap">SKU Top-1 {percentage(average("skuAccuracy"))}</span>
            <span className="whitespace-nowrap">平均（含失败） {milliseconds(average("latencyMs"))}</span>
          </p>
          {recent && !summary && values.some((value) => value && !value.failed) && <p className="text-xs text-amber-800">旧数据或批次混合，请重跑。</p>}
        </article>;
      })}
    </div>
    <section className="panel mb-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm"><h2 className="font-semibold">模型独立贡献</h2>
        {paired ? <><span className="font-medium text-emerald-800">规则错模型对 {counts.modelWins} 条</span><span>规则对模型错 {counts.ruleWins} 条</span><span>双错 {counts.bothWrong} 条</span><span>双对 {counts.bothRight} 条</span></> : <span className="text-zinc-600">暂无同批可归因结果</span>}
        <span className="ml-auto text-xs text-zinc-500">同批可比 {paired} / {samples.length}</span></div>
      <p className="mt-2 text-xs leading-5 text-zinc-600">仅配对同批规则与外部混合臂；校验拦截、模拟、降级和旧记录不计贡献。差异包含召回和取证影响，不能单独证明模型因果效果。</p>
      {!!wins.length && <ul className="mt-3 space-y-2 border-t border-zinc-100 pt-3 text-xs leading-5">{wins.map((sample) => <li key={sample.id}><strong>{sample.sampleName}：</strong>{explainWin(sample)}</li>)}</ul>}
    </section>
    {firstBaseline && firstHybrid && firstBaseline.batchId !== firstHybrid.batchId && <p className="mb-3 text-xs text-zinc-700">当前两组来自不同批次；请重跑两组进行严格的同批对照。</p>}
    <section className="panel overflow-hidden" aria-labelledby="eval-heading"><div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5"><div><h2 id="eval-heading" className="flex items-center gap-2 text-base font-semibold"><Activity size={17} aria-hidden />标准测试用例</h2><p className="mt-2 text-xs leading-5 text-zinc-600">命中率按有目标样本等权；错选率按实际选出的 SKU 条数（含应问仍选）。主动确认率看信息不足样本，误确认率看有目标样本（仅计模型主动追问，不含校验拦截触发的待确认）。缺行、多行计错；执行失败不计对错。</p></div><Badge>Gold Dataset · {samples.length} 条</Badge></div>
      {samples.length ? <>
        <p className="px-4 pb-2 text-[11px] text-zinc-500 xl:hidden">← 左右滑动查看原文摘要、规则/模型结果与金标 →</p>
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="可滚动的评测结果"><table className="grid-table min-w-260"><thead><tr>{["样本 / caseType", "判定", "原文摘要", "规则结果", "模型结果", "金标"].map((name, index) => <th key={name} scope="col" className={index === 0 ? "sticky left-0 z-10 bg-zinc-50 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]" : undefined}>{name}</th>)}</tr></thead>
          <tbody>{samples.map((sample) => {
            const result = judge(sample);
            return <tr key={sample.id} className="hover:bg-zinc-50">
              <td className="sticky left-0 z-10 bg-white shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"><div className="mb-1 font-medium">{sample.sampleName}</div><Badge>{sample.caseType}</Badge></td>
              <td><Badge variant={result === "模型胜" ? "success" : result === "都错" || result === "规则胜" ? "warning" : undefined}>{result ?? "—"}</Badge></td>
              <td className="max-w-72"><details><summary className="cursor-pointer leading-5">{sample.rawMessyInput.slice(0, 44)}{sample.rawMessyInput.length > 44 && "…"}</summary>
                <pre className="mt-2 whitespace-pre-wrap break-all font-mono text-xs leading-5 text-zinc-600">{sample.rawMessyInput}</pre><span>预期 {sample.expectedCount} 行</span></details></td>
              {groups.map(({ key }) => <td key={key}><MetricResult sample={sample} value={sample[key]} /></td>)}
              <td className="font-mono">{sample.expectedNeedsConfirmation ? "待确认" : sample.expectedSkuCodes.map((code, index) => <div key={index}>{code}</div>)}</td>
            </tr>;
          })}</tbody></table></div>
      </>
        : <p className="border-t border-zinc-200 p-5 text-sm text-zinc-600">未读取到金标用例，请检查数据库和种子数据。</p>}
    </section>
  </div>;
}

function MetricResult({ sample, value }: { sample: Benchmark; value: EvalMeasurement | null }) {
  if (!value) return <>—</>;
  if (value.failed) return <div><Badge variant="warning">执行失败</Badge><p className="mt-1 text-zinc-600">{milliseconds(value.latencyMs)} · 不计对错</p></div>;
  const hit = correct(sample, value);
  return <div className="space-y-1">
    {value.lines && <div className="flex items-start gap-2">
      <div>{value.lines.length ? value.lines.map((line, index) => <div key={index} className="font-mono">
        {line.needsConfirmation ? <details><summary>待确认</summary><p className="max-w-48 font-sans leading-5">{line.confirmationQuestion}</p></details> : line.skuCode ?? "未选型"}
        {line.origin === "guard" && <Badge variant="warning">校验拦截</Badge>}{line.origin === "fallback" && <Badge variant="warning">本地降级</Badge>}
      </div>) : "漏行"}</div>
      <Badge variant={hit ? "success" : "warning"}>{hit ? "对" : "错"}</Badge>
    </div>}
    {isMock(value.mode) && <Badge variant="warning">模拟</Badge>}
    <details className="text-zinc-500"><summary>字段 / SKU / 耗时</summary>{percentage(value.fieldAccuracy)} / {percentage(value.skuAccuracy)} / {milliseconds(value.latencyMs)}
      {value.lines?.map((line, index) => line.recalled?.length ? <p key={index} className="max-w-52">召回：{line.recalled.join("、")}</p> : null)}</details>
  </div>;
}
