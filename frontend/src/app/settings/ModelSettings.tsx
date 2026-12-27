import { Check, ChevronDown, Cpu, PlugZap, SlidersHorizontal, Sparkle, Waves } from "lucide-react";
import { useTestConnection } from "@/features/settings/queries";
import { type EditorProps, Feedback, Field, Section, secondary } from "./Controls";

const PROVIDERS = [
  { name: "DeepSeek", mark: "D", color: "text-blue-300", url: "https://api.deepseek.com/v1", plan: "deepseek-chat", worker: "deepseek-chat" },
  { name: "Gemini", mark: <Sparkle size={20} fill="currentColor" />, color: "text-violet-300", url: "https://generativelanguage.googleapis.com/v1beta/openai/", plan: "gemini-2.5-flash", worker: "gemini-2.5-pro" },
  { name: "OpenAI", mark: "O", color: "text-emerald-300", url: "https://api.openai.com/v1", plan: "gpt-4o-mini", worker: "gpt-4o" },
  { name: "Ollama", mark: <Cpu size={20} />, color: "text-sky-200", url: "http://127.0.0.1:11434/v1", plan: "qwen2.5:14b", worker: "qwen2.5:14b" },
  { name: "自定义", mark: <SlidersHorizontal size={19} />, color: "text-amber-200", url: "", plan: "", worker: "" },
];

const normalize = (url: string) => url.trim().replace(/\/+$/, "");
const option = (active: boolean) => `relative flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-left text-sm transition-colors ${
  active ? "border-teal-300/50 bg-teal-300/10 text-teal-100" : "border-sky-200/15 bg-slate-950/30 text-slate-300 hover:bg-white/5"
}`;

function ConnectionTest({ kind, configured, dirty }: {
  kind: "llm" | "asr"; configured: boolean; dirty: boolean;
}) {
  const test = useTestConnection();
  const note = kind === "llm" ? "每个不同的模型发送一条简短请求" : "发送 1 秒静音样本，不使用个人录音";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        {dirty ? <p className="text-sm text-amber-200">先保存本页修改，再测试连接</p>
          : test.isPending ? <Feedback tone="info">正在测试连接…</Feedback>
          : test.isError ? <Feedback tone="error">{test.error.message}</Feedback>
          : test.data ? <Feedback tone={test.data.ok ? "success" : "error"}>{test.data.message}</Feedback>
          : <p className="text-sm text-slate-200">{configured ? "密钥已配置 · 尚未测试" : "尚未配置访问密钥"}</p>}
        <p className="text-xs text-slate-400">{note}，可能产生少量费用。</p>
      </div>
      <button
        type="button" className={secondary} disabled={dirty || !configured || test.isPending}
        onClick={() => test.mutate(kind)}
      >
        <PlugZap size={16} /> 测试连接
      </button>
    </div>
  );
}

export function ModelSettings({ saved, value, change, dirty }: EditorProps) {
  const current = PROVIDERS.find((item) => normalize(item.url) === normalize(value.llm_base_url));
  const changed = normalize(saved.llm_base_url) !== normalize(value.llm_base_url);
  const reuse = saved.has_api_key && !changed;
  return (
    <>
      <Section title="模型服务商" hint="选择预设会填入接口地址和模型名称，也可以手动修改。">
        <ConnectionTest key={String(dirty)} kind="llm" configured={saved.has_api_key} dirty={dirty} />
        <div className="grid grid-cols-2 gap-2.5 @min-[480px]:grid-cols-3 @min-[780px]:grid-cols-5">
          {PROVIDERS.map((item) => {
            const active = current ? current === item : !item.url;
            return (
              <button
                key={item.name} type="button" aria-pressed={active} className={option(active)}
                onClick={() => {
                  if (active) return;
                  change({
                    llm_base_url: item.url, llm_plan_model: item.plan, llm_compile_model: item.worker,
                    llm_api_key: item.name === "Ollama" ? "ollama" : "",
                  });
                }}
              >
                <span aria-hidden="true" className={`grid size-7 shrink-0 place-items-center rounded-lg bg-white/5 text-lg font-bold ${item.color}`}>{item.mark}</span>
                {item.name}
                {active && <Check size={13} className="absolute top-1.5 right-1.5 text-teal-300" />}
              </button>
            );
          })}
        </div>
        <Field label="接口地址" url value={value.llm_base_url} onChange={(llm_base_url) => change({ llm_base_url })}
          placeholder="https://example.com/v1" />
        <Field label="访问密钥" secret value={value.llm_api_key} onChange={(llm_api_key) => change({ llm_api_key })}
          required={!reuse} placeholder={reuse ? `已配置 ${saved.llm_api_key_masked}，留空不更换` : "输入当前服务的密钥"}
          hint={current?.name === "Ollama" ? "本地服务无需鉴权时，可使用占位值 ollama。" : changed ? "更换接口时需重新提供密钥，不会沿用原服务密钥。" : undefined} />
      </Section>
      <Section title="模型分配" hint="可以使用同一个模型，也可以为不同任务分别指定。">
        <div className="grid gap-4 @min-[560px]:grid-cols-2">
          <Field label="知识规划模型" value={value.llm_plan_model} onChange={(llm_plan_model) => change({ llm_plan_model })} placeholder="输入模型名称" />
          <Field label="知识整理与问答模型" value={value.llm_compile_model} onChange={(llm_compile_model) => change({ llm_compile_model })} placeholder="输入模型名称" />
        </div>
      </Section>
    </>
  );
}

export function TranscriptionSettings({ saved, value, change, dirty }: EditorProps) {
  const native = value.asr_provider === "dashscope";
  const changed = saved.asr_provider !== value.asr_provider || normalize(saved.asr_base_url) !== normalize(value.asr_base_url);
  const reuse = saved.has_asr_key && !changed;
  const endpoint = (
    <Field label={native ? "备用转写接口" : "转写接口地址"} url required={!native}
      value={value.asr_base_url} onChange={(asr_base_url) => change({ asr_base_url })}
      placeholder="https://example.com/v1"
      hint={native ? "原生转写失败时，仅对已配置的阿里云百炼兼容地址尝试回退。" : undefined} />
  );
  return (
    <>
      <Section title="转写服务" hint="将视频中的语音整理成带时间标记的文字。">
        <div className="grid gap-3 @min-[530px]:grid-cols-2">
          {(["dashscope", "openai_compat"] as const).map((provider) => {
            const selected = value.asr_provider === provider;
            const dash = provider === "dashscope";
            return (
              <button
                key={provider} type="button" className={option(selected)} aria-pressed={selected}
                onClick={() => {
                  if (selected) return;
                  const original = provider === saved.asr_provider;
                  change({
                    asr_provider: provider, asr_api_key: "",
                    asr_model: original ? saved.asr_model : dash ? "paraformer-realtime-v2" : "whisper-1",
                    asr_base_url: original ? saved.asr_base_url : dash ? "" : "https://api.openai.com/v1",
                  });
                }}
              >
                <Waves size={20} className="text-sky-300" />
                {dash ? "阿里云百炼" : "OpenAI 兼容服务"}
                {selected && <Check className="ml-auto text-teal-300" size={16} />}
              </button>
            );
          })}
        </div>
        {!native && endpoint}
        <Field label="语音识别模型" value={value.asr_model} onChange={(asr_model) => change({ asr_model })} />
        <Field label="语音服务密钥" secret required={!reuse} value={value.asr_api_key}
          onChange={(asr_api_key) => change({ asr_api_key })}
          placeholder={reuse ? `已配置 ${saved.asr_api_key_masked}，留空不更换` : "输入语音服务密钥"}
          hint={changed ? "服务或地址已更改，请填写相应的密钥。" : undefined} />
        {native && (
          <details className="group text-sm text-slate-300">
            <summary className="mb-3 inline-flex cursor-pointer list-none items-center gap-1.5 hover:text-teal-200">
              高级设置 <ChevronDown size={15} className="group-open:rotate-180" />
            </summary>
            {endpoint}
          </details>
        )}
      </Section>
      <Section title="连接测试">
        <ConnectionTest key={String(dirty)} kind="asr" configured={saved.has_asr_key} dirty={dirty} />
      </Section>
    </>
  );
}
