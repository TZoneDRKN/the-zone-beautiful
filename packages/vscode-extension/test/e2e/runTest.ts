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

  mkdirSync(userDataDir, { recursive: true });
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
        "--disable-extensions"
      ]
    });
  } finally {
    // Allow Windows Electron helper processes a moment to release lock handles
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 1500));
    try {
      rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch {
      // Ignore residual OS lock errors on temp profile cleanup
    }
  }
}

main().catch((err) => {
  console.error("Failed to run VS Code Extension Host E2E tests:", err);
  process.exit(1);
});
