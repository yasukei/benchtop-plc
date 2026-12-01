import { check, type GlobalScope } from "@benchtop-plc/compiler";
import type { TypeTable } from "@benchtop-plc/core";
import type { SplitProgram, VariableDeclaration } from "./model.js";
import { generatedIdentifier, type ParsingContext } from "./parsing.js";
import { fail, failSourceLimit } from "./project-errors.js";
import { containsSpan, joinProgram, splitProgramWithContext } from "./text.js";

export function legacyDraft(
  parsing: ParsingContext,
  source: string,
  kind: "pou" | "dataType" | "configuration",
): boolean {
  const parse =
    kind === "pou" ? parsing.pou : kind === "dataType" ? parsing.dataType : parsing.configuration;
  return !parse(source).ast && !!parse(source, true).ast;
}
export function validateQualifiedIdentifier(
  parsing: ParsingContext,
  name: string,
  path: string,
): void {
  for (const segment of name.split(".")) validateIdentifier(parsing, segment, path);
}
export function validateIdentifier(parsing: ParsingContext, name: string, path: string): void {
  const result = splitProgramWithContext(
    parsing,
    `PROGRAM ${name}\nEND_PROGRAM`,
    [],
    undefined,
    true,
  );
  if (!result.value || result.value.name !== name) fail("project.invalid", path);
}

export function globalConstantScope(
  parsing: ParsingContext,
  variables: VariableDeclaration[],
  types: TypeTable,
): GlobalScope | undefined {
  const constants = variables.filter((v) => v.constant);
  const ast = parsing.pou(
    joinProgram({
      kind: "program",
      name: generatedIdentifier(
        "Globals",
        ...constants.flatMap((v) => [v.name, v.type, v.initialValue ?? ""]),
        ...types.map((type) => type.name),
      ),
      body: "",
      variables: constants.map((v) => ({ ...v, section: "localVars" })),
    }),
    true,
  ).ast;
  if (!ast) return undefined;
  const checked = check(ast, new Map(), new Map(), new Map(), types).checked;
  return checked ? { constants: checked.constants, symbols: [], bindings: new Map() } : undefined;
}
export function validateInitializers(
  parsing: ParsingContext,
  program: SplitProgram,
  types: TypeTable,
  globals?: GlobalScope,
): void {
  const parsed = parsing.pou(joinProgram(program), true);
  if (!parsed.ast) {
    failSourceLimit(parsed.diagnostics);
    fail("project.invalid", "pou/interface");
  }
  const ast = parsed.ast;
  // Check declarations together in their POU context; body/name/section errors do not block exchange.
  const result = check(
    { ...ast, body: [] },
    new Map(),
    new Map(),
    new Map(),
    types,
    new Map(),
    globals,
  );
  for (const declaration of ast.declarations) {
    const span = declaration.initializer?.span;
    if (!span) continue;
    // As before, an unresolved declaration type cannot be range-checked yet.
    if (
      result.diagnostics.some(
        (item) =>
          item.code === "decl.unknown-type" &&
          item.span?.line === declaration.typeName.span.line &&
          item.span.column === declaration.typeName.span.column,
      )
    )
      continue;
    if (
      result.diagnostics.some(
        (item) =>
          item.severity === "error" &&
          item.code !== "name.undeclared" &&
          item.code !== "decl.unknown-type" &&
          item.code !== "decl.in-out-initializer" &&
          item.span &&
          containsSpan(span, item.span),
      )
    )
      fail("project.invalid", `variable/${declaration.names[0].name}/initialValue`);
  }
}
