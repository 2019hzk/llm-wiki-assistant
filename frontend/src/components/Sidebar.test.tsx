import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Sidebar } from "@/components/Sidebar";
import { settingsKeys } from "@/features/settings/queries";
import { wikiKeys } from "@/features/wiki/queries";

vi.mock("next/navigation", () => ({
  usePathname: () => "/wiki",
  useRouter: () => ({ replace: vi.fn() }),
}));

function renderSidebar() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(settingsKeys.health, { status: "ok", database: { ok: true, message: "ok" } });
  client.setQueryData(wikiKeys.overview, { pages: 36, links: 52, videos: 0, ingested_today: 4 });
  render(
    <QueryClientProvider client={client}>
      <Sidebar username="Alex" />
    </QueryClientProvider>
  );
}

describe("workspace navigation", () => {
  afterEach(() => window.localStorage.clear());

  it("shows the current page, live counts, and the account connection status", () => {
    renderSidebar();
    const nav = within(screen.getByRole("navigation"));
    expect(nav.getAllByRole("heading")).toHaveLength(3);
    expect(nav.getByRole("link", { name: "知识库" }).getAttribute("aria-current")).toBe("page");
    const card = within(screen.getByRole("region", { name: "知识宇宙" }));
    expect(card.getByText("36").closest("a")?.getAttribute("href")).toBe("/wiki");
    expect(card.getByText("52").closest("a")?.getAttribute("href")).toBe("/graph");
    expect(card.getByText("0").closest("a")?.getAttribute("href")).toBe("/videos");
    expect(card.getByText("+4").closest("a")?.getAttribute("href")).toBe("/inbox");
    expect(screen.getByRole("status").textContent).toBe("知识库在线");
  });

  it("keeps navigation and account actions available when folded and restores the width", () => {
    renderSidebar();
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
    const sidebar = screen.getByRole("complementary");
    const originalWidth = sidebar.style.width;
    fireEvent.click(screen.getByRole("button", { name: "折叠侧栏" }));
    expect(sidebar.style.width).toBe("68px");
    expect(screen.queryByRole("separator")).toBeNull();
    expect(within(screen.getByRole("navigation")).getAllByRole("link")).toHaveLength(9);
    expect(screen.getByRole("button", { name: "退出登录" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "展开侧栏" }));
    expect(sidebar.style.width).toBe(originalWidth);
  });
});
