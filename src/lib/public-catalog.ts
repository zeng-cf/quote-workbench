import type { PublicProduct } from "./contracts";

export function publicProduct(product: PublicProduct): PublicProduct {
  const { id, skuCode, name, category, ratedVoltage, ratedCurrent, protectionLevel, certifications, standardPrice } = product;
  return { id, skuCode, name, category, ratedVoltage, ratedCurrent, protectionLevel, certifications, standardPrice };
}
