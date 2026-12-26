export type AgentStreamEventType =
  | "text.delta"
  | "agent.step"
  | "agent.switch"
  | "tool.start"
  | "tool.end"
  | "approval.required"
  | "run.done"
  | "run.cancelled"
  | "run.error";

export interface AgentStreamEnvelope {
  type: AgentStreamEventType;
  data: Record<string, unknown>;
}

export interface ApiErrorBody {
  code?: string;
  message?: string;
  detail?: unknown;
}

export class ApiBusinessError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail: unknown;

  constructor(status: number, code: string, message: string, detail: unknown = {}) {
    super(message);
    this.name = "ApiBusinessError";
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export async function parseHttpError(response: Response): Promise<ApiBusinessError> {
  let code = `HTTP_${response.status}`;
  let message = `请求失败 (HTTP ${response.status})`;
  let detail: unknown = {};
  let rawText = "";
  try {
    rawText = await response.text();
  } catch {
    return new ApiBusinessError(response.status, code, message, detail);
  }
  if (!rawText.trim()) {
    return new ApiBusinessError(response.status, code, message, detail);
  }
  try {
    const body = JSON.parse(rawText) as ApiErrorBody;
    if (body && typeof body === "object") {
      if (typeof body.code === "string" && body.code) code = body.code;
      if (typeof body.message === "string" && body.message) {
        message = body.message;
      } else if (typeof body.detail === "string" && body.detail) {
        message = body.detail;
      }
      detail = body.detail ?? {};
    }
  } catch {
    message = rawText.trim();
  }
  return new ApiBusinessError(response.status, code, message, detail);
}

export interface PostSseOptions {
  signal?: AbortSignal;
  onEvent: (event: AgentStreamEnvelope) => void;
}

export function parseSseFrame(rawFrame: string): AgentStreamEnvelope | null {
  let eventName = "";
  const dataLines: string[] = [];
  for (const rawLine of rawFrame.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  const payloadStr = dataLines.join("\n");
  try {
    const parsed = JSON.parse(payloadStr) as Partial<AgentStreamEnvelope> & Record<string, unknown>;
    const resolvedType = (parsed.type || eventName) as AgentStreamEventType | undefined;
    if (!resolvedType) return null;
    const data =
      parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
        ? (parsed.data as Record<string, unknown>)
        : parsed;
    return { type: resolvedType, data };
  } catch {
    return null;
  }
}

export async function streamPostSse(
  url: string,
  body: unknown,
  options: PostSseOptions
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(body),
    signal: options.signal,
    cache: "no-store",
  });

  if (!response.ok) {
    throw await parseHttpError(response);
  }
  if (!response.body) {
    throw new ApiBusinessError(500, "EMPTY_STREAM", "服务端未返回流式响应体");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let sepIdx = buffer.indexOf("\n\n");
      let sepLen = 2;
      const crlfIdx = buffer.indexOf("\r\n\r\n");
      if (crlfIdx !== -1 && (sepIdx === -1 || crlfIdx < sepIdx)) {
        sepIdx = crlfIdx;
        sepLen = 4;
      }

      while (sepIdx !== -1) {
        const frame = buffer.slice(0, sepIdx);
        buffer = buffer.slice(sepIdx + sepLen);
        const parsed = parseSseFrame(frame);
        if (parsed) options.onEvent(parsed);

        sepIdx = buffer.indexOf("\n\n");
        sepLen = 2;
        const nextCrlf = buffer.indexOf("\r\n\r\n");
        if (nextCrlf !== -1 && (sepIdx === -1 || nextCrlf < sepIdx)) {
          sepIdx = nextCrlf;
          sepLen = 4;
        }
      }
    }

    const tail = buffer.trim();
    if (tail) {
      const parsed = parseSseFrame(tail);
      if (parsed) options.onEvent(parsed);
    }
  } finally {
    reader.releaseLock();
  }
}
