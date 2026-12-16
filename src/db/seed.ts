import { loadEnvConfig } from "@next/env";
import { and, eq, isNull } from "drizzle-orm";
import type { ExtractedItem } from "../lib/contracts";
import { audit, marginBps } from "../lib/rules";
import { goldSamples, products } from "./demo-data";
import { connectDatabase } from "./index";
import { evalBenchmarks, productCatalog, quoteItems, quoteRequests } from "./schema";

const histories = [
  { id: "00000000-0000-4000-8000-000000000001", title: "小型配电柜辅料包", date: "2025-11-18", details: [["CB-032", 10, 10200], ["CT-025", 6, 13200], ["RL-005", 16, 2900]] },
  { id: "00000000-0000-4000-8000-000000000002", title: "输送线驱动控制备件", date: "2025-12-03", details: [["VF-010", 4, 81000], ["CT-025", 8, 13000], ["RL-005", 10, 2800]] },
  { id: "00000000-0000-4000-8000-000000000003", title: "户外检修箱标准组合", date: "2025-12-12", details: [["IS-063", 4, 15200], ["FU-032", 12, 1250], ["SP-040", 3, 11900]] },
] satisfies { id: string; title: string; date: string; details: [string, number, number][] }[];

/** 幂等写入 目录、历史单、人工指定金标；不重置现场评测或询价。 */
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
      for (const sample of goldSamples) {
        const { sampleName, rawMessyInput, expectedItems, expectedSkuCodes } = sample;
        const inserted = await tx.insert(evalBenchmarks).values(sample).onConflictDoNothing().returning();
        if (!inserted.length) {
          await tx.update(evalBenchmarks).set({ rawMessyInput, expectedItems }).where(and(eq(evalBenchmarks.sampleName, sampleName), isNull(evalBenchmarks.lastRunAt), isNull(evalBenchmarks.baselineResult)));
          await tx.update(evalBenchmarks).set({ expectedSkuCodes }).where(and(eq(evalBenchmarks.sampleName, sampleName), isNull(evalBenchmarks.expectedSkuCodes),
            eq(evalBenchmarks.rawMessyInput, rawMessyInput)));
        }
      }
    });
    console.log(`演示数据已就绪：${products.length} 个 SKU / 3 份历史报价 / ${goldSamples.length} 条金标。`);
  } finally {
    await client.end();
  }
}

seed().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
