import { parseDirectAddress, isStandardFunction, isFunctionBlockType } from "@benchtop-plc/core";
import type { CyclicTaskIR, Diagnostic, SourceSpan } from "@benchtop-plc/core";
import { Parser, startsDeclaration } from "./parser.js";
import type { Address, Declaration, Expression, Identifier, Program } from "./ast.js";
import { FrontendError, joinedSpan } from "./diagnostic.js";
import { exactDuration, exactNumber } from "./exact.js";
import { lex, isElementaryTypeName } from "./lexer.js";
import type { Token } from "./lexer.js";
import { isReservedStandardName } from "./reserved-names.js";

export interface Configuration {
  globals: Declaration[];
  resourceGlobals: Declaration[];
  name: Identifier;
  resource: Identifier;
  tasks: { name: Identifier; intervalMs?: number; single?: Token[]; priority: number }[];
  programs: {
    name: Identifier;
    type: Identifier;
    task?: Identifier;
    connections: ProgramConnection[];
  }[];
  span: SourceSpan;
}

export interface ProgramConnection {
  name: Identifier;
  output: boolean;
  value: Expression | Address;
}

/** Existing project fields supply the implicit configuration, without adding a source. */
export interface ImplicitConfiguration {
  name?: string;
  resource?: string;
  task?: Partial<CyclicTaskIR>;
  instance?: string;
}

interface ConfigurationSyntax<Task> {
  name: Identifier;
  resource: Identifier;
  globals: { declarations: Declaration[]; sections: Token[][] };
  resourceGlobals: { declarations: Declaration[]; sections: Token[][] };
  tasks: Task[];
  programs: Configuration["programs"];
  span: SourceSpan;
}

type TaskParameters = ReadonlyMap<string, Token[]>;

interface ExchangeSyntax {
  invalid(part: "identifier" | "task-parameter" | "connections"): never;
}

class ConfigurationParser<Task> {
  private cursor = 0;
  private name?: string;
  readonly diagnostics: Diagnostic[] = [];
  constructor(
    private readonly tokens: Token[],
    private readonly taskValue: (
      name: Identifier,
      parameters: TaskParameters,
      report: (item: Diagnostic) => void,
    ) => Task,
    private readonly exchange?: ExchangeSyntax,
  ) {}
  private get current(): Token {
    return this.tokens[this.cursor]!;
  }
  private atEof(): boolean {
    return this.current.kind === "eof";
  }
  private take(): Token {
    const token = this.current;
    if (token.kind !== "eof") this.cursor++;
    return token;
  }
  private report(diagnostic: Diagnostic): void {
    this.diagnostics.push({ ...diagnostic, pou: this.name });
  }
  private error(
    code: "config.configuration-count" | "config.resource-count" | "config.task-count",
    token = this.current,
  ): never {
    throw new FrontendError({ code, severity: "error", span: token.span, args: {} });
  }
  private expect(key: string): Token {
    if (this.current.key !== key) {
      if (!this.exchange) {
        if (key === "END_RESOURCE" && this.at("END_CONFIGURATION")) this.missingEnd(key);
        if (this.atEof()) {
          if (key.startsWith("END_")) this.missingEnd(key as `END_${string}`);
          this.unexpectedEof();
        }
      }
      throw new FrontendError({
        code: "syntax.expected-token",
        severity: "error",
        span: this.current.span,
        args: { expected: key, found: this.current.text },
      });
    }
    return this.take();
  }
  private unexpectedEof(): never {
    throw new FrontendError({
      code: "syntax.unexpected-eof",
      severity: "error",
      span: this.current.span,
      args: {},
    });
  }
  private missingEnd(expected: `END_${string}`): never {
    const { line, column } = this.current.span;
    throw new FrontendError({
      code: "syntax.missing-end",
      severity: "error",
      span: { line, column, endLine: line, endColumn: column },
      args: { expected },
    });
  }
  private identifier(usage: "name" | "type" | "connection" = "name"): Identifier {
    const token = this.current;
    const exchange = usage === "connection" ? undefined : this.exchange;
    // Exchange previously used a POU name here, including its INTERNAL modifier.
    if (usage === "name" && token.key === "INTERNAL") exchange?.invalid("identifier");
    if (
      token.kind !== "identifier" &&
      !((usage === "type" || exchange) && isElementaryTypeName(token.key))
    ) {
      exchange?.invalid("identifier");
      if (token.kind === "eof") this.unexpectedEof();
      throw new FrontendError(
        token.kind === "keyword" || token.kind === "boolean"
          ? {
              code: "syntax.reserved-identifier",
              severity: "error",
              span: token.span,
              args: { name: token.text },
            }
          : {
              code: "syntax.expected-identifier",
              severity: "error",
              span: token.span,
              args: { found: token.text },
            },
      );
    }
    this.take();
    return { name: token.text, key: token.key, span: token.span };
  }
  private at(key: string): boolean {
    return this.current.key === key;
  }
  private task(): Task {
    this.expect("TASK");
    const name = this.identifier();
    this.expect("(");
    const parameters = new Map<string, Token[]>();
    while (this.current.key !== ")") {
      const parameter = this.identifier();
      const invalidParameter =
        parameters.has(parameter.key) ||
        !["INTERVAL", "PRIORITY", "SINGLE"].includes(parameter.key);
      if (invalidParameter) this.exchange?.invalid("task-parameter");
      this.expect(":=");
      const values: Token[] = [];
      while (![",", ")"].includes(this.current.key) && this.current.kind !== "eof") {
        // Do not swallow the next parameter when its separating comma is missing.
        if (
          !this.exchange &&
          this.current.kind === "identifier" &&
          this.tokens[this.cursor + 1]?.key === ":="
        )
          this.expect(",");
        values.push(this.take());
      }
      if (!values.length) this.exchange?.invalid("task-parameter");
      if (invalidParameter)
        this.report({
          code: "config.task-parameter",
          severity: "error",
          span: parameter.span,
          args: { name: parameter.name },
        });
      parameters.set(parameter.key, values);
      if (!this.at(",")) break;
      this.take();
      if (this.at(")")) this.exchange?.invalid("task-parameter");
    }
    this.expect(")");
    this.expect(";");
    return this.taskValue(name, parameters, (item) => this.report(item));
  }
  private globals(): ConfigurationSyntax<Task>["globals"] {
    const declarations: Declaration[] = [];
    const sections: Token[][] = [];
    while (this.at("VAR_GLOBAL")) {
      this.take();
      const start = this.cursor;
      if (this.exchange) {
        // TC6 projects both scopes through its existing POU declaration codec.
        while (!this.at("END_VAR") && !this.atEof()) this.take();
      } else {
        this.globalDeclarations(declarations);
      }
      this.expect("END_VAR");
      if (this.exchange) sections.push(this.tokens.slice(start, this.cursor));
    }
    return { declarations, sections };
  }

  private globalDeclarations(declarations: Declaration[]): void {
    let constant = false,
      retain = false,
      nonRetain = false;
    while (["CONSTANT", "RETAIN", "NON_RETAIN"].includes(this.current.key)) {
      const qualifier = this.take().key;
      constant ||= qualifier === "CONSTANT";
      retain ||= qualifier === "RETAIN";
      nonRetain ||= qualifier === "NON_RETAIN";
    }
    if (retain && nonRetain)
      this.report({
        code: "decl.retention-conflict",
        severity: "error",
        args: {},
        span: this.current.span,
      });
    if ((retain || nonRetain) && constant)
      this.report({
        code: "decl.retention-constant",
        severity: "error",
        args: {},
        span: this.current.span,
      });
    while (!this.at("END_VAR") || startsDeclaration(this.tokens[this.cursor + 1])) {
      if (
        this.atEof() ||
        (["END_RESOURCE", "END_CONFIGURATION"].includes(this.current.key) &&
          !startsDeclaration(this.tokens[this.cursor + 1]))
      )
        this.missingEnd("END_VAR");
      const start = this.cursor;
      while (
        !this.at(";") &&
        !this.atEof() &&
        (!this.at("END_VAR") || startsDeclaration(this.tokens[this.cursor + 1]))
      )
        this.take();
      const tokens = this.tokens.slice(start, this.cursor);
      const end = this.expect(";");
      const parser = new Parser([...tokens, end, { ...end, kind: "eof", key: "", text: "" }]);
      const declaration = parser.declaration();
      if (constant) declaration.constant = true;
      if (retain) declaration.retain = true;
      if (nonRetain) declaration.nonRetain = true;
      declarations.push(declaration);
    }
  }
  parse(): ConfigurationSyntax<Task> {
    const start = this.expect("CONFIGURATION");
    const name = this.identifier();
    this.name = name.name;
    const globals = this.globals();
    if (!this.exchange) {
      if (this.atEof()) this.missingEnd("END_CONFIGURATION");
      if (["END_CONFIGURATION", "CONFIGURATION"].includes(this.current.key))
        this.error("config.resource-count");
    }
    this.expect("RESOURCE");
    const resource = this.identifier();
    this.expect("ON");
    this.identifier();
    const resourceGlobals = this.globals();
    if (!this.exchange) {
      if (this.atEof()) this.missingEnd("END_RESOURCE");
      if (!this.at("TASK")) this.error("config.task-count");
    }
    const tasks: Task[] = [];
    let extraTask: Token | undefined;
    while (this.at("TASK")) {
      if (!this.exchange && tasks.length === 16) extraTask = this.tokens[this.cursor + 1];
      tasks.push(this.task());
    }
    if (extraTask)
      this.report({
        code: "config.task-count",
        severity: "error",
        span: extraTask.span,
        args: {},
      });
    const programs: Configuration["programs"] = [];
    while (this.at("PROGRAM") || (this.exchange && this.at("TASK"))) {
      if (this.at("TASK")) tasks.push(this.task());
      else programs.push(this.program());
    }
    if (this.at("TASK")) this.error("config.task-count");
    this.expect("END_RESOURCE");
    if (!this.exchange && this.at("RESOURCE")) this.error("config.resource-count");
    const end = this.expect("END_CONFIGURATION");
    if (!this.exchange && this.at("CONFIGURATION")) this.error("config.configuration-count");
    this.expect("");
    return {
      name,
      globals,
      resourceGlobals,
      resource,
      tasks,
      programs,
      span: joinedSpan(start.span, end.span),
    };
  }

  private program(): Configuration["programs"][number] {
    this.take();
    const instance = this.identifier();
    let binding: Identifier | undefined;
    if (this.at("WITH")) {
      this.take();
      binding = this.identifier();
    }
    this.expect(":");
    const type = this.identifier("type");
    while (this.at(".")) {
      this.take();
      const segment = this.identifier("type");
      type.name += `.${segment.name}`;
      type.key += `.${segment.key}`;
      type.span = joinedSpan(type.span, segment.span);
    }
    const connections = this.at("(") ? this.connections() : [];
    this.expect(";");
    if (!binding && !this.exchange)
      this.report({
        code: "config.missing-task",
        severity: "error",
        span: instance.span,
        args: { name: instance.name },
      });
    return { name: instance, type, task: binding, connections };
  }

  private connections(): ProgramConnection[] {
    try {
      this.expect("(");
      const connections: ProgramConnection[] = [];
      while (true) {
        const name = this.identifier("connection");
        const output = this.at("=>");
        this.expect(output ? "=>" : ":=");
        let value: Expression | Address;
        if (this.current.kind === "address") {
          const token = this.take();
          value = {
            text: token.text,
            ...parseDirectAddress(token.text)!,
            span: token.span,
          };
        } else {
          // Parse through the shared expression grammar without losing source spans.
          const parser = new Parser(this.tokens.slice(this.cursor));
          value = parser.expression();
          this.cursor += parser.position;
        }
        connections.push({ name, output, value });
        if (!this.at(",")) break;
        this.take();
      }
      this.expect(")");
      return connections;
    } catch (error) {
      if (error instanceof FrontendError) this.exchange?.invalid("connections");
      throw error;
    }
  }
}

function executableTask(
  name: Identifier,
  parameters: TaskParameters,
  report: (diagnostic: Diagnostic) => void,
): Configuration["tasks"][number] {
  const interval = parameters.get("INTERVAL") ?? [];
  let intervalMs = NaN;
  if (interval.length === 1 && interval[0]!.kind === "time") {
    // Exact arithmetic keeps fractional intervals from rounding into range.
    try {
      const { n, d } = exactDuration(interval[0]!.text);
      if (n > 0n && n % (d * 10000000n) === 0n) intervalMs = Number(n / (d * 1000000n));
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  if (parameters.has("INTERVAL") === parameters.has("SINGLE"))
    report({ code: "config.task-trigger", severity: "error", span: name.span, args: {} });
  if (
    parameters.has("INTERVAL") &&
    (!Number.isInteger(intervalMs) || intervalMs < 10 || intervalMs > 3600000)
  )
    report({
      code: "config.interval",
      severity: "error",
      span: interval[0]?.span ?? name.span,
      args: {},
    });
  const priorityTokens = parameters.get("PRIORITY") ?? [];
  let priority = NaN;
  if (priorityTokens.length === 1 && priorityTokens[0]!.kind === "integer") {
    const token = priorityTokens[0]!;
    try {
      const value = exactNumber(
        token.dataType ? token.text.slice(token.text.indexOf("#") + 1) : token.text,
      );
      if (value.d === 1n) priority = Number(value.n);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  if (!Number.isInteger(priority) || priority < 0 || priority > 65535)
    report({
      code: "config.priority",
      severity: "error",
      span: priorityTokens[0]?.span ?? name.span,
      args: {},
    });
  return {
    name,
    priority,
    ...(parameters.has("INTERVAL") ? { intervalMs } : {}),
    ...(parameters.has("SINGLE") ? { single: parameters.get("SINGLE")! } : {}),
  };
}

function parseConfigurationSource<Task>(
  source: string,
  legacyNames: boolean,
  task: (name: Identifier, parameters: TaskParameters, report: (item: Diagnostic) => void) => Task,
  exchange?: ExchangeSyntax,
): { ast?: ConfigurationSyntax<Task>; diagnostics: Diagnostic[] } {
  const scanned = lex(source, legacyNames);
  if (!scanned.tokens) return { diagnostics: scanned.diagnostics };
  const parser = new ConfigurationParser(scanned.tokens, task, exchange);
  try {
    return { ast: parser.parse(), diagnostics: parser.diagnostics };
  } catch (error) {
    if (!(error instanceof FrontendError)) throw error;
    const header = scanned.tokens[1];
    return {
      diagnostics: [
        ...parser.diagnostics,
        {
          ...error.diagnostic,
          ...(!exchange && header?.kind === "identifier" ? { pou: header.text } : {}),
        },
      ],
    };
  }
}

export function parseConfiguration(
  source: string,
  legacyNames = false,
): { ast?: Configuration; diagnostics: Diagnostic[] } {
  const { ast, diagnostics } = parseConfigurationSource(source, legacyNames, executableTask);
  if (!ast) return { diagnostics };
  return {
    ast: {
      ...ast,
      globals: ast.globals.declarations,
      resourceGlobals: ast.resourceGlobals.declarations,
    },
    diagnostics,
  };
}

/** Read configuration syntax for draft exchange, with task values supplied by the codec. */
export function parseConfigurationForExchange<Task>(
  source: string,
  legacyNames: boolean,
  task: (name: Identifier, parameters: TaskParameters) => Task,
  invalid: ExchangeSyntax["invalid"],
) {
  return parseConfigurationSource(source, legacyNames, task, { invalid });
}

export function checkConfiguration(
  config: Configuration,
  pous: ReadonlyMap<string, Program>,
  typeNames: Iterable<string>,
): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const report = (diagnostic: Diagnostic) =>
    diagnostics.push({ ...diagnostic, pou: config.name.name });
  const names = new Set([...pous.keys(), ...typeNames]);
  const taskNames = new Set(config.tasks.map((task) => task.name.key));
  for (const name of [
    config.name,
    config.resource,
    ...config.tasks.map((task) => task.name),
    ...config.programs.map((p) => p.name),
    ...[...config.globals, ...config.resourceGlobals].flatMap((d) => d.names),
  ]) {
    if (
      names.has(name.key) ||
      isElementaryTypeName(name.key) ||
      isReservedStandardName(name.key) ||
      isStandardFunction(name.key) ||
      isFunctionBlockType(name.key)
    )
      report({
        code: "config.name-collision",
        severity: "error",
        span: name.span,
        args: { name: name.name },
      });
    names.add(name.key);
  }
  if (!config.programs.length)
    report({
      code: "config.no-instances",
      severity: "error",
      span: config.resource.span,
      args: {},
    });
  if (config.programs.length > 64)
    report({
      code: "config.instance-limit",
      severity: "error",
      span: config.programs[64]!.name.span,
      args: {},
    });
  for (const instance of config.programs) {
    if (instance.task && !taskNames.has(instance.task.key))
      report({
        code: "config.unknown-task",
        severity: "error",
        span: instance.task.span,
        args: { name: instance.task.name },
      });
    if (pous.get(instance.type.key)?.kind !== "program")
      report({
        code: "config.program-type",
        severity: "error",
        span: instance.type.span,
        args: { name: instance.type.name },
      });
  }
  return diagnostics;
}
