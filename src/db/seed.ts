import { loadEnvConfig } from "@next/env";
import { and, eq, isNull } from "drizzle-orm";
import { type Category, type ExtractedItem, itemSchema } from "../lib/contracts";
import { audit, marginBps } from "../lib/rules";
import { demoText } from "../lib/demo";
import { connectDatabase } from "./index";
import { evalBenchmarks, productCatalog, quoteItems, quoteRequests } from "./schema";

const products = [
  ["CB-016", "微型断路器", "断路器", 230, 16, "IP20", ["CCC", "CE"], 2050, 3400],
  ["CB-032", "三极断路器", "断路器", 400, 32, "IP20", ["CCC"], 6900, 9900],
  ["CB-063", "三极断路器", "断路器", 400, 63, "IP20", ["CCC"], 10400, 15900],
  ["CB-100", "塑壳断路器", "断路器", 400, 100, "IP30", ["CCC", "CE"], 25500, 36900],
  ["CT-009", "交流接触器", "接触器", 380, 9, "IP20", ["CCC"], 4200, 6900],
  ["CT-025", "交流接触器", "接触器", 380, 25, "IP20", ["CCC", "CE"], 8200, 12900],
  ["CT-032", "交流接触器", "接触器", 380, 32, "IP20", ["CCC", "CE", "UL"], 10600, 15800],
  ["RL-003", "信号继电器", "继电器", 24, 3, "IP20", ["CE"], 1200, 1900],
  ["RL-005", "中间继电器", "继电器", 24, 5, "IP20", ["CCC", "CE"], 1700, 2800],
  ["RL-010", "通用继电器", "继电器", 24, 10, "IP40", ["CCC", "UL"], 2800, 4300],
  ["VF-006", "通用变频器", "变频器", 380, 6, "IP20", ["CE"], 38500, 56000],
  ["VF-010", "通用变频器", "变频器", 380, 10, "IP20", ["CE"], 54000, 79000],
  ["VF-018", "防尘变频器", "变频器", 380, 18, "IP54", ["CE"], 73000, 106000],
  ["FU-010", "管式熔断器", "熔断器", 500, 10, "IP00", ["CCC"], 510, 900],
  ["FU-032", "管式熔断器", "熔断器", 500, 32, "IP00", ["CCC", "CE"], 720, 1250],
  ["SP-020", "配电浪涌保护器", "浪涌保护器", 275, 20000, "IP20", ["CCC"], 5800, 8900],
  ["SP-040", "配电浪涌保护器", "浪涌保护器", 275, 40000, "IP20", ["CCC", "CE"], 7900, 11900],
  ["IS-040", "负荷隔离开关", "隔离开关", 400, 40, "IP20", ["CCC", "CE"], 6250, 9400],
  ["IS-063", "负荷隔离开关", "隔离开关", 400, 63, "IP65", ["CCC", "CE"], 9800, 14900],
  ["PS-250", "导轨电源模块", "电源模块", 24, 2.5, "IP20", ["CE", "UL"], 5400, 8200],
] satisfies [string, string, Category, number, number, string, string[], number, number][];

type Gold = [Category, number, number, string | null, string[], number | null];
const benchmarks: [string, string, Gold[]][] = [
  ["综合微信／表格混排", demoText, [["断路器",400,32,"IP20",["CE"],12],["接触器",380,25,"IP20",["CCC"],8],["变频器",380,10,"IP55",["CE"],3],["继电器",24,5,"IP20",["CCC"],20]]],
  ["全角符号与小数", "电源模块 ２４Ｖ／２．５Ａ　ＩＰ２０　ＵＬ × ５台", [["电源模块",24,2.5,"IP20",["UL"],5]]],
  ["无认证要求", "隔离开关 400V / 40 A，6台", [["隔离开关",400,40,null,[],6]]],
  ["分号分隔同类产品", "熔断器 500V 10A ×2；熔断器 500V 32A CE ×4", [["熔断器",500,10,null,[],2],["熔断器",500,32,null,["CE"],4]]],
  ["多认证要求", "继电器 24 V 10 A IP40，认证 CCC / UL，数量=8", [["继电器",24,10,"IP40",["CCC","UL"],8]]],
  ["数量未明确", "接触器 380V 9A CCC，数量后补。", [["接触器",380,9,null,["CCC"],null]]],
  ["防护占位符", "变频器 380V 6A IPX4 CE 2台", [["变频器",380,6,"IPX4",["CE"],2]]],
  ["Excel 制表符行", "断路器\t230V\t16A\tCCC\t120只", [["断路器",230,16,null,["CCC"],120]]],
  ["较大额定电流", "浪涌保护器 275V 20000A，CCC，数量：2", [["浪涌保护器",275,20000,null,["CCC"],2]]],
  ["表头与下方明细", "规格还需要确认，先统计如下\n隔离开关 400 V / 63 A IP65 CE x3", [["隔离开关",400,63,"IP65",["CE"],3]]],
];

const goldSkuCodes = [
  ["CB-032", "CT-025", "VF-010", "RL-005"], ["PS-250"], ["IS-040"], ["FU-010", "FU-032"],
  ["RL-010"], ["CT-009"], ["VF-006"], ["CB-016"], ["SP-020"], ["IS-063"],
];

const histories = [
  { id: "00000000-0000-4000-8000-000000000001", title: "小型配电柜辅料包", date: "2025-11-18", details: [["CB-032", 10, 10200], ["CT-025", 6, 13200], ["RL-005", 16, 2900]] },
  { id: "00000000-0000-4000-8000-000000000002", title: "输送线驱动控制备件", date: "2025-12-03", details: [["VF-010", 4, 81000], ["CT-025", 8, 13000], ["RL-005", 10, 2800]] },
  { id: "00000000-0000-4000-8000-000000000003", title: "户外检修箱标准组合", date: "2025-12-12", details: [["IS-063", 4, 15200], ["FU-032", 12, 1250], ["SP-040", 3, 11900]] },
] satisfies { id: string; title: string; date: string; details: [string, number, number][] }[];

/** 幂等写入 20 个 SKU、3 份历史单、10 条人工指定金标；不重置现场评测或询价。 */
async function seed() {
  loadEnvConfig(process.cwd(), true);
  const { db, client } = connectDatabase();
  try {
    await db.transaction(async (tx) => {
      await tx.insert(productCatalog).values(products.map(([code, name, category, voltage, current, ip, certs, cost, price]) => ({
        skuCode: `DEMO-${code}`, name, category, ratedVoltage: voltage, ratedCurrent: current, protectionLevel: ip, certifications: certs, baseCost: cost, standardPrice: price,
      }))).onConflictDoNothing();
      const byCode = new Map((await tx.select().from(productCatalog)).map((product) => [product.skuCode, product]));
      for (const history of histories) {
        await tx.insert(quoteRequests).values({ id: history.id, title: history.title, createdAt: new Date(history.date), rawInputText: "合成历史参考，非真实报价", status: "exported", isHistorical: true }).onConflictDoNothing();
        await tx.insert(quoteItems).values(history.details.map(([code, quantity, unitPrice], position) => {
          const product = byCode.get(`DEMO-${code}`);
          if (!product) throw new Error(`缺少历史 SKU：${code}`);
          const spec = { raw: product.name, category: product.category, voltage: product.ratedVoltage, current: product.ratedCurrent, protection: product.protectionLevel, certifications: product.certifications, quantity } satisfies ExtractedItem;
          return { requestId: history.id, position, rawSpecText: spec.raw, parsedCategory: spec.category, parsedVoltage: spec.voltage, parsedCurrent: spec.current, protectionLevel: spec.protection, certifications: spec.certifications, quantity, matchedSkuId: product.id, unitPrice, marginRate: marginBps(unitPrice, product.baseCost), riskFlags: audit({ id: "", spec, skuId: product.id, quantity, unitPrice }, product) };
        })).onConflictDoNothing();
      }
      for (const [position, [sampleName, rawMessyInput, gold]] of benchmarks.entries()) {
        const expectedItems = gold.map(([category, voltage, current, protection, certifications, quantity]) => itemSchema.parse({ raw: category, category, voltage, current, protection, certifications, quantity }));
        const expectedSkuCodes = goldSkuCodes[position].map((code) => `DEMO-${code}`);
        const inserted = await tx.insert(evalBenchmarks).values({ sampleName, rawMessyInput, expectedItems, expectedSkuCodes }).onConflictDoNothing().returning();
        if (!inserted.length) {
          await tx.update(evalBenchmarks).set({ rawMessyInput, expectedItems }).where(and(eq(evalBenchmarks.sampleName, sampleName), isNull(evalBenchmarks.lastRunAt), isNull(evalBenchmarks.baselineResult)));
          await tx.update(evalBenchmarks).set({ expectedSkuCodes }).where(and(eq(evalBenchmarks.sampleName, sampleName), isNull(evalBenchmarks.expectedSkuCodes),
            eq(evalBenchmarks.rawMessyInput, rawMessyInput)));
        }
      }
    });
    console.log("演示数据已就绪：20 个 SKU / 3 份历史报价 / 10 条金标。");
  } finally {
    await client.end();
  }
}

seed().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
