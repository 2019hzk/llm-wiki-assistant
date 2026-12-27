import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { paths, RuntimeSettings } from "@/api/client";
import { settingsKeys } from "@/features/settings/queries";
import { voiceKeys } from "@/features/voice/queries";
import { wikiKeys } from "@/features/wiki/queries";
import SettingsPage from "./page";

vi.mock("@/api/client", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/api/client")>();
  const { default: createClient } = await import("openapi-fetch");
  return {
    ...original,
    apiClient: createClient<paths>({ baseUrl: "http://localhost", fetch: (req) => fetch(req) }),
  };
});

const settings: RuntimeSettings = {
  version: "0.2.0", vault_path: "D:/wiki", video_save_dir: "D:/videos",
  llm_base_url: "https://api.deepseek.com/v1", llm_plan_model: "planner",
  llm_compile_model: "worker", has_api_key: true, llm_api_key_masked: "••••1234",
  asr_provider: "dashscope", asr_base_url: "https://example.org/v1", asr_model: "voice",
  has_asr_key: true, asr_api_key_masked: "••••5678", tts_model: "tts", tts_voice: "voice",
  voice_guide_enabled: true, bgm_enabled: true, sky_title: "完美世界", sky_theme: "auto",
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(settingsKeys.all, settings);
  client.setQueryData(settingsKeys.health, { database: { ok: true } });
  client.setQueryData(voiceKeys.welcome, { bgm_url: null });
  client.setQueryData(wikiKeys.overview, { pages: 45, links: 79, videos: 7 });
  const usage = { size_bytes: 1024, total_bytes: 4096, free_bytes: 2048 };
  client.setQueryData(settingsKeys.storage, { vault: usage, videos: usage });
  const bodies: unknown[] = [];
  const request = vi.fn(async (req: Request) => {
    if (req.method === "PUT") {
      const body = await req.json();
      bodies.push(body);
      return Response.json({ ...settings, ...body });
    }
    return Response.json({ ok: true, message: "模型响应正常" });
  });
  vi.stubGlobal("fetch", request);
  render(<QueryClientProvider client={client}><SettingsPage /></QueryClientProvider>);
  return { bodies, request };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("设置中心", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("saves only changed fields in the active tab and preserves other drafts", async () => {
    const { bodies } = setup();
    fireEvent.change(screen.getByLabelText("知识规划模型"), { target: { value: "another" } });
    click("外观与声音");
    click("银河弯月");
    fireEvent.click(screen.getByRole("switch", { name: "背景音乐" }));
    click("保存设置");
    await screen.findByText("外观与声音设置已保存");
    expect(bodies).toEqual([{ sky_theme: "night", bgm_enabled: false }]);
    click(/^AI 模型/);
    expect(screen.getByDisplayValue("another")).toBeTruthy();
    click("撤销修改");
    expect(screen.getByDisplayValue("planner")).toBeTruthy();
    expect(screen.queryByText(/有未保存的修改/)).toBeNull();
  });

  it("only tests on request and never places a stored mask in the password field", async () => {
    const { request } = setup();
    expect(request).not.toHaveBeenCalled();
    click("测试连接");
    await screen.findByText("模型响应正常");
    expect(request.mock.calls[0]?.[0].url).toContain("/settings/test/llm");
    click("Gemini");
    const password = screen.getByLabelText("访问密钥") as HTMLInputElement;
    expect(password.value).toBe("");
    expect(password.required).toBe(true);
    expect((screen.getByRole("button", { name: "测试连接" }) as HTMLButtonElement).disabled).toBe(true);
    click("语音转写");
    click("OpenAI 兼容服务");
    expect(screen.getByDisplayValue("whisper-1")).toBeTruthy();
  });

  it("restores the saved sky when leaving a preview and separates storage and maintenance", async () => {
    setup();
    const onSky = vi.fn();
    window.addEventListener("wiki:config-updated", onSky);
    try {
      click("外观与声音");
      click("晚霞火烧云");
      expect(onSky.mock.calls.at(-1)?.[0].detail.sky_theme).toBe("dusk");
      click("存储管理");
      expect(onSky.mock.calls.at(-1)?.[0].detail.sky_theme).toBe("auto");
      expect(screen.getAllByText("1 KB")).toHaveLength(2);
      expect(screen.queryByText("重建索引")).toBeNull();
      click("系统维护");
      await waitFor(() => expect(screen.getByText("连接正常")).toBeTruthy());
      expect(screen.getByText("79")).toBeTruthy();
      expect(screen.queryByText("保存设置")).toBeNull();
      click(/^外观与声音/);
      click("保存设置");
      await screen.findByText("外观与声音设置已保存");
      expect(onSky.mock.calls.at(-1)?.[0].detail.sky_theme).toBe("dusk");
      click("AI 模型");
      expect(onSky.mock.calls.at(-1)?.[0].detail.sky_theme).toBe("dusk");
    } finally {
      window.removeEventListener("wiki:config-updated", onSky);
    }
  });
});
