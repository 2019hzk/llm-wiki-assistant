import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IngestJob, paths } from "@/api/client";
import type { CaptureHistory } from "@/features/capture/queries";
import InboxPage from "./page";

// Node's Request needs an absolute base URL; browsers resolve it against the page.
vi.mock("@/api/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/api/client")>();
  const { default: createClient } = await import("openapi-fetch");
  return {
    ...original,
    apiClient: createClient<paths>({ baseUrl: "http://localhost", fetch: (req) => fetch(req) }),
  };
});

const path = "concepts/growth.md";
const job: IngestJob = {
  id: "a",
  raw_path: "raw/2026-12/growth.md",
  title: "成长与情绪",
  source_type: "note",
  status: "done",
  created_at: new Date().toISOString(),
  plan_json: { summary: "新增概念页", content_summary: "成长中的情绪波动" },
  touched_pages: [path],
  commit_hash: "aa8f2ea",
  token_usage: { total_tokens: 5900 },
};

function setup(items: IngestJob[] = [job]) {
  const history: CaptureHistory = {
    items, total: items.length, done: 1, processing: 0, today: 1,
    pages: { [path]: { title: "成长的情绪代价", summary: "如何面对情绪波动" } },
  };
  const requests: Request[] = [];
  const uploads: FormData[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: Request | string, init?: RequestInit) => {
    if (typeof input === "string" && init?.body instanceof FormData) uploads.push(init.body);
    else if (input instanceof Request) requests.push(input);
    return Response.json(input instanceof Request && input.method === "GET" ? history : job);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><InboxPage /></QueryClientProvider>);
  return { requests, uploads };
}

describe("采集箱", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses readable links, keeps file metadata in details and shows the content summary", async () => {
    setup();
    const card = within(await screen.findByRole("article"));
    expect(card.getByText("成长中的情绪波动")).toBeTruthy();
    expect(card.queryByText("新增概念页")).toBeNull();
    expect(card.getByText("成长的情绪代价").getAttribute("href")).toBe(`/wiki?path=${encodeURIComponent(path)}`);
    expect(card.getByText("查看原文").getAttribute("href")).toBe(`/wiki?path=${encodeURIComponent(job.raw_path)}`);
    expect(card.getByText("查看变更").getAttribute("href")).toBe("/review?commit=aa8f2ea");
    const details = card.getByText(/原始文件/).closest("details");
    expect(details?.open).toBe(false);
    fireEvent.click(card.getByText("更多详情"));
    expect(details?.open).toBe(true);
  });

  it("falls back to previous knowledge summaries and passes filters to the server", async () => {
    const { requests } = setup([{ ...job, plan_json: { summary: "新增页面" } }]);
    await screen.findByText("如何面对情绪波动");
    fireEvent.click(screen.getByRole("button", { name: "处理中" }));
    fireEvent.change(screen.getByLabelText("搜索采集标题"), { target: { value: "成长" } });
    await waitFor(() => {
      const query = new URL(requests.at(-1)!.url).searchParams;
      expect(query.get("q")).toBe("成长");
      expect(query.get("state")).toBe("processing");
    });
  });

  it("submits links with optional notes, text notes and the selected file", async () => {
    const { requests, uploads } = setup();
    await screen.findByRole("article");
    const submit = () => fireEvent.submit(screen.getByRole("form", { name: "快速采集" }));
    fireEvent.change(screen.getByLabelText("网页地址"), { target: { value: "https://example.org" } });
    fireEvent.click(screen.getByRole("button", { name: "补充要求" }));
    fireEvent.change(screen.getByLabelText("补充要求"), { target: { value: "重点提炼观点" } });
    submit();
    await waitFor(() => expect(screen.queryByLabelText("补充要求")).toBeNull());
    const urlRequest = requests.find((r) => r.url.endsWith("/capture/url"));
    expect(await urlRequest?.json()).toEqual({ url: "https://example.org", note: "重点提炼观点" });
    fireEvent.click(screen.getByRole("button", { name: "随手记录" }));
    fireEvent.change(screen.getByLabelText("笔记正文"), { target: { value: "学习笔记" } });
    submit();
    await waitFor(() => expect((screen.getByLabelText("笔记正文") as HTMLTextAreaElement).value).toBe(""));
    expect(await requests.find((r) => r.url.endsWith("/capture/note"))?.json()).toEqual({ title: "", content: "学习笔记" });
    fireEvent.click(screen.getByRole("button", { name: "本地文档" }));
    const file = new File(["笔记"], "note.txt");
    fireEvent.change(screen.getByLabelText("选择文档"), { target: { files: [file] } });
    submit();
    await waitFor(() => expect(uploads[0]?.get("file")).toBe(file));
  });
});
