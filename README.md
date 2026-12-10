# QuoteWorkbench · 非标询价清洗与智能报价审校

面向电气制造的本地人机协同 Demo。自动系统提出规格、SKU 和参考价，人员核对原文、处理预警并确认报价。所有 SKU、资质、成本、报价及金标均为虚构示例，不构成真实商业报价或认证证明。

## 界面预览

<table>
  <tr>
    <td width="50%"><img src="docs/images/01-workbench.png" alt="工作台分屏审校"><br><sub>工作台：左原文对照 / 右可编辑 BOM / 历史参考价召回，首轮解析出 2 条防呆预警</sub></td>
    <td width="50%"><img src="docs/images/02-warnings.png" alt="防呆预警与行内改价"><br><sub>接触器行内改价 85.00 → 毛利 3.53%，第 3 条预警亮起，合计同步重算</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/03-catalog.png" alt="标准产品库"><br><sub>标准产品库：20 个脱敏 SKU、额定参数与资质标签，可按品类和认证筛选</sub></td>
    <td><img src="docs/images/04-eval.png" alt="解析评测看板"><br><sub>解析评测：10 条金标跑批，字段准确率与前后批次耗时对比</sub></td>
  </tr>
</table>

## 目录结构

```text
.
├── .env.example
├── .gitignore
├── README.md
├── components.json
├── docker-compose.yml
├── docs/
│   └── images/
├── drizzle.config.ts
├── drizzle/
│   └── schema.ts
├── next.config.ts
├── package.json
├── pnpm-lock.yaml
├── pnpm-workspace.yaml
├── postcss.config.mjs
├── tsconfig.json
└── src/
    ├── app/
    │   ├── api/
    │   │   ├── eval/run/route.ts
    │   │   └── quote/
    │   │       ├── parse/route.ts
    │   │       └── review/route.ts
    │   ├── catalog/page.tsx
    │   ├── eval/page.tsx
    │   ├── workbench/page.tsx
    │   ├── globals.css
    │   ├── layout.tsx
    │   └── page.tsx
    ├── components/
    │   ├── catalog.tsx
    │   ├── eval-board.tsx
    │   ├── navigation.tsx
    │   ├── workbench.tsx
    │   └── ui/
    │       ├── badge.tsx
    │       └── button.tsx
    ├── db/
    │   ├── config.ts
    │   ├── index.ts
    │   ├── schema.ts
    │   └── seed.ts
    └── lib/
        ├── ai.ts
        ├── contracts.ts
        ├── demo.ts
        ├── http.ts
        ├── quote-service.ts
        ├── rules.test.ts
        ├── rules.ts
        └── ui.ts
```

## 本地启动（PowerShell）

需要 Node.js 22+、pnpm 11+ 和 Docker Compose v2。默认 PostgreSQL 使用 `127.0.0.1:55432`，Web 使用 `127.0.0.1:3000`。若已有 PostgreSQL 17，可创建空数据库并设置 `DATABASE_URL`，无需运行 Compose。**不要把 `db:push` 指向生产库。**

```powershell
Set-Location -LiteralPath 'F:\报价询价'
docker compose up -d --wait
pnpm install && pnpm db:push && pnpm db:seed && pnpm dev
```

没有 `.env.local` 也能使用 Compose 默认连接和本地规则演示。若需自定义数据库或连接模型，先执行 `Copy-Item .env.example .env.local`，再编辑该文件。`pnpm db:seed` 可重复执行，不覆盖已有询价或评测结果。PowerShell 5.1 不支持 `&&`，请分行执行并检查退出状态。

打开 [http://127.0.0.1:3000/workbench](http://127.0.0.1:3000/workbench)。

1. 点 **填充典型样本 → AI 解析与防呆核验**：应出现 4 条明细、2 份历史参考，断路器缺 CE、变频器防护不足。
2. 双击单价可修改；例如把接触器改为 `85.00`，可看到毛利预警。SKU 切换会把单价重置为新 SKU 的标准价。
3. 逐行确认后可保存审校。若保留红色例外，还需勾选知悉预警；无有效匹配 SKU 或缺数量／单价时不能导出。Excel 只含客户版报价字段，不含成本、毛利、原文或审校记录。
4. 在 **标准产品库** 搜索 20 个 SKU，或在 **解析评测** 对 10 条金标跑批；再运行一次可比较前次耗时。

## 数据、规则和评测

- 4 张 PostgreSQL 业务表，由 `src/db/schema.ts` 定义、`drizzle/schema.ts` 统一转出。单价和成本用整数分；毛利和准确率用基点。金额只在 Excel 单元格和显示层作分到元转换。
- 电压、电流沿用严格额定值；IP 保守比较，浸水/高压喷水认证不推定覆盖普通喷水；认证必须覆盖明确要求。毛利低于 15% 预警，不自动更改人工定价。各项预警都是模拟规则，不替代真实电气选型和合规流程。
- `POST /api/quote/parse` 保存一份新草稿，返回候选结果和按品类/额定规格重叠召回的历史 Top 2。`POST /api/quote/review` 在事务内复核 SKU、数量、单价及人工确认；`exported` 表示已生成可下载快照，不代表浏览器确认保存成功。此版不含历史草稿浏览、用户账号或多租户。
- `POST /api/eval/run` 对 10 条人工金标比较 6 个字段，行按原文顺序匹配，认证比集合；缺行和多行都计错，抽取失败计零。总览准确率是各样本字段准确率等权平均；单次平均延迟是样本抽取耗时均值。前后批次模式同时展示，规则模式结果不是 AI 模型评测。

## 模型接入与安全边界

- 在服务器的 `.env.local` 或部署平台环境变量中设置 `DEMO_PASSCODE` 和 `OPENAI_API_KEY`。只有向 `POST /api/quote/parse` 或 `POST /api/eval/run` 发请求时，携带与服务器口令一致的 `x-demo-passcode` 请求头，才会调用外部模型。普通页面操作、口令缺失或错误、任一配置留空时均使用本地规则演示。
- 设置 `OPENAI_BASE_URL` 和 `OPENAI_MODEL` 后，通过 Vercel AI SDK `generateObject` 使用兼容 Chat Completions 的 JSON 模式。供应商及模型必须支持 `response_format: json_object`。可用的服务地址见 `.env.example`。
- 模型仅抽取规格。Zod 校验后，代码核对原文片段、顺序及明确单位的参数证据；仍不能保证识别省略值、范围、否定或漏项。若数据格式不受支持，应补充清晰原文或由人工复核，不应把绿色标签视为完整合规证明。
- 模型模式会将询价原文发送至配置的服务。对外演示请使用 HTTPS、独立的演示数据库和高强度随机口令。口令只保护模型调用额度，访客仍可写入演示询价和共享评测结果，公网限流由部署层提供。

## 验证与依赖来源

```powershell
pnpm test
pnpm typecheck
pnpm build
pnpm audit --prod
```

使用 [Next.js 15](https://nextjs.org/docs/15/app)、[Vercel AI SDK](https://ai-sdk.dev/)、[Drizzle](https://orm.drizzle.team/docs/get-started/postgresql-new)、[shadcn/ui](https://ui.shadcn.com/docs/components/button)、[TanStack Table](https://tanstack.com/table/v8/docs/framework/react/examples/editable-data) 与 [SheetJS CE](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)。`xlsx` 使用 SheetJS 官方 CDN 的锁定版本；界面字体 Inter、Noto Sans SC、JetBrains Mono 由应用自托管。
