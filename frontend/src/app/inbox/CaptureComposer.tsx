"use client";

import { useState, type FormEvent } from "react";
import { ArrowUp, FileUp, Globe, Loader2, NotebookPen, Plus, UploadCloud, X } from "lucide-react";
import {
  useCaptureFileMutation,
  useCaptureNoteMutation,
  useCaptureUrlMutation,
} from "@/features/capture/queries";

const TABS = [
  { id: "url", label: "网页链接", icon: Globe },
  { id: "note", label: "随手记录", icon: NotebookPen },
  { id: "file", label: "本地文档", icon: FileUp },
] as const;

export function CaptureComposer({ onCaptured }: { onCaptured: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("url");
  const [url, setUrl] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [urlNote, setUrlNote] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const website = useCaptureUrlMutation();
  const note = useCaptureNoteMutation();
  const upload = useCaptureFileMutation();
  const busy = website.isPending || note.isPending || upload.isPending;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    try {
      if (tab === "url") {
        await website.mutateAsync({ url: url.trim(), note: urlNote.trim() || undefined });
        setUrl("");
        setUrlNote("");
        setShowNote(false);
      } else if (tab === "note") {
        if (!content.trim()) throw new Error("请先写下要保存的内容");
        await note.mutateAsync({ title: title.trim(), content: content.trim() });
        setTitle("");
        setContent("");
      } else {
        if (!file) throw new Error("请先选择文档");
        await upload.mutateAsync(file);
        setFile(null);
      }
      onCaptured();
    } catch (err) {
      setError(err instanceof Error ? err.message : "采集失败，请重试");
    }
  }

  return (
    <form
      aria-label="快速采集"
      onSubmit={submit}
      className="rounded-2xl border border-teal-200/25 bg-[#06192b]/90 p-3 shadow-[0_12px_48px_#02081745] backdrop-blur-xl transition-colors focus-within:border-teal-300/55 @min-[540px]:p-4"
    >
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-1">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              type="button"
              key={id}
              aria-pressed={tab === id}
              onClick={() => { setTab(id); setError(""); }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors @min-[540px]:px-4 ${
                tab === id ? "bg-teal-300/12 font-medium text-teal-200" : "text-slate-400 hover:bg-sky-100/5 hover:text-white"
              }`}
            >
              <Icon size={15} /> {label}
            </button>
          ))}
        </div>
        {tab === "url" && (
          <div className="space-y-2">
            <input
              type="url"
              required
              aria-label="网页地址"
              placeholder="粘贴文章或网页链接…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="holo-input w-full rounded-xl px-4 py-3.5 text-[15px]"
            />
            {showNote && (
              <input
                autoFocus
                aria-label="补充要求"
                placeholder="例如：重点整理这篇文章中的实践方法"
                value={urlNote}
                onChange={(e) => setUrlNote(e.target.value)}
                className="holo-input w-full rounded-xl px-4 py-2.5 text-sm"
              />
            )}
          </div>
        )}
        {tab === "note" && (
          <div className="space-y-2">
            <input
              aria-label="标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="标题（可选）"
              className="holo-input w-full rounded-xl px-4 py-2.5 text-sm"
            />
            <textarea
              aria-label="笔记正文"
              required
              rows={4}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="写下你的想法，或粘贴一段摘录…"
              className="holo-input block w-full resize-y rounded-xl px-4 py-3 text-sm leading-6"
            />
          </div>
        )}
        {tab === "file" && (
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-teal-300/30 bg-black/15 p-5 text-sm text-slate-200 hover:bg-teal-400/5 focus-within:ring-1 focus-within:ring-teal-300">
            <UploadCloud size={22} className="text-teal-300" />
            <span className="max-w-full truncate">{file?.name || "选择本地文档"}</span>
            <span className="text-xs text-slate-400">支持 PDF、Markdown 和纯文本</span>
            <input
              aria-label="选择文档"
              type="file"
              accept=".pdf,.md,.txt,.markdown"
              className="sr-only"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
          </label>
        )}
        {error && <p role="alert" className="text-sm wrap-anywhere text-rose-300">{error}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {tab === "url" && (
            <button
              type="button"
              aria-expanded={showNote}
              onClick={() => { setShowNote(!showNote); setUrlNote(""); }}
              className="inline-flex cursor-pointer items-center gap-1.5 px-2 py-1 text-[13px] text-slate-400 hover:text-teal-200"
            >
              {showNote ? <X size={15} /> : <Plus size={15} />}
              {showNote ? "移除补充要求" : "补充要求"}
            </button>
          )}
          <button
            type="submit"
            className="ml-auto inline-flex cursor-pointer items-center gap-2 rounded-xl bg-linear-to-r from-emerald-300 to-cyan-300 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-[0_0_20px_#2dd4bf25] transition hover:brightness-110 disabled:opacity-60"
          >
            {busy ? "正在采集" : "采集并沉淀"}
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowUp size={16} />}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
