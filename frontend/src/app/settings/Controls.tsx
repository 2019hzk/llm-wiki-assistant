import { useState, type ReactNode } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import type { RuntimeSettings, SettingsUpdatePayload } from "@/api/client";

export type Values = RuntimeSettings & { llm_api_key: string; asr_api_key: string };
export type Changes = Partial<Pick<Values, keyof Values & keyof SettingsUpdatePayload>>;
export type EditorProps = {
  saved: RuntimeSettings;
  value: Values;
  change: (patch: Changes) => void;
  dirty: boolean;
};

export const secondary = "inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-xl border border-sky-200/20 bg-sky-100/5 px-3.5 py-2 text-[13px] font-medium text-slate-200 transition-colors hover:border-teal-300/35 hover:bg-teal-300/10 hover:text-teal-100 disabled:cursor-not-allowed disabled:opacity-45";
export const primary = "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-linear-to-r from-emerald-300 to-cyan-300 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45";

export function Section({ title, hint, action, children }: {
  title: string; hint?: string; action?: ReactNode; children: ReactNode;
}) {
  return (
    <section className="space-y-4 p-4 @min-[600px]:px-7 @min-[600px]:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">{title}</h2>
          {hint && <p className="mt-1 text-[13px] leading-5 text-slate-400">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Feedback({ tone, children }: {
  tone: "success" | "error" | "info"; children: ReactNode;
}) {
  const color = { success: "text-emerald-300", error: "text-rose-300", info: "text-sky-200" };
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`flex items-center gap-2 text-[13px] wrap-anywhere ${color[tone]}`}>
      {tone === "info" && <Loader2 size={14} className="shrink-0 animate-spin" />}
      {children}
    </p>
  );
}

export function Field({ label, value, onChange, hint, placeholder, secret, required = true, url, maxLength }: {
  label: string; value: string; onChange: (text: string) => void;
  hint?: string; placeholder?: string; secret?: boolean; required?: boolean; url?: boolean; maxLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  const toggle = `${visible ? "隐藏" : "显示"}${label}`;
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="relative">
        <label className="block text-[13px] font-medium text-slate-200">
          {label}
          <input
            className={`holo-input mt-2 block w-full rounded-xl px-3.5 py-2.5 text-sm font-normal text-white placeholder:text-slate-500 ${secret ? "pr-12" : ""}`}
            type={secret && !visible ? "password" : url ? "url" : "text"}
            value={value}
            required={required}
            pattern={url ? "https?://.+" : required ? ".*\\S.*" : undefined}
            title={url ? "请输入以 https:// 或 http:// 开头的接口地址" : undefined}
            maxLength={maxLength}
            placeholder={placeholder}
            autoComplete={secret ? "new-password" : "off"}
            spellCheck={false}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        {secret && (
          <button
            type="button" aria-label={toggle} title={toggle}
            onClick={() => setVisible(!visible)}
            className="absolute right-1 bottom-0 grid h-[42px] w-10 cursor-pointer place-items-center text-slate-400 hover:text-teal-200"
          >
            {visible ? <EyeOff size={17} /> : <Eye size={17} />}
          </button>
        )}
      </div>
      {hint && <p className="text-xs leading-5 text-slate-400">{hint}</p>}
    </div>
  );
}
