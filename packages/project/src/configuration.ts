import { generatedIdentifier, ParsingContext } from "./parsing.js";
import {
  check,
  checkedTimeDuration,
  isoDurationNanoseconds,
  parseConfigurationForExchange,
  type Identifier,
  type Token,
} from "@benchtop-plc/compiler";
import { splitProgramWithContext, joinProgram } from "./text.js";
import type { VariableDeclaration } from "./model.js";
import type { DataType, Diagnostic, TypeTable } from "@benchtop-plc/core";

export interface ConfigurationStructure {
  globals?: VariableDeclaration[];
  resourceGlobals?: VariableDeclaration[];
  name: string;
  resource: string;
  tasks: {
    name: string;
    interval?: string;
    single?: string;
    priority: number;
    instances: { name: string; typeName: string }[];
  }[];
}

export class ConfigurationError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.code);
  }
}

/** Exchange accepts representable declarations even before the compiler can run them. */
export function splitConfiguration(
  parsing: ParsingContext,
  source: string,
  types: TypeTable = [],
  legacyNames = false,
): ConfigurationStructure {
  const generated = (base: string) =>
    generatedIdentifier(base, source, ...types.map((type) => type.name));
  const invalid = (path: string): never => {
    throw new ConfigurationError({ code: "project.invalid", severity: "error", args: { path } });
  };
  const scalar = (values: Token[], type: DataType): number | string => {
    const text = values.map((token) => token.text).join(" ");
    const ast = parsing.pou(
      `PROGRAM ${generated("TaskSource")} VAR ${generated("Value")} : ${type} := ${text}; END_VAR END_PROGRAM`,
      legacyNames,
    ).ast;
    if (!ast) return invalid(`task/${type}`);
    const result = check(ast);
    const value = result.checked?.symbols[0]?.initialValue;
    if (
      result.diagnostics.some((item) => item.severity === "error") ||
      (typeof value !== "number" && typeof value !== "string")
    )
      return invalid(`task/${type}`);
    return value;
  };
  const task = (
    name: Identifier,
    parameters: ReadonlyMap<string, Token[]>,
  ): ConfigurationStructure["tasks"][number] => {
    const interval = parameters.get("INTERVAL");
    const single = parameters.get("SINGLE");
    if (!!interval === !!single || !parameters.has("PRIORITY")) invalid("task/parameter");
    let trigger: { interval: string } | { single: string };
    if (interval) {
      if (interval.length !== 1 || interval[0]!.kind !== "time") invalid("task/interval");
      const token = interval[0]!;
      let duration: ReturnType<typeof checkedTimeDuration>;
      try {
        duration = checkedTimeDuration(token.text);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return invalid(`task/${token.dataType === "LTIME" ? "LTIME" : "TIME"}`);
      }
      // Scalar storage truncates fractional milliseconds/nanoseconds. Exchange must
      // use the validated literal's exact duration so XML keeps its semantic errors.
      if (duration.n <= 0n || duration.n % duration.d !== 0n) invalid("task/interval");
      const nanoseconds = duration.n / duration.d;
      const seconds = nanoseconds / 1000000000n;
      const fraction = String(nanoseconds % 1000000000n)
        .padStart(9, "0")
        .replace(/0+$/, "");
      trigger = { interval: `PT${seconds}${fraction ? `.${fraction}` : ""}S` };
    } else {
      if (single!.length !== 1 || !["identifier", "address"].includes(single![0]!.kind))
        invalid("task/single");
      trigger = { single: single![0]!.text };
    }
    const priorityTokens = parameters.get("PRIORITY")!;
    const priority = Number(scalar(priorityTokens, priorityTokens[0]?.dataType ?? "UINT"));
    if (!Number.isInteger(priority) || priority < 0 || priority > 65535) invalid("task/priority");
    return { name: name.name, ...trigger, priority, instances: [] };
  };
  const result = parseConfigurationForExchange(source, legacyNames, task, (part) =>
    invalid(
      {
        identifier: "configuration/identifier",
        "task-parameter": "task/parameter",
        connections: "pouInstance/connections",
      }[part],
    ),
  );
  if (!result.ast) throw new ConfigurationError(result.diagnostics[0]!);
  const { name, resource, tasks, programs } = result.ast;
  // TC6 can only nest an instance in an existing task. Keep an invalid/missing
  // WITH in the exact source, and project that instance into the first XML task.
  for (const program of programs) {
    const task = tasks.find((task) => task.name.toUpperCase() === program.task?.key) ?? tasks[0];
    if (!task) return invalid("resource/pouInstance");
    task.instances.push({ name: program.name.name, typeName: program.type.name });
  }
  const globalSource = globalDeclarations(result.ast.globals.sections);
  const resourceGlobalSource = globalDeclarations(result.ast.resourceGlobals.sections);
  const combined = splitProgramWithContext(
    parsing,
    `PROGRAM ${generated("Globals")} ${globalSource} ${resourceGlobalSource} END_PROGRAM`,
    types,
    undefined,
    legacyNames,
  );
  if (!combined.value) throw new ConfigurationError(combined.diagnostics[0]!);
  const globals = parsing.pou(
    `PROGRAM ${generated("Globals")} ${globalSource} END_PROGRAM`,
    legacyNames,
  );
  if (!globals.ast) throw new ConfigurationError(globals.diagnostics[0]!);
  const count = globals.ast.declarations.reduce((n, d) => n + d.names.length, 0);
  return {
    name: name.name,
    resource: resource.name,
    tasks,
    globals: combined.value.variables.slice(0, count),
    resourceGlobals: combined.value.variables.slice(count),
  };
}

function globalDeclarations(sections: Token[][]): string {
  return sections.map((section) => `VAR ${section.map((token) => token.text).join(" ")}`).join(" ");
}

/** Rebuild editable text when no matching source extension is available. */
export function joinConfiguration(configuration: ConfigurationStructure): string {
  const globalsText = (variables: VariableDeclaration[] = []): string => {
    // This wrapper is removed before the generated configuration is parsed.
    const source = joinProgram({ kind: "program", name: "Globals", variables, body: "" });
    return source
      .replace(/^PROGRAM Globals\n?/, "")
      .replace(/END_PROGRAM\n$/, "")
      .replace(/^VAR(?= |$)/gm, "VAR_GLOBAL");
  };
  return [
    `CONFIGURATION ${configuration.name}`,
    globalsText(configuration.globals),
    `RESOURCE ${configuration.resource} ON BENCHTOP`,
    globalsText(configuration.resourceGlobals),
    ...configuration.tasks.map(
      (task) =>
        `TASK ${task.name} (${task.single === undefined ? `INTERVAL := ${durationLiteral(task.interval!)}` : `SINGLE := ${task.single}`}, PRIORITY := ${task.priority});`,
    ),
    ...configuration.tasks.flatMap((task) =>
      task.instances.map(
        (instance) => `PROGRAM ${instance.name} WITH ${task.name} : ${instance.typeName};`,
      ),
    ),
    "END_RESOURCE",
    "END_CONFIGURATION",
    "",
  ].join("\n");
}

export function durationNanoseconds(value: string): bigint {
  try {
    return isoDurationNanoseconds(value);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw new ConfigurationError({
      code: "project.invalid",
      severity: "error",
      args: { path: "task/@interval" },
    });
  }
}

function durationLiteral(value: string): string {
  const nanoseconds = durationNanoseconds(value);
  return nanoseconds % 1000000n === 0n && nanoseconds <= 2147483647n * 1000000n
    ? `T#${nanoseconds / 1000000n}ms`
    : `LT#${nanoseconds}ns`;
}

/** Duration spellings in foreign XML may differ from the source's TIME literal. */
export function sameConfiguration(a: ConfigurationStructure, b: ConfigurationStructure): boolean {
  const normalize = (value: ConfigurationStructure) => ({
    name: value.name,
    resource: value.resource,
    globals: value.globals ?? [],
    resourceGlobals: value.resourceGlobals ?? [],
    tasks: value.tasks.map((task) => ({
      ...task,
      interval:
        task.interval === undefined ? undefined : durationNanoseconds(task.interval).toString(),
    })),
  });
  return JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));
}
