"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  BookOpen,
  Edit3,
  FileCode2,
  FolderOpen,
  Link2,
  Save,
  Search,
  X,
} from "lucide-react";

import { MarkdownView } from "@/components/MarkdownView";
import {
  useUpdateWikiPageMutation,
  useWikiPageQuery,
  useWikiSearchQuery,
  useWikiTreeQuery,
} from "@/features/wiki/queries";

const CATEGORY_LABELS: Record<string, string> = {
  concepts: "核心概念",
  topics: "主题综述",
  entities: "工具与实体",
};

function WikiWorkbenchInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const activePath = searchParams.get("path") || "index.md";

  const [searchInput, setSearchInput] = useState("");
  const [submittedSearch, setSubmittedSearch] = useState("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const { data: tree } = useWikiTreeQuery();
  const {
    data: page,
    isLoading: loadingPage,
    error: pageErrObj,
  } = useWikiPageQuery(activePath);
  const { data: searchResults } = useWikiSearchQuery(submittedSearch);
  const updatePage = useUpdateWikiPageMutation();

  useEffect(() => {
    setEditing(false);
    if (page) setDraft(page.raw_markdown);
  }, [page]);

  const navigateTo = (target: string) => {
    setSubmittedSearch("");
    setSearchInput("");
    router.push(`/wiki?path=${encodeURIComponent(target)}`);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittedSearch(searchInput.trim());
  };

  const handleSave = async () => {
    if (!page) return;
    await updatePage.mutateAsync({ path: page.path, content: draft });
    setEditing(false);
  };

  const sources = Array.isArray(page?.meta?.sources) ? (page.meta.sources as string[]) : [];
  const backlinks = page?.backlinks ?? [];
  const pageError = pageErrObj instanceof Error ? pageErrObj.message : null;

  return (
    <div className="h-screen flex overflow-hidden">
      <div className="w-[300px] shrink-0 bg-[#040d14]/65 backdrop-blur-xl border-r border-emerald-400/18 flex flex-col">
        <form onSubmit={handleSearch} className="p-4 border-b border-emerald-400/15">
          <div className="relative">
            <Search className="w-4 h-4 text-emerald-400 absolute left-3.5 top-3" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                if (!e.target.value.trim()) setSubmittedSearch("");
              }}
              placeholder="检索标题或正文..."
              className="holo-input w-full pl-10 pr-8 py-2.5 text-[14px] rounded-xl"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="清除搜索"
                onClick={() => {
                  setSearchInput("");
                  setSubmittedSearch("");
                }}
                className="absolute right-3 top-3 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </form>

        <div className="flex-1 overflow-y-auto px-3.5 py-4 space-y-6">
          {submittedSearch ? (
            <div className="space-y-2">
              <div className="text-[13px] font-semibold text-emerald-300 px-2">
                匹配结果 ({searchResults?.length ?? 0})
              </div>
              {!searchResults || searchResults.length === 0 ? (
                <div className="text-[14px] text-slate-400 px-2 py-2">未找到匹配页面</div>
              ) : (
                searchResults.map((r) => (
                  <button
                    key={r.path}
                    type="button"
                    onClick={() => navigateTo(r.path)}
                    className="w-full text-left p-3 rounded-xl bg-[#091824]/85 border border-emerald-400/25 hover:border-emerald-400/60 transition-colors cursor-pointer"
                  >
                    <div className="font-semibold text-[14px] text-white">{r.title}</div>
                    <div className="text-[12.5px] text-slate-300 line-clamp-2 mt-1">
                      {r.snippet}
                    </div>
                  </button>
                ))
              )}
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                <div className="text-[13px] font-semibold tracking-wide text-emerald-300/90 px-2.5 pb-1">
                  索引与规范
                </div>
                {[
                  { path: "index.md", label: "Wiki 目录", sub: "INDEX" },
                  { path: "log.md", label: "变更日志", sub: "LOG" },
                  { path: "schema.md", label: "编写规范", sub: "SCHEMA" },
                ].map((item) => {
                  const active = activePath === item.path;
                  return (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => navigateTo(item.path)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl text-[14.5px] transition-all cursor-pointer ${
                        active
                          ? "bg-emerald-500/20 text-white font-semibold border border-emerald-400/45 shadow-[0_0_20px_rgba(16,185,129,0.16)]"
                          : "text-slate-200 border border-transparent hover:bg-white/[0.06] hover:text-white"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <FileCode2
                          className={`w-4 h-4 shrink-0 ${
                            active ? "text-emerald-300" : "text-cyan-400/80"
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </span>
                      <span
                        className={`text-[11px] font-mono px-1.5 py-0.5 rounded ${
                          active
                            ? "bg-emerald-400/20 text-emerald-200"
                            : "text-slate-400 bg-white/[0.04]"
                        }`}
                      >
                        {item.sub}
                      </span>
                    </button>
                  );
                })}
              </div>

              {tree &&
                Object.entries(tree.categories).map(([cat, items]) => (
                  <div key={cat} className="space-y-1.5">
                    <div className="text-[13px] font-semibold tracking-wide text-emerald-300/90 px-2.5 pb-1 flex items-center justify-between">
                      <span>{CATEGORY_LABELS[cat] || cat}</span>
                      <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">
                        {items.length}
                      </span>
                    </div>
                    {items.length === 0 ? (
                      <div className="text-[13.5px] text-slate-400 px-3 py-1.5">暂无页面</div>
                    ) : (
                      items.map((item) => {
                        const active = activePath === item.path;
                        return (
                          <button
                            key={item.path}
                            type="button"
                            onClick={() => navigateTo(item.path)}
                            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[14.5px] transition-all cursor-pointer ${
                              active
                                ? "bg-emerald-500/20 text-white font-semibold border border-emerald-400/45 shadow-[0_0_20px_rgba(16,185,129,0.16)]"
                                : "text-slate-200 border border-transparent hover:bg-white/[0.06] hover:text-white"
                            }`}
                          >
                            <BookOpen
                              className={`w-4 h-4 shrink-0 ${
                                active ? "text-emerald-300" : "text-slate-400"
                              }`}
                            />
                            <span className="truncate">{item.title}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                ))}

              {tree && tree.raw_files.length > 0 && (
                <div className="space-y-1.5 pt-4 border-t border-emerald-400/15">
                  <div className="text-[13px] font-semibold tracking-wide text-amber-300/90 px-2.5 pb-1 flex items-center justify-between">
                    <span>原始资料 (raw)</span>
                    <span className="font-mono text-xs px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/25">
                      {tree.raw_files.length}
                    </span>
                  </div>
                  {tree.raw_files.slice(0, 20).map((rf) => {
                    const active = activePath === rf.path;
                    return (
                      <button
                        key={rf.path}
                        type="button"
                        onClick={() => navigateTo(rf.path)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[14px] transition-all cursor-pointer ${
                          active
                            ? "bg-amber-500/20 text-amber-100 font-semibold border border-amber-400/45"
                            : "text-slate-200 border border-transparent hover:bg-white/[0.06] hover:text-white"
                        }`}
                      >
                        <FolderOpen className="w-4 h-4 shrink-0 text-amber-400" />
                        <span className="truncate">{rf.title}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="flex-1 flex flex-col min-w-0">
        <div className="h-14 px-8 border-b border-emerald-400/15 flex items-center justify-between shrink-0 bg-[#040d14]/60 backdrop-blur-md">
          <div className="flex items-center gap-3 text-[13.5px] truncate">
            <span className="font-mono text-emerald-300 truncate">{activePath}</span>
            {page?.is_raw && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-400/35 text-xs font-medium">
                只读原始层
              </span>
            )}
          </div>

          {page && !page.is_raw && page.path !== "index.md" && page.path !== "log.md" && (
            <div className="flex items-center gap-2.5">
              {editing ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      setDraft(page.raw_markdown);
                    }}
                    className="px-3.5 py-1.5 text-[13px] rounded-lg border border-slate-600 text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    disabled={updatePage.isPending}
                    onClick={handleSave}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 text-[13px] font-semibold rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 disabled:opacity-60 transition-all cursor-pointer"
                  >
                    <Save className="w-4 h-4" />
                    {updatePage.isPending ? "保存中..." : "保存并提交"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[13px] font-medium rounded-lg border border-emerald-400/35 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                >
                  <Edit3 className="w-4 h-4" />
                  编辑
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-10 py-10">
          {loadingPage ? (
            <div className="text-base text-slate-300">加载中...</div>
          ) : pageError ? (
            <div className="text-sm text-rose-300 bg-rose-950/70 border border-rose-500/40 rounded-xl p-4 max-w-2xl">
              {pageError}
            </div>
          ) : page ? (
            editing ? (
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                className="holo-input w-full h-full min-h-[540px] font-mono text-[14.5px] leading-relaxed p-6 rounded-2xl"
              />
            ) : (
              <article className="max-w-[70ch] mx-auto holo-card rounded-2xl p-8 lg:p-10">
                <MarkdownView content={page.body} onNavigateWiki={navigateTo} />
              </article>
            )
          ) : null}
        </div>
      </div>

      <aside className="w-[292px] shrink-0 bg-[#040d14]/65 backdrop-blur-xl border-l border-emerald-400/18 overflow-y-auto p-5 space-y-6 text-[13.5px]">
        <div>
          <h3 className="font-semibold text-[14.5px] text-white mb-3 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-emerald-400" />
            反向链接 ({backlinks.length})
          </h3>
          {backlinks.length > 0 ? (
            <div className="space-y-2.5">
              {backlinks.map((bl) => (
                <button
                  key={bl.path}
                  type="button"
                  onClick={() => navigateTo(bl.path)}
                  className="w-full text-left p-3.5 rounded-xl bg-[#091824]/85 border border-emerald-400/22 hover:border-emerald-400/55 transition-colors cursor-pointer"
                >
                  <div className="font-semibold text-[14px] text-emerald-200">{bl.title}</div>
                  {bl.summary && (
                    <div className="text-[12.5px] text-slate-300 line-clamp-2 mt-1 leading-relaxed">
                      {bl.summary}
                    </div>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-slate-400 text-[13.5px]">暂无其他页面引用当前页。</p>
          )}
        </div>

        {sources.length > 0 && (
          <div>
            <h3 className="font-semibold text-[14.5px] text-white mb-3">原始资料来源</h3>
            <div className="space-y-2">
              {sources.map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => navigateTo(src)}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 hover:bg-amber-500/25 font-mono text-[12.5px] break-all transition-colors cursor-pointer"
                >
                  {src}
                </button>
              ))}
            </div>
          </div>
        )}

        {page?.meta && Object.keys(page.meta).length > 0 && (
          <div>
            <h3 className="font-semibold text-[14.5px] text-white mb-3">页面属性</h3>
            <div className="bg-[#091824]/85 border border-emerald-400/20 rounded-xl p-4 space-y-3 text-[13px]">
              {Object.entries(page.meta)
                .filter(([k]) => k !== "sources")
                .map(([k, v]) => (
                  <div key={k} className="flex flex-col gap-0.5">
                    <span className="text-emerald-300/90 font-mono uppercase text-[11.5px]">
                      {k}
                    </span>
                    <span className="text-slate-100 break-words leading-relaxed">
                      {Array.isArray(v) ? v.join(", ") : String(v)}
                    </span>
                  </div>
                ))}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

export default function WikiPage() {
  return (
    <Suspense fallback={<div className="p-8 text-base text-slate-300">加载知识库...</div>}>
      <WikiWorkbenchInner />
    </Suspense>
  );
}
