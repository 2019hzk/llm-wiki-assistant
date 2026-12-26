"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from "lucide-react";

import {
  getVideoStreamUrl,
  getVideoThumbUrl,
  useDeleteVideoMutation,
  useIngestVideoMutation,
  useRetranscribeVideoMutation,
  useUploadVideoMutation,
  useVideoDetailQuery,
  useVideosQuery,
} from "@/features/videos/queries";

function fmtTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function fmtSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const DEFAULT_BADGE = {
  label: "准备中",
  style: "bg-slate-700/80 text-slate-200 border-slate-500/40",
};

const STATUS_BADGE: Record<string, { label: string; style: string }> = {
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
    label: "沉淀 Wiki 中",
    style: "bg-amber-500/20 text-amber-200 border-amber-400/40",
  },
  ingested: {
    label: "已沉淀 Wiki",
    style: "bg-emerald-500/20 text-emerald-200 border-emerald-400/40",
  },
  failed: {
    label: "处理失败",
    style: "bg-rose-500/20 text-rose-200 border-rose-400/40",
  },
};

export default function VideosPage() {
  const [searchQ, setSearchQ] = useState("");
  const [showUpload, setShowUpload] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState("");
  const [autoIngest, setAutoIngest] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const { data: videos = [], isLoading: loading } = useVideosQuery(searchQ);
  const { data: activeVideo } = useVideoDetailQuery(activeVideoId);

  const uploadVideo = useUploadVideoMutation();
  const deleteVideo = useDeleteVideoMutation();
  const retranscribeVideo = useRetranscribeVideoMutation();
  const ingestVideo = useIngestVideoMutation();

  const openVideo = (id: string) => {
    setCurrentTime(0);
    setActiveVideoId(id);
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
        auto_ingest: autoIngest,
      });
      setFile(null);
      setTitle("");
      setTags("");
      setShowUpload(false);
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
    if (!confirm("确定要删除这个视频及其本地媒体文件吗？")) return;
    try {
      await deleteVideo.mutateAsync(id);
      if (activeVideoId === id) setActiveVideoId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-8 pt-40 lg:pt-44 pb-12 space-y-6">
      <header className="holo-card rounded-2xl px-7 py-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-[11.5px] font-mono font-semibold uppercase tracking-[0.2em] text-emerald-300 mb-1">
            Short Video Library &amp; ASR Sync
          </div>
          <h1 className="font-editorial text-[28px] font-semibold tracking-tight text-white">
            短视频库
          </h1>
          <p className="text-[14px] text-slate-200 mt-1">
            管理微信视频号、抖音及个人短视频素材，自动语音转带时间戳逐字稿并支持一键沉淀到 Wiki。
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="relative w-56">
            <Search className="w-4 h-4 text-emerald-300 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="搜标题或视频台词..."
              className="holo-input w-full pl-9 pr-3 py-2 text-xs rounded-xl"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowUpload((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 hover:from-emerald-300 hover:to-cyan-300 text-slate-950 text-xs font-semibold shadow-[0_0_20px_rgba(16,185,129,0.35)] transition-all cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            上传短视频
          </button>
        </div>
      </header>

      {error && (
        <div className="text-xs text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-xl px-4 py-3 flex items-center justify-between">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showUpload && (
        <form onSubmit={handleUpload} className="holo-card rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">上传短视频素材</h2>
            <button
              type="button"
              onClick={() => setShowUpload(false)}
              className="text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <label className="block border border-dashed border-emerald-400/40 hover:border-emerald-300 rounded-xl p-7 text-center bg-[#040e1a]/65 hover:bg-emerald-500/10 transition-all cursor-pointer">
            <Film className="w-7 h-7 text-emerald-300 mx-auto mb-2" />
            <div className="text-sm font-medium text-white">
              {file ? `${file.name} (${fmtSize(file.size)})` : "点击选择本地 .mp4 / .mov / .webm 视频"}
            </div>
            <div className="text-xs text-slate-400 mt-1">
              视频本体保存在独立媒体目录（不进 Git），逐字稿自动归档至 raw/
            </div>
            <input
              type="file"
              accept=".mp4,.mov,.webm,.mkv,.m4v"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="hidden"
            />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1">自定义标题（可选，默认文件名）</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：架构师聊 AI Agent 落地避坑"
                className="holo-input w-full px-3.5 py-2 text-sm rounded-xl"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">标签（逗号分隔，可选）</label>
              <input
                type="text"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="抖音干货, AI, 思维模型"
                className="holo-input w-full px-3.5 py-2 text-sm rounded-xl"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={autoIngest}
                onChange={(e) => setAutoIngest(e.target.checked)}
                className="rounded accent-emerald-400"
              />
              语音转写完成后，自动调用 LLM 沉淀到 Wiki 知识库
            </label>

            <button
              type="submit"
              disabled={uploadVideo.isPending || !file}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {uploadVideo.isPending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              {uploadVideo.isPending ? "上传中..." : "开始上传并转写"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="holo-card rounded-2xl p-12 text-center text-sm text-slate-300">
          加载视频库中...
        </div>
      ) : videos.length === 0 ? (
        <div className="holo-card rounded-2xl p-14 text-center space-y-3">
          <Film className="w-9 h-9 text-emerald-300 mx-auto" />
          <p className="text-base font-semibold text-white">视频库还没有内容</p>
          <p className="text-xs text-slate-300">
            点击右上角「上传短视频」，导入你的抖音 / 微信视频号干货或个人素材即可自动生成封面与带时间戳逐字稿。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {videos.map((v) => {
            const badge = STATUS_BADGE[v.status] ?? DEFAULT_BADGE;
            const busy =
              v.status === "uploaded" || v.status === "transcribing" || v.status === "ingesting";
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
                    className={`absolute top-2.5 left-2.5 z-20 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium border backdrop-blur-md ${badge.style}`}
                  >
                    {busy && <Loader2 className="w-3 h-3 animate-spin" />}
                    {v.status === "ingested" && <CheckCircle2 className="w-3 h-3" />}
                    {v.status === "failed" && <XCircle className="w-3 h-3" />}
                    {badge.label}
                  </span>

                  <span className="absolute bottom-2.5 right-2.5 z-20 px-2 py-0.5 rounded-md bg-black/75 text-white text-[11px] font-mono">
                    {v.is_portrait ? "竖屏 · " : ""}
                    {fmtTime(v.duration_sec)}
                  </span>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between space-y-2.5">
                  <div>
                    <h3 className="font-semibold text-[14.5px] text-white line-clamp-1 group-hover:text-emerald-200 transition-colors">
                      {v.title}
                    </h3>
                    <p className="text-xs text-slate-300/85 line-clamp-2 mt-1 leading-relaxed">
                      {v.transcript_preview || v.error_message || "等待语音转写生成逐字稿..."}
                    </p>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-sky-200/10">
                    <span className="font-mono">{fmtSize(v.file_size)}</span>
                    {touchedPages.length > 0 ? (
                      <span className="text-emerald-300 font-medium">
                        已沉淀 {touchedPages.length} 篇 Wiki
                      </span>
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
            <div className="lg:w-[48%] bg-[#020810] flex flex-col items-center justify-center relative p-4 border-b lg:border-b-0 lg:border-r border-sky-200/15">
              <video
                ref={videoRef}
                key={activeVideo.id}
                src={getVideoStreamUrl(activeVideo.id)}
                controls
                playsInline
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                className="max-h-full max-w-full rounded-xl shadow-2xl"
              />
            </div>

            <div className="flex-1 flex flex-col min-h-0 bg-[#061829]/85">
              <div className="p-5 border-b border-sky-200/15 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold text-white truncate">{activeVideo.title}</h2>
                    <div className="text-xs text-slate-400 mt-0.5 flex items-center gap-3 font-mono">
                      <span>{fmtTime(activeVideo.duration_sec)}</span>
                      <span>
                        {activeVideo.width}×{activeVideo.height}
                      </span>
                      <span>{fmtSize(activeVideo.file_size)}</span>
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

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => ingestVideo.mutate(activeVideo.id)}
                    disabled={!activeVideo.raw_path || activeVideo.status === "ingesting"}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 text-xs font-semibold disabled:opacity-45 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    {activeVideo.status === "ingested" ? "重新沉淀到 Wiki" : "一键沉淀到 Wiki"}
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      retranscribeVideo.mutate({ videoId: activeVideo.id, autoIngest: false })
                    }
                    disabled={activeVideo.status === "transcribing"}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-sky-200/25 bg-white/5 hover:bg-white/10 text-xs text-sky-100 disabled:opacity-45 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${
                        activeVideo.status === "transcribing" ? "animate-spin" : ""
                      }`}
                    />
                    重新转写
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDelete(activeVideo.id)}
                    className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-rose-400/35 bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-200 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    删除
                  </button>
                </div>

                {(activeVideo.touched_pages ?? []).length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-1">
                    <span className="text-[11px] text-slate-400">已沉淀页面：</span>
                    {(activeVideo.touched_pages ?? []).map((p) => (
                      <Link
                        key={p}
                        href={`/wiki?path=${encodeURIComponent(p)}`}
                        onClick={() => setActiveVideoId(null)}
                        className="text-[11.5px] font-mono px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 hover:bg-emerald-500/30"
                      >
                        {p}
                      </Link>
                    ))}
                  </div>
                )}

                {activeVideo.error_message && (
                  <div className="text-xs text-rose-200 bg-rose-950/75 border border-rose-400/40 rounded-lg px-3 py-2">
                    {activeVideo.error_message}
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-2">
                <div className="text-xs font-semibold text-emerald-300 mb-2 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  带时间戳逐字稿（点击任意一句直接跳转播放）
                </div>

                {activeVideo.status === "transcribing" ? (
                  <div className="py-12 text-center text-sm text-cyan-200 flex flex-col items-center gap-2">
                    <Loader2 className="w-6 h-6 animate-spin" />
                    正在提取音轨并调用语音识别引擎...
                  </div>
                ) : (activeVideo.segments ?? []).length > 0 ? (
                  (activeVideo.segments ?? []).map((seg, idx) => {
                    const isActive = currentTime >= seg.start && currentTime <= seg.end + 0.35;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSeek(seg.start)}
                        className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-start gap-3 cursor-pointer ${
                          isActive
                            ? "bg-emerald-500/20 border-emerald-300/60 text-white shadow-[0_0_16px_rgba(16,185,129,0.18)]"
                            : "bg-[#040e1a]/60 border-sky-200/12 text-slate-200 hover:bg-white/10 hover:border-sky-200/30"
                        }`}
                      >
                        <span
                          className={`shrink-0 font-mono text-xs px-2 py-0.5 rounded mt-0.5 ${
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
                  <div className="py-10 text-center text-xs text-slate-400">
                    暂无逐字稿内容。如刚配置好 ASR API Key，可点击上方「重新转写」。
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
