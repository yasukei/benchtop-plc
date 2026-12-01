import {
  NamespaceContext,
  resolveDataTypes,
  resolveNamespaces,
  type DataTypeDeclaration,
  type Program,
} from "@benchtop-plc/compiler";
import { formatType, type TypeTable } from "@benchtop-plc/core";
import { copyTree, generatedIdentifier, interfaceTypes, type ParsingContext } from "./parsing.js";
import { fail, ProjectError } from "./project-errors.js";
import {
  canonicalInitializer,
  containsSpan,
  normalizeType,
  qualifiedTypeText,
  splitProgramWithContext,
  wrapSource,
} from "./text.js";

export interface SplitDataType {
  name: string;
  type: string;
  initialValue?: string;
}

export function parseType(
  parsing: ParsingContext,
  source: string,
  legacyNames = false,
): DataTypeDeclaration {
  const parsed = parsing.dataType(source, legacyNames);
  if (!parsed.ast) throw new ProjectError(parsed.diagnostics[0]!);
  return parsed.ast;
}

export function joinDataType(type: SplitDataType): string {
  return wrapSource(
    type.name,
    `TYPE ${type.name.split(".").at(-1)!} : ${type.type}${type.initialValue === undefined ? "" : ` := ${type.initialValue}`}; END_TYPE\n`,
  );
}

/** Project declarations against which standard or preserved type text is projected to TC6. */
export class DataTypeContext {
  private lookup: NamespaceContext | undefined;
  private readonly blockIds: ReadonlyMap<string, number>;
  private readonly interfaces: TypeTable;

  constructor(
    private readonly parsing: ParsingContext,
    private readonly declarations: readonly DataTypeDeclaration[],
    private readonly namespacePous: readonly Program[],
  ) {
    this.blockIds = new Map(
      namespacePous
        .filter((pou) => pou.kind === "class" || pou.kind === "functionBlock")
        .map((pou, index) => [pou.name.key, index]),
    );
    this.interfaces = interfaceTypes(namespacePous);
  }

  validateInitializers(): void {
    validateTypeInitializers(this.declarations);
  }

  resolveTypes(): TypeTable {
    const { types } = resolveDataTypes(this.declarations, new Map(), this.interfaces);
    this.validateInitializers();
    return types;
  }

  split(source: string, legacyNames = false): SplitDataType {
    const { parsing } = this;
    const ast = parseType(parsing, source, legacyNames);
    const type = this.projectType(source, ast, legacyNames);
    // Slice initializer text by lexer spans, including CRLF sources.
    const initialValue = ast.initializer
      ? canonicalInitializer(source, ast.initializer, [], [], undefined, parsing)
      : undefined;
    return { name: ast.name.name, type, ...(initialValue === undefined ? {} : { initialValue }) };
  }

  private projectType(source: string, ast: DataTypeDeclaration, legacyNames: boolean): string {
    const { parsing } = this;
    if (
      ast.stringLength === undefined &&
      !ast.members &&
      !ast.reference &&
      !ast.array &&
      !ast.values &&
      !ast.subrange
    ) {
      // A simple alias only needs its target's qualified spelling in TC6.
      const lookup = (this.lookup ??= new NamespaceContext([
        ...this.declarations,
        ...this.namespacePous,
      ]));
      const qualify = () => resolveNamespaces([ast], undefined, lookup);
      const previous = lookup.declarations.get(ast.name.key);
      // POU names follow data-type names in the namespace lookup.
      if (previous && "body" in previous) qualify();
      else lookup.withSource(ast, qualify);
      return normalizeType(ast.typeName?.key ?? "INT");
    }

    // Initializers do not change the TC6 base type. Resolve definitions separately
    // so an unresolved initializer can still be exchanged (ADR 0014/0015).
    // Resolving a preserved candidate must leave the standard declarations unchanged.
    const context = this.declarations
      .filter((item) => item.name.key !== ast.name.key)
      .map((item) => copyTree(item));
    context.push(ast);
    // POU declarations supply lookup names. Only the candidate type set needs resolution here.
    resolveNamespaces(
      context,
      undefined,
      new NamespaceContext([...context, ...this.namespacePous]),
    );
    const resolved = resolveDataTypes(
      context.map((item) => ({ ...item, initializer: undefined })),
      this.blockIds,
      this.interfaces,
    );
    const definition = resolved.types.find(
      (item) => item.name.toUpperCase() === ast.name.key,
    )?.definition;
    const wrapperNames = [source, ...resolved.types.map((type) => type.name)];
    if (
      ast.stringLength !== undefined &&
      resolved.diagnostics.some(
        (item) => item.pou === ast.name.name && item.code === "type.invalid-constant",
      )
    )
      fail("project.invalid", `dataType/${ast.name.name}/baseType`);
    let type =
      normalizeType(ast.typeName?.key ?? "INT") +
      (ast.stringLength === undefined ? "" : `[${ast.stringLength}]`);
    if (ast.members) {
      const split = splitProgramWithContext(
        parsing,
        `PROGRAM ${generatedIdentifier("StructSource", ...wrapperNames)} VAR ${ast.members.map((member) => qualifiedTypeText(source, member)).join(" ")} END_VAR END_PROGRAM`,
        resolved.types,
        undefined,
        legacyNames,
      );
      if (!split.value || !ast.members.length || ast.members.some((member) => member.address))
        fail("project.invalid", `dataType/${ast.name.name}/struct`);
      type = `STRUCT ${split.value.variables.map((variable) => `${variable.name} : ${variable.type}${variable.initialValue === undefined ? "" : ` := ${variable.initialValue}`};`).join(" ")} END_STRUCT`;
    }
    if (ast.reference) {
      const split = splitProgramWithContext(
        parsing,
        `PROGRAM ${generatedIdentifier("TypeSource", ...wrapperNames)} VAR ${generatedIdentifier("Value", ...wrapperNames)} : REF_TO ${qualifiedTypeText(source, ast.reference)}; END_VAR END_PROGRAM`,
        resolved.types,
        undefined,
        legacyNames,
      );
      if (!split.value) fail("project.invalid", `dataType/${ast.name.name}/baseType`);
      type = split.value.variables[0]!.type;
    }
    if (ast.array) {
      if (definition?.kind === "alias") type = formatType(definition.type);
      else {
        const split = splitProgramWithContext(
          parsing,
          `PROGRAM ${generatedIdentifier("TypeSource", ...wrapperNames)} VAR ${generatedIdentifier("Value", ...wrapperNames)} : ${qualifiedTypeText(source, ast.array)}; END_VAR END_PROGRAM`,
          resolved.types,
          undefined,
          legacyNames,
        );
        if (!split.value) fail("project.invalid", `dataType/${ast.name.name}/baseType`);
        type = split.value.variables[0]!.type;
      }
    }
    if (ast.values || ast.subrange) {
      if (resolved.diagnostics.some((item) => item.pou === ast.name.name))
        fail("project.invalid", `dataType/${ast.name.name}/baseType`);
      if (definition?.kind === "enumeration")
        type = `${definition.base} (${definition.values.map((item) => `${item.name} := ${item.value}`).join(", ")})`;
      else if (definition?.kind === "subrange")
        type = `${definition.base} (${definition.lower}..${definition.upper})`;
      else fail("project.invalid", `dataType/${ast.name.name}/baseType`);
    }
    return type;
  }
}

function validateTypeInitializers(asts: readonly DataTypeDeclaration[]): void {
  for (const ast of asts) {
    const spans = [
      ast.initializer,
      ...(ast.members ?? []).map((member) => member.initializer),
    ].flatMap((initializer) => (initializer ? [initializer.span] : []));
    if (!spans.length) continue;
    // Check each declaration even when duplicate names are preserved as semantic errors.
    const context = asts.filter((other) => other.name.key !== ast.name.key);
    const { diagnostics } = resolveDataTypes([...context, ast]);
    if (
      diagnostics.some(
        (item) =>
          item.pou === ast.name.name &&
          item.code !== "name.undeclared" &&
          item.code !== "decl.unknown-type" &&
          item.span &&
          spans.some((span) => containsSpan(span, item.span!)),
      )
    )
      fail("project.invalid", `dataType/${ast.name.name}/initialValue`);
  }
}
