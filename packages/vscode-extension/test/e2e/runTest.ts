import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const extensionDevelopmentPath = resolve(__dirname, "../../..");
  const extensionTestsPath = resolve(__dirname, "./extension.e2e.test.js");
  const tempRoot = mkdtempSync(join(tmpdir(), "tzb-vscode-e2e-"));
  const userDataDir = join(tempRoot, "user-data");
  const extensionsDir = join(tempRoot, "extensions");
  const workspaceDir = join(tempRoot, "workspace");

  mkdirSync(join(userDataDir, "User"), { recursive: true });
  writeFileSync(
    join(userDataDir, "User", "settings.json"),
    JSON.stringify({
      // Git is not under test, and a git process still running at exit keeps the profile locked.
      "git.enabled": false,
      // The chat view and welcome page take the focus, and a format command then does nothing.
      "chat.disableAIFeatures": true,
      "workbench.secondarySideBar.defaultVisibility": "hidden",
      "workbench.startupEditor": "none"
    }),
    "utf8"
  );
  mkdirSync(extensionsDir, { recursive: true });
  mkdirSync(join(workspaceDir, ".vscode"), { recursive: true });
  writeFileSync(join(workspaceDir, ".tzonebeautifulignore"), "ignored.ts\n", "utf8");
  writeFileSync(
    join(workspaceDir, ".vscode", "settings.json"),
    JSON.stringify(
      {
        "[javascript]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[javascriptreact]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[typescript]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[typescriptreact]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[html]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[css]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[scss]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[sass]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[python]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[json]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" },
        "[jsonc]": { "editor.defaultFormatter": "TZoneDRKN.the-zone-beautiful" }
      },
      null,
      2
    ),
    "utf8"
  );

  try {
    await runTests({
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [
        workspaceDir,
        "--user-data-dir",
        userDataDir,
        "--extensions-dir",
        extensionsDir,
        "--disable-extensions",
        // Startup screens take the focus, and a format command then has no editor to act on.
        "--disable-workspace-trust",
        "--skip-welcome",
        "--skip-release-notes"
      ]
    });
  } finally {
    // Allow Windows Electron helper processes a moment to release lock handles
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1500));
    try {
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      // A residual OS lock must not fail the run, but the leftover has to be visible.
      console.warn(`Temporary profile left behind: ${tempRoot}`);
    }
  }
}

main().catch((err) => {
  console.error("Failed to run VS Code Extension Host E2E tests:", err);
  process.exit(1);
});
