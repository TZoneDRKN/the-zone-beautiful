export type LineBreakMode = "preserve" | "collapse" | "expand";

export type Doc =
  | string
  | readonly Doc[]
  | GroupDoc
  | IndentDoc
  | DedentDoc
  | AlignDoc
  | LineDoc
  | IfBreakDoc
  | LineSuffixDoc
  | LineSuffixBoundaryDoc
  | BreakParentDoc
  | FillDoc
  | TrimDoc
  | VerbatimDoc;

export interface GroupDoc {
  readonly type: "group";
  readonly contents: Doc;
  readonly shouldBreak: boolean;
  readonly id?: symbol;
  readonly expandedStates?: readonly Doc[];
}

export interface IndentDoc {
  readonly type: "indent";
  readonly contents: Doc;
}

export interface DedentDoc {
  readonly type: "dedent";
  readonly contents: Doc;
}

export interface AlignDoc {
  readonly type: "align";
  readonly n: number | string;
  readonly contents: Doc;
}

export interface LineDoc {
  readonly type: "line";
  readonly soft?: boolean;
  readonly hard?: boolean;
  readonly literal?: boolean;
}

export interface IfBreakDoc {
  readonly type: "if-break";
  readonly breakContents: Doc;
  readonly flatContents: Doc;
  readonly groupId?: symbol;
}

export interface LineSuffixDoc {
  readonly type: "line-suffix";
  readonly contents: Doc;
}

export interface LineSuffixBoundaryDoc {
  readonly type: "line-suffix-boundary";
}

export interface BreakParentDoc {
  readonly type: "break-parent";
}

export interface FillDoc {
  readonly type: "fill";
  readonly parts: readonly Doc[];
}

export interface TrimDoc {
  readonly type: "trim";
}

export interface VerbatimDoc {
  readonly type: "verbatim";
  readonly text: string;
  /** Keep measuring what follows the last line, instead of taking a fit of the first one as a fit of all. */
  readonly measureRest?: boolean;
}
