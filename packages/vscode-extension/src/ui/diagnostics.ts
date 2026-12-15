export interface DiagnosticsSink {
  logDebug(msg: string): void;
  logInfo(msg: string): void;
  logWarning(msg: string): void;
  showError(msg: string): void;
  clearStatus(): void;
}

export interface OutputChannelLike {
  appendLine(value: string): void;
  show(preserveFocus?: boolean): void;
  dispose(): void;
}

export interface StatusBarItemLike {
  text: string;
  tooltip: string | { readonly value: string } | undefined;
  show(): void;
  hide(): void;
  dispose(): void;
}

export class DiagnosticsController implements DiagnosticsSink {
  constructor(
    private readonly channel: OutputChannelLike,
    private readonly statusBar: StatusBarItemLike,
    private readonly isDebugEnabled: () => boolean
  ) {}

  logDebug(msg: string): void {
    if (this.isDebugEnabled()) {
      this.channel.appendLine(`[DEBUG] ${msg}`);
    }
  }

  logInfo(msg: string): void {
    this.channel.appendLine(`[INFO] ${msg}`);
  }

  logWarning(msg: string): void {
    this.channel.appendLine(`[WARN] ${msg}`);
  }

  showError(msg: string): void {
    this.channel.appendLine(`[ERROR] ${msg}`);
    this.statusBar.text = "$(warning) The Zone Beautiful: Error";
    this.statusBar.tooltip = msg;
    this.statusBar.show();
  }

  clearStatus(): void {
    this.statusBar.hide();
    this.statusBar.tooltip = undefined;
  }

  showOutput(): void {
    this.channel.show(true);
  }

  dispose(): void {
    this.statusBar.dispose();
    this.channel.dispose();
  }
}
