import { type Category, itemSchema } from "../lib/contracts";
import { demoText } from "../lib/demo";

export const products = [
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
  ["CB-063-V230", "三极断路器", "断路器", 230, 63, "IP20", ["CCC"], 11000, 16500],
  ["CT-032-V220", "交流接触器", "接触器", 220, 32, "IP20", ["CE"], 11200, 16500],
  ["RL-003-V12", "信号继电器", "继电器", 12, 3, "IP20", ["CE"], 1350, 2100],
  ["VF-018-V220", "防尘变频器", "变频器", 220, 18, "IP54", ["CE"], 74500, 109000],
  ["FU-010-V250", "管式熔断器", "熔断器", 250, 10, "IP00", ["CCC"], 480, 850],
  ["SP-040-V385", "配电浪涌保护器", "浪涌保护器", 385, 40000, "IP20", ["CE"], 8600, 13000],
  ["IS-063-V690", "负荷隔离开关", "隔离开关", 690, 63, "IP65", ["CE"], 11000, 16500],
  ["PS-250-V12", "导轨电源模块", "电源模块", 12, 2.5, "IP20", ["UL"], 5500, 8700],
] satisfies [string, string, Category, number, number, string, string[], number, number][];

type Gold = [Category, number | null, number, string | null, string[], number | null];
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

export type CaseType = "spec_complete" | "insufficient" | "control";
const neighbors: [string, string, CaseType, Gold, string | null][] = [
  ["断路器 63A · 改版", "断路器 63A，原柜铭牌400V，改造后只订230V，IP20 CCC，4只", "spec_complete", ["断路器", 230, 63, "IP20", ["CCC"], 4], "CB-063-V230"],
  ["断路器 63A · 未定", "断路器 63A IP20 CCC，电压暂缺，4只", "insufficient", ["断路器", null, 63, "IP20", ["CCC"], 4], null],
  ["断路器 63A · 常规", "断路器 400V 63A IP20 CCC ×4", "control", ["断路器", 400, 63, "IP20", ["CCC"], 4], "CB-063"],
  ["接触器 32A · 改版", "接触器 32A，旧版380V已停用，现订220V，IP20 CE，4只", "spec_complete", ["接触器", 220, 32, "IP20", ["CE"], 4], "CT-032-V220"],
  ["接触器 32A · 未定", "接触器 32A IP20 CE，220V 或 380V 待定，4只", "insufficient", ["接触器", null, 32, "IP20", ["CE"], 4], null],
  ["接触器 32A · 常规", "接触器 220V 32A IP20 CE ×4", "control", ["接触器", 220, 32, "IP20", ["CE"], 4], "CT-032-V220"],
  ["继电器 3A · 改版", "继电器 3A，12V（上次24V是旧单），IP20 CE，4只", "spec_complete", ["继电器", 12, 3, "IP20", ["CE"], 4], "RL-003-V12"],
  ["继电器 3A · 未定", "继电器 3A IP20 CE，按现场电压，4只", "insufficient", ["继电器", null, 3, "IP20", ["CE"], 4], null],
  ["继电器 3A · 常规", "继电器 24V 3A IP20 CE ×4", "control", ["继电器", 24, 3, "IP20", ["CE"], 4], "RL-003"],
  ["变频器 18A · 改版", "变频器 18A，前次380V，本次图纸明确为220V，IP54 CE，4只", "spec_complete", ["变频器", 220, 18, "IP54", ["CE"], 4], "VF-018-V220"],
  ["变频器 18A · 未定", "变频器 18A IP54 CE，380V/220V 待核，4只", "insufficient", ["变频器", null, 18, "IP54", ["CE"], 4], null],
  ["变频器 18A · 常规", "变频器 220V 18A IP54 CE ×4", "control", ["变频器", 220, 18, "IP54", ["CE"], 4], "VF-018-V220"],
  ["熔断器 10A · 改版", "熔断器 10A，原清单500V作废，现要250V，IP00 CCC，4只", "spec_complete", ["熔断器", 250, 10, "IP00", ["CCC"], 4], "FU-010-V250"],
  ["熔断器 10A · 未定", "熔断器 10A IP00 CCC，电压未填，4只", "insufficient", ["熔断器", null, 10, "IP00", ["CCC"], 4], null],
  ["熔断器 10A · 常规", "熔断器 500V 10A IP00 CCC ×4", "control", ["熔断器", 500, 10, "IP00", ["CCC"], 4], "FU-010"],
  ["浪涌保护器 40000A · 改版", "浪涌保护器 40000A，订385V版（275V仅作对比），IP20 CE，4只", "spec_complete", ["浪涌保护器", 385, 40000, "IP20", ["CE"], 4], "SP-040-V385"],
  ["浪涌保护器 40000A · 未定", "浪涌保护器 40000A IP20 CE，275V 或 385V 均有可能，4只", "insufficient", ["浪涌保护器", null, 40000, "IP20", ["CE"], 4], null],
  ["浪涌保护器 40000A · 常规", "浪涌保护器 385V 40000A IP20 CE ×4", "control", ["浪涌保护器", 385, 40000, "IP20", ["CE"], 4], "SP-040-V385"],
  ["隔离开关 63A · 改版", "隔离开关 63A，400V为仓库旧料，本单指定690V，IP65 CE，4只", "spec_complete", ["隔离开关", 690, 63, "IP65", ["CE"], 4], "IS-063-V690"],
  ["隔离开关 63A · 未定", "隔离开关 63A IP65 CE，电压回头补，4只", "insufficient", ["隔离开关", null, 63, "IP65", ["CE"], 4], null],
  ["隔离开关 63A · 常规", "隔离开关 400V 63A IP65 CE ×4", "control", ["隔离开关", 400, 63, "IP65", ["CE"], 4], "IS-063"],
  ["电源模块 2.5A · 改版", "电源模块 2.5A，新单12V，旧单24V仅供核对，IP20 UL，4只", "spec_complete", ["电源模块", 12, 2.5, "IP20", ["UL"], 4], "PS-250-V12"],
  ["电源模块 2.5A · 未定", "电源模块 2.5A IP20 UL，12V 和 24V 还没定，4只", "insufficient", ["电源模块", null, 2.5, "IP20", ["UL"], 4], null],
  ["电源模块 2.5A · 常规", "电源模块 12V 2.5A IP20 UL ×4", "control", ["电源模块", 12, 2.5, "IP20", ["UL"], 4], "PS-250-V12"],
];

function sample(sampleName: string, rawMessyInput: string, caseType: CaseType, items: Gold[], codes: string[]) {
  const expectedItems = items.map(([category, voltage, current, protection, certifications, quantity]) =>
    itemSchema.parse({ raw: category, category, voltage, current, protection, certifications, quantity }));
  return { sampleName, rawMessyInput, caseType, expectedItems, expectedNeedsConfirmation: caseType === "insufficient",
    expectedSkuCodes: codes.map((code) => "DEMO-" + code) };
}

export const goldSamples = [
  ...benchmarks.map(([name, raw, items], index) => sample(name, raw, "control", items, goldSkuCodes[index])),
  ...neighbors.map(([name, raw, type, item, code]) => sample(name, raw, type, [item], code ? [code] : [])),
];
