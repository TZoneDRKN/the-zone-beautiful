import { describe, expect, it, vi } from "vitest";
import { DiagnosticsController } from "../src/ui/diagnostics.js";

describe("DiagnosticsController", () => {
  it("shows concise error summary in status bar and deduplicates notifications until cleared", () => {
    const lines: string[] = [];
    const notify = vi.fn();
    const statusBar = {
      text: "",
      tooltip: undefined as string | { readonly value: string } | undefined,
      show: vi.fn(),
      hide: vi.fn(),
      dispose: vi.fn()
    };
    const channel = {
      appendLine: (v: string) => lines.push(v),
      show: vi.fn(),
      dispose: vi.fn()
    };

    const controller = new DiagnosticsController(channel, statusBar, () => false, notify);
    const msg = "C:/repo/index.html:4:2 PARSE_ERROR - Unclosed HTML tag <div>.";

    controller.showError(msg);
    controller.showError(msg);

    expect(statusBar.text).toContain("PARSE_ERROR: Unclosed HTML tag <div>.");
    expect(String(statusBar.tooltip)).toContain("Click to open OutputChannel");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(lines).toHaveLength(2);

    controller.clearStatus();
    controller.showError(msg);
    expect(notify).toHaveBeenCalledTimes(2);
  });
});
