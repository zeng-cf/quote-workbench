import { fieldLabels, type Decision, type EvidenceField, type ExtractedItem } from "./contracts";

export function direct(origin: Decision["origin"]): Decision {
  return { origin, needsConfirmation: false, missingFields: [], confirmationQuestion: null };
}

export function decide(spec: ExtractedItem, response?: Pick<Decision, "needsConfirmation" | "missingFields" | "confirmationQuestion">): Decision {
  const required = (["category", "voltage", "current"] as const).filter((field) => spec[field] === null);
  const reported = response?.needsConfirmation ? response.missingFields : [];
  const missingFields: EvidenceField[] = [...new Set([...required, ...spec.needsConfirmation ?? [], ...reported])];
  const question = response?.confirmationQuestion;
  const valid = response?.needsConfirmation && reported.length && question && /^[^。！？?!\n]*[\u4e00-\u9fff][^。！？?!\n]*[？?]$/u.test(question)
    && !/DEMO-|https?:|[<>]/iu.test(question) && missingFields.every((field) => reported.includes(field));
  if (valid) return { origin: "model", needsConfirmation: true, missingFields, confirmationQuestion: question };
  if (!missingFields.length && !response?.needsConfirmation) return direct(response ? "model" : "fallback");
  const labels = missingFields.map((field) => fieldLabels[field]).join("、") || "所需的具体规格";
  return { origin: response ? "guard" : "fallback", needsConfirmation: true, missingFields, confirmationQuestion: "请确认这项产品的" + labels + "是什么？" };
}
