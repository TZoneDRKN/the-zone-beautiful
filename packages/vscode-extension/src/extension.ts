import { readFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import {
  ConfigLoader,
  FormatterRegistry,
  IgnoreResolver,
  type LanguageId,
  type LineEdit
} from "@the-zone-beautiful/core";
import {
  applyDefaultFormatterSettings,
  createWorkspaceConfigFile,
  mergeScopedSectionValue,
  V1_FORMATTER_LANGUAGES
} from "./commands.js";
import { provideDocumentEdits, type DocumentAdapter } from "./providers/documentFormatter.js";
import { provideRangeEdits } from "./providers/rangeFormatter.js";
import { WorkspaceQuoteTracker } from "./quoteTracker.js";
import type { VsCodeConfigLike } from "./settings.js";
import { DiagnosticsController } from "./ui/diagnostics.js";

function getExtensionVersion(): string {
  return typeof __EXT_VERSION__ !== "undefined" ? __EXT_VERSION__ : "0.0.0-dev";
}

function getWorkspaceConfig(scope?: vscode.ConfigurationScope): VsCodeConfigLike {
  const cfg = vscode.workspace.getConfiguration("theZoneBeautiful", scope);
  return {
    get<T>(section: string, defaultValue?: T): T | undefined {
      return defaultValue !== undefined ? cfg.get<T>(section, defaultValue) : cfg.get<T>(section);
    },
    inspect<T>(section: string) {
      return cfg.inspect<T>(section);
    }
  };
}

function toDocumentAdapter(
  document: vscode.TextDocument,
  registry: FormatterRegistry
): DocumentAdapter | undefined {
  let lang = document.languageId as LanguageId;
  if (!V1_FORMATTER_LANGUAGES.includes(lang)) {
    return undefined;
  }
  if (lang === "json" && document.uri.scheme === "file") {
    const inferred = registry.inferLanguageId(document.uri.fsPath);
    if (inferred === "jsonc") {
      lang = "jsonc";
    }
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  return {
    uriScheme: document.uri.scheme,
    documentUri: document.uri.toString(),
    ...(document.uri.scheme === "file" ? { filePath: document.uri.fsPath } : {}),
    ...(folder ? { workspaceFolderFsPath: folder.uri.fsPath } : {}),
    languageId: lang,
    text: document.getText()
  };
}

function toVsCodeTextEdits(edits: readonly LineEdit[]): vscode.TextEdit[] {
  return edits.map(
    (e) =>
      new vscode.TextEdit(
        new vscode.Range(e.startLine, e.startChar, e.endLine, e.endChar),
        e.newText
      )
  );
}

let activeDiagnostics: DiagnosticsController | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const registry = new FormatterRegistry();
  let pluginsPromise: Promise<void> | undefined;
  const ensurePluginsRegistered = async (): Promise<void> => {
    if (!pluginsPromise) {
      pluginsPromise = (async () => {
        const [{ jsLanguagePlugin }, { webLanguagePlugins }, { jsonLanguagePlugins }, { createPythonPlugin }] =
          await Promise.all([
            import("@the-zone-beautiful/lang-js"),
            import("@the-zone-beautiful/lang-web"),
            import("@the-zone-beautiful/lang-json"),
            import("@the-zone-beautiful/lang-python")
          ]);
        registry.register(jsLanguagePlugin);
        // The build copies the parser files beside the bundle; they are read on the first Python file.
        const readWasm = (file: string) => readFile(join(context.extensionPath, "dist", file));
        registry.register(
          createPythonPlugin(async () => ({
            runtime: await readWasm("web-tree-sitter.wasm"),
            grammar: await readWasm("tree-sitter-python.wasm")
          }))
        );
        for (const plugin of webLanguagePlugins) {
          registry.register(plugin);
        }
        for (const plugin of jsonLanguagePlugins) {
          registry.register(plugin);
        }
      })();
    }
    await pluginsPromise;
  };

  const configLoader = new ConfigLoader();
  const ignoreResolver = new IgnoreResolver();
  const quoteTracker = new WorkspaceQuoteTracker(context.workspaceState);

  for (const openDoc of vscode.workspace.textDocuments) {
    if (V1_FORMATTER_LANGUAGES.includes(openDoc.languageId as LanguageId)) {
      quoteTracker.recordOpenedDocument(
        openDoc.uri.toString(),
        openDoc.languageId as LanguageId,
        openDoc.getText()
      );
    }
  }

  const outputChannel = vscode.window.createOutputChannel("The Zone Beautiful");
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "theZoneBeautiful.showOutput";
  const diagnostics = new DiagnosticsController(
    outputChannel,
    statusBar,
    () => {
      const doc = vscode.window.activeTextEditor?.document;
      return vscode.workspace
        .getConfiguration("theZoneBeautiful", doc)
        .get<boolean>("debugLogs", false);
    },
    (summary) => {
      const showOutput = vscode.l10n.t("Show Output");
      void vscode.window
        .showWarningMessage(vscode.l10n.t("The Zone Beautiful skipped formatting ({0}).", summary), showOutput)
        .then((choice) => {
          if (choice === showOutput) {
            outputChannel.show(true);
          }
        });
    },
    vscode.l10n.t("(Click to open OutputChannel)")
  );
  activeDiagnostics = diagnostics;
  diagnostics.logInfo(`The Zone Beautiful activated (v${getExtensionVersion()}).`);

  const docSelector: vscode.DocumentFilter[] = V1_FORMATTER_LANGUAGES.map((language) => ({
    language
  }));

  const docFormatter = vscode.languages.registerDocumentFormattingEditProvider(docSelector, {
    async provideDocumentFormattingEdits(document) {
      await ensurePluginsRegistered();
      const adapter = toDocumentAdapter(document, registry);
      if (!adapter) {
        return [];
      }
      const edits = await provideDocumentEdits(adapter, {
        registry,
        configLoader,
        ignoreResolver,
        workspaceConfig: getWorkspaceConfig(document),
        diagnostics,
        quoteTracker
      });
      return toVsCodeTextEdits(edits);
    }
  });

  const rangeFormatter = vscode.languages.registerDocumentRangeFormattingEditProvider(docSelector, {
    async provideDocumentRangeFormattingEdits(document, range) {
      await ensurePluginsRegistered();
      const adapter = toDocumentAdapter(document, registry);
      if (!adapter) {
        return [];
      }
      const startOffset = document.offsetAt(range.start);
      const endOffset = document.offsetAt(range.end);
      const edits = await provideRangeEdits(
        adapter,
        { startOffset, endOffset },
        {
          registry,
          configLoader,
          ignoreResolver,
          workspaceConfig: getWorkspaceConfig(document),
          diagnostics,
          quoteTracker
        }
      );
      return toVsCodeTextEdits(edits);
    }
  });

  const formatDocCmd = vscode.commands.registerCommand(
    "theZoneBeautiful.formatDocument",
    async () => {
      if (!vscode.window.activeTextEditor) {
        return;
      }
      await vscode.commands.executeCommand("editor.action.formatDocument");
    }
  );

  const setDefaultCmd = vscode.commands.registerCommand(
    "theZoneBeautiful.setDefaultFormatter",
    async () => {
      const choice = await vscode.window.showQuickPick(
        [
          { label: vscode.l10n.t("Workspace Settings"), target: "workspace" as const },
          { label: vscode.l10n.t("Global User Settings"), target: "global" as const }
        ],
        { placeHolder: vscode.l10n.t("Where should The Zone Beautiful be set as the default formatter?") }
      );
      if (!choice) {
        return;
      }

      const rootConfig = vscode.workspace.getConfiguration();
      await applyDefaultFormatterSettings(choice.target, async (section, value, isGlobal) => {
        const inspected = rootConfig.inspect<Record<string, unknown>>(section);
        await rootConfig.update(
          section,
          mergeScopedSectionValue(inspected, value as Record<string, unknown>, isGlobal),
          isGlobal ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace
        );
      });
      vscode.window.showInformationMessage(
        vscode.l10n.t("The Zone Beautiful set as default formatter ({0}).", choice.label)
      );
    }
  );

  const createConfigCmd = vscode.commands.registerCommand(
    "theZoneBeautiful.createConfigFile",
    async () => {
      const activeUri = vscode.window.activeTextEditor?.document.uri;
      const folder =
        (activeUri ? vscode.workspace.getWorkspaceFolder(activeUri) : undefined) ??
        vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        vscode.window.showWarningMessage(
          vscode.l10n.t("Open a workspace folder before creating .tzonebeautiful.json.")
        );
        return;
      }

      const res = await createWorkspaceConfigFile(folder.uri.fsPath, async (existingPath) => {
        const overwrite = vscode.l10n.t("Overwrite");
        const pick = await vscode.window.showWarningMessage(
          vscode.l10n.t("{0} already exists. Overwrite it?", existingPath),
          { modal: true },
          overwrite
        );
        return pick === overwrite;
      });

      if (res.written) {
        configLoader.invalidateCache(res.path);
        const doc = await vscode.workspace.openTextDocument(res.path);
        await vscode.window.showTextDocument(doc);
      }
    }
  );

  const showOutputCmd = vscode.commands.registerCommand("theZoneBeautiful.showOutput", () => {
    diagnostics.showOutput();
  });

  const resetQuotesCmd = vscode.commands.registerCommand(
    "theZoneBeautiful.resetQuotePreferences",
    async () => {
      const activeUri = vscode.window.activeTextEditor?.document.uri;
      const folder =
        (activeUri ? vscode.workspace.getWorkspaceFolder(activeUri) : undefined) ??
        vscode.workspace.workspaceFolders?.[0];
      await quoteTracker.resetWorkspace(folder?.uri.fsPath);
      vscode.window.showInformationMessage(
        vscode.l10n.t("The Zone Beautiful: Learned quote preferences cleared for this workspace.")
      );
    }
  );

  const onDocOpen = vscode.workspace.onDidOpenTextDocument((doc) => {
    if (V1_FORMATTER_LANGUAGES.includes(doc.languageId as LanguageId)) {
      quoteTracker.recordOpenedDocument(doc.uri.toString(), doc.languageId as LanguageId, doc.getText());
    }
  });

  const onDocClose = vscode.workspace.onDidCloseTextDocument((doc) => {
    quoteTracker.closeDocument(doc.uri.toString());
  });

  const onDocSave = vscode.workspace.onDidSaveTextDocument((doc) => {
    if (doc.uri.scheme === "file") {
      quoteTracker.invalidateProject(doc.uri.fsPath);
    }
  });

  const configWatcher = vscode.workspace.createFileSystemWatcher("**/.tzonebeautiful.{json,jsonc}");
  const editorConfigWatcher = vscode.workspace.createFileSystemWatcher("**/.editorconfig");
  const onEditorConfigEvent = (uri: vscode.Uri) => {
    configLoader.invalidateCache(uri.fsPath);
  };
  editorConfigWatcher.onDidCreate(onEditorConfigEvent);
  editorConfigWatcher.onDidChange(onEditorConfigEvent);
  editorConfigWatcher.onDidDelete(onEditorConfigEvent);
  configWatcher.onDidCreate((uri) => {
    configLoader.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });
  configWatcher.onDidChange((uri) => {
    configLoader.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });
  configWatcher.onDidDelete((uri) => {
    configLoader.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });

  const ignoreWatcher = vscode.workspace.createFileSystemWatcher("**/.tzonebeautifulignore");
  ignoreWatcher.onDidCreate((uri) => {
    ignoreResolver.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });
  ignoreWatcher.onDidChange((uri) => {
    ignoreResolver.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });
  ignoreWatcher.onDidDelete((uri) => {
    ignoreResolver.invalidateCache(uri.fsPath);
    quoteTracker.invalidateProject();
  });

  const onConfigChange = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("theZoneBeautiful")) {
      configLoader.invalidateCache();
      ignoreResolver.invalidateCache();
      quoteTracker.invalidateProject();
    }
  });

  const onEditorChange = vscode.window.onDidChangeActiveTextEditor(() => {
    diagnostics.clearStatus();
  });

  context.subscriptions.push(
    diagnostics,
    docFormatter,
    rangeFormatter,
    formatDocCmd,
    setDefaultCmd,
    createConfigCmd,
    showOutputCmd,
    resetQuotesCmd,
    onDocOpen,
    onDocClose,
    onDocSave,
    configWatcher,
    editorConfigWatcher,
    ignoreWatcher,
    onConfigChange,
    onEditorChange
  );
}

export function deactivate(): void {
  activeDiagnostics?.dispose();
  activeDiagnostics = undefined;
}
