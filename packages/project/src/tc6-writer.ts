import { resolveNamespaces } from "@benchtop-plc/compiler";
import { splitConfiguration, type ConfigurationStructure } from "./configuration.js";
import { DataTypeContext, parseType } from "./data-type-text.js";
import type { Project, ProjectResult, SplitProgram } from "./model.js";
import { ProgramContext, type ParsingContext } from "./parsing.js";
import { fail, InvalidRepetitionError, ProjectError } from "./project-errors.js";
import { globalConstantScope } from "./source-validation.js";
import { projectExtensionsXml, sourceXml } from "./tc6-extensions.js";
import { initialXml, typeXml, variableGroupsXml } from "./tc6-write-types.js";
import { splitProgramWithContext } from "./text.js";
import {
  element,
  escapeXml,
  PANEL_NAMESPACE,
  SOURCE_NAMESPACE,
  TC6_NAMESPACE,
  XHTML_NAMESPACE,
} from "./xml.js";

function pouXml(parsing: ParsingContext, program: SplitProgram, source: string): string {
  const returnType =
    program.returnType === undefined
      ? ""
      : element("returnType", {}, typeXml(parsing, program.returnType));
  return element(
    "pou",
    { name: program.name, pouType: program.kind },
    element("interface", {}, returnType + variableGroupsXml(parsing, program.variables)) +
      element("body", {}, element("ST", {}, element("xhtml:p", {}, escapeXml(program.body)))) +
      element("addData", {}, sourceXml(source)),
  );
}

function implicitConfigurationXml(project: Project, programs: SplitProgram[]): string {
  const firstProgram = programs.find((program) => program.kind === "program");
  const instance = firstProgram
    ? element("pouInstance", {
        name: project.instance?.name ?? "mainInstance",
        typeName: firstProgram.name,
      })
    : "";
  return element(
    "configuration",
    { name: project.configuration },
    element("resource", { name: project.resource }, element("task", project.task, instance)),
  );
}

function configurationsXml(
  parsing: ParsingContext,
  project: Project,
  programs: SplitProgram[],
  structure: ConfigurationStructure | undefined,
): string {
  const source = project.configurationSource;
  if (source === undefined)
    return element("configurations", {}, implicitConfigurationXml(project, programs));
  const configuration = structure!;
  const tasks = configuration.tasks
    .map((task) =>
      element(
        "task",
        { name: task.name, interval: task.interval, single: task.single, priority: task.priority },
        task.instances.map((instance) => element("pouInstance", instance)).join(""),
      ),
    )
    .join("");
  try {
    return element(
      "configurations",
      {},
      element(
        "configuration",
        { name: configuration.name },
        element(
          "resource",
          { name: configuration.resource },
          tasks + variableGroupsXml(parsing, configuration.resourceGlobals ?? [], "globalVars"),
        ) +
          variableGroupsXml(parsing, configuration.globals ?? [], "globalVars") +
          element("addData", {}, sourceXml(source)),
      ),
    );
  } catch (error) {
    if (!(error instanceof ProjectError)) throw error;
    fail("project.invalid", "configuration");
  }
}

function dataTypesXml(
  parsing: ParsingContext,
  context: DataTypeContext,
  sources: string[],
): string {
  try {
    return sources
      .map((source) => {
        const split = context.split(source);
        return element(
          "dataType",
          { name: split.name },
          element("baseType", {}, typeXml(parsing, split.type)) +
            initialXml(parsing, split.initialValue) +
            element("addData", {}, sourceXml(source)),
        );
      })
      .join("");
  } catch (error) {
    if (!(error instanceof InvalidRepetitionError)) throw error;
    fail("project.invalid", "dataTypes");
  }
}

export function writeTc6Project(parsing: ParsingContext, project: Project): ProjectResult<string> {
  const asts = project.dataTypes.map((source) => parseType(parsing, source));
  const namespacePous = project.pous.flatMap((source) => {
    const ast = parsing.pou(source).ast;
    return ast ? [ast] : [];
  });
  resolveNamespaces([...asts, ...namespacePous]);
  const dataTypeContext = new DataTypeContext(parsing, asts, namespacePous);
  const types = dataTypeContext.resolveTypes();
  const dataTypes = dataTypesXml(parsing, dataTypeContext, project.dataTypes);

  const structure =
    project.configurationSource === undefined
      ? undefined
      : splitConfiguration(parsing, project.configurationSource, types);
  const globals = globalConstantScope(
    parsing,
    [...(structure?.globals ?? []), ...(structure?.resourceGlobals ?? [])],
    types,
  );
  const interfaceSources: string[] = [];
  const pouSources: string[] = [];
  for (const source of project.pous) {
    if (parsing.pou(source).ast?.kind === "interface") interfaceSources.push(source);
    else pouSources.push(source);
  }
  const sources = new ProgramContext(parsing, [...project.pous, ...project.dataTypes]);
  const programs: SplitProgram[] = [];
  for (const source of pouSources) {
    const parsed = splitProgramWithContext(parsing, source, types, globals, false, sources);
    if (!parsed.value) return { value: null, diagnostics: parsed.diagnostics };
    programs.push(parsed.value);
  }

  const coordinateInfo = element(
    "coordinateInfo",
    {},
    ["fbd", "ld", "sfc"]
      .map((name) => element(name, {}, element("scaling", { x: 1, y: 1 })))
      .join(""),
  );
  const pous = programs
    .map((program, index) => pouXml(parsing, program, pouSources[index]!))
    .join("");
  const configurations = configurationsXml(parsing, project, programs, structure);
  const extra = projectExtensionsXml(project.panel, interfaceSources);
  return {
    value:
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      element(
        "project",
        {
          xmlns: TC6_NAMESPACE,
          "xmlns:xhtml": XHTML_NAMESPACE,
          "xmlns:panel": PANEL_NAMESPACE,
          "xmlns:source": SOURCE_NAMESPACE,
        },
        element("fileHeader", project.fileHeader) +
          element("contentHeader", project.contentHeader, coordinateInfo) +
          element("types", {}, element("dataTypes", {}, dataTypes) + element("pous", {}, pous)) +
          element("instances", {}, configurations) +
          extra,
      ),
    diagnostics: [],
  };
}
