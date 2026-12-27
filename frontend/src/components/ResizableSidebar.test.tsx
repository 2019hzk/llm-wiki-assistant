import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ResizableSidebar } from "@/components/ResizableSidebar";

function renderSidebar() {
  const view = render(<ResizableSidebar>工作空间</ResizableSidebar>);
  const handle = screen.getByRole("separator", { name: "调整侧栏宽度" });
  handle.setPointerCapture = vi.fn();
  return { ...view, handle, sidebar: screen.getByRole("complementary") };
}

describe("ResizableSidebar", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("resizes live, remembers the released width and resets on double click", () => {
    const first = renderSidebar();
    expect(first.sidebar.style.width).toBe("244px");
    fireEvent.pointerDown(first.handle, { pointerId: 1, button: 0, clientX: 246 });
    fireEvent.pointerMove(first.handle, { pointerId: 1, clientX: 302 });
    expect(first.sidebar.style.width).toBe("300px");
    fireEvent.pointerUp(first.handle, { pointerId: 1, clientX: 302 });
    first.unmount();

    const second = renderSidebar();
    expect(second.sidebar.style.width).toBe("300px");
    fireEvent.doubleClick(second.handle);
    expect(second.sidebar.style.width).toBe("244px");
  });

  it("clamps keyboard changes and restores the preference after a window resize", () => {
    vi.stubGlobal("innerWidth", 1200);
    const { handle, sidebar } = renderSidebar();
    fireEvent.keyDown(handle, { key: "Home" });
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(sidebar.style.width).toBe("184px");
    fireEvent.keyDown(handle, { key: "End" });
    expect(sidebar.style.width).toBe("400px");
    vi.stubGlobal("innerWidth", 800);
    fireEvent.resize(window);
    expect(sidebar.style.width).toBe("320px");
    vi.stubGlobal("innerWidth", 1200);
    fireEvent.resize(window);
    expect(sidebar.style.width).toBe("400px");
  });
});
