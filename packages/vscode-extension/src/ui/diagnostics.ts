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

function summarizeError(msg: string): string {
  const match = /\b(PARSE_ERROR|CONFIG_ERROR|POST_FORMAT_PARSE_ERROR|COMMENT_INTEGRITY_ERROR|UNSUPPORTED_LANGUAGE|INTERNAL_ERROR)\b(?:\s*[-:]\s*(.*))?/.exec(
    msg
  );
  if (!match) {
    return msg.length > 48 ? `${msg.slice(0, 45)}...` : msg;
  }
  const code = match[1]!;
  const detail = match[2]?.trim();
  const compact = detail ? `${code}: ${detail}` : code;
  return compact.length > 60 ? `${compact.slice(0, 57)}...` : compact;
}

export class DiagnosticsController implements DiagnosticsSink {
  private lastNotifiedError: string | undefined;

  constructor(
    private readonly channel: OutputChannelLike,
    private readonly statusBar: StatusBarItemLike,
    private readonly isDebugEnabled: () => boolean,
    private readonly notifyError?: (summary: string, fullMessage: string) => void,
    private readonly clickHint: string = "(Click to open OutputChannel)"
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
    const summary = summarizeError(msg);
    this.channel.appendLine(`[ERROR] ${msg}`);
    this.statusBar.text = `$(warning) TZB: ${summary}`;
    this.statusBar.tooltip = `${msg}\n${this.clickHint}`;
    this.statusBar.show();
    if (this.notifyError && this.lastNotifiedError !== msg) {
      this.lastNotifiedError = msg;
      this.notifyError(summary, msg);
    }
  }

  clearStatus(): void {
    this.lastNotifiedError = undefined;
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
