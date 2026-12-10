import { isIP, SocketAddress } from "node:net";

export const guestQuotaNotice = "今日免费 AI 额度已达上限，已自动切换本地规则引擎。";

/** 对代理写入的单个地址限流；未知来源共用一个桶，避免伪造转发头绕过。 */
export function clientBucket(headers: Headers, trustedHeader?: string) {
  const address = trustedHeader && /^[\w-]+$/.test(trustedHeader) ? headers.get(trustedHeader)?.trim() : undefined;
  if (!address || address.includes("%")) return "unknown";
  if (isIP(address) === 4) return address;
  if (isIP(address) !== 6) return "unknown";
  const normalized = new SocketAddress({ address, family: "ipv6" }).address;
  return normalized.startsWith("::ffff:") && isIP(normalized.slice(7)) === 4 ? normalized.slice(7) : normalized;
}

/** 固定容量的精确滑动窗口。满载时拒绝未知桶，不驱逐尚有效的桶。 */
export function slidingWindow(limit: number, windowMs: number, capacity: number, now = Date.now) {
  const buckets = new Map<string, number[]>();
  const retry = (expiry: number, time: number) => Math.max(1, Math.ceil((expiry - time) / 1000));
  return (key: string) => {
    const time = now();
    const cutoff = time - windowMs;
    let active = buckets.get(key)?.filter((stamp) => stamp > cutoff) ?? [];
    if (active.length >= limit) return retry(active[0] + windowMs, time);
    if (!active.length && (buckets.has(key) || buckets.size >= capacity)) {
      let nextExpiry = Infinity;
      for (const [bucket, stamps] of buckets) {
        const expiry = stamps.at(-1)! + windowMs;
        if (expiry <= time) buckets.delete(bucket);
        else nextExpiry = Math.min(nextExpiry, expiry);
      }
      if (!buckets.has(key) && buckets.size >= capacity) return retry(nextExpiry, time);
      active = [];
    }
    active.push(time);
    buckets.set(key, active);
    return 0;
  };
}

/** UTC 自然日内同步预留次数和估算 Token；已发起的尝试不返还额度。 */
export function dailyBudget(now = Date.now) {
  let day = -1;
  let calls = 0;
  let tokens = 0;
  return (estimate: number, maxCalls: number, maxTokens: number) => {
    const today = Math.floor(now() / 86_400_000);
    if (day !== today) { day = today; calls = 0; tokens = 0; }
    if (calls >= maxCalls || tokens + estimate > maxTokens) return false;
    calls += 1;
    tokens += estimate;
    return true;
  };
}

/** 有效口令不占访客额度；错误口令不静默改走付费访客通道。 */
export function decideModelAccess(options: { authorized: boolean; hasPasscode: boolean; guestEnabled: boolean; reserve: () => boolean }) {
  if (options.authorized) return { external: true };
  if (!options.guestEnabled || options.hasPasscode) return { external: false };
  return options.reserve() ? { external: true } : { external: false, notice: guestQuotaNotice };
}
