"use client";

interface DiffViewerProps {
  diff: string;
}

export function DiffViewer({ diff }: DiffViewerProps) {
  if (!diff.trim()) {
    return (
      <div className="text-sm text-slate-400 holo-card rounded-2xl p-6 text-center">
        该提交没有文本差异内容。
      </div>
    );
  }

  const lines = diff.split("\n");

  return (
    <div className="font-mono text-[12.5px] leading-6 holo-card rounded-2xl overflow-hidden">
      <div className="overflow-x-auto py-2">
        {lines.map((line, idx) => {
          let rowClass = "flex px-4 whitespace-pre";
          const gutterClass =
            "w-10 shrink-0 select-none text-right pr-3 text-slate-600 text-[11px]";
          if (line.startsWith("diff --git")) {
            rowClass +=
              " bg-emerald-950/50 text-emerald-300 font-semibold mt-2 first:mt-0 py-1.5 border-y border-emerald-500/20";
          } else if (line.startsWith("@@")) {
            rowClass += " bg-cyan-950/45 text-cyan-300 py-0.5";
          } else if (line.startsWith("+") && !line.startsWith("+++")) {
            rowClass += " bg-emerald-500/15 text-emerald-300";
          } else if (line.startsWith("-") && !line.startsWith("---")) {
            rowClass += " bg-rose-500/15 text-rose-300";
          } else if (
            line.startsWith("---") ||
            line.startsWith("+++") ||
            line.startsWith("index ")
          ) {
            rowClass += " text-slate-500";
          } else {
            rowClass += " text-slate-300";
          }
          return (
            <div key={idx} className={rowClass}>
              <span className={gutterClass}>{idx + 1}</span>
              <span>{line || " "}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
