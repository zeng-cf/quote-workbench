import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { verifyModelAccess } from "./ai";

const state = globalThis as typeof globalThis & { quoteSessionKey?: Buffer };
const sessionKey = process.env.QUOTE_SESSION_SECRET?.trim() || (state.quoteSessionKey ??= randomBytes(32));

export function issueReviewToken(requestId: string) {
  return createHmac("sha256", sessionKey).update(`quote-review:${requestId}`).digest("hex");
}

export function ownsQuote(requestId: string, token: string) {
  return /^[a-f0-9]{64}$/.test(token) && timingSafeEqual(Buffer.from(issueReviewToken(requestId), "hex"), Buffer.from(token, "hex"));
}

export function canPersistReview(request: Request) {
  return verifyModelAccess(request).allowExternalModel;
}
