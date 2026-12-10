import assert from "node:assert/strict";
import { createServer, type ServerResponse } from "node:http";
import { EventEmitter, once } from "node:events";
import { test } from "node:test";
import { extractStreaming, modelConfig } from "./ai";
import { closedRows } from "./closed-rows";
import { type ParseProgress } from "./contracts";

test("仅真实闭合才解析一行，转义引号和字符串内括号不是边界", () => {
  const events: unknown[] = [];
  const parser = closedRows(() => events.push("streaming"), (row) => events.push(row));
  const row = { raw: '含" } ] {', nested: ["test"] };
  const json = JSON.stringify(row);
  parser.push('{ "items" : [');
  for (const char of json.slice(0, -1)) parser.push(char);
  assert.deepEqual(events, ["streaming"]);
  assert.throws(parser.finish);
  parser.push(json.at(-1)!);
  assert.deepEqual(events, ["streaming", row]);
  parser.push("]}");
  parser.finish();
});

test("DeepSeek 地址和密钥须由专用环境变量提供", () => {
  assert.equal(modelConfig({ AI_PROVIDER: "deepseek", OPENAI_API_KEY: "unused" }), null);
  assert.equal(modelConfig({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "placeholder" }), null);
  assert.equal(modelConfig({ AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "placeholder", DEEPSEEK_BASE_URL: "https://example.test" })?.provider, "deepseek");
});

test("streamObject 在 SSE 行闭合前只发草稿；闭合后取证；无依据和截断不提交", { timeout: 8000 }, async (context) => {
  const responses: ServerResponse[] = [];
  const bodies: unknown[] = [];
  const requestEvents = new EventEmitter();
  const server = createServer(async (request, response) => {
    let body = "";
    request.setEncoding("utf8");
    for await (const chunk of request) body += chunk;
    bodies.push(JSON.parse(body));
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.flushHeaders();
    responses.push(response);
    requestEvents.emit("request");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  context.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const previous = process.env;
  process.env = { ...previous, AI_PROVIDER: "deepseek", DEEPSEEK_API_KEY: "test-placeholder", DEEPSEEK_MODEL: "deepseek-flash",
    DEEPSEEK_BASE_URL: `http://127.0.0.1:${address.port}/v1` };
  context.after(() => { process.env = previous; });
  const text = "断路器 230V 16A CE IP20 2只";
  const spec = { raw: text, category: "断路器", voltage: 230, current: 16, certifications: ["CE"], protection: "IP20", quantity: 2 };
  const emit = (response: ServerResponse, content: string, finished = false) => {
    response.write(`data: ${JSON.stringify({ id: "test", model: "deepseek-flash", created: 1,
      choices: [{ index: 0, delta: { content }, finish_reason: finished ? "stop" : null }] })}\n\n`);
    if (finished) response.end("data: [DONE]\n\n");
  };
  const progress = new EventEmitter();
  const events: ParseProgress[] = [];
  const parsed = extractStreaming(text, true, (event) => { events.push(event); progress.emit(event.status); }, AbortSignal.timeout(4000));
  void parsed.catch(() => {});
  await once(requestEvents, "request", { signal: AbortSignal.timeout(4000) });
  assert.partialDeepStrictEqual(bodies[0], { model: "deepseek-flash", stream: true, max_tokens: 7000,
    response_format: { type: "json_object" }, thinking: { type: "disabled" } });
  const response = responses[0];
  const pending = once(progress, "streaming", { signal: AbortSignal.timeout(4000) });
  emit(response, '{"items":[' + JSON.stringify(spec).slice(0, -1));
  await pending;
  assert.deepEqual(events, [{ type: "row", index: 0, status: "streaming" }]);
  const verified = once(progress, "verified", { signal: AbortSignal.timeout(4000) });
  emit(response, "}");
  await verified;
  assert.deepEqual(events.at(-1), { type: "row", index: 0, status: "verified", spec });
  emit(response, "]}", true);
  assert.deepEqual(await parsed, [spec]);

  const bad = ['{"items":[' + JSON.stringify({ ...spec, current: 25 }) + "]}", '{"items":[{"raw":"截断'];
  for (const payload of bad) {
    const observed: ParseProgress[] = [];
    const incoming = once(requestEvents, "request", { signal: AbortSignal.timeout(4000) });
    const outcome = extractStreaming(text, true, (event) => observed.push(event), AbortSignal.timeout(4000));
    const rejected = assert.rejects(outcome);
    await incoming;
    emit(responses.at(-1)!, payload, true);
    await rejected;
    assert.deepEqual(observed, [{ type: "row", index: 0, status: "streaming" }]);
  }
});
