"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AudioLines, Cpu, HardDrive, Palette, Save, Wrench } from "lucide-react";
import type { RuntimeSettings } from "@/api/client";
import { useSettingsQuery, useUpdateSettingsMutation } from "@/features/settings/queries";
import { AppearanceSettings } from "./AppearanceSettings";
import { type Changes, type Values, Feedback, primary, secondary } from "./Controls";
import { ModelSettings, TranscriptionSettings } from "./ModelSettings";
import { Maintenance, StorageSettings } from "./StorageSettings";

const SECTIONS = [
  { id: "model", title: "AI 模型", icon: Cpu, panel: ModelSettings },
  { id: "asr", title: "语音转写", icon: AudioLines, panel: TranscriptionSettings },
  { id: "appearance", title: "外观与声音", icon: Palette, panel: AppearanceSettings },
  { id: "storage", title: "存储管理", icon: HardDrive, panel: StorageSettings },
  { id: "system", title: "系统维护", icon: Wrench, panel: null },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];
type Drafts = Partial<Record<SectionId, Changes>>;

function mergeDraft(initial: Values, draft: Changes, patch: Changes): Changes {
  const next = { ...draft, ...patch };
  for (const key of Object.keys(next) as (keyof Changes)[]) {
    if (initial[key] === next[key]) delete next[key];
  }
  return next;
}

function SettingsCenter({ saved }: { saved: RuntimeSettings }) {
  const [active, setActive] = useState<SectionId>("model");
  const [drafts, setDrafts] = useState<Drafts>({});
  const update = useUpdateSettingsMutation();
  const initial = { ...saved, llm_api_key: "", asr_api_key: "" };
  const draft = drafts[active] ?? {};
  const value = { ...initial, ...draft };
  const dirty = Object.keys(draft).length > 0;
  const unsaved = Object.values(drafts).some((item) => Object.keys(item).length > 0);
  const current = SECTIONS.find((s) => s.id === active)!;
  const Panel = current.panel;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  function change(patch: Changes) {
    update.reset();
    setDrafts((all) => ({ ...all, [active]: mergeDraft(initial, all[active] ?? {}, patch) }));
  }

  function discard() {
    update.reset();
    setDrafts((all) => ({ ...all, [active]: {} }));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || update.isPending) return;
    const changes = Object.fromEntries(Object.entries(draft).map(([key, val]) => [
      key, typeof val === "string" ? val.trim() : val,
    ]));
    update.mutate(changes, {
      onSuccess: () => setDrafts((all) => ({ ...all, [active]: {} })),
    });
  }

  return (
    <>
      <nav aria-label="设置分类" className="flex gap-1 overflow-x-auto rounded-2xl border border-sky-200/15 bg-[#051629]/90 p-1.5 backdrop-blur-xl">
        {SECTIONS.map(({ id, title, icon: Icon }) => {
          const selected = id === active;
          const edited = Object.keys(drafts[id] ?? {}).length > 0;
          return (
            <button
              type="button" key={id} aria-pressed={selected} disabled={update.isPending}
              onClick={() => { setActive(id); update.reset(); }}
              className={`relative inline-flex min-h-11 min-w-max flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 text-sm whitespace-nowrap transition-colors ${
                selected
                  ? "border-teal-300/30 bg-linear-to-r from-teal-400/20 to-cyan-400/10 font-semibold text-teal-100"
                  : "border-transparent text-slate-300 hover:bg-sky-100/5 hover:text-white"
              }`}
            >
              <Icon size={16} className={selected ? "text-teal-300" : "text-slate-400"} />
              {title}
              {edited && <span title="未保存" className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-amber-300"><span className="sr-only">未保存</span></span>}
            </button>
          );
        })}
      </nav>
      {unsaved && (
        <p className="px-1 text-[13px] text-amber-100">
          有未保存的修改 · 切换分类会保留草稿，离开设置页前请分别保存。
        </p>
      )}
      <div className="rounded-2xl border border-sky-200/15 bg-[#071b2e]/95 shadow-xl shadow-slate-950/15 backdrop-blur-xl">
        {Panel ? (
          <form aria-label={current.title} onSubmit={save}>
            <fieldset disabled={update.isPending} className="min-w-0 divide-y divide-sky-200/10">
              <Panel saved={saved} value={value} change={change} dirty={dirty} />
            </fieldset>
            <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-sky-200/10 bg-[#081a2c]/95 px-4 py-4 backdrop-blur-xl @min-[600px]:px-7">
              <div>
                {update.isError ? <Feedback tone="error">{update.error.message}</Feedback>
                  : update.isSuccess ? <Feedback tone="success">{current.title}设置已保存</Feedback>
                  : update.isPending ? <Feedback tone="info">正在保存…</Feedback>
                  : <p className="text-[13px] text-slate-400">{dirty ? "仅保存当前分类" : "暂无待保存的修改"}</p>}
              </div>
              <div className="ml-auto flex gap-2">
                {dirty && <button type="button" className={secondary} onClick={discard} disabled={update.isPending}>撤销修改</button>}
                <button type="submit" className={primary} disabled={!dirty || update.isPending}>
                  <Save size={16} /> 保存设置
                </button>
              </div>
            </footer>
          </form>
        ) : (
          <div className="divide-y divide-sky-200/10"><Maintenance version={saved.version} /></div>
        )}
      </div>
    </>
  );
}

export default function SettingsPage() {
  const { data, isPending, refetch } = useSettingsQuery();
  return (
    <div className="@container mx-auto max-w-[1024px] space-y-5 px-[clamp(12px,3vw,36px)] pt-32 pb-14">
      <header className="space-y-1.5 px-1 text-shadow-md">
        <h1 className="font-editorial text-3xl font-semibold tracking-wide text-white">系统设置</h1>
        <p className="text-sm text-slate-200">管理智能服务、本地资料和工作台偏好。</p>
      </header>
      {data ? <SettingsCenter saved={data} /> : isPending ? <Feedback tone="info">正在读取设置…</Feedback> : (
        <div className="holo-card flex items-center justify-between rounded-2xl p-5">
          <Feedback tone="error">无法读取设置，请检查本地服务。</Feedback>
          <button type="button" className={secondary} onClick={() => void refetch()}>重新加载</button>
        </div>
      )}
    </div>
  );
}
