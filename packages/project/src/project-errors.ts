import type { Diagnostic } from "@benchtop-plc/core";

export class ProjectError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.code);
  }
}

export class InvalidRepetitionError extends ProjectError {
  constructor() {
    super({
      code: "project.invalid",
      severity: "error",
      args: { path: "arrayValue/repetitionValue" },
    });
  }
}

export function fail(
  code: "project.missing" | "project.unsupported" | "project.invalid",
  path: string,
): never {
  throw new ProjectError({ code, severity: "error", args: { path } });
}

/** Preserve actionable source-limit errors when reconstructing standard XML. */
export function failSourceLimit(diagnostics: readonly Diagnostic[]): void {
  const diagnostic = diagnostics.find(
    (item) => item.code === "syntax.nesting-limit" || item.code === "syntax.tree-depth-limit",
  );
  if (diagnostic) throw new ProjectError(diagnostic);
}
