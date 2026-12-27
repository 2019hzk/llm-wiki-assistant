"use client";

import { useEffect, useState } from "react";
import {
  Clock,
  Database,
  Mic,
  Moon,
  Music,
  RefreshCw,
  Save,
  Sparkles,
  Sun,
  Sunset,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";

import type { AsrProviderMode, SkyThemeMode } from "@/api/client";
import type { SkyConfigEventDetail } from "@/components/WorkspaceStage";
import {
  useHealthQuery,
  useReindexMutation,
  useSettingsQuery,
  useUpdateSettingsMutation,
} from "@/features/settings/queries";
import {
  useDeleteCustomBgmMutation,
  useUploadCustomBgmMutation,
  useWelcomeGuideQuery,
} from "@/features/voice/queries";

const MODEL_PRESETS = [
  {
    name: "深度求索",
    baseUrl: "https://api.deepseek.com/v1",
    plan: "deepseek-chat",
    compile: "deepseek-chat",
  },
  {
    name: "双子星",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    plan: "gemini-2.5-flash",
    compile: "gemini-2.5-pro",
  },
  {
    name: "开放人工智能",
    baseUrl: "https://api.openai.com/v1",
    plan: "gpt-4o-mini",
    compile: "gpt-4o",
  },
  {
    name: "本地模型",
    baseUrl: "http://127.0.0.1:11434/v1",
    plan: "qwen2.5:14b",
    compile: "qwen2.5:14b",
  },
];

const SKY_THEMES: Array<{
  id: SkyThemeMode;
  label: string;
  desc: string;
  icon: typeof Sun;
}> = [
  { id: "auto", label: "随时间自动", desc: "昼晴空 · 昏晚霞 · 夜银河", icon: Clock },
  { id: "day", label: "晴空流云", desc: "06:00–17:30 澄澈苍穹与白鸟", icon: Sun },
  { id: "dusk", label: "晚霞火烧云", desc: "17:30–21:00 橘粉暮光与金河", icon: Sunset },
  { id: "night", label: "银河弯月", desc: "21:00 后极光、弯月与萤火虫", icon: Moon },
];

const TITLE_SUGGESTIONS = ["完美世界", "一叶遮天", "格物致知", "知行合一", "星辰大海"];

export default function SettingsPage() {
  const { data: settingsData } = useSettingsQuery();
  const { data: health } = useHealthQuery();
  const { data: welcomeGuide } = useWelcomeGuideQuery();
  const updateSettings = useUpdateSettingsMutation();
  const reindex = useReindexMutation();
  const uploadCustomBgm = useUploadCustomBgmMutation();
  const deleteCustomBgm = useDeleteCustomBgmMutation();

  const [vaultPath, setVaultPath] = useState("");
  const [videoSaveDir, setVideoSaveDir] = useState("");
  const [llmBaseUrl, setLlmBaseUrl] = useState("");
  const [llmApiKey, setLlmApiKey] = useState("");
  const [apiKeyHint, setApiKeyHint] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [planModel, setPlanModel] = useState("");
  const [compileModel, setCompileModel] = useState("");
  const [asrProvider, setAsrProvider] = useState<AsrProviderMode>("dashscope");
  const [asrApiKey, setAsrApiKey] = useState("");
  const [asrKeyHint, setAsrKeyHint] = useState("");
  const [asrBaseUrl, setAsrBaseUrl] = useState("");
  const [asrModel, setAsrModel] = useState("paraformer-realtime-v2");
  const [voiceGuideEnabled, setVoiceGuideEnabled] = useState(true);
  const [bgmEnabled, setBgmEnabled] = useState(true);
  const [skyTitle, setSkyTitle] = useState("完美世界");
  const [skyTheme, setSkyTheme] = useState<SkyThemeMode>("auto");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsData) return;
    setVaultPath(settingsData.vault_path);
    setVideoSaveDir(settingsData.video_save_dir);
    setLlmBaseUrl(settingsData.llm_base_url);
    setHasKey(settingsData.has_api_key);
    setApiKeyHint(
      settingsData.has_api_key
        ? `已配置（${settingsData.llm_api_key_masked}），留空则保持不变`
        : "请输入大模型访问密钥"
    );
    setPlanModel(settingsData.llm_plan_model);
    setCompileModel(settingsData.llm_compile_model);
    setAsrProvider(settingsData.asr_provider);
    setAsrKeyHint(
      settingsData.has_asr_key
        ? `已配置（${settingsData.asr_api_key_masked}），留空则保持不变`
        : "请输入语音转写访问密钥"
    );
    setAsrBaseUrl(settingsData.asr_base_url);
    setAsrModel(settingsData.asr_model);
    setVoiceGuideEnabled(settingsData.voice_guide_enabled ?? true);
    setBgmEnabled(settingsData.bgm_enabled ?? true);
    setSkyTitle(settingsData.sky_title || "完美世界");
    setSkyTheme(settingsData.sky_theme);
  }, [settingsData]);

  const applyPreset = (preset: (typeof MODEL_PRESETS)[number]) => {
    setLlmBaseUrl(preset.baseUrl);
    setPlanModel(preset.plan);
    setCompileModel(preset.compile);
  };

  const previewThemeImmediately = (mode: SkyThemeMode) => {
    setSkyTheme(mode);
    window.dispatchEvent(
      new CustomEvent<SkyConfigEventDetail>("wiki:config-updated", {
        detail: { sky_theme: mode },
      })
    );
  };

  const previewTitleImmediately = (newTitle: string) => {
    setSkyTitle(newTitle);
    if (newTitle.trim()) {
      window.dispatchEvent(
        new CustomEvent<SkyConfigEventDetail>("wiki:config-updated", {
          detail: { sky_title: newTitle.trim() },
        })
      );
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    try {
      const cleanTitle = skyTitle.trim() || "完美世界";
      const updated = await updateSettings.mutateAsync({
        vault_path: vaultPath.trim(),
        video_save_dir: videoSaveDir.trim() || undefined,
        llm_base_url: llmBaseUrl.trim(),
        llm_api_key: llmApiKey.trim() || undefined,
        llm_plan_model: planModel.trim(),
        llm_compile_model: compileModel.trim(),
        asr_provider: asrProvider,
        asr_api_key: asrApiKey.trim() || undefined,
        asr_base_url: asrBaseUrl.trim(),
        asr_model: asrModel.trim(),
        tts_voice: "longxiaocheng_v2",
        voice_guide_enabled: voiceGuideEnabled,
        bgm_enabled: bgmEnabled,
        sky_title: cleanTitle,
        sky_theme: skyTheme,
      });
      setLlmApiKey("");
      setAsrApiKey("");
      window.dispatchEvent(
        new CustomEvent<SkyConfigEventDetail>("wiki:config-updated", {
          detail: { sky_title: updated.sky_title, sky_theme: updated.sky_theme },
        })
      );
      setMessage("设置与苍穹特效配置已保存至数据库并立即生效！");
    } catch (err) {
      setMessage(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleReindex = async () => {
    setMessage(null);
    try {
      const stats = await reindex.mutateAsync();
      setMessage(`索引重建完成：共扫描同步 ${stats.pages} 篇页面、${stats.links} 条双链。`);
    } catch (err) {
      setMessage(`重建失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-8 pt-40 lg:pt-44 pb-16 space-y-6">
      <header className="holo-card rounded-2xl px-8 py-6 flex items-center justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-editorial text-[30px] font-semibold tracking-tight text-white">
            系统设置
          </h1>
          <p className="text-[14.5px] text-slate-300 leading-relaxed">
            自定义苍穹粒子题字、昼夜四时天象、本地存储目录与大模型接口。
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium border ${
            hasKey
              ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/35"
              : "bg-amber-500/15 text-amber-300 border-amber-400/35"
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${hasKey ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          {hasKey ? "模型密钥已就绪" : "待填写访问密钥"}
        </span>
      </header>

      {message && (
        <div className="text-[13.5px] px-4 py-3 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-100 backdrop-blur-md">
          {message}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
        <form
          onSubmit={handleSave}
          className="lg:col-span-8 holo-card rounded-2xl divide-y divide-sky-200/15"
        >
          <div className="p-6 space-y-5">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h2 className="text-[15.5px] font-semibold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  苍穹粒子题字与四时天象
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  修改题字或天象会立即在上方天空中实时预览，点击底部「保存设置」持久化到数据库。
                </p>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new CustomEvent("wiki:celebrate", { detail: {} }))}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-300/40 text-xs font-medium text-amber-200 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                试放入库庆典光柱
              </button>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1.5">
                苍穹粒子爆炸题字（1 ~ 10 字，默认「完美世界」）
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="text"
                  maxLength={10}
                  value={skyTitle}
                  onChange={(e) => previewTitleImmediately(e.target.value)}
                  placeholder="完美世界"
                  className="holo-input flex-1 px-4 py-2.5 text-sm font-semibold tracking-widest rounded-xl"
                />
                <div className="flex items-center gap-1.5 flex-wrap">
                  {TITLE_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => previewTitleImmediately(s)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                        skyTitle === s
                          ? "bg-amber-500/25 border-amber-300/50 text-amber-200"
                          : "bg-[#040c16]/70 border-sky-200/20 text-slate-300 hover:text-white"
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-2">
                昼夜晨昏四时天象模式
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {SKY_THEMES.map((t) => {
                  const Icon = t.icon;
                  const active = skyTheme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => previewThemeImmediately(t.id)}
                      className={`flex items-start gap-3 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        active
                          ? "bg-emerald-500/20 border-emerald-300/50 text-white shadow-[0_0_20px_rgba(16,185,129,0.16)]"
                          : "bg-[#040c16]/60 border-sky-200/18 text-slate-300 hover:bg-[#071829]/80 hover:text-white"
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mt-0.5 shrink-0 ${
                          active ? "text-amber-300" : "text-sky-300/70"
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold">{t.label}</div>
                        <div className="text-[11.5px] text-slate-300/80 mt-0.5">{t.desc}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5">
            <div className="space-y-2">
              <div>
                <h2 className="text-[15px] font-semibold text-white">本地知识库目录</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  所有原始资料与沉淀页面均以标准本地文档存放于此，可随时用笔记软件打开。
                </p>
              </div>
              <input
                type="text"
                value={vaultPath}
                onChange={(e) => setVaultPath(e.target.value)}
                className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
              />
            </div>

            <div className="space-y-2 pt-2">
              <div>
                <h2 className="text-[15px] font-semibold text-white">本地原视频保存目录</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  微信视频号、抖音及本地上传的原片均按可读文件名同步保存至此本地目录。
                </p>
              </div>
              <input
                type="text"
                value={videoSaveDir}
                onChange={(e) => setVideoSaveDir(e.target.value)}
                placeholder="请输入本地视频文件夹完整路径"
                className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
              />
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-white">大模型通用接口</h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  用于入库时的目录规划、并发编译与流式问答。
                </p>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {MODEL_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => applyPreset(p)}
                    className="px-2.5 py-1 rounded-lg bg-[#040c16]/80 hover:bg-emerald-500/20 border border-sky-200/20 text-[12px] font-medium text-slate-200 hover:text-emerald-200 transition-colors cursor-pointer"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1.5">接口地址</label>
              <input
                type="text"
                value={llmBaseUrl}
                onChange={(e) => setLlmBaseUrl(e.target.value)}
                placeholder="请输入大模型接口地址"
                className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1.5">访问密钥</label>
              <input
                type="password"
                value={llmApiKey}
                onChange={(e) => setLlmApiKey(e.target.value)}
                placeholder={apiKeyHint}
                className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1.5">
                  规划阶段模型
                </label>
                <input
                  type="text"
                  value={planModel}
                  onChange={(e) => setPlanModel(e.target.value)}
                  placeholder="请输入规划模型名称"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1.5">
                  编译与问答模型
                </label>
                <input
                  type="text"
                  value={compileModel}
                  onChange={(e) => setCompileModel(e.target.value)}
                  placeholder="请输入编译模型名称"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-white flex items-center gap-2">
                <Mic className="w-4 h-4 text-cyan-300" />
                视频语音转文字引擎
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                用于短视频音轨提取后的带时间戳语音识别，默认使用阿里云百炼语音模型。
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[
                {
                  id: "dashscope" as const,
                  label: "阿里云百炼语音服务",
                  sub: "原生毫秒级时间戳识别",
                },
                {
                  id: "openai_compat" as const,
                  label: "通用语音转写接口",
                  sub: "支持主流兼容语音识别服务",
                },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setAsrProvider(opt.id)}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    asrProvider === opt.id
                      ? "bg-emerald-500/20 border-emerald-300/50 text-white"
                      : "bg-[#040c16]/60 border-sky-200/18 text-slate-300 hover:text-white"
                  }`}
                >
                  <div className="text-[13.5px] font-semibold">{opt.label}</div>
                  <div className="text-[11.5px] text-slate-300/80 mt-0.5">{opt.sub}</div>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1.5">语音模型名称</label>
                <input
                  type="text"
                  value={asrModel}
                  onChange={(e) => setAsrModel(e.target.value)}
                  placeholder="请输入语音识别模型名称"
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-200 mb-1.5">语音服务密钥</label>
                <input
                  type="password"
                  value={asrApiKey}
                  onChange={(e) => setAsrApiKey(e.target.value)}
                  placeholder={asrKeyHint}
                  className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-200 mb-1.5">
                语音接口地址（通用模式或回退地址）
              </label>
              <input
                type="text"
                value={asrBaseUrl}
                onChange={(e) => setAsrBaseUrl(e.target.value)}
                placeholder="请输入语音转写接口地址"
                className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
              />
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <div>
                <h2 className="text-[15px] font-semibold text-white flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-emerald-300" />
                  欢迎页开场声场与背景音乐
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  开场语音固定采用深邃低音「龙小诚」，播报「荒，欢迎来到完美世界。」；支持上传你自己的《完美世界》原声配乐。
                </p>
              </div>
              <div className="flex items-center gap-4 flex-wrap">
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bgmEnabled}
                    onChange={(e) => setBgmEnabled(e.target.checked)}
                    className="rounded accent-amber-400"
                  />
                  开启背景音乐
                </label>
                <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceGuideEnabled}
                    onChange={(e) => setVoiceGuideEnabled(e.target.checked)}
                    className="rounded accent-emerald-400"
                  />
                  登录进入时自动播报
                </label>
              </div>
            </div>

            <div className="rounded-xl bg-[#040e1a]/70 border border-sky-200/18 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-slate-200">
                <Music className="w-4 h-4 text-amber-300 shrink-0" />
                <span>
                  {welcomeGuide?.bgm_url
                    ? "已启用自定义《完美世界》原声背景音乐"
                    : "当前使用内置仙侠史诗配乐（可上传本地音频或视频自动抽取原声）"}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-300/45 text-xs font-medium text-amber-100 transition-colors cursor-pointer">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadCustomBgm.isPending ? "处理中..." : "上传原声配乐"}</span>
                  <input
                    type="file"
                    accept=".mp3,.wav,.ogg,.m4a,.mp4,.mov,.webm,.mkv"
                    disabled={uploadCustomBgm.isPending}
                    onChange={async (e) => {
                      const picked = e.target.files?.[0];
                      e.target.value = "";
                      if (!picked) return;
                      setMessage(null);
                      try {
                        await uploadCustomBgm.mutateAsync(picked);
                        setMessage("已成功设置自定义《完美世界》背景音乐，回到欢迎页即可试听！");
                      } catch (err) {
                        setMessage(`上传配乐失败: ${err instanceof Error ? err.message : String(err)}`);
                      }
                    }}
                    className="hidden"
                  />
                </label>

                {welcomeGuide?.bgm_url && (
                  <button
                    type="button"
                    disabled={deleteCustomBgm.isPending}
                    onClick={async () => {
                      setMessage(null);
                      await deleteCustomBgm.mutateAsync();
                      setMessage("已恢复为内置仙侠史诗配乐。");
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    恢复默认
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="px-6 py-4 flex justify-end">
            <button
              type="submit"
              disabled={updateSettings.isPending}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-[14px] font-semibold shadow-[0_0_24px_rgba(16,185,129,0.38)] disabled:opacity-60 transition-all cursor-pointer"
            >
              <Save className="w-4 h-4" />
              {updateSettings.isPending ? "保存中..." : "保存设置"}
            </button>
          </div>
        </form>

        <aside className="lg:col-span-4 space-y-5">
          <div className="holo-card rounded-2xl p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <Database className="w-4 h-4 text-emerald-400" />
              <h3 className="text-[15px] font-semibold text-white">本地数据库派生索引</h3>
            </div>
            <div className="text-[13px] text-slate-200 space-y-1.5 leading-relaxed">
              <div className="text-[12px] text-emerald-300">关系与向量混合索引</div>
              <p className="text-slate-300">
                {health?.database.ok
                  ? "连接正常。数据库仅存放任务状态、双链、会话记忆与搜索索引，随时可从本地文档重建。"
                  : `未连接：${health?.database.message || "请检查本地数据库配置"}`}
              </p>
            </div>
            <button
              type="button"
              disabled={reindex.isPending}
              onClick={handleReindex}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-[13px] font-medium rounded-xl border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${reindex.isPending ? "animate-spin" : ""}`} />
              从本地文档重建索引
            </button>
          </div>

          <div className="holo-card rounded-2xl p-5 space-y-2.5 text-[13px] text-slate-300 leading-relaxed">
            <h3 className="font-semibold text-emerald-300 text-[14.5px]">天地异象联动说明</h3>
            <p>
              <strong className="text-white">灵气冲霄：</strong>
              每当新采集资料在后台编译完成，山川河谷将自动升起金色光柱并降下 15 道庆典流星雨。
            </p>
            <p>
              <strong className="text-white">昼夜流转：</strong>
              默认随系统时间自动流转晴昼、17:30 晚霞火烧云与 21:00 银河弯月萤火虫；也可随时在右下角一键切换观赏。
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
