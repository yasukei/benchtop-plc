import type { GlobalScope, Program } from "@benchtop-plc/compiler";
import type { Diagnostic, TypeTable } from "@benchtop-plc/core";
import type { ConfigurationStructure } from "./configuration.js";
import { DataTypeContext, joinDataType, parseType } from "./data-type-text.js";
import type {
  ContentHeader,
  FileHeader,
  Project,
  SplitProgram,
  VariableDeclaration,
} from "./model.js";
import { generatedIdentifier, type ParsingContext } from "./parsing.js";
import { fail, failSourceLimit } from "./project-errors.js";
import {
  acceptConfigurationSource,
  acceptDataTypeSource,
  acceptProgramSources,
  type ProgramSource,
} from "./preserved-source.js";
import {
  globalConstantScope,
  legacyDraft,
  validateIdentifier,
  validateInitializers,
  validateQualifiedIdentifier,
} from "./source-validation.js";
import { readExtensions } from "./tc6-extensions.js";
import { readInitialValue, readType, readVariableGroup, readVariables } from "./tc6-read-types.js";
import { attribute, leaf, one, required, shape } from "./tc6-schema.js";
import { canonicalBody, joinProgram, normalizeType, splitProgramWithContext } from "./text.js";
import { XHTML_NAMESPACE, type XmlNode } from "./xml.js";

const fileRequired = ["companyName", "productName", "productVersion", "creationDateTime"];
const fileOptional = ["companyURL", "productRelease", "contentDescription"];
const contentOptional = ["version", "modificationDateTime", "organization", "author", "language"];
function dateTime(value: string, path: string): void {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-](\d{2}):(\d{2}))?$/.exec(
      value,
    );
  if (!match) fail("project.invalid", path);
  const [, year, month, day, hour, minute, second, zoneHour, zoneMinute] = match.map(Number);
  const days = [
    31,
    year! % 4 === 0 && (year! % 100 !== 0 || year! % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (
    year! < 1 ||
    month! < 1 ||
    month! > 12 ||
    day! < 1 ||
    day! > days[month! - 1]! ||
    hour! > 23 ||
    minute! > 59 ||
    second! > 59 ||
    zoneHour! > 14 ||
    zoneMinute! > 59 ||
    (zoneHour === 14 && zoneMinute !== 0)
  )
    fail("project.invalid", path);
}

function readCoordinates(header: XmlNode): void {
  const coordinates = required(header, "coordinateInfo");
  shape(coordinates, [], ["fbd", "ld", "sfc"]);
  for (const name of ["fbd", "ld", "sfc"]) {
    const language = required(coordinates, name);
    shape(language, [], ["scaling"]);
    const scaling = required(language, "scaling");
    leaf(scaling, ["x", "y"]);
    for (const axis of ["x", "y"]) {
      if (Number(attribute(scaling, axis)) !== 1)
        fail("project.unsupported", `coordinateInfo/${name}/scaling/@${axis}`);
    }
  }
}

function readHeaders(root: XmlNode): { fileHeader: FileHeader; contentHeader: ContentHeader } {
  const file = required(root, "fileHeader");
  leaf(file, [...fileRequired, ...fileOptional]);
  for (const key of fileRequired) attribute(file, key);
  dateTime(attribute(file, "creationDateTime"), "fileHeader/@creationDateTime");
  const header = required(root, "contentHeader");
  shape(header, ["name", ...contentOptional], ["coordinateInfo"]);
  attribute(header, "name");
  if (
    header.attributes.language !== undefined &&
    !/^[a-zA-Z]{1,8}(?:-[a-zA-Z0-9]{1,8})*$/.test(header.attributes.language)
  )
    fail("project.invalid", "contentHeader/@language");
  if (header.attributes.modificationDateTime !== undefined)
    dateTime(header.attributes.modificationDateTime, "contentHeader/@modificationDateTime");
  readCoordinates(header);
  return {
    fileHeader: { ...file.attributes } as unknown as FileHeader,
    contentHeader: { ...header.attributes } as unknown as ContentHeader,
  };
}

function readDataTypes(
  parsing: ParsingContext,
  nodes: XmlNode[],
  namespacePous: Program[],
): { sources: string[]; context: DataTypeContext; types: TypeTable } {
  const declarations = nodes.map((node) => {
    shape(node, ["name"], ["baseType", "initialValue"]);
    const name = attribute(node, "name");
    validateQualifiedIdentifier(parsing, name, "dataType/@name");
    const initialValue = readInitialValue(parsing, node);
    return {
      name,
      type: readType(parsing, required(node, "baseType"), true),
      ...(initialValue === undefined ? {} : { initialValue }),
    };
  });
  const canonicalTypes = declarations.map(joinDataType);
  // Validate the standard XML even when a reserved name makes its text a draft.
  const validationAsts = canonicalTypes.map((source) => parseType(parsing, source, true));
  const legacyContext = new DataTypeContext(parsing, validationAsts, namespacePous);
  legacyContext.validateInitializers();

  const drafts = new Set(
    canonicalTypes.filter((source) => legacyDraft(parsing, source, "dataType")),
  );
  for (const source of drafts) legacyContext.split(source, true);

  // Draft types are unknown to the remaining texts, preserving their source unchanged.
  const typeAsts = canonicalTypes
    .filter((source) => !drafts.has(source))
    .map((source) => parseType(parsing, source));
  const context = new DataTypeContext(parsing, typeAsts, namespacePous);
  return { sources: canonicalTypes, context, types: context.resolveTypes() };
}

function readProgram(
  parsing: ParsingContext,
  pou: XmlNode,
  types: TypeTable,
  globals: GlobalScope | undefined,
  preserved: string | undefined,
): ProgramSource {
  shape(pou, ["name", "pouType"], ["interface", "body"]);
  const kind = attribute(pou, "pouType");
  if (kind !== "program" && kind !== "function" && kind !== "functionBlock")
    fail("project.unsupported", "pou/@pouType");
  const name = attribute(pou, "name");
  validateQualifiedIdentifier(parsing, name, "pou/@name");
  const variables = readVariables(parsing, pou);
  const returnNode = one(required(pou, "interface"), "returnType", false);
  if (returnNode && kind !== "function") fail("project.invalid", "pou/interface/returnType");
  const returnType = returnNode ? readType(parsing, returnNode) : undefined;
  const bodyNode = required(pou, "body");
  shape(bodyNode, [], ["ST"]);
  const st = required(bodyNode, "ST");
  if (Object.keys(st.attributes).length) fail("project.unsupported", "body/ST/@attributes");
  // formattedText is exactly one XHTML element; markup inside it is outside our ST subset.
  if (st.children.length !== 1) fail("project.invalid", "body/ST");
  const text = st.children[0]!;
  if (
    text.uri !== XHTML_NAMESPACE ||
    text.name !== "p" ||
    text.children.length ||
    Object.keys(text.attributes).length
  )
    fail("project.unsupported", "body/ST/xhtml");
  if (st.text.trim()) fail("project.invalid", "body/ST/text()");
  const split: SplitProgram = {
    kind,
    name,
    ...(returnType === undefined ? {} : { returnType }),
    variables,
    body: text.text,
  };
  validateInitializers(parsing, split, types, globals);
  const program = joinProgram(split);
  const parsed = splitProgramWithContext(parsing, program, types, globals, true);
  if (!parsed.value) {
    failSourceLimit(parsed.diagnostics);
    fail("project.invalid", "pou/interface");
  }
  if (
    JSON.stringify(parsed.value) !== JSON.stringify({ ...split, body: canonicalBody(split.body) })
  ) {
    // Re-parsing must not allow XML attributes or initializer text to inject declarations.
    fail("project.invalid", "pou/interface");
  }
  return { split, source: program, preserved };
}

function interval(value: string): boolean {
  // Fixed, positive ISO 8601 durations only; months/years and variable-triggered tasks are unsupported.
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value);
  return (
    !!match &&
    !value.endsWith("T") &&
    match.slice(1).some((part) => Number(part) > 0) &&
    match.slice(1).every((part) => part === undefined || Number.isFinite(Number(part)))
  );
}

function readConfigurationNodes(root: XmlNode): { configuration: XmlNode; resource: XmlNode } {
  const instances = required(root, "instances");
  shape(instances, [], ["configurations"]);
  const configurations = required(instances, "configurations");
  shape(configurations, [], ["configuration"]);
  const configuration = required(configurations, "configuration");
  shape(configuration, ["name"], ["resource", "globalVars"]);
  const resource = required(configuration, "resource");
  shape(resource, ["name"], ["task", "globalVars"]);
  return { configuration, resource };
}

function readGlobalVariables(parsing: ParsingContext, node: XmlNode): VariableDeclaration[] {
  return node.children
    .filter((child) => child.name === "globalVars")
    .flatMap((group) => readVariableGroup(parsing, group));
}

function readTask(parsing: ParsingContext, task: XmlNode): ConfigurationStructure["tasks"][number] {
  shape(task, ["name", "interval", "single", "priority"], ["pouInstance"]);
  const taskInterval = task.attributes.interval;
  const single = task.attributes.single;
  if ((taskInterval === undefined) === (single === undefined))
    fail("project.invalid", "task/trigger");
  if (taskInterval !== undefined && !interval(taskInterval))
    fail("project.invalid", "task/@interval");
  const priorityText = attribute(task, "priority");
  const priority = Number(priorityText);
  if (!/^\+?\d+$/.test(priorityText) || !Number.isInteger(priority) || priority > 65535)
    fail("project.invalid", "task/@priority");
  const instances = task.children
    .filter((node) => node.name === "pouInstance")
    .map((instance) => {
      leaf(instance, ["name", "typeName"]);
      const name = attribute(instance, "name"),
        typeName = attribute(instance, "typeName");
      validateIdentifier(parsing, name, "pouInstance/@name");
      // Unknown program types are compiler errors, just as in preserved POU text.
      const parsed = splitProgramWithContext(
        parsing,
        `PROGRAM ${generatedIdentifier("Instance", typeName)} VAR ${generatedIdentifier("Value", typeName)} : ${typeName}; END_VAR END_PROGRAM`,
        [],
        undefined,
        true,
      );
      if (
        !parsed.value ||
        parsed.value.variables[0]?.type !== normalizeType(typeName.toUpperCase())
      )
        fail("project.invalid", "pouInstance/@typeName");
      return { name, typeName };
    });
  validateIdentifier(parsing, attribute(task, "name"), "task/@name");
  return {
    name: attribute(task, "name"),
    ...(taskInterval === undefined ? { single: single! } : { interval: taskInterval }),
    priority,
    instances,
  };
}

function readConfiguration(
  parsing: ParsingContext,
  configuration: XmlNode,
  resource: XmlNode,
  configurationGlobals: VariableDeclaration[],
  resourceGlobals: VariableDeclaration[],
  types: TypeTable,
): ConfigurationStructure {
  const structure: ConfigurationStructure = {
    globals: configurationGlobals.map((v) => ({ ...v, section: "localVars" })),
    resourceGlobals: resourceGlobals.map((v) => ({ ...v, section: "localVars" })),
    name: attribute(configuration, "name"),
    resource: attribute(resource, "name"),
    tasks: resource.children
      .filter((node) => node.name === "task")
      .map((task) => readTask(parsing, task)),
  };
  validateInitializers(
    parsing,
    {
      kind: "program",
      name: structure.name,
      body: "",
      variables: [...(structure.globals ?? []), ...(structure.resourceGlobals ?? [])],
    },
    types,
  );
  for (const node of [configuration, resource])
    validateIdentifier(parsing, attribute(node, "name"), `${node.name}/@name`);
  return structure;
}

export function readTc6Project(
  parsing: ParsingContext,
  root: XmlNode,
  diagnostics: Diagnostic[],
): Project {
  if (root.name !== "project") fail("project.missing", "project");
  shape(root, [], ["fileHeader", "contentHeader", "types", "instances"]);
  const headers = readHeaders(root);
  const types = required(root, "types");
  shape(types, [], ["dataTypes", "pous"]);
  const dataTypesNode = required(types, "dataTypes");
  shape(dataTypesNode, [], ["dataType"]);
  const pous = required(types, "pous");
  shape(pous, [], ["pou"]);
  const extensions = readExtensions(parsing, root, diagnostics);
  const dataTypeNodes = dataTypesNode.children.filter((child) => child.name === "dataType");
  const pouNodes = pous.children.filter((child) => child.name === "pou");
  // Standard POU names supply lookup context before their preserved sources are accepted.
  const namespacePous = [
    ...pouNodes.flatMap((node) => {
      const name = attribute(node, "name");
      validateQualifiedIdentifier(parsing, name, "pou/@name");
      const ast = parsing.pou(
        joinProgram({ kind: "functionBlock", name, variables: [], body: "" }),
      ).ast;
      return ast ? [ast] : [];
    }),
    ...extensions.interfaces.flatMap((source) => {
      const ast = parsing.pou(source).ast;
      return ast ? [ast] : [];
    }),
  ];

  const {
    sources: canonicalTypes,
    context,
    types: resolvedTypes,
  } = readDataTypes(parsing, dataTypeNodes, namespacePous);
  const dataTypes = canonicalTypes.map((source, index) =>
    acceptDataTypeSource(
      parsing,
      context,
      source,
      extensions.sources.get(dataTypeNodes[index]!),
      diagnostics,
    ),
  );
  const { configuration, resource } = readConfigurationNodes(root);
  const configurationGlobals = readGlobalVariables(parsing, configuration);
  const resourceGlobals = readGlobalVariables(parsing, resource);
  const globals = globalConstantScope(
    parsing,
    [...configurationGlobals, ...resourceGlobals],
    resolvedTypes,
  );
  const programs = pouNodes.map((pou) =>
    readProgram(
      parsing,
      pou,
      resolvedTypes,
      globals,
      extensions.sources.get(pou) ??
        (pouNodes.length === 1 ? extensions.sources.get(root) : undefined),
    ),
  );
  acceptProgramSources(
    parsing,
    programs,
    [...canonicalTypes, ...extensions.interfaces],
    resolvedTypes,
    globals,
    diagnostics,
  );

  const structure = readConfiguration(
    parsing,
    configuration,
    resource,
    configurationGlobals,
    resourceGlobals,
    resolvedTypes,
  );
  const task = structure.tasks[0];
  const implicit =
    !structure.globals?.length &&
    !structure.resourceGlobals?.length &&
    structure.tasks.length === 1 &&
    task!.interval !== undefined &&
    task!.instances.length <= 1;
  const configurationSource = acceptConfigurationSource(
    parsing,
    structure,
    extensions.sources.get(configuration),
    resolvedTypes,
    implicit,
    diagnostics,
  );
  const binding = implicit ? task!.instances[0] : undefined;
  if (
    configurationSource === undefined &&
    binding &&
    !programs.some(
      ({ split }) =>
        split.kind === "program" && split.name.toUpperCase() === binding.typeName.toUpperCase(),
    )
  )
    fail("project.invalid", "pouInstance/@typeName");

  return {
    ...headers,
    dataTypes,
    pous: [...extensions.interfaces, ...programs.map(({ source }) => source)],
    ...(configurationSource === undefined ? {} : { configurationSource }),
    configuration: structure.name,
    resource: structure.resource,
    task:
      task?.interval === undefined
        ? { name: "Cyclic", interval: "PT0.01S", priority: 1 }
        : { name: task.name, interval: task.interval, priority: task.priority },
    ...(binding ? { instance: binding } : {}),
    panel: extensions.panel,
  };
}
