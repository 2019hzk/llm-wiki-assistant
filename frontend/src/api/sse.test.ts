import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AgentStreamEnvelope,
  ApiBusinessError,
  parseHttpError,
  parseSseFrame,
  streamPostSse,
} from "@/api/sse";

function createChunkedStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

describe("parseSseFrame", () => {
  it("parses standard event/data envelope and ignores comments", () => {
    const raw = [
      ": heartbeat comment",
      "event: text.delta",
      'data: {"type":"text.delta","data":{"delta":"你好，世界"}}',
    ].join("\n");

    expect(parseSseFrame(raw)).toEqual({
      type: "text.delta",
      data: { delta: "你好，世界" },
    });
  });

  it("supports CRLF framing and falls back to event header when payload omits type", () => {
    const raw = 'event: tool.start\r\ndata: {"tool":"search_wiki","call_id":"c1"}';
    expect(parseSseFrame(raw)).toEqual({
      type: "tool.start",
      data: { tool: "search_wiki", call_id: "c1" },
    });
  });

  it("returns null on malformed JSON or empty comment-only frames", () => {
    expect(parseSseFrame(": ping")).toBeNull();
    expect(parseSseFrame("data: {not-valid-json")).toBeNull();
  });
});

describe("parseHttpError", () => {
  it("extracts unified {code, message, detail} business error", async () => {
    const resp = new Response(
      JSON.stringify({
        code: "VALIDATION_ERROR",
        message: "问题不能为空",
        detail: { field: "question" },
      }),
      { status: 422, headers: { "Content-Type": "application/json" } }
    );

    const err = await parseHttpError(resp);
    expect(err).toBeInstanceOf(ApiBusinessError);
    expect(err.status).toBe(422);
    expect(err.code).toBe("VALIDATION_ERROR");
    expect(err.message).toBe("问题不能为空");
    expect(err.detail).toEqual({ field: "question" });
  });

  it("falls back to plain text body when response is not JSON", async () => {
    const resp = new Response("Bad Gateway upstream error", { status: 502 });
    const err = await parseHttpError(resp);
    expect(err.status).toBe(502);
    expect(err.code).toBe("HTTP_502");
    expect(err.message).toBe("Bad Gateway upstream error");
  });
});

describe("streamPostSse", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reassembles split UTF-8 characters and fragmented frames across chunks", async () => {
    const encoder = new TextEncoder();
    const fullPayload = [
      'event: agent.step\ndata: {"type":"agent.step","data":{"step":1,"message":"检索中"}}\n\n',
      'event: text.delta\ndata: {"type":"text.delta","data":{"delta":"完美世界知识库"}}\n\n',
      'event: run.done\ndata: {"type":"run.done","data":{"answer":"完美世界知识库","citations":[]}}',
    ].join("");
    const bytes = encoder.encode(fullPayload);

    // Slice aggressively including right inside multi-byte UTF-8 sequences
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 7) {
      chunks.push(bytes.slice(i, i + 7));
    }

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(createChunkedStream(chunks), {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream",
          "X-Accel-Buffering": "no",
        },
      })
    );

    const events: AgentStreamEnvelope[] = [];
    await streamPostSse("/api/v1/ask/stream", { question: "hi" }, {
      onEvent: (ev) => events.push(ev),
    });

    expect(events.map((e) => e.type)).toEqual(["agent.step", "text.delta", "run.done"]);
    expect(events[1]?.data.delta).toBe("完美世界知识库");
  });

  it("throws ApiBusinessError immediately on non-2xx handshake failure", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          code: "VALIDATION_ERROR",
          message: "尚未配置 LLM API Key",
          detail: {},
        }),
        { status: 422, headers: { "Content-Type": "application/json" } }
      )
    );

    await expect(
      streamPostSse("/api/v1/ask/stream", { question: "test" }, { onEvent: () => {} })
    ).rejects.toMatchObject({
      name: "ApiBusinessError",
      status: 422,
      code: "VALIDATION_ERROR",
      message: "尚未配置 LLM API Key",
    });
  });

  it("forwards AbortSignal to fetch and propagates AbortError", async () => {
    const controller = new AbortController();
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, init) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const promise = streamPostSse(
      "/api/v1/ask/stream",
      { question: "cancel me" },
      { signal: controller.signal, onEvent: () => {} }
    );
    controller.abort();

    await expect(promise).rejects.toThrow("Aborted");
  });
});
