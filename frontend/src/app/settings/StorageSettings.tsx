import { Database, FileText, Film, FolderOpen, Network, RefreshCw } from "lucide-react";
import type { ApiSchemas } from "@/api/client";
import {
  useHealthQuery, useOpenSettingsFolder, useReindexMutation, useStorageUsageQuery,
} from "@/features/settings/queries";
import { useWikiOverviewQuery } from "@/features/wiki/queries";
import { type EditorProps, Feedback, Field, Section, secondary } from "./Controls";

function bytes(n: number | null) {
  if (n == null) return "暂无数据";
  const index = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return `${Number((n / 1024 ** index).toFixed(1))} ${["B", "KB", "MB", "GB", "TB"][index]}`;
}

function DiskUsage({ usage }: { usage: ApiSchemas["DirectoryUsage"] }) {
  const { size_bytes: size, free_bytes: free, total_bytes: total } = usage;
  const used = total && free != null ? Math.round(100 * (1 - free / total)) : null;
  return (
    <div className="space-y-2 text-xs text-slate-400">
      <div className="flex flex-wrap justify-between gap-2">
        <span>目录文件大小 <strong className="ml-1 font-medium text-slate-200">{bytes(size)}</strong></span>
        {used != null && <span>所在磁盘已用 {used}% · 可用 {bytes(free)} / {bytes(total)}</span>}
      </div>
      {used != null && (
        <div className="h-1.5 overflow-hidden rounded-full bg-sky-200/10">
          <div className={`h-full rounded-full ${used > 90 ? "bg-amber-300" : "bg-linear-to-r from-teal-400 to-cyan-300"}`}
            style={{ width: `${used}%` }} />
        </div>
      )}
    </div>
  );
}

const DIRECTORIES = [
  { kind: "vault", field: "vault_path", title: "知识库目录", hint: "存放原始资料和知识页面。请选择空文件夹或已有知识库。" },
  { kind: "videos", field: "video_save_dir", title: "原视频目录", hint: "存放从视频号、抖音和本地导入的视频原片。" },
] as const;

export function StorageSettings({ saved, value, change, dirty }: EditorProps) {
  const storage = useStorageUsageQuery();
  const open = useOpenSettingsFolder();
  return (
    <>
      {DIRECTORIES.map(({ kind, title, hint, field }) => {
        const changed = saved[field] !== value[field];
        return (
          <Section key={kind} title={title} hint={hint} action={
            <button type="button" className={secondary} disabled={open.isPending || changed}
              aria-label={`打开${title}`} onClick={() => open.mutate(kind)}>
              <FolderOpen size={16} /> 打开文件夹
            </button>
          }>
            <Field label={`${title}路径`} value={value[field]} placeholder="输入本机完整目录路径"
              onChange={(path) => change({ [field]: path })} />
            {changed ? <p className="text-xs text-amber-200">保存后可查看新目录的空间用量。</p>
              : storage.data && <DiskUsage usage={storage.data[kind]} />}
            {open.variables === kind && open.error && <Feedback tone="error">{open.error.message}</Feedback>}
          </Section>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-[13px] text-slate-400">
        {dirty ? <p className="text-amber-200">更换目录不会迁移已有文件。切换知识库后，请前往「系统维护」重建索引。</p>
          : storage.isFetching ? <Feedback tone="info">正在统计本地目录…</Feedback>
          : storage.isError ? <Feedback tone="error">暂无磁盘统计，请检查本地服务。</Feedback>
          : <p>统计已保存目录中的文件，不包含链接指向的外部文件。</p>}
        <button type="button" className={secondary} disabled={storage.isFetching || dirty}
          onClick={() => void storage.refetch()}><RefreshCw size={14} /> 刷新用量</button>
      </div>
    </>
  );
}

export function Maintenance({ version }: { version?: string }) {
  const health = useHealthQuery();
  const overview = useWikiOverviewQuery();
  const reindex = useReindexMutation();
  const online = !health.isError && health.data?.database.ok;
  const stats = [
    { label: "知识页面", value: overview.data?.pages, icon: FileText },
    { label: "知识关联", value: overview.data?.links, icon: Network },
    { label: "收藏视频", value: overview.data?.videos, icon: Film },
  ];
  return (
    <>
      <Section title="运行状态" action={<span className="text-xs text-slate-400">LLM Wiki Assistant {version && `v${version}`}</span>}>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Database size={16} className="text-slate-400" /> 数据库
          {health.isPending ? <Feedback tone="info">正在连接</Feedback>
            : online ? <Feedback tone="success">连接正常</Feedback>
            : <Feedback tone="error">连接异常，请检查本地服务</Feedback>}
        </div>
        <div className="grid grid-cols-3 gap-2 @min-[540px]:gap-4">
          {stats.map(({ label, value, icon: Icon }) => (
            <div key={label} className="rounded-xl border border-sky-200/10 bg-sky-100/5 p-3 @min-[540px]:p-5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300"><Icon size={16} className="text-teal-300" />{label}</div>
              <p className="mt-2 text-xl font-semibold tabular-nums text-white">{overview.isError ? "—" : value?.toLocaleString() ?? "—"}</p>
            </div>
          ))}
        </div>
        {overview.isError && <Feedback tone="error">暂时无法加载知识统计</Feedback>}
      </Section>
      <Section title="重建知识索引" hint="从当前知识库重新读取页面与关联。手动移动文件或更换知识库后使用，不会删除原始资料。">
        <button type="button" className={secondary} disabled={!online || reindex.isPending}
          onClick={() => {
            if (window.confirm("将使用当前已保存的知识库目录重建索引，是否继续？")) reindex.mutate();
          }}>
          <RefreshCw size={15} className={reindex.isPending ? "animate-spin" : ""} />
          {reindex.isPending ? "正在重建…" : "重建索引"}
        </button>
        {reindex.isSuccess && <Feedback tone="success">已同步 {reindex.data.pages} 篇页面和 {reindex.data.links} 条关联。</Feedback>}
        {reindex.isError && <Feedback tone="error">{reindex.error.message}</Feedback>}
      </Section>
    </>
  );
}
