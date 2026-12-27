import type { Metadata } from "next";
import "./globals.css";
import { Sidebar } from "@/components/Sidebar";
import { WorkspaceStage } from "@/components/WorkspaceStage";
import { AppQueryProvider } from "@/providers/AppQueryProvider";

export const metadata: Metadata = {
  title: "完美世界 — 个人知识沉淀工作台",
  description: "个人知识沉淀与短视频管理工作台",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body className="h-screen overflow-hidden flex bg-[#04132c] text-[#e6f4f1] antialiased selection:bg-emerald-500/30 selection:text-emerald-100">
        <AppQueryProvider>
          <Sidebar />
          <WorkspaceStage>{children}</WorkspaceStage>
        </AppQueryProvider>
      </body>
    </html>
  );
}
