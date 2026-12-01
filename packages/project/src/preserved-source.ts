import type { GlobalScope } from "@benchtop-plc/compiler";
import type { Diagnostic, TypeTable } from "@benchtop-plc/core";
import {
  ConfigurationError,
  joinConfiguration,
  sameConfiguration,
  splitConfiguration,
  type ConfigurationStructure,
} from "./configuration.js";
import type { DataTypeContext } from "./data-type-text.js";
import type { SplitProgram } from "./model.js";
import { ProgramContext, type ParsingContext } from "./parsing.js";
import { fail, ProjectError } from "./project-errors.js";
import { legacyDraft } from "./source-validation.js";
import { splitProgramWithContext } from "./text.js";

function warnStaleSource(diagnostics: Diagnostic[]): void {
  diagnostics.push({ code: "project.stale-source", severity: "warning", args: {} });
}

export function acceptDataTypeSource(
  parsing: ParsingContext,
  context: DataTypeContext,
  standard: string,
  preserved: string | undefined,
  diagnostics: Diagnostic[],
): string {
  if (preserved !== undefined && legacyDraft(parsing, preserved, "dataType")) return preserved;
  if (legacyDraft(parsing, standard, "dataType")) return standard;

  // Normalize folded enum values and bounds before comparing preserved source.
  const normalized = context.split(standard);
  if (preserved === standard) return standard;
  if (preserved !== undefined) {
    try {
      if (JSON.stringify(context.split(preserved)) === JSON.stringify(normalized)) return preserved;
    } catch (error) {
      if (!(error instanceof ProjectError)) throw error;
    }
    warnStaleSource(diagnostics);
  }
  return standard;
}

export interface ProgramSource {
  split: SplitProgram;
  source: string;
  preserved: string | undefined;
}

export function acceptProgramSources(
  parsing: ParsingContext,
  programs: ProgramSource[],
  otherSources: string[],
  types: TypeTable,
  globals: GlobalScope | undefined,
  diagnostics: Diagnostic[],
): void {
  const context = new ProgramContext(parsing, [...programs.map((p) => p.source), ...otherSources]);
  const byName = new Map<string, number>();
  programs.forEach(({ split }, index) => {
    const key = split.name.toUpperCase();
    if (!byName.has(key)) byName.set(key, index);
  });

  const accept = (index: number): void => {
    const record = programs[index]!;
    const { split, preserved: source } = record;
    if (source === undefined) return;
    const parsed = splitProgramWithContext(parsing, source, types, globals, false, context);
    const comparable =
      parsing.pou(source).ast?.kind === "class" && !split.body.trim()
        ? { ...split, body: "" }
        : split;
    if (
      legacyDraft(parsing, source, "pou") ||
      (parsed.value && JSON.stringify(parsed.value) === JSON.stringify(comparable))
    ) {
      record.source = source;
      context.replace(index, source);
    } else {
      warnStaleSource(diagnostics);
    }
  };

  // Accept base sources first so inherited constants come from validated text.
  // Walk each path once, including cycles, in the same order as the source list.
  const seen = new Set<number>();
  programs.forEach((_, index) => {
    const path: number[] = [];
    let current: number | undefined = index;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      path.push(current);
      const source: string | undefined = programs[current]!.preserved;
      const base: string | undefined =
        source === undefined ? undefined : parsing.pou(source).ast?.base?.key;
      current = base === undefined ? undefined : byName.get(base);
    }
    path.reverse().forEach(accept);
  });
}

export function acceptConfigurationSource(
  parsing: ParsingContext,
  structure: ConfigurationStructure,
  preserved: string | undefined,
  types: TypeTable,
  implicit: boolean,
  diagnostics: Diagnostic[],
): string | undefined {
  if (preserved !== undefined) {
    if (legacyDraft(parsing, preserved, "configuration")) return preserved;
    try {
      if (sameConfiguration(splitConfiguration(parsing, preserved, types), structure))
        return preserved;
    } catch (error) {
      if (!(error instanceof ConfigurationError)) throw error;
    }
    warnStaleSource(diagnostics);
  }
  const standard = joinConfiguration(structure);
  if (preserved === undefined && implicit && !legacyDraft(parsing, standard, "configuration"))
    return undefined;

  // Prevent XML attributes from injecting declarations into generated source.
  if (!sameConfiguration(splitConfiguration(parsing, standard, types, true), structure))
    fail("project.invalid", "configuration");
  return standard;
}
