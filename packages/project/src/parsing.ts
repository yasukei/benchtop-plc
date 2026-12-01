import type { TypeTable } from "@benchtop-plc/core";
import {
  parsePou,
  NamespaceContext,
  resolveNamespaces,
  parseConfiguration,
  parseDataType,
  type DataTypeDeclaration,
  type Program,
} from "@benchtop-plc/compiler";

/** Valid ST names, unique even against unresolved references in generated wrappers.
 * Conservatively reserve words inside comments and strings too; no parse is needed.
 */
export function generatedIdentifier(base: string, ...sources: string[]): string {
  const used = new Set(
    sources.flatMap((source) => source.toUpperCase().match(/[A-Z_][A-Z_0-9]*/g) ?? []),
  );
  let name = base;
  for (let suffix = 1; used.has(name.toUpperCase()); suffix++) name = `${base}${suffix}`;
  return name;
}

/** Parser results are plain trees. Preserve undefined and non-finite numeric literals too. */
export function copyTree<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => copyTree(item)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value).map(([key, child]: [string, unknown]) => [key, copyTree(child)]),
    ) as T;
  return value;
}

function cachedParser<T>(parse: (source: string, legacyNames: boolean) => T) {
  const results = [new Map<string, T>(), new Map<string, T>()];
  return (source: string, legacyNames = false): T => {
    const cache = results[Number(legacyNames)]!;
    if (!cache.has(source)) cache.set(source, parse(source, legacyNames));
    // Namespace resolution and semantic checks mutate ASTs. Never expose the cached tree.
    return copyTree(cache.get(source)!);
  };
}

/** One operation owns its cache, including the writer's read-back validation.
 * Legacy names use a different lexer grammar and therefore a separate cache.
 */
export class ParsingContext {
  readonly pou = cachedParser(parsePou);
  readonly dataType = cachedParser(parseDataType);
  readonly configuration = cachedParser(parseConfiguration);
}

/** A stable lookup context can replace accepted sources without rewalking other POUs. */
export class ProgramContext {
  readonly lookup = new NamespaceContext([]);
  // Keep qualified ASTs in this lookup. Read-back uses the same parse cache, with its own lookup.
  private readonly asts = new Map<string, Program | DataTypeDeclaration | null>();

  constructor(
    private readonly parsing: ParsingContext,
    sources: readonly string[],
  ) {
    const asts = sources.flatMap((source, index) => {
      const ast = this.ast(source);
      this.lookup.replace(index, ast);
      return ast ? [ast] : [];
    });
    resolveNamespaces(asts, undefined, this.lookup);
  }

  private ast(source: string): Program | DataTypeDeclaration | null {
    if (!this.asts.has(source))
      this.asts.set(source, this.parsing.pou(source).ast ?? this.parsing.dataType(source).ast);
    return this.asts.get(source)!;
  }

  resolve(ast: Program): void {
    this.lookup.withSource(ast, () => resolveNamespaces([ast], undefined, this.lookup));
  }

  replace(index: number, source: string): void {
    const ast = this.ast(source);
    if (ast) this.lookup.withSource(ast, () => resolveNamespaces([ast], undefined, this.lookup));
    // Replacements keep source positions, including holes left by legacy drafts.
    this.lookup.replace(index, ast);
  }
}

export function interfaceTypes(programs: readonly Program[]): TypeTable {
  return programs.flatMap((ast) =>
    ast.kind === "interface"
      ? [
          {
            name: ast.name.name,
            definition: {
              kind: "alias" as const,
              type: { kind: "interface" as const, name: ast.name.key, extends: [] },
            },
            initialValue: null,
          },
        ]
      : [],
  );
}
