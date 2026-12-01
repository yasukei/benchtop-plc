import { generatedIdentifier, ParsingContext, ProgramContext } from "./parsing.js";
import { InvalidRepetitionError } from "./project-errors.js";
import {
  check,
  lex,
  resolveNamespaces,
  type ArrayDeclaration,
  type Declaration,
  type Expression,
  type GlobalScope,
  type Identifier,
  type Program,
  type Subrange,
  type TypeSyntax,
} from "@benchtop-plc/compiler";
import {
  MAX_STRING_LENGTH,
  formatType,
  arrayType,
  isIntegerType,
  enumerationType,
  type Diagnostic,
  type SourceSpan,
  type TypeDescriptor,
  type TypeTable,
} from "@benchtop-plc/core";
import type { ProjectResult, SplitProgram, VariableDeclaration } from "./model.js";

/** Convert a compiler span to an offset, including the lexer's CRLF handling. */
function offset(source: string, span: SourceSpan, end = false): number {
  const line = end ? span.endLine : span.line;
  const column = end ? span.endColumn : span.column;
  const lines = source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)!;
  return lines.slice(0, line - 1).reduce((sum, text) => sum + text.length, 0) + column - 1;
}

/** Collect lexical constants without adding inherited variables to standard TC6 elements. */
function inheritedConstants(ast: Program, context: ProgramContext): Declaration[] {
  const seen = new Set([ast.name.key]);
  const ancestors = (base: string | undefined): Declaration[] => {
    if (!base || seen.has(base)) return [];
    seen.add(base);
    const parent = context.lookup.first(base);
    return parent && "body" in parent
      ? [...ancestors(parent.base?.key), ...parent.declarations.filter((d) => d.constant)]
      : [];
  };
  return ancestors(ast.base?.key);
}

/** AST dependencies also work for declarations originating in another source text. */
function identifiers(node: unknown, needed: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if ("key" in node && typeof node.key === "string") needed.add(node.key);
  for (const value of Object.values(node)) identifiers(value, needed);
}

export function splitProgram(
  source: string,
  types: TypeTable = [],
  globals?: GlobalScope,
  legacyNames = false,
  sources: readonly string[] = [],
): ProjectResult<SplitProgram> {
  return splitProgramWithContext(
    new ParsingContext(),
    source,
    types,
    globals,
    legacyNames,
    sources,
  );
}

/** Internal entry point sharing parsed sources across a complete codec operation. */
export function splitProgramWithContext(
  parsing: ParsingContext,
  source: string,
  types: TypeTable = [],
  globals?: GlobalScope,
  legacyNames = false,
  sources: readonly string[] | ProgramContext = [],
): ProjectResult<SplitProgram> {
  const result = parsing.pou(source, legacyNames);
  if (!result.ast) return { value: null, diagnostics: result.diagnostics };
  const { ast } = result;
  const context =
    sources instanceof ProgramContext
      ? sources
      : sources.length
        ? new ProgramContext(parsing, sources)
        : undefined;
  // Semantic errors remain exchangeable; only successful lookups change type references.
  if (context) context.resolve(ast);
  else resolveNamespaces([ast]);
  if (ast.kind === "interface")
    return {
      value: null,
      diagnostics: [
        { code: "project.unsupported", severity: "error", args: { path: "pou/interface-source" } },
      ],
    };
  const inherited = context ? inheritedConstants(ast, context) : [];
  const interfaceError = validateProgramInterface(ast);
  if (interfaceError) return { value: null, diagnostics: [interfaceError] };

  const body = ast.kind === "class" ? "" : programBody(source, ast, ast.kind, legacyNames);
  const variables = splitVariables(parsing, source, ast, inherited, types, globals);
  if (!variables.value) return variables;

  const typeText = new ProgramTypeText(source, ast, inherited, types, globals);
  const variableTypeError = assignVariableTypes(ast, variables.value, typeText);
  if (variableTypeError) return { value: null, diagnostics: [variableTypeError] };
  const resultType = splitReturnType(ast, typeText);
  if (resultType.value === null) return resultType;
  return {
    value: {
      kind: ast.kind === "class" ? "functionBlock" : ast.kind,
      name: ast.name.name,
      ...(resultType.value ? { returnType: resultType.value } : {}),
      variables: variables.value,
      body,
    },
    diagnostics: [],
  };
}

function validateProgramInterface(ast: Program): Diagnostic | undefined {
  const invalidCapacity = (name: string, length: number | undefined): boolean =>
    length !== undefined &&
    (!["STRING", "WSTRING"].includes(name) ||
      !Number.isInteger(length) ||
      length < 1 ||
      length > MAX_STRING_LENGTH);
  const invalidTypeCapacity = (type: TypeSyntax): boolean =>
    invalidCapacity(type.typeName.key, type.stringLength) ||
    !!(type.reference && invalidTypeCapacity(type.reference)) ||
    !!(type.array && invalidTypeCapacity(type.array));
  if (
    ast.declarations.some(invalidTypeCapacity) ||
    !!(ast.resultReference && invalidTypeCapacity(ast.resultReference)) ||
    (ast.resultType && invalidCapacity(ast.resultType.key, ast.resultStringLength))
  )
    return { code: "type.invalid-constant", severity: "error", span: ast.span, args: {} };

  const unsupported = ast.sections?.find(
    (section) =>
      !["VAR", "VAR_INPUT", "VAR_OUTPUT", "VAR_TEMP", "VAR_IN_OUT", "VAR_EXTERNAL"].includes(
        section.name,
      ),
  )?.name;
  return unsupported
    ? { code: "project.unsupported", severity: "error", args: { path: unsupported } }
    : undefined;
}

function programBody(
  source: string,
  ast: Program,
  kind: SplitProgram["kind"],
  legacyNames: boolean,
): string {
  // Lexer tokens supply boundaries without mistaking keywords inside comments for delimiters.
  const { tokens } = lex(source, legacyNames);
  const endVars = tokens!.filter((token) => token.key === "END_VAR");
  const start =
    ast.methods?.at(-1)?.span ??
    endVars.at(-1)?.span ??
    (ast.resultReference ? ast.resultReference.span : undefined) ??
    ast.resultArray?.span ??
    ast.resultSubrange?.span ??
    (ast.resultStringLength !== undefined
      ? tokens!.find((token) => token.key === "]")?.span
      : undefined) ??
    ast.resultType?.span ??
    ast.implements?.at(-1)?.span ??
    ast.base?.span ??
    ast.name.span;
  const end = tokens!.find(
    (token) =>
      token.key ===
      {
        program: "END_PROGRAM",
        function: "END_FUNCTION",
        functionBlock: "END_FUNCTION_BLOCK",
      }[kind],
  )!.span;
  return source.slice(offset(source, start, true), offset(source, end));
}

function splitVariables(
  parsing: ParsingContext,
  source: string,
  ast: Program,
  inherited: Declaration[],
  types: TypeTable,
  globals: GlobalScope | undefined,
): ProjectResult<VariableDeclaration[]> {
  const variables: VariableDeclaration[] = [];
  for (const [position, declaration] of ast.declarations.entries()) {
    if (declaration.address && declaration.names.length !== 1) {
      const diagnostic: Diagnostic = {
        code: "decl.at-multiple-names",
        severity: "error",
        args: {},
        span: declaration.span,
      };
      return { value: null, diagnostics: [diagnostic] };
    }
    let initialValue: string | undefined;
    try {
      initialValue = declaration.initializer
        ? canonicalInitializer(
            source,
            declaration.initializer,
            [...inherited, ...ast.declarations.slice(0, position)],
            types,
            globals,
            parsing,
          )
        : undefined;
    } catch (error) {
      if (!(error instanceof InvalidRepetitionError)) throw error;
      return { value: null, diagnostics: [error.diagnostic] };
    }
    for (const name of declaration.names) {
      variables.push({
        section:
          declaration.section === "VAR_EXTERNAL"
            ? "externalVars"
            : declaration.section === "VAR_INPUT"
              ? "inputVars"
              : declaration.section === "VAR_IN_OUT"
                ? "inOutVars"
                : declaration.section === "VAR_OUTPUT"
                  ? "outputVars"
                  : declaration.section === "VAR_TEMP"
                    ? "tempVars"
                    : "localVars",
        ...(declaration.constant ? { constant: true } : {}),
        ...(declaration.retain ? { retain: true } : {}),
        ...(declaration.nonRetain ? { nonRetain: true } : {}),
        name: name.name,
        type: declaration.reference
          ? ""
          : normalizeType(declaration.typeName.key) +
            (declaration.stringLength === undefined ? "" : `[${declaration.stringLength}]`),
        ...(declaration.address ? { address: declaration.address.text } : {}),
        ...(initialValue === undefined ? {} : { initialValue }),
      });
    }
  }
  return { value: variables, diagnostics: [] };
}

function eraseArrayElement(array: ArrayDeclaration): ArrayDeclaration {
  return {
    ...array,
    typeName: { ...array.typeName, name: "INT", key: "INT" },
    subrange: undefined,
    stringLength: undefined,
    reference: undefined,
    ...(array.array ? { array: eraseArrayElement(array.array) } : {}),
  };
}

class ProgramTypeText {
  constructor(
    private readonly source: string,
    private readonly ast: Program,
    private readonly inherited: Declaration[],
    private readonly types: TypeTable,
    private readonly globals: GlobalScope | undefined,
  ) {}

  private checkRange(
    name: Identifier,
    range: ArrayDeclaration | Subrange,
    key: string,
    constants: Declaration[],
  ) {
    return check(
      {
        ...this.ast,
        kind: "functionBlock",
        resultType: undefined,
        resultArray: undefined,
        resultSubrange: undefined,
        sections: [],
        body: [],
        declarations: [
          ...constants,
          {
            kind: "declaration",
            names: [{ name: key, key, span: name.span }],
            typeName: name,
            ...("dimensions" in range && range.dimensions.includes("*")
              ? { section: "VAR_IN_OUT" as const }
              : {}),
            ...("dimensions" in range ? { array: range } : { subrange: range }),
            span: range.span,
          },
        ],
      },
      new Map(),
      new Map(),
      new Map(),
      this.types,
      new Map(),
      this.globals,
    );
  }

  private restoreArrayText(syntax: ArrayDeclaration, type: TypeDescriptor, before: number): string {
    const array = arrayType(type, this.types)!;
    const element = syntax.array
      ? this.restoreArrayText(syntax.array, array.element, before)
      : syntax.reference
        ? `REF_TO ${this.referenceText(syntax.reference, before)}`
        : normalizeType(syntax.typeName.key) +
          (syntax.stringLength === undefined ? "" : `[${syntax.stringLength}]`) +
          (syntax.subrange
            ? ` (${expressionText(this.source, syntax.subrange.lower.span)}..${expressionText(this.source, syntax.subrange.upper.span)})`
            : "");
    return `ARRAY[${array.dimensions.map((d) => (d === "*" ? "*" : `${d.lower}..${d.upper}`)).join(", ")}] OF ${element}`;
  }

  // Fold limits with earlier constants while leaving unrelated semantic errors exchangeable.
  rangeType(
    name: Identifier,
    range: Subrange | ArrayDeclaration,
    before: number,
  ): string | undefined {
    const { ast, inherited, types } = this;
    const names = new Set([
      ast.name.key,
      ...[...inherited, ...ast.declarations].flatMap((declaration) =>
        declaration.names.map((item) => item.key),
      ),
      ...types.map((type) => type.name.toUpperCase()),
    ]);
    let key = "__RANGE";
    while (names.has(key)) key += "_";
    const needed = new Set<string>();
    identifiers(range, needed);
    // Walk backwards to include transitive dependencies in their original order.
    // Unrelated unresolved constants remain exchangeable semantic errors.
    const constants = [...inherited, ...ast.declarations.slice(0, before)].filter(
      (declaration) => declaration.constant,
    );
    const included: typeof constants = [];
    for (const declaration of constants.toReversed()) {
      if (!declaration.names.some((item) => needed.has(item.key))) continue;
      included.unshift(declaration);
      if (declaration.initializer) identifiers(declaration.initializer, needed);
      if (declaration.subrange) identifiers(declaration.subrange, needed);
    }
    const result = this.checkRange(name, range, key, included);
    const descriptor = result.checked?.symbols.at(-1)?.descriptor;
    // XML readers canonicalize derived names too. Source extensions keep declared spelling.
    if (descriptor) return formatType(descriptor).toUpperCase();
    if ("dimensions" in range && result.diagnostics.some((d) => d.code === "decl.unknown-type")) {
      // Unknown element names are exchangeable semantic errors. Fold only the dimensions.
      const folded = this.checkRange(
        name,
        eraseArrayElement(range),
        key,
        included,
      ).checked?.symbols.at(-1)?.descriptor;
      if (folded) return this.restoreArrayText(range, folded, before);
    }
    return undefined;
  }

  referenceText(syntax: TypeSyntax, before: number): string | undefined {
    if (syntax.reference) {
      const target = this.referenceText(syntax.reference, before);
      return target && `REF_TO ${target}`;
    }
    if (syntax.array || syntax.subrange)
      return this.rangeType(syntax.typeName, (syntax.array ?? syntax.subrange)!, before);
    return (
      normalizeType(syntax.typeName.key) +
      (syntax.stringLength === undefined ? "" : `[${syntax.stringLength}]`)
    );
  }
}

function assignVariableTypes(
  ast: Program,
  variables: VariableDeclaration[],
  typeText: ProgramTypeText,
): Diagnostic | undefined {
  let index = 0;
  for (const [position, declaration] of ast.declarations.entries()) {
    if (declaration.reference) {
      const target = typeText.referenceText(declaration.reference, position);
      if (!target)
        return { code: "project.invalid", severity: "error", args: { path: "pointer/baseType" } };
      for (let n = 0; n < declaration.names.length; n++)
        variables[index + n]!.type = `REF_TO ${target}`;
    }
    if (declaration.subrange || declaration.array) {
      const type = typeText.rangeType(
        declaration.typeName,
        (declaration.array ?? declaration.subrange)!,
        position,
      );
      if (!type) return { code: "project.invalid", severity: "error", args: { path: "subrange" } };
      for (let n = 0; n < declaration.names.length; n++) variables[index + n]!.type = type;
    }
    index += declaration.names.length;
  }
  return undefined;
}

function splitReturnType(
  ast: Program,
  typeText: ProgramTypeText,
): ProjectResult<string | undefined> {
  const referenceResult =
    ast.resultReference && typeText.referenceText(ast.resultReference, ast.declarations.length);
  if (ast.resultReference && !referenceResult)
    return {
      value: null,
      diagnostics: [
        { code: "project.invalid", severity: "error", args: { path: "returnType/pointer" } },
      ],
    };
  const returnType =
    ast.resultType &&
    (ast.resultReference
      ? `REF_TO ${referenceResult}`
      : ast.resultSubrange || ast.resultArray
        ? typeText.rangeType(
            ast.resultType,
            (ast.resultArray ?? ast.resultSubrange)!,
            ast.declarations.length,
          )
        : normalizeType(ast.resultType.key) +
          (ast.resultStringLength === undefined ? "" : `[${ast.resultStringLength}]`));
  if ((ast.resultSubrange || ast.resultArray) && !returnType)
    return {
      value: null,
      diagnostics: [
        { code: "project.invalid", severity: "error", args: { path: "returnType/subrange" } },
      ],
    };
  return { value: returnType, diagnostics: [] };
}

/** Add only missing line separators so canonical imports remain stable on repeated exchanges. */
export function canonicalBody(body: string): string {
  const separated = /^[\r\n]/.test(body) ? body : `\n${body}`;
  return /[\r\n]$/.test(separated) ? separated : `${separated}\n`;
}

/** External files without our source extension receive a canonical declaration section. */
export function joinProgram(program: SplitProgram): string {
  let declarations = "";
  let section: VariableDeclaration["section"] | undefined;
  let constant = false;
  let retain = false,
    nonRetain = false;
  for (const variable of program.variables) {
    if (
      section !== variable.section ||
      constant !== !!variable.constant ||
      retain !== !!variable.retain ||
      nonRetain !== !!variable.nonRetain
    ) {
      if (section) declarations += "END_VAR\n";
      section = variable.section;
      constant = !!variable.constant;
      retain = !!variable.retain;
      nonRetain = !!variable.nonRetain;
      declarations += `${{ externalVars: "VAR_EXTERNAL", localVars: "VAR", inputVars: "VAR_INPUT", outputVars: "VAR_OUTPUT", tempVars: "VAR_TEMP", inOutVars: "VAR_IN_OUT" }[section]}${constant ? " CONSTANT" : ""}${retain ? " RETAIN" : ""}${nonRetain ? " NON_RETAIN" : ""}\n`;
    }
    declarations += `    ${variable.name}${variable.address === undefined ? "" : ` AT ${variable.address}`} : ${variable.type}${variable.initialValue === undefined ? "" : ` := ${variable.initialValue}`};\n`;
  }
  if (section) declarations += "END_VAR";
  const keyword = { program: "PROGRAM", function: "FUNCTION", functionBlock: "FUNCTION_BLOCK" }[
    program.kind
  ];
  return wrapSource(
    program.name,
    `${keyword} ${program.name.split(".").at(-1)!}${program.returnType === undefined ? "" : ` : ${program.returnType}`}${declarations ? `\n${declarations}` : ""}${canonicalBody(program.body)}END_${keyword}\n`,
  );
}

/** Standard TC6 qualified names become one declaration in a namespace wrapper. */
export function wrapSource(name: string, declaration: string): string {
  const segments = name.split(".");
  return segments.length === 1
    ? declaration
    : `NAMESPACE ${segments.slice(0, -1).join(".")}\n${declaration}END_NAMESPACE\n`;
}

export function normalizeType(type: string): string {
  return (
    (
      {
        TIME_OF_DAY: "TOD",
        DATE_AND_TIME: "DT",
        LTIME_OF_DAY: "LTOD",
        LDATE_AND_TIME: "LDT",
      } as Record<string, string>
    )[type] ?? type
  );
}

export function expressionText(source: string, span: SourceSpan): string {
  return source.slice(offset(source, span), offset(source, span, true));
}
/** Replace resolved named type sites while leaving bounds and initializer spelling intact. */
export function qualifiedTypeText(source: string, syntax: TypeSyntax | Declaration): string {
  const edits: { from: number; to: number; name: string }[] = [];
  const visit = (type: TypeSyntax): void => {
    if (type.typeName.key.includes("."))
      edits.push({
        from: offset(source, type.typeName.span),
        to: offset(source, type.typeName.span, true),
        name: type.typeName.name,
      });
    if (type.array) visit(type.array);
    if (type.reference) visit(type.reference);
  };
  visit(syntax);
  const start = offset(source, syntax.span);
  let text = expressionText(source, syntax.span);
  for (const edit of edits.sort((a, b) => b.from - a.from))
    text = text.slice(0, edit.from - start) + edit.name + text.slice(edit.to - start);
  return text;
}

export function containsSpan(outer: SourceSpan, inner: SourceSpan): boolean {
  return (
    (inner.line > outer.line || (inner.line === outer.line && inner.column >= outer.column)) &&
    (inner.endLine < outer.endLine ||
      (inner.endLine === outer.endLine && inner.endColumn <= outer.endColumn))
  );
}

/** Canonical XML spelling preserves repetition and expands repeated groups in source order. */
export function canonicalInitializer(
  source: string,
  node: Expression,
  declarations: Declaration[] = [],
  types: TypeTable = [],
  globals?: GlobalScope,
  parsing = new ParsingContext(),
): string {
  if (node.kind === "structureInitializer")
    return `(${node.members.map((member) => `${member.name.name} := ${canonicalInitializer(source, member.value, declarations, types, globals, parsing)}`).join(", ")})`;
  if (node.kind !== "arrayInitializer") return expressionText(source, node.span);
  const items: string[] = [];
  for (const item of node.items) {
    const values = item.values.map((value) =>
      canonicalInitializer(source, value, declarations, types, globals, parsing),
    );
    if (!item.count) {
      items.push(...values);
      continue;
    }
    const countAst = parsing.pou(
      `PROGRAM ${generatedIdentifier("Initial", source, ...types.map((type) => type.name))} MOVE(${expressionText(source, item.count.span)}); END_PROGRAM`,
      true,
    ).ast;
    if (!countAst) throw new InvalidRepetitionError();
    const statement = countAst.body[0]!;
    if (statement.kind !== "call") throw new InvalidRepetitionError();
    const countExpression = statement.call.args[0]!;
    // Only count dependencies participate, so unrelated semantic errors remain exchangeable.
    const needed = new Set(
      (lex(expressionText(source, item.count.span), true).tokens ?? []).map((t) => t.key),
    );
    const constants: Declaration[] = [];
    for (const declaration of declarations.toReversed()) {
      if (!declaration.constant || !declaration.names.some((n) => needed.has(n.key))) continue;
      constants.unshift(declaration);
      if (declaration.initializer) identifiers(declaration.initializer, needed);
    }
    const checked = check(
      { ...countAst, declarations: constants },
      new Map(),
      new Map(),
      new Map(),
      types,
      new Map(),
      globals,
    );
    const info = checked.checked?.expressions.get(countExpression);
    const count = Number(info?.constant);
    if (
      !info ||
      !isIntegerType(info.dataType) ||
      enumerationType(info.descriptor ?? info.dataType, types) ||
      !Number.isInteger(count) ||
      count < 0 ||
      count > 10000
    )
      throw new InvalidRepetitionError();
    if (values.length === 1) items.push(`${count}(${values[0]})`);
    else for (let i = 0; i < count; i++) items.push(...values);
  }
  return `[${items.join(", ")}]`;
}
