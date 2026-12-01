import { check, type Expression } from "@benchtop-plc/compiler";
import { isIntegerType } from "@benchtop-plc/core";
import { parseType } from "./data-type-text.js";
import type { VariableDeclaration } from "./model.js";
import { generatedIdentifier, type ParsingContext } from "./parsing.js";
import { fail } from "./project-errors.js";
import { elementaryTypes, xmlTypes } from "./tc6-schema.js";
import { expressionText, splitProgramWithContext } from "./text.js";
import { element } from "./xml.js";

export function initialXml(parsing: ParsingContext, value: string | undefined): string {
  if (value === undefined) return "";

  const source = `PROGRAM ${generatedIdentifier("Initial", value)} VAR ${generatedIdentifier("Value", value)} : INT := ${value}; END_VAR END_PROGRAM`;
  const initializer = parsing.pou(source).ast?.declarations[0]?.initializer;
  if (!initializer) fail("project.invalid", "arrayValue");
  const encode = (node: Expression): string => {
    if (node.kind === "structureInitializer")
      return element(
        "structValue",
        {},
        node.members
          .map((member) => element("value", { member: member.name.name }, encode(member.value)))
          .join(""),
      );
    if (node.kind !== "arrayInitializer")
      return element("simpleValue", { value: expressionText(source, node.span) });
    return element(
      "arrayValue",
      {},
      node.items
        .map((item) => {
          if (!item.count) return item.values.map((v) => element("value", {}, encode(v))).join("");
          const countText = expressionText(source, item.count.span);
          const ast = parsing.pou(
            `PROGRAM ${generatedIdentifier("Count", countText)} VAR ${generatedIdentifier("Value", countText)} : DINT := ${countText}; END_VAR END_PROGRAM`,
          ).ast;
          const count = ast && check(ast).checked?.symbols[0]?.initialValue;
          if (typeof count !== "number" || count < 0 || count > 10000)
            fail("project.invalid", "arrayValue/repetitionValue");
          if (item.values.length === 1)
            return element("value", { repetitionValue: String(count) }, encode(item.values[0]!));
          return Array.from({ length: count }, () =>
            item.values.map((v) => element("value", {}, encode(v))).join(""),
          ).join("");
        })
        .join(""),
    );
  };
  return element("initialValue", {}, encode(initializer));
}

export function typeXml(parsing: ParsingContext, type: string): string {
  if (type.startsWith("REF_TO "))
    return element("pointer", {}, element("baseType", {}, typeXml(parsing, type.slice(7))));
  if (type.startsWith("STRUCT ")) {
    const source = `TYPE ${generatedIdentifier("StructXml", type)} : ${type}; END_TYPE`;
    const ast = parseType(parsing, source);
    const split = splitProgramWithContext(
      parsing,
      `PROGRAM ${generatedIdentifier("StructSource", source)} VAR ${ast.members!.map((member) => expressionText(source, member.span)).join(" ")} END_VAR END_PROGRAM`,
    );
    if (!split.value) fail("project.invalid", "struct");
    return element(
      "struct",
      {},
      split.value.variables.map((variable) => variableXml(parsing, variable)).join(""),
    );
  }
  const array = /^ARRAY\[([^\]]+)\] OF (.+)$/.exec(type);
  if (array)
    return element(
      "array",
      {},
      array[1]!
        .split(",")
        .map((d) => {
          const [lower, upper] = d.trim().split("..");
          return element("dimension", { lower: lower!, upper: d.trim() === "*" ? "*" : upper! });
        })
        .join("") + element("baseType", {}, typeXml(parsing, array[2]!)),
    );

  const string = /^(STRING|WSTRING)(?:\[([0-9]+)\])?$/.exec(type);
  if (string)
    return element(string[1]!.toLowerCase(), string[2] === undefined ? {} : { length: string[2] });
  const range = /^(\w+) \(([+-]?\d+)\.\.([+-]?\d+)\)$/.exec(type);
  if (range && isIntegerType(range[1]!))
    return element(
      !range[1]!.startsWith("U") ? "subrangeSigned" : "subrangeUnsigned",
      {},
      element("range", { lower: range[2]!, upper: range[3]! }) +
        element("baseType", {}, typeXml(parsing, range[1]!)),
    );
  const enumeration = /^(\w+) \((.*)\)$/.exec(type);
  if (enumeration)
    return element(
      "enum",
      {},
      element(
        "values",
        {},
        enumeration[2]!
          .split(", ")
          .map((member) => {
            const [name, value] = member.split(" := ");
            return element("value", { name: name!, value: value! });
          })
          .join(""),
      ) + element("baseType", {}, typeXml(parsing, enumeration[1]!)),
    );
  return elementaryTypes.has(type)
    ? element(type)
    : xmlTypes[type]
      ? element(xmlTypes[type]!)
      : element("derived", { name: type });
}

function groupAttributes(variable: VariableDeclaration): Record<string, string> {
  return {
    ...(variable.constant ? { constant: "true" } : {}),
    ...(variable.retain ? { retain: "true" } : {}),
    ...(variable.nonRetain ? { nonretain: "true" } : {}),
  };
}

function sameGroupQualifiers(a: VariableDeclaration, b: VariableDeclaration): boolean {
  return (
    !!a.constant === !!b.constant && !!a.retain === !!b.retain && !!a.nonRetain === !!b.nonRetain
  );
}

export function variableGroupsXml(
  parsing: ParsingContext,
  variables: VariableDeclaration[],
  section?: "globalVars",
): string {
  let result = "";
  let group: VariableDeclaration[] = [];
  const flush = () => {
    if (group.length)
      result += element(
        section ?? group[0]!.section,
        groupAttributes(group[0]!),
        group.map((variable) => variableXml(parsing, variable)).join(""),
      );
    group = [];
  };
  for (const variable of variables) {
    if (
      group.length &&
      ((section === undefined && group[0]!.section !== variable.section) ||
        !sameGroupQualifiers(group[0]!, variable))
    )
      flush();
    group.push(variable);
  }
  flush();
  return result;
}

function variableXml(parsing: ParsingContext, variable: VariableDeclaration): string {
  return element(
    "variable",
    {
      name: variable.name,
      ...(variable.address === undefined ? {} : { address: variable.address }),
    },
    element("type", {}, typeXml(parsing, variable.type)) +
      initialXml(parsing, variable.initialValue),
  );
}
