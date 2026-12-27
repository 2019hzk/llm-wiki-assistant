"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clock,
  Download,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";

import type { WechatCandidateItem } from "@/api/client";
import { useSettingsQuery, useUpdateSettingsMutation } from "@/features/settings/queries";
import {
  getVideoDownloadUrl,
  getVideoStreamUrl,
  getVideoThumbUrl,
  useDeleteVideoMutation,
  useImportDouyinVideoMutation,
  useImportWechatVideoMutation,
  useIngestVideoMutation,
  useOpenVideoFolderMutation,
  useRetranscribeVideoMutation,
  useUploadVideoMutation,
  useVideoDetailQuery,
  useVideosQuery,
  useWechatCandidatesQuery,
} from "@/features/videos/queries";

type CaptureTab = "wechat" | "douyin" | "upload";

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function fmtSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "待写入";
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} 千字节`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} 兆`;
}

function parseTagList(raw: string): string[] {
  return raw
    .replace(/，/g, ",")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

const DEFAULT_BADGE = {
  label: "已保存原片",
  style: "bg-slate-800/85 text-slate-100 border-slate-500/45",
};

const STATUS_BADGE: Record<string, { label: string; style: string }> = {
  downloading: {
    label: "下载原片中",
    style: "bg-indigo-500/25 text-indigo-200 border-indigo-400/45",
  },
  uploaded: DEFAULT_BADGE,
  transcribing: {
    label: "语音转写中",
    style: "bg-cyan-500/20 text-cyan-200 border-cyan-400/40",
  },
  transcribed: {
    label: "已转写",
    style: "bg-sky-500/20 text-sky-200 border-sky-400/40",
  },
  ingesting: {
    label: "沉淀知识中",
    style: "bg-amber-500/20 text-amber-200 border-amber-400/40",
  },
  ingested: {
    label: "已沉淀知识",
    style: "bg-emerald-500/20 text-emerald-200 border-emerald-400/40",
  },
  failed: {
    label: "处理失败",
    style: "bg-rose-500/20 text-rose-200 border-rose-400/40",
  },
};

const DEFAULT_PLATFORM_BADGE = {
  label: "本地",
  style: "bg-slate-700/70 text-slate-200 border-slate-500/35",
};

const PLATFORM_BADGE: Record<string, { label: string; style: string }> = {
  wechat_channels: {
    label: "视频号",
    style: "bg-emerald-500/25 text-emerald-200 border-emerald-400/40",
  },
  douyin: {
    label: "抖音",
    style: "bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/40",
  },
  upload: DEFAULT_PLATFORM_BADGE,
};

function getPlatformBadge(platform?: string | null) {
  return PLATFORM_BADGE[platform ?? "upload"] ?? DEFAULT_PLATFORM_BADGE;
}

export default function VideosPage() {
  const [searchQ, setSearchQ] = useState("");
  const [activeTab, setActiveTab] = useState<CaptureTab | null>(null);

  const [autoTranscribe, setAutoTranscribe] = useState(true);
  const [autoIngest, setAutoIngest] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { data: settingsData } = useSettingsQuery();
  const updateSettings = useUpdateSettingsMutation();
  const openFolder = useOpenVideoFolderMutation();
  const [editingDir, setEditingDir] = useState(false);
  const [dirInput, setDirInput] = useState("");

  useEffect(() => {
    if (settingsData?.video_save_dir && !editingDir) {
      setDirInput(settingsData.video_save_dir);
    }
  }, [settingsData?.video_save_dir, editingDir]);

  const [wechatFilter, setWechatFilter] = useState("");
  const [importingExtId, setImportingExtId] = useState<string | null>(null);

  const [douyinText, setDouyinText] = useState("");
  const [douyinTitle, setDouyinTitle] = useState("");
  const [douyinTags, setDouyinTags] = useState("");

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");

  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const { data: videos = [], isLoading: loading } = useVideosQuery(searchQ);
  const { data: activeVideo } = useVideoDetailQuery(activeVideoId);
  const wechatQuery = useWechatCandidatesQuery(activeTab === "wechat");

  const uploadVideo = useUploadVideoMutation();
  const importWechat = useImportWechatVideoMutation();
  const importDouyin = useImportDouyinVideoMutation();
  const deleteVideo = useDeleteVideoMutation();
  const retranscribeVideo = useRetranscribeVideoMutation();
  const ingestVideo = useIngestVideoMutation();

  const filteredWechatItems = useMemo(() => {
    const items = wechatQuery.data?.items ?? [];
    const kw = wechatFilter.trim().toLowerCase();
    if (!kw) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(kw) ||
        item.author.toLowerCase().includes(kw) ||
        item.full_description.toLowerCase().includes(kw)
    );
  }, [wechatQuery.data?.items, wechatFilter]);

  const toggleTab = (tab: CaptureTab) => {
    setError(null);
    setActiveTab((prev) => (prev === tab ? null : tab));
  };

  const openVideo = (id: string) => {
    setCurrentTime(0);
    setActiveVideoId(id);
  };

  const handleSaveArchiveDir = async () => {
    const target = dirInput.trim();
    if (!target) {
      setError("请输入完整的本地保存目录路径");
      return;
    }
    setError(null);
    try {
      const updated = await updateSettings.mutateAsync({ video_save_dir: target });
      setDirInput(updated.video_save_dir);
      setEditingDir(false);
      setNotice(`原视频本地保存目录已更新为：${updated.video_save_dir}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenFolder = async (videoId?: string | null) => {
    setError(null);
    try {
      await openFolder.mutateAsync({ video_id: videoId ?? null });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportWechatItem = async (item: WechatCandidateItem) => {
    if (item.already_imported && item.imported_video_id) {
      openVideo(item.imported_video_id);
      return;
    }
    setError(null);
    setImportingExtId(item.external_id);
    try {
      const created = await importWechat.mutateAsync({
        external_id: item.external_id,
        title: item.full_description || item.title,
        author: item.author,
        url: item.url,
        url_token: item.url_token,
        decode_key: item.decode_key,
        tags: ["微信视频号"],
        auto_transcribe: autoTranscribe,
        auto_ingest: autoTranscribe ? autoIngest : false,
      });
      setNotice(`已开始下载并解密视频号原片：《${created.title}》`);
      await wechatQuery.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingExtId(null);
    }
  };

  const handleImportDouyin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!douyinText.trim()) {
      setError("请先粘贴抖音分享文案或视频链接");
      return;
    }
    setError(null);
    try {
      const parsedTags = parseTagList(douyinTags);
      const created = await importDouyin.mutateAsync({
        text: douyinText.trim(),
        title: douyinTitle.trim() || null,
        tags: parsedTags.length > 0 ? parsedTags : ["抖音"],
        auto_transcribe: autoTranscribe,
        auto_ingest: autoTranscribe ? autoIngest : false,
      });
      setDouyinText("");
      setDouyinTitle("");
      setDouyinTags("");
      setActiveTab(null);
      setNotice(`已开始下载抖音原片：《${created.title}》`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError("请先选择一个视频文件");
      return;
    }
    setError(null);
    try {
      const created = await uploadVideo.mutateAsync({
        file,
        title: title.trim() || undefined,
        tags: tags.trim() || undefined,
        auto_transcribe: autoTranscribe,
        auto_ingest: autoTranscribe ? autoIngest : false,
      });
      setFile(null);
      setTitle("");
      setTags("");
      setActiveTab(null);
      openVideo(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSeek = (sec: number) => {
    if (!videoRef.current) return;
    videoRef.current.currentTime = sec;
    videoRef.current.play().catch(() => {});
  };

  const handleDelete = async (id: string) => {
    if (!confirm("确定要从视频库移除该记录吗？（已归档到本地目录的原片不会被删除）")) {
      return;
    }
    try {
      await deleteVideo.mutateAsync(id);
      if (activeVideoId === id) setActiveVideoId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const currentArchiveDir =
    settingsData?.video_save_dir || wechatQuery.data?.video_save_dir || dirInput;

  return (
    <div className="max-w-6xl mx-auto px-8 pt-40 lg:pt-44 pb-16 space-y-7">
      <header className="holo-card rounded-2xl px-8 py-7 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <h1 className="font-editorial text-[30px] font-semibold tracking-tight text-white">
              短视频库
            </h1>
            <p className="text-[14.5px] text-slate-300 leading-relaxed">
              直采微信视频号与抖音视频，原画自动保存到本地，支持语音逐字稿与一键沉淀知识。
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap shrink-0">
            <div className="relative w-56">
              <Search className="w-4 h-4 text-emerald-300 absolute left-3.5 top-3" />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder="搜标题、作者或台词..."
                className="holo-input w-full pl-10 pr-3.5 py-2.5 text-[13px] rounded-xl"
              />
            </div>

            <button
              type="button"
              onClick={() => toggleTab("wechat")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-semibold border transition-all cursor-pointer ${
                activeTab === "wechat"
                  ? "bg-emerald-400 text-slate-950 border-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.35)]"
                  : "bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 border-emerald-400/40"
              }`}
            >
              <Radio className="w-4 h-4" />
              捕获视频号
            </button>

            <button
              type="button"
              onClick={() => toggleTab("douyin")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-semibold border transition-all cursor-pointer ${
                activeTab === "douyin"
                  ? "bg-fuchsia-400 text-slate-950 border-fuchsia-300 shadow-[0_0_20px_rgba(232,121,249,0.35)]"
                  : "bg-fuchsia-500/15 hover:bg-fuchsia-500/25 text-fuchsia-200 border-fuchsia-400/40"
              }`}
            >
              <Link2 className="w-4 h-4" />
              抖音导入
            </button>

            <button
              type="button"
              onClick={() => toggleTab("upload")}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-semibold transition-all cursor-pointer ${
                activeTab === "upload"
                  ? "bg-cyan-300 text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.35)]"
                  : "bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 shadow-[0_0_18px_rgba(16,185,129,0.28)]"
              }`}
            >
              <Upload className="w-4 h-4" />
              本地上传
            </button>
          </div>
        </div>

        <div className="pt-5 border-t border-sky-200/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px]">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <FolderOpen className="w-4 h-4 text-emerald-300 shrink-0" />
            <span className="text-slate-300 shrink-0">本地保存目录：</span>
            {editingDir ? (
              <div className="flex items-center gap-2 flex-1 max-w-xl">
                <input
                  type="text"
                  value={dirInput}
                  onChange={(e) => setDirInput(e.target.value)}
                  placeholder="请输入本地视频文件夹完整路径"
                  className="holo-input flex-1 px-3.5 py-1.5 text-[13px] rounded-lg"
                />
                <button
                  type="button"
                  onClick={handleSaveArchiveDir}
                  disabled={updateSettings.isPending}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-400 text-slate-950 font-semibold cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  保存
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDir(false);
                    setDirInput(currentArchiveDir || "");
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-slate-300 hover:text-white cursor-pointer"
                >
                  取消
                </button>
              </div>
            ) : (
              <span className="text-emerald-200/95 bg-[#030d18]/75 border border-sky-200/15 px-3 py-1 rounded-lg truncate max-w-xl">
                {currentArchiveDir || "加载中..."}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {!editingDir && (
              <button
                type="button"
                onClick={() => setEditingDir(true)}
                className="px-3 py-1.5 rounded-lg border border-sky-200/20 bg-white/5 hover:bg-white/10 text-slate-200 transition-colors cursor-pointer"
              >
                修改目录
              </button>
            )}
            <button
              type="button"
              onClick={() => handleOpenFolder(null)}
              disabled={openFolder.isPending}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 transition-colors cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              打开本地目录
            </button>
          </div>
        </div>
      </header>

      {error && (
        <div className="text-[13px] text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-xl px-5 py-3.5 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {notice && (
        <div className="text-[13px] text-emerald-100 bg-emerald-950/70 border border-emerald-400/40 rounded-xl px-5 py-3.5 flex items-center justify-between">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeTab && (
        <section className="holo-card rounded-2xl p-7 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-sky-200/15">
            <div className="flex items-center gap-2.5 flex-wrap">
              {(
                [
                  { id: "wechat", label: "微信视频号直采", icon: Radio },
                  { id: "douyin", label: "抖音分享链接", icon: Link2 },
                  { id: "upload", label: "本地视频上传", icon: Upload },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const selected = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-[13px] font-semibold border transition-all cursor-pointer ${
                      selected
                        ? "bg-emerald-500/25 text-white border-emerald-300/60"
                        : "bg-[#040e1a]/60 text-slate-300 border-sky-200/15 hover:text-white"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-5 flex-wrap">
              <label className="inline-flex items-center gap-2 text-[13px] text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoTranscribe}
                  onChange={(e) => setAutoTranscribe(e.target.checked)}
                  className="rounded accent-emerald-400"
                />
                自动语音转写逐字稿
              </label>

              <label
                className={`inline-flex items-center gap-2 text-[13px] cursor-pointer ${
                  autoTranscribe ? "text-slate-200" : "text-slate-500"
                }`}
              >
                <input
                  type="checkbox"
                  checked={autoTranscribe && autoIngest}
                  disabled={!autoTranscribe}
                  onChange={(e) => setAutoIngest(e.target.checked)}
                  className="rounded accent-emerald-400"
                />
                转写后自动沉淀知识
              </label>

              <button
                type="button"
                onClick={() => setActiveTab(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {activeTab === "wechat" && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#04101d]/75 border border-emerald-400/25 rounded-xl px-5 py-4 text-[13px] text-slate-200">
                <div className="space-y-1">
                  <div className="font-semibold text-emerald-300">
                    免证书 · 免系统代理直采（兼容新版电脑微信，不干扰网络代理）
                  </div>
                  <div className="text-slate-300 leading-relaxed">
                    在电脑微信聊天窗口、朋友圈或文件传输助手中点开视频号，下方列表每 5 秒自动刷新并可一键保存原片到本地。
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <input
                    type="text"
                    value={wechatFilter}
                    onChange={(e) => setWechatFilter(e.target.value)}
                    placeholder="过滤标题或作者..."
                    className="holo-input w-44 px-3.5 py-2 text-[13px] rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => wechatQuery.refetch()}
                    disabled={wechatQuery.isFetching}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 font-medium cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${wechatQuery.isFetching ? "animate-spin" : ""}`}
                    />
                    刷新（{filteredWechatItems.length}）
                  </button>
                </div>
              </div>

              {wechatQuery.isLoading ? (
                <div className="py-12 text-center text-[13px] text-slate-300 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-300" />
                  正在扫描本机微信视频号缓存...
                </div>
              ) : wechatQuery.data && !wechatQuery.data.profiles_found ? (
                <div className="py-9 text-center text-[13px] text-amber-200 bg-amber-950/40 border border-amber-400/30 rounded-xl">
                  未检测到本机新版微信缓存目录，请先登录电脑版微信并点开任意一条视频号。
                </div>
              ) : filteredWechatItems.length === 0 ? (
                <div className="py-9 text-center text-[13px] text-slate-300 bg-[#040e1a]/60 rounded-xl border border-sky-200/10">
                  暂未扫描到匹配的视频号记录，请在电脑微信点开视频号后稍等几秒或点击刷新。
                </div>
              ) : (
                <div className="max-h-80 overflow-y-auto space-y-2.5 pr-1">
                  {filteredWechatItems.map((cand) => {
                    const isImportingThis = importingExtId === cand.external_id;
                    return (
                      <div
                        key={cand.external_id}
                        className="flex items-center justify-between gap-4 px-5 py-3.5 rounded-xl bg-[#040e1a]/75 border border-sky-200/15 hover:border-emerald-400/40 transition-colors"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2.5">
                            <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 shrink-0">
                              视频号
                            </span>
                            {cand.author && (
                              <span className="text-[13px] font-medium text-sky-200 shrink-0">
                                {cand.author}
                              </span>
                            )}
                            <span className="text-[14px] font-semibold text-white truncate">
                              {cand.title}
                            </span>
                          </div>
                          <div className="text-[12px] text-slate-400 flex items-center gap-3">
                            {cand.captured_at && (
                              <span>
                                捕获于 {new Date(cand.captured_at).toLocaleString("zh-CN")}
                              </span>
                            )}
                            <span>{cand.decode_key ? "加密视频流" : "直链原片"}</span>
                          </div>
                        </div>

                        {cand.already_imported && cand.imported_video_id ? (
                          <button
                            type="button"
                            onClick={() => openVideo(cand.imported_video_id!)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[13px] font-semibold shrink-0 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            已入库 · 查看
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isImportingThis}
                            onClick={() => handleImportWechatItem(cand)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-[13px] font-semibold disabled:opacity-50 shrink-0 cursor-pointer"
                          >
                            {isImportingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                            {isImportingThis ? "入库中..." : "保存原片并入库"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === "douyin" && (
            <form onSubmit={handleImportDouyin} className="space-y-5">
              <div className="text-[13px] text-slate-300 leading-relaxed bg-[#04101d]/75 border border-fuchsia-400/25 rounded-xl px-5 py-3.5">
                直接粘贴抖音复制的整段分享口令或单条视频链接，自动只读复用本机浏览器的抖音登录状态，下载无水印原片到本地目录。
              </div>

              <div>
                <label className="block text-[13px] text-slate-300 mb-2">
                  抖音分享口令或视频链接
                </label>
                <textarea
                  rows={3}
                  value={douyinText}
                  onChange={(e) => setDouyinText(e.target.value)}
                  placeholder="粘贴抖音分享口令或单条视频链接..."
                  className="holo-input w-full px-4 py-3 text-sm rounded-xl leading-relaxed"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-[13px] text-slate-300 mb-1.5">
                    自定义标题（可选，默认使用原作品标题）
                  </label>
                  <input
                    type="text"
                    value={douyinTitle}
                    onChange={(e) => setDouyinTitle(e.target.value)}
                    placeholder="留空则自动提取作品标题"
                    className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[13px] text-slate-300 mb-1.5">
                    标签（逗号分隔，默认「抖音」）
                  </label>
                  <input
                    type="text"
                    value={douyinTags}
                    onChange={(e) => setDouyinTags(e.target.value)}
                    placeholder="抖音，干货，架构思考"
                    className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={importDouyin.isPending || !douyinText.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-fuchsia-400 to-cyan-400 text-slate-950 text-[13px] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {importDouyin.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  {importDouyin.isPending ? "正在创建下载任务..." : "下载抖音原片并入库"}
                </button>
              </div>
            </form>
          )}

          {activeTab === "upload" && (
            <form onSubmit={handleUpload} className="space-y-5">
              <label className="block border border-dashed border-emerald-400/40 hover:border-emerald-300 rounded-xl p-8 text-center bg-[#040e1a]/65 hover:bg-emerald-500/10 transition-all cursor-pointer">
                <Film className="w-7 h-7 text-emerald-300 mx-auto mb-2.5" />
                <div className="text-[14.5px] font-medium text-white">
                  {file ? `${file.name}（${fmtSize(file.size)}）` : "点击选择本地常见格式视频文件"}
                </div>
                <div className="text-[12.5px] text-slate-400 mt-1.5">
                  原视频将同步归档至上方本地目录，逐字稿自动存入原始资料层
                </div>
                <input
                  type="file"
                  accept=".mp4,.mov,.webm,.mkv,.m4v"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </label>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div>
                  <label className="block text-[13px] text-slate-300 mb-1.5">
                    自定义标题（可选，默认文件名）
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="例如：系统架构落地实战总结"
                    className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-[13px] text-slate-300 mb-1.5">
                    标签（逗号分隔，可选）
                  </label>
                  <input
                    type="text"
                    value={tags}
                    onChange={(e) => setTags(e.target.value)}
                    placeholder="干货，方法论，思维模型"
                    className="holo-input w-full px-4 py-2.5 text-sm rounded-xl"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={uploadVideo.isPending || !file}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 text-[13px] font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {uploadVideo.isPending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  {uploadVideo.isPending
                    ? "上传中..."
                    : autoTranscribe
                      ? "上传保存并转写"
                      : "仅上传并归档原片"}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {loading ? (
        <div className="holo-card rounded-2xl p-14 text-center text-sm text-slate-300">
          正在加载视频库...
        </div>
      ) : videos.length === 0 ? (
        <div className="holo-card rounded-2xl p-16 text-center space-y-3.5">
          <Film className="w-9 h-9 text-emerald-300 mx-auto" />
          <p className="text-base font-semibold text-white">视频库还没有内容</p>
          <p className="text-[13.5px] text-slate-300 leading-relaxed">
            点击上方「捕获视频号」「抖音导入」或「本地上传」，将原片保存到本地目录并自动生成逐字稿。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {videos.map((v) => {
            const badge = STATUS_BADGE[v.status] ?? DEFAULT_BADGE;
            const platform = getPlatformBadge(v.source_platform);
            const busy =
              v.status === "downloading" || v.status === "transcribing" || v.status === "ingesting";
            const touchedPages = v.touched_pages ?? [];
            return (
              <article
                key={v.id}
                onClick={() => openVideo(v.id)}
                className="group holo-card rounded-2xl overflow-hidden hover:border-emerald-300/55 transition-all cursor-pointer flex flex-col"
              >
                <div className="relative aspect-[16/10] bg-[#030b14] overflow-hidden flex items-center justify-center">
                  {v.has_thumb ? (
                    <>
                      <img
                        src={getVideoThumbUrl(v.id)}
                        alt=""
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full object-cover blur-xl opacity-35 scale-110"
                      />
                      <img
                        src={getVideoThumbUrl(v.id)}
                        alt={v.title}
                        className="relative z-10 max-h-full max-w-full object-contain group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    </>
                  ) : (
                    <Film className="w-10 h-10 text-slate-600" />
                  )}

                  <div className="absolute inset-0 z-20 flex items-center justify-center bg-black/20 opacity-0 group-hover:opacity-100 transition-opacity">
                    <div className="w-12 h-12 rounded-full bg-emerald-400/90 text-slate-950 flex items-center justify-center shadow-lg">
                      <Play className="w-5 h-5 ml-0.5 fill-current" />
                    </div>
                  </div>

                  <span
                    className={`absolute top-3 left-3 z-20 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border backdrop-blur-md ${badge.style}`}
                  >
                    {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                    {v.status === "ingested" && <CheckCircle2 className="w-3 h-3" />}
                    {v.status === "failed" && <XCircle className="w-3 h-3" />}
                    {badge.label}
                  </span>

                  <span
                    className={`absolute top-3 right-3 z-20 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border backdrop-blur-md ${platform.style}`}
                  >
                    {platform.label}
                  </span>

                  <span className="absolute bottom-3 right-3 z-20 px-2.5 py-0.5 rounded-md bg-black/75 text-white text-[11.5px]">
                    {v.is_portrait ? "竖屏 · " : ""}
                    {fmtTime(v.duration_sec)}
                  </span>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between space-y-3.5">
                  <div className="space-y-1.5">
                    <h3 className="font-semibold text-[15px] text-white line-clamp-1 group-hover:text-emerald-200 transition-colors">
                      {v.title}
                    </h3>
                    {v.source_author && (
                      <div className="text-[12px] text-sky-300/90 truncate">
                        作者：{v.source_author}
                      </div>
                    )}
                    <p className="text-[12.5px] text-slate-300/85 line-clamp-2 leading-relaxed">
                      {v.transcript_preview ||
                        v.error_message ||
                        (v.status === "downloading"
                          ? "正在下载并归档原画视频到本地目录..."
                          : "原视频已归档本地，可随时播放或点击转写逐字稿")}
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-[12px] text-slate-400 pt-2.5 border-t border-sky-200/10">
                    <span>{fmtSize(v.file_size)}</span>
                    {touchedPages.length > 0 ? (
                      <span className="text-emerald-300 font-medium">
                        已沉淀 {touchedPages.length} 篇知识
                      </span>
                    ) : v.local_archive_path ? (
                      <span className="text-sky-300/85">已存本地原片</span>
                    ) : (
                      <span>
                        {v.created_at ? new Date(v.created_at).toLocaleDateString("zh-CN") : ""}
                      </span>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {activeVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4 lg:p-8"
          onClick={() => setActiveVideoId(null)}
        >
          <div
            className="w-full max-w-6xl h-[86vh] holo-card rounded-2xl overflow-hidden flex flex-col lg:flex-row border-sky-200/35"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lg:w-[48%] bg-[#020810] flex flex-col items-center justify-center relative p-5 border-b lg:border-b-0 lg:border-r border-sky-200/15">
              {activeVideo.status === "downloading" ? (
                <div className="text-center space-y-2.5 text-indigo-200">
                  <Loader2 className="w-8 h-8 animate-spin mx-auto" />
                  <p className="text-sm">正在下载并解密原片到本地...</p>
                </div>
              ) : (
                <video
                  ref={videoRef}
                  key={activeVideo.id}
                  src={getVideoStreamUrl(activeVideo.id)}
                  controls
                  playsInline
                  onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                  className="max-h-full max-w-full rounded-xl shadow-2xl"
                />
              )}
            </div>

            <div className="flex-1 flex flex-col min-h-0 bg-[#061829]/85">
              <div className="p-6 border-b border-sky-200/15 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border shrink-0 ${
                          getPlatformBadge(activeVideo.source_platform).style
                        }`}
                      >
                        {getPlatformBadge(activeVideo.source_platform).label}
                      </span>
                      {activeVideo.source_author && (
                        <span className="text-[12.5px] font-medium text-sky-300 shrink-0">
                          {activeVideo.source_author}
                        </span>
                      )}
                      <h2 className="text-lg font-bold text-white truncate">{activeVideo.title}</h2>
                    </div>
                    <div className="text-[12.5px] text-slate-400 flex items-center gap-3.5">
                      <span>时长 {fmtTime(activeVideo.duration_sec)}</span>
                      <span>
                        分辨率 {activeVideo.width} × {activeVideo.height}
                      </span>
                      <span>大小 {fmtSize(activeVideo.file_size)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveVideoId(null)}
                    className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {activeVideo.local_archive_path && (
                  <div className="text-[12px] bg-[#030d18]/85 border border-sky-200/15 rounded-lg px-3.5 py-2 flex items-center justify-between gap-3">
                    <span className="text-slate-300 truncate">
                      本地原片：{activeVideo.local_archive_path}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOpenFolder(activeVideo.id)}
                      className="text-emerald-300 hover:text-emerald-200 shrink-0 font-medium cursor-pointer"
                    >
                      打开所在文件夹
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => ingestVideo.mutate(activeVideo.id)}
                    disabled={!activeVideo.raw_path || activeVideo.status === "ingesting"}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 text-[12.5px] font-semibold disabled:opacity-45 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {activeVideo.status === "ingested" ? "重新沉淀知识" : "一键沉淀知识"}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      retranscribeVideo.mutate({ videoId: activeVideo.id, autoIngest: false })
                    }
                    disabled={
                      activeVideo.status === "transcribing" || activeVideo.status === "downloading"
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-sky-200/25 bg-white/5 hover:bg-white/10 text-[12.5px] text-sky-100 disabled:opacity-45 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        activeVideo.status === "transcribing" ? "animate-spin" : ""
                      }`}
                    />
                    {activeVideo.raw_path ? "重新转写" : "开始语音转写"}
                  </button>

                  {activeVideo.status !== "downloading" && (
                    <a
                      href={getVideoDownloadUrl(activeVideo.id)}
                      download
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-400/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-[12.5px] text-emerald-200"
                    >
                      <Download className="w-3.5 h-3.5" />
                      导出原片
                    </a>
                  )}

                  <button
                    type="button"
                    onClick={() => handleDelete(activeVideo.id)}
                    className="ml-auto inline-flex items-center gap-1 px-3.5 py-2 rounded-lg border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-[12.5px] text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除
                  </button>
                </div>

                {(activeVideo.touched_pages ?? []).length > 0 && (
                  <div className="flex items-center gap-2 flex-wrap pt-1">
                    <span className="text-[12px] text-slate-400">已沉淀页面：</span>
                    {(activeVideo.touched_pages ?? []).map((p) => (
                      <Link
                        key={p}
                        href={`/wiki?path=${encodeURIComponent(p)}`}
                        onClick={() => setActiveVideoId(null)}
                        className="text-[12px] px-2.5 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 hover:bg-emerald-500/30"
                      >
                        {p}
                      </Link>
                    ))}
                  </div>
                )}

                {activeVideo.error_message && (
                  <div className="text-[12.5px] text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-lg px-3.5 py-2.5">
                    {activeVideo.error_message}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-2.5">
                <div className="text-[13px] font-semibold text-emerald-300 mb-3 flex items-center gap-1.5">
                  <Clock className="w-4 h-4" />
                  带时间戳逐字稿（点击任意一句直接跳转播放）
                </div>

                {activeVideo.status === "transcribing" ? (
                  <div className="py-14 text-center text-sm text-cyan-200 flex flex-col items-center gap-2.5">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    正在提取音轨并识别语音内容...
                  </div>
                ) : (activeVideo.segments ?? []).length > 0 ? (
                  (activeVideo.segments ?? []).map((seg, idx) => {
                    const isActive = currentTime >= seg.start && currentTime <= seg.end + 0.35;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSeek(seg.start)}
                        className={`w-full text-left px-4 py-3 rounded-xl border transition-all flex items-start gap-3.5 cursor-pointer ${
                          isActive
                            ? "bg-emerald-500/20 border-emerald-300/60 text-white shadow-[0_0_16px_rgba(16,185,129,0.18)]"
                            : "bg-[#040e1a]/60 border-sky-200/12 text-slate-200 hover:bg-white/10 hover:border-sky-200/30"
                        }`}
                      >
                        <span
                          className={`shrink-0 text-xs px-2 py-0.5 rounded mt-0.5 ${
                            isActive
                              ? "bg-emerald-400 text-slate-950 font-semibold"
                              : "bg-sky-500/15 text-sky-300"
                          }`}
                        >
                          {fmtTime(seg.start)}
                        </span>
                        <span className="text-[14px] leading-relaxed">{seg.text}</span>
                      </button>
                    );
                  })
                ) : activeVideo.transcript_text ? (
                  <p className="text-sm text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {activeVideo.transcript_text}
                  </p>
                ) : (
                  <div className="py-12 text-center text-[13px] text-slate-400">
                    原视频已归档到本地目录。如需生成带时间戳逐字稿，可点击上方「开始语音转写」。
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
