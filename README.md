# QuoteWorkbench · 非标询价清洗与智能报价审校

面向电气制造的本地人机协同 Demo。自动系统提出规格、SKU 和参考价，人员核对原文、处理预警并确认报价。所有 SKU、资质、成本、报价及金标均为虚构示例，不构成真实商业报价或认证证明。

## 界面预览

<table>
  <tr>
    <td width="50%"><img src="docs/images/01-workbench.png" alt="工作台分屏审校"><br><sub>工作台：左原文对照 / 右可编辑 BOM / 历史参考价召回，首轮解析出 2 条防呆预警</sub></td>
    <td width="50%"><img src="docs/images/02-warnings.png" alt="防呆预警与行内改价"><br><sub>接触器行内改价 85.00 → 毛利 3.53%，第 3 条预警亮起，合计同步重算</sub></td>
  </tr>
  <tr>
    <td><img src="docs/images/03-catalog.png" alt="标准产品库"><br><sub>标准产品库：原版截图，展示 20 个虚构 SKU、额定参数与资质标签，可按品类和认证筛选</sub></td>
    <td><img src="docs/images/04-eval.png" alt="解析评测看板"><br><sub>规则 vs 模型评测：34 条金标，逐样本核对错选与追问</sub></td>
  </tr>
</table>

## 规则 vs 模型评测

先看 [一页报告](docs/eval-report.md) 和 [63 A 断路器改版错选复盘](docs/case-study.md)。原 20 个 SKU 没有同品类同电流近邻；新增 8 个虚构异电压版本后，每组有改版、规格未定、清晰对照各一条。原 10 条期望值未变。34 条金标中，8 条应追问，26 条有目标 SKU。

1. 在隔离评测库运行 `npm run db:migrate`、`npm run db:seed`，打开 `/eval`。只跑基线无需外部配置。对照需配置服务端模型和演示口令，两个组均不使用现场别名。跑新批次前先保存旧批结果，当前表仅保存各臂最近一次测量。
2. 展开每行核对输入、选型、金标与召回。外部臂在电压、电流、品类缺失或关键规格歧义时应给出中文问题，留空 SKU 与价格；工作台可回查原文、手选型号或标记已确认。标记不会自动补价格，导出前仍需人工补齐。
3. 新命中率仅在有目标 SKU 的样本上按样本等权；错选率按选出的 SKU 逐行计，含应问仍选。主动确认率分母为应问样本，误确认率分母为有目标样本。原有字段、SKU Top-1 和延迟保留，旧 SKU 口径对无目标样本不计命中。无分母或无数据时显示「—」。
4. 同批逐样本归因：只有一方对即该方胜，双对记平（两边都正确追问时标为「都应确认」），双错保留。规则固定不主动追问。模型独立贡献按「规则错、混合臂对」计数，排除跨批、模拟、校验拦截和降级；包含检索差异，不能单独归因于语言模型。

本地实跑规则命中 18/26，错选 16/38，主动确认 0/8，误确认 0/26。外部模型尚未实跑，不能据此断言模型减少了错选。第 4 张图是用本地实跑数据和构建样式渲染的看板，非生产截图。

## 目录结构

```text
.
├── .env.example
├── .gitignore
├── README.md
├── Dockerfile / .dockerignore
├── .github/workflows/ci.yml
├── components.json
├── docker-compose.yml
├── docs/
│   └── images/
├── drizzle.config.ts
├── drizzle/
│   └── schema.ts
├── next.config.ts
├── package.json / package-lock.json
├── eslint.config.mjs
├── sql/002_sku_aliases.sql / 003_hybrid_retrieval.sql / 004_confirmation_gold.sql
├── postcss.config.mjs
├── tsconfig.json
└── src/
    ├── app/
    │   ├── api/
    │   │   ├── eval/run/route.ts
    │   │   └── quote/
    │   │       ├── parse/route.ts
    │   │       ├── review/route.ts
    │   │       └── upload/route.ts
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
    │   ├── index.ts / migrate.ts
    │   ├── schema.ts
    │   └── seed.ts
    └── lib/
        ├── aliases.test.ts
        ├── aliases.ts
        ├── ai.ts
        ├── closed-rows.ts / closed-rows.test.ts
        ├── contracts.ts
        ├── demo.ts
        ├── eval-metrics.ts / hybrid-retrieval.ts
        ├── http.ts
        ├── parse-limits.ts / parse-limits.test.ts
        ├── quote-service.ts
        ├── retrieval-ranking.ts / retrieval.test.ts
        ├── rules.test.ts
        ├── rules.ts
        ├── source-spans.ts
        ├── upload-excel.ts
        ├── upload-pdf.ts
        ├── upload-vision.ts
        ├── uploads.test.ts
        └── ui.ts
```

## 容器交付（PowerShell）

> **本机验证状态（2026-12-16）**：Windows 本地通过类型检查、lint、28 项测试和 Next.js 构建；没有可用的 PostgreSQL / Docker，2 项数据库测试跳过，迁移、seed 和容器验证以对应提交的 GitHub Actions 为准。

需要可运行 Linux 容器的 Docker Engine 和 Compose v2+。新 Compose 使用 PostgreSQL 14 + pgvector，使用独立数据卷，不会把旧 PostgreSQL 17 数据卷直接挂载到 14。若需要旧数据，应先确认跨版本逻辑导出及恢复兼容性，不要直接复用数据目录。

PostgreSQL 14 按项目兼容要求保留；其[官方支持已于 2026-11-12 结束](https://www.postgresql.org/support/versioning/)。公网或长期生产部署应选择仍有安全维护的 PostgreSQL 主版本，并用同一套迁移和测试验证。

```powershell
Set-Location -LiteralPath 'F:\报价询价'
Copy-Item .env.example .env.local # 仅首次生成，切勿覆盖已有配置
# 编辑 .env.local：设置 POSTGRES_PASSWORD，并替换两个数据库 URL 的密码占位符。
docker compose --env-file .env.local up -d --build
docker compose --env-file .env.local logs init
```

打开 [容器工作台](http://127.0.0.1:3001/workbench)。`init` 仅用于演示库，等待数据库就绪后创建表、执行幂等 SQL 和脱敏种子；成功后启动非 root 的 Next.js standalone App。数据库默认端口 `55433`；Web 和 PG 端口仅绑定宿主机回环。小型服务器建议在 CI/构建机生成镜像，只在 2 核 2G 目标机运行服务。

## 源码开发与数据库升级

- Node.js 22.13+，首选 `npm ci`，CI 和 Docker 都使用 `package-lock.json`。只起 PG 时运行 `docker compose --env-file .env.local up -d --wait postgres`；也可使用已安装扩展的独立 PostgreSQL 14。宿主机连接使用 `.env.local` 中的 `DATABASE_URL`。
- **新建演示库**：按顺序执行 `npm run db:push`、`npm run db:migrate`、`npm run db:seed`、`npm run dev`。开发工作台为 [127.0.0.1:3000](http://127.0.0.1:3000/workbench)。只在演示/开发环境使用 `db:push`；若之后再次运行 `db:push`，请随即重跑 SQL 迁移以恢复 Drizzle 不管理的搜索索引。
- **升级已有演示库**：确认数据库目标和备份，执行 `npm run db:migrate`、`npm run db:seed`，不需要 `db:push`。迁移身份需要创建扩展与索引权限；没有权限时由 DBA 执行 `sql/002_sku_aliases.sql`、`sql/003_hybrid_retrieval.sql` 和 `sql/004_confirmation_gold.sql`。应用账号无需创建扩展权限。混合函数缺失会明确报错；可主动选择纯本地规则。应用不提供数据库密码或连接串回退，生产启动需要显式设置含账号、密码和库名的 `DATABASE_URL`。

1. 点 **填充典型样本 → AI 解析与防呆核验**：应出现 4 条明细、2 份历史参考，断路器缺 CE、变频器防护不足。
2. 双击单价可修改；例如把接触器改为 `85.00`，可看到毛利预警。SKU 切换会把单价重置为新 SKU 的标准价。
3. 逐行确认后可审校。有效口令和当前报价的审校令牌同时存在才会保存结果；访客可在当前会话试审或下载，不能将审校和别名写入全局记录。若保留预警，还需明确确认；毛利只在服务端核验。Excel 只含客户版报价字段，不含成本、毛利、原文或审校记录。
4. 在 **标准产品库** 搜索 28 个 SKU，或在 **解析评测** 对 34 条金标跑规则基线；模型配置齐全时可输入口令运行两组对比。

## 数据、规则和评测

- 5 张 PostgreSQL 业务表，由 `src/db/schema.ts` 定义、`drizzle/schema.ts` 统一转出。单价和成本用整数分；毛利和准确率用基点。金额只在 Excel 单元格和显示层作分到元转换。
- 电压、电流沿用严格额定值；IP 保守比较，浸水/高压喷水认证不推定覆盖普通喷水；认证必须覆盖明确要求。毛利低于 15% 预警，不自动更改人工定价。各项预警都是模拟规则，不替代真实电气选型和合规流程。
- `POST /api/quote/parse` 保存一份新草稿，返回候选结果和按品类/额定规格重叠召回的历史 Top 2。`POST /api/quote/review` 在事务内复核 SKU、数量、单价及人工确认；`exported` 表示已生成可下载快照，不代表浏览器确认保存成功。此版不含历史草稿浏览、用户账号或多租户。
- 混合模式先查可信来源行的归一化别名。仅未命中的同品类行进入 `pg_trgm` / `tsvector('simple')` 词法检索与 `pgvector` 余弦检索。RRF（K=60）合并两路前 20，每行最多五个候选，随未命中原文进入同一次结构化模型请求，不做第二次精排。候选不是规格证据；服务端仅接纳候选集内、与规则首选同风险层的建议。目录使用 128 维字符 n-gram 哈希向量，无外部嵌入调用。

### 规则 vs 模型评测

`POST /api/eval/run` 使用 34 条虚构金标及人工指定的标准 SKU 或待确认期望。`{"compare":false}` 无口令只跑本地 baseline；`{"compare":true}` 需有效口令、模型及迁移，运行同批两组。字段与 SKU Top-1 按原文行序评分，缺行、多行计错，认证比集合；失败样本明确单列并从命中率、错选率和胜负归因中排除。两组不使用现场别名。总览对样本等权，耗时包括抽取及各组实际检索/匹配，不含批次排队和目录预载。模型未运行时显示空值，不用模拟结果填充。

2026-12-16 生产环境 DeepSeek `deepseek-flash` 实际批跑：34 条中规则臂成功 34 条，模型混合臂成功 32 条、失败 2 条。规则目标 SKU 命中 18/26（69.23%），错选率 16/38（42.11%）；模型在有效目标样本上命中 19/25（76.00%），错选率 0/23（0.00%）。同批 25 条成功配对目标样本，命中率由 68.00% 提升到 76.00%。8 条有效信息不足样本中，模型主动确认 7/7；另 1 条调用失败并排除。模型主动误确认 0/25。严格同批归因：规则错模型对 10 条、规则对模型错 0 条、双错 0 条、双对 16 条；6 条服务端校验拦截另列，不冒充模型贡献。数据均为虚构 DEMO，且混合臂结果包含检索与校验贡献。

详见[评测报告](docs/eval-report.md)与[断路器失败复盘](docs/case-study.md)，当前线上看板截图见下图。

![规则 vs 模型：DeepSeek 实际批跑看板](docs/images/04-eval.png)

## 文件上传、纠错和升级

1. 工作台选择文件 → **转换为询价原文** → 核对文字 → **AI 解析与防呆核验**。Excel `.xlsx/.xls` 在服务端读取，识别常见表头与合并描述；合并数量不会复制到下行。PDF 只读文本层，不支持扫描型 PDF 或保证多栏阅读顺序。每个文件上限 3 MiB，PDF 最多 25 页，转换文本最多 16,000 字、250 个来源块。
2. Excel 来源为工作表、行号；PDF 为页码和文本行序；截图区域为视觉模型估算。文本与来源分离，报价行内可展开查看位置；编辑原文会清除定位。原始二进制不会持久化，截图转录不保证无误，须对照原图核对。
3. 有效审校口令及归属令牌核验通过后，手动切换 SKU 并确认保存（或确认导出）才学习；含否定或歧义的规格不学习，重试同一次审校或只改价不累加。相同归一化描述在混合模式下优先采用别名并跳过该行模型调用。别名保留数量和标点；同批同键 SKU 冲突不学习。

## 模型接入与安全边界

- 默认只允许持有效 `DEMO_PASSCODE` 的请求使用外部模型。工作台可填口令，API 客户端使用 `x-demo-passcode`。未配置模型或权限不足时使用本地规则。OpenAI 兼容服务用 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL`；DeepSeek 用 `AI_PROVIDER=deepseek`、`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL`（默认 `deepseek-flash`，显式关闭思考模式以减少抽取等待和开销）。供应商与部署的模型须支持 Chat Completions 的 `response_format: json_object` 和流式回复。参考 [DeepSeek JSON Output](https://api-docs.deepseek.com/guides/json_mode/)。
- `POST /api/quote/parse` 接受 `Accept: application/x-ndjson`，工作台使用 SDK `streamObject`：`streaming` 仅展示骨架，实际闭合且通过 Zod 和原文取证的行以 `verified` 展示。整次流成功才匹配别名/SKU、计算风险、召回历史并持久化；流中断或失败丢弃预览。客户端应等待 `done`；流建立后的错误为 `error` 事件。非流式 JSON 客户端和评测仍使用 `generateObject`。
- 报价解析每个受信 IP 滑窗限频（60 秒 8 次），超限返回 HTTP `429`、`Retry-After` 和 `retryAfterSeconds`。例如 Nginx 用 `proxy_set_header X-Real-IP $remote_addr;` 覆盖客户端同名头，并设置 `QUOTE_TRUSTED_IP_HEADER=X-Real-IP`。禁止公网直连 Next.js；若 Nginx 前还有 CDN，应先配置可信真实 IP 来源。未配置可信头时所有未知来源共用一个桶。反代须关闭响应缓冲（Nginx `proxy_buffering off;`）。
- 如需访客试用，明确开启 `DEEPSEEK_GUEST_ENABLED=true`。仅报价解析支持免口令，错误口令不走访客配额，评测和视觉识别仍须授权。每日访客次数及预留 Token 分别由 `DEEPSEEK_GUEST_DAILY_CALLS`、`DEEPSEEK_GUEST_DAILY_TOKENS` 控制；任一不足即改走本地规则，并显示额度提示。预算按 UTF-8 字节和最大输出估算，不是计费统计。IP 桶和额度均在单进程内存中，重启清空、UTC 零点重置访客额度，多实例部署须改用共享计数，另建议在模型平台设置消费上限。
- 截图转录另设 `VISION_API_KEY`、`VISION_BASE_URL`、`VISION_MODEL`，并使用相同演示口令。模型须支持图片输入和 JSON 对象输出；缺配置或口令时可改为粘贴文字。截图转录后点击报价解析时，文本按同样的口令和访客策略选择本地或外部模型。
- 校验会回查完整可信来源行，不能截取局部片段绕过否定、多值或区间判断；检测到的字段（包括认证）置为 `null` 并标记人工确认。检测不能替代人工复核。额度耗尽或主动选择纯本地规则时，跳过模型、别名和混合召回。
- 对外演示请使用 HTTPS、独立数据库和高强度随机口令。访客解析可生成演示草稿，不能持久化审校或污染全局别名。审校令牌只在当前页面持有；生产多实例若需跨实例或重启后继续审校，应配置相同的独立随机 `QUOTE_SESSION_SECRET`，不要复用演示口令。文件转换单进程一次一件；读入限 10 秒、3 MiB。PDF 至多 25 页，Excel 每张表至多 1,000 行和 100 列。反代仍应设置请求时限和速率上限。

## 验证与依赖来源

```powershell
npm ci
npm run typecheck
npm run lint
npm test
npm run build
docker compose --env-file .env.local config --quiet
docker compose --env-file .env.local build
```

本机无 Docker 时，请在 CI 的 PostgreSQL 14 + pgvector 环境验证数据库集成与容器构建。

CI 在 Push／PR 启动隔离的 PostgreSQL 14 + pgvector 服务，连续应用两次迁移并灌入种子，再执行测试、Next.js 构建和 Docker 镜像构建。本机若也要运行数据库集成测试，可将 `QUOTE_TEST_DATABASE_URL`、`QUOTE_HYBRID_TEST_DATABASE_URL` 指向已初始化的测试库（库名必须以 `_test` 结尾）。

使用 [Next.js 15](https://nextjs.org/docs/15/app)、[Vercel AI SDK](https://ai-sdk.dev/)、[Drizzle](https://orm.drizzle.team/docs/get-started/postgresql-new)、[shadcn/ui](https://ui.shadcn.com/docs/components/button)、[TanStack Table](https://tanstack.com/table/v8/docs/framework/react/examples/editable-data) 与 [SheetJS CE](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/)。`xlsx` 使用 SheetJS 官方 CDN 的锁定版本；界面字体 Inter、Noto Sans SC、JetBrains Mono 由应用自托管。
