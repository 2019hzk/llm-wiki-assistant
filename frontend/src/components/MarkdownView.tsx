"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownViewProps {
  content: string;
  onNavigateWiki?: (targetPath: string) => void;
}

function preprocessWikilinks(md: string): string {
  return md.replace(
    /\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\]/g,
    (_match, rawTarget: string, label?: string) => {
      const cleanTarget = rawTarget.trim().replace(/\\/g, "/");
      const display = (label || cleanTarget.split("/").pop() || cleanTarget).trim();
      return `[${display}](wiki://${encodeURIComponent(cleanTarget)})`;
    }
  );
}

export function MarkdownView({ content, onNavigateWiki }: MarkdownViewProps) {
  const processed = preprocessWikilinks(content);

  return (
    <div className="wiki-prose max-w-none">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children, ...props }) => {
            if (href && href.startsWith("wiki://")) {
              const target = decodeURIComponent(href.slice("wiki://".length));
              return (
                <button
                  type="button"
                  onClick={() => onNavigateWiki?.(target)}
                  className="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 font-medium text-[0.91em] border border-emerald-400/30 transition-colors cursor-pointer"
                >
                  {children}
                </button>
              );
            }
            if (href && (href.includes("raw/") || href.startsWith("../../raw/"))) {
              const idx = href.indexOf("raw/");
              const rawPath = idx >= 0 ? href.slice(idx) : href;
              return (
                <button
                  type="button"
                  onClick={() => onNavigateWiki?.(rawPath)}
                  className="text-amber-300 underline decoration-amber-400/50 underline-offset-4 hover:text-amber-200 transition-colors cursor-pointer"
                >
                  {children}
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-cyan-400 underline decoration-cyan-500/50 underline-offset-4 hover:text-cyan-300 transition-colors"
                {...props}
              >
                {children}
              </a>
            );
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}
