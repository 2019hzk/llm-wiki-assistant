"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, Compass, RefreshCw, Sparkles } from "lucide-react";

import type { GraphLink, GraphNode } from "@/api/client";
import { useWikiGraphQuery } from "@/features/wiki/queries";

interface SimNode extends GraphNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
}

const CAT_COLORS: Record<string, { color: string; glow: string; label: string }> = {
  concepts: { color: "#34d399", glow: "rgba(52, 211, 153, 0.55)", label: "核心概念" },
  topics: { color: "#38bdf8", glow: "rgba(56, 189, 248, 0.55)", label: "主题综述" },
  entities: { color: "#fbbf24", glow: "rgba(251, 191, 36, 0.55)", label: "工具与实体" },
};

export default function GraphPage() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simNodesRef = useRef<SimNode[]>([]);
  const linksRef = useRef<GraphLink[]>([]);
  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const draggingNodeRef = useRef<SimNode | null>(null);

  const { data: graphData, isLoading: loading, isFetching, refetch } = useWikiGraphQuery();
  const nodes = useMemo(() => graphData?.nodes ?? [], [graphData]);
  const links = useMemo(() => graphData?.links ?? [], [graphData]);

  const [filterCat, setFilterCat] = useState<string>("all");
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const visibleNodes =
      filterCat === "all" ? nodes : nodes.filter((n) => n.category === filterCat);
    const visibleSet = new Set(visibleNodes.map((n) => n.id));
    const visibleLinks = links.filter(
      (l) => visibleSet.has(l.source) && visibleSet.has(l.target)
    );
    linksRef.current = visibleLinks;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;

    const layoutNodes = () => {
      const rect = canvas.getBoundingClientRect();
      width = rect.width;
      height = rect.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const cx = width * 0.5;
      const cy = height * 0.52;
      const spreadR = Math.min(width, height) * 0.28;

      simNodesRef.current = visibleNodes.map((n, idx) => {
        const angle = (idx / Math.max(1, visibleNodes.length)) * Math.PI * 2;
        return {
          ...n,
          x: cx + Math.cos(angle) * spreadR * (0.65 + (idx % 3) * 0.22),
          y: cy + Math.sin(angle) * spreadR * (0.65 + ((idx + 1) % 3) * 0.22),
          vx: 0,
          vy: 0,
          r: Math.min(18, 7 + Math.sqrt(n.degree + 1) * 3.2),
        };
      });
    };

    layoutNodes();
    const ro = new ResizeObserver(layoutNodes);
    ro.observe(canvas);

    const nodeById = () => {
      const map = new Map<string, SimNode>();
      for (const n of simNodesRef.current) map.set(n.id, n);
      return map;
    };

    const getCanvasPos = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    const hitTest = (x: number, y: number): SimNode | null => {
      const list = simNodesRef.current;
      for (let i = list.length - 1; i >= 0; i--) {
        const n = list[i];
        if (n && Math.hypot(x - n.x, y - n.y) <= n.r + 10) {
          return n;
        }
      }
      return null;
    };

    const onMouseDown = (e: MouseEvent) => {
      const pos = getCanvasPos(e);
      const hit = hitTest(pos.x, pos.y);
      if (hit) {
        draggingNodeRef.current = hit;
        selectedIdRef.current = hit.id;
        setSelectedNode(hit);
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const pos = getCanvasPos(e);
      if (draggingNodeRef.current) {
        draggingNodeRef.current.x = pos.x;
        draggingNodeRef.current.y = pos.y;
        draggingNodeRef.current.vx = 0;
        draggingNodeRef.current.vy = 0;
        canvas.style.cursor = "grabbing";
        return;
      }
      const hit = hitTest(pos.x, pos.y);
      hoveredIdRef.current = hit ? hit.id : null;
      canvas.style.cursor = hit ? "pointer" : "default";
    };

    const onMouseUp = () => {
      draggingNodeRef.current = null;
    };

    canvas.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);

    let tick = 0;

    const render = () => {
      tick += 0.03;
      const list = simNodesRef.current;
      const linkList = linksRef.current;
      const map = nodeById();

      const cx = width * 0.5;
      const cy = height * 0.54;

      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        if (!a || a === draggingNodeRef.current) continue;

        a.vx += (cx - a.x) * 0.0008;
        a.vy += (cy - a.y) * 0.0008;

        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          if (!b) continue;
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy + 25;
          const dist = Math.sqrt(distSq);
          const repulse = 2400 / distSq;
          const fx = (dx / dist) * repulse;
          const fy = (dy / dist) * repulse;
          a.vx += fx;
          a.vy += fy;
          if (b !== draggingNodeRef.current) {
            b.vx -= fx;
            b.vy -= fy;
          }
        }
      }

      for (const lk of linkList) {
        const s = map.get(lk.source);
        const t = map.get(lk.target);
        if (!s || !t) continue;
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const force = (dist - 145) * 0.008;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        if (s !== draggingNodeRef.current) {
          s.vx += fx;
          s.vy += fy;
        }
        if (t !== draggingNodeRef.current) {
          t.vx -= fx;
          t.vy -= fy;
        }
      }

      for (const n of list) {
        if (n === draggingNodeRef.current) continue;
        n.vx *= 0.86;
        n.vy *= 0.86;
        n.x = Math.max(60, Math.min(width - 60, n.x + n.vx));
        n.y = Math.max(150, Math.min(height - 70, n.y + n.vy));
      }

      ctx.clearRect(0, 0, width, height);

      const focusId = hoveredIdRef.current || selectedIdRef.current;
      const connectedToFocus = new Set<string>();
      if (focusId) {
        connectedToFocus.add(focusId);
        for (const lk of linkList) {
          if (lk.source === focusId) connectedToFocus.add(lk.target);
          if (lk.target === focusId) connectedToFocus.add(lk.source);
        }
      }

      for (const lk of linkList) {
        const s = map.get(lk.source);
        const t = map.get(lk.target);
        if (!s || !t) continue;
        const highlighted = !focusId || lk.source === focusId || lk.target === focusId;
        ctx.strokeStyle = highlighted
          ? "rgba(253, 224, 71, 0.72)"
          : "rgba(186, 230, 253, 0.16)";
        ctx.lineWidth = highlighted ? 1.8 : 1.0;
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(t.x, t.y);
        ctx.stroke();
      }

      for (const n of list) {
        const meta = CAT_COLORS[n.category] ?? {
          color: "#a7f3d0",
          glow: "rgba(167, 243, 208, 0.5)",
          label: n.category,
        };
        const isFocus = n.id === focusId;
        const dimmed = focusId !== null && !connectedToFocus.has(n.id);
        const breathe = 0.85 + 0.15 * Math.sin(tick + n.x * 0.02);

        ctx.save();
        ctx.globalAlpha = dimmed ? 0.28 : 1;

        const haloR = n.r * (isFocus ? 3.8 : 2.8) * breathe;
        const grad = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, haloR);
        grad.addColorStop(0, "#ffffff");
        grad.addColorStop(0.32, meta.color);
        grad.addColorStop(0.65, meta.glow);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(n.x, n.y, haloR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r * 0.55, 0, Math.PI * 2);
        ctx.fill();

        if (isFocus) {
          ctx.strokeStyle = "#fef08a";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r + 6, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.font = `${isFocus ? "600 14px" : "500 13px"} "Plus Jakarta Sans", "Noto Sans SC", sans-serif`;
        ctx.textAlign = "center";
        const textW = ctx.measureText(n.title).width;
        const pillX = n.x - textW / 2 - 8;
        const pillY = n.y + n.r + 8;

        ctx.fillStyle = "rgba(4, 18, 34, 0.78)";
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, textW + 16, 24, 8);
        ctx.fill();
        ctx.strokeStyle = isFocus ? "rgba(253, 224, 71, 0.65)" : "rgba(186, 230, 253, 0.25)";
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.fillText(n.title, n.x, pillY + 16);
        ctx.restore();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      canvas.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [nodes, links, filterCat]);

  return (
    <div className="relative h-screen w-full overflow-hidden">
      <div className="absolute top-5 left-6 z-20 flex items-center gap-3 flex-wrap">
        <div className="holo-card rounded-xl px-4 py-2.5 flex items-center gap-3">
          <Compass className="w-4 h-4 text-emerald-300" />
          <span className="text-sm font-semibold text-white">知识星图</span>
          <span className="text-xs font-mono text-emerald-300">
            {nodes.length} 星辰 · {links.length} 双链
          </span>
        </div>

        <div className="holo-card rounded-xl p-1 flex items-center gap-1 text-xs">
          {[
            { id: "all", label: "全部", dot: "bg-white" },
            { id: "concepts", label: "核心概念", dot: "bg-emerald-400" },
            { id: "topics", label: "主题综述", dot: "bg-sky-400" },
            { id: "entities", label: "工具实体", dot: "bg-amber-400" },
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilterCat(c.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                filterCat === c.id
                  ? "bg-emerald-500/25 text-white font-semibold border border-emerald-300/45"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${c.dot}`} />
              {c.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => refetch()}
          className="holo-card rounded-xl px-3 py-2 text-xs text-sky-200 hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          刷新星图
        </button>
      </div>

      <canvas ref={canvasRef} className="w-full h-full block" />

      {!loading && nodes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="holo-card rounded-2xl p-8 max-w-md text-center space-y-3 pointer-events-auto">
            <Sparkles className="w-8 h-8 text-amber-300 mx-auto" />
            <h2 className="text-lg font-semibold text-white">星图等待你的第一颗星辰</h2>
            <p className="text-[13.5px] text-slate-300 leading-relaxed">
              当前知识库还没有已编译的 Wiki 页面。去「采集箱」导入一篇文章、PDF 或笔记，你的知识星宿就会在这里点亮互联！
            </p>
            <Link
              href="/inbox"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 text-xs font-semibold"
            >
              前往采集箱
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}

      {selectedNode && (
        <div className="absolute bottom-6 left-6 z-20 w-80 holo-card rounded-2xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-mono uppercase text-emerald-300">
                {CAT_COLORS[selectedNode.category]?.label || selectedNode.category} ·{" "}
                {selectedNode.degree} 条关联
              </span>
              <h3 className="text-base font-bold text-white mt-0.5">{selectedNode.title}</h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedNode(null);
                selectedIdRef.current = null;
              }}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              关闭
            </button>
          </div>

          <p className="text-xs text-slate-300 leading-relaxed line-clamp-3">
            {selectedNode.summary || "暂无摘要"}
          </p>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] font-mono text-slate-400 truncate max-w-[160px]">
              {selectedNode.path}
            </span>
            <Link
              href={`/wiki?path=${encodeURIComponent(selectedNode.path)}`}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-300/40 text-xs font-semibold text-emerald-200 transition-colors"
            >
              阅读全文
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
