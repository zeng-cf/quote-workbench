import assert from "node:assert/strict";
import { test } from "node:test";
import { clientBucket, dailyBudget, decideModelAccess, guestQuotaNotice, slidingWindow } from "./parse-limits";

test("滑动窗口单 IP 独立，拒绝不延长窗口，返回向上取整的重试秒数", () => {
  let time = 0;
  const take = slidingWindow(2, 60_000, 3, () => time);
  assert.equal(take("one"), 0);
  time = 1001;
  assert.equal(take("one"), 0);
  assert.equal(take("one"), 59);
  assert.equal(take("two"), 0);
  time = 59_999;
  assert.equal(take("one"), 1);
  time = 60_000;
  assert.equal(take("one"), 0);
  assert.equal(take("one"), 2);
});

test("桶满不驱逐活跃 IP；拒绝未受信地址、链表和自选转发头", () => {
  let time = 0;
  const take = slidingWindow(1, 1500, 1, () => time);
  assert.equal(take("one"), 0);
  assert.equal(take("two"), 2);
  assert.equal(take("one"), 2);
  time = 1500;
  assert.equal(take("two"), 0);
  const headers = new Headers({ "x-forwarded-for": "192.0.2.1", "x-real-ip": "::ffff:192.0.2.2" });
  assert.equal(clientBucket(headers), "unknown");
  assert.equal(clientBucket(headers, "x-real-ip"), "192.0.2.2");
  headers.append("x-real-ip", "192.0.2.3");
  assert.equal(clientBucket(headers, "x-real-ip"), "unknown");
});

test("禁用、错误口令、次数和 Token 熔断均降级；UTC 日界线重置", () => {
  let time = 86_399_999;
  const budget = dailyBudget(() => time);
  const reserve = () => budget(100, 2, 250);
  const guest = { authorized: false, hasPasscode: false, guestEnabled: true, reserve };
  assert.deepEqual(decideModelAccess({ ...guest, guestEnabled: false }), { external: false });
  assert.deepEqual(decideModelAccess({ ...guest, hasPasscode: true }), { external: false });
  assert.deepEqual(decideModelAccess(guest), { external: true });
  assert.deepEqual(decideModelAccess(guest), { external: true });
  assert.deepEqual(decideModelAccess(guest), { external: false, notice: guestQuotaNotice });
  assert.deepEqual(decideModelAccess({ ...guest, authorized: true }), { external: true });
  time += 1;
  assert.equal(budget(251, 10, 250), false);
  assert.equal(budget(249, 10, 250), true);
  assert.equal(budget(2, 10, 250), false);
});
