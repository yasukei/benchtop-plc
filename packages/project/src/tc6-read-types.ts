import { MAX_STRING_LENGTH, isIntegerType } from "@benchtop-plc/core";
import type { VariableDeclaration } from "./model.js";
import type { ParsingContext } from "./parsing.js";
import { fail } from "./project-errors.js";
import { validateIdentifier } from "./source-validation.js";
import {
  attribute,
  elementaryTypes,
  leaf,
  legacyTimeTypes,
  one,
  required,
  shape,
} from "./tc6-schema.js";
import type { XmlNode } from "./xml.js";

export function readInitialValue(parsing: ParsingContext, node: XmlNode): string | undefined {
  const initial = one(node, "initialValue", false);
  if (!initial) return undefined;
  const read = (value: XmlNode, member = false): string => {
    shape(value, value.name === "value" ? (member ? ["member"] : ["repetitionValue"]) : [], [
      "simpleValue",
      "arrayValue",
      "structValue",
    ]);
    const children = value.children.filter((child) => child.name !== "addData");
    if (children.length !== 1) fail("project.invalid", `${value.name}/value`);
    const child = children[0]!;
    if (child.name === "simpleValue") {
      leaf(child, ["value"]);
      return attribute(child, "value");
    }
    if (child.name === "structValue") {
      shape(child, [], ["value"]);
      const members = child.children
        .filter((item) => item.name === "value")
        .map((item) => {
          const name = attribute(item, "member");
          validateIdentifier(parsing, name, "structValue/value/@member");
          return `${name} := ${read(item, true)}`;
        });
      return `(${members.join(", ")})`;
    }
    shape(child, [], ["value"]);
    return `[${child.children
      .filter((item) => item.name === "value")
      .map((item) => {
        const text = read(item),
          repetition = item.attributes.repetitionValue;
        if (
          repetition !== undefined &&
          (!/^[0-9]+$/.test(repetition) || Number(repetition) > 10000)
        )
          fail("project.invalid", "arrayValue/repetitionValue");
        return repetition === undefined ? text : `${repetition}(${text})`;
      })
      .join(", ")}]`;
  };
  return read(initial);
}

export function readType(parsing: ParsingContext, type: XmlNode, enumeration = false): string {
  shape(
    type,
    [],
    [
      ...elementaryTypes,
      ...legacyTimeTypes,
      "string",
      "wstring",
      "derived",
      "array",
      "pointer",
      "subrangeSigned",
      "subrangeUnsigned",
      ...(enumeration ? ["enum", "struct"] : []),
    ],
  );
  const choices = type.children.filter((child) => child.name !== "addData");
  if (choices.length !== 1) fail("project.invalid", `${type.name}/type`);
  const choice = choices[0]!;
  if (choice.name === "pointer") {
    shape(choice, [], ["baseType"]);
    return `REF_TO ${readType(parsing, required(choice, "baseType"))}`;
  }
  if (choice.name === "struct") {
    shape(choice, [], ["variable"]);
    const members = choice.children
      .filter((child) => child.name === "variable")
      .map((member) => {
        shape(member, ["name"], ["type", "initialValue"]);
        const name = attribute(member, "name");
        validateIdentifier(parsing, name, "struct/variable/@name");
        const initial = readInitialValue(parsing, member);
        return `${name} : ${readType(parsing, required(member, "type"))}${initial === undefined ? "" : ` := ${initial}`};`;
      });
    if (!members.length) fail("project.invalid", "struct");
    return `STRUCT ${members.join(" ")} END_STRUCT`;
  }
  if (choice.name === "array") {
    shape(choice, [], ["dimension", "baseType"]);
    const dimensions = choice.children
      .filter((child) => child.name === "dimension")
      .map((d) => {
        leaf(d, ["lower", "upper"]);
        const lower = attribute(d, "lower"),
          upper = attribute(d, "upper");
        if (lower === "*" && upper === "*") return "*";
        if (
          !/^[+-]?\d+$/.test(lower) ||
          !/^[+-]?\d+$/.test(upper) ||
          BigInt(lower) < -2147483648n ||
          BigInt(upper) > 2147483647n ||
          BigInt(lower) > BigInt(upper)
        )
          fail("project.invalid", "array/dimension");
        return `${BigInt(lower)}..${BigInt(upper)}`;
      });
    if (!dimensions.length || dimensions.length > 3) fail("project.invalid", "array/dimension");
    return `ARRAY[${dimensions.join(", ")}] OF ${readType(parsing, required(choice, "baseType"))}`;
  }
  if (choice.name === "subrangeSigned" || choice.name === "subrangeUnsigned") {
    shape(choice, [], ["range", "baseType"]);
    const range = required(choice, "range");
    leaf(range, ["lower", "upper"]);
    const base = readType(parsing, required(choice, "baseType"));
    if (!isIntegerType(base) || !base.startsWith("U") !== (choice.name === "subrangeSigned"))
      fail("project.invalid", `${choice.name}/baseType`);
    for (const key of ["lower", "upper"])
      if (!/^[+-]?\d+$/.test(attribute(range, key)))
        fail("project.invalid", `${choice.name}/range/@${key}`);
    return `${base} (${BigInt(attribute(range, "lower"))}..${BigInt(attribute(range, "upper"))})`;
  }
  if (choice.name === "enum") {
    shape(choice, [], ["values", "baseType"]);
    const values = required(choice, "values");
    shape(values, [], ["value"]);
    const members = values.children
      .filter((child) => child.name === "value")
      .map((member) => {
        leaf(member, ["name", "value"]);
        const name = attribute(member, "name");
        validateIdentifier(parsing, name, "enum/value/@name");
        const value = member.attributes.value;
        if (value !== undefined && !/^[+-]?\d+$/.test(value))
          fail("project.invalid", "enum/value/@value");
        return `${name}${value === undefined ? "" : ` := ${value}`}`;
      });
    if (!members.length) fail("project.invalid", "enum/values");
    const baseType = one(choice, "baseType", false);
    const base = baseType ? readType(parsing, baseType) : "INT";
    if (!isIntegerType(base)) fail("project.invalid", "enum/baseType");
    return `${base} (${members.join(", ")})`;
  }
  if (choice.name === "string" || choice.name === "wstring") {
    leaf(choice, ["length"]);
    const length = choice.attributes.length;
    if (
      length !== undefined &&
      (!/^[0-9]+$/.test(length) || Number(length) < 1 || Number(length) > MAX_STRING_LENGTH)
    )
      fail("project.invalid", `${choice.name}/@length`);
    return choice.name.toUpperCase() + (length === undefined ? "" : `[${Number(length)}]`);
  }
  leaf(choice, choice.name === "derived" ? ["name"] : []);
  if (choice.name === "derived") {
    const name = attribute(choice, "name");
    if (!/^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(name))
      fail("project.invalid", "derived/@name");
    return name.toUpperCase();
  }
  return choice.name.toUpperCase();
}

export function readVariables(parsing: ParsingContext, pou: XmlNode): VariableDeclaration[] {
  const intf = required(pou, "interface");
  shape(
    intf,
    [],
    ["returnType", "localVars", "inputVars", "outputVars", "tempVars", "inOutVars", "externalVars"],
  );
  const variables: VariableDeclaration[] = [];
  for (const group of intf.children.filter((child) =>
    ["localVars", "inputVars", "outputVars", "tempVars", "inOutVars", "externalVars"].includes(
      child.name,
    ),
  )) {
    variables.push(...readVariableGroup(parsing, group));
  }
  return variables;
}

export function readVariableGroup(parsing: ParsingContext, group: XmlNode): VariableDeclaration[] {
  const variables: VariableDeclaration[] = [];
  shape(group, ["constant", "retain", "nonretain"], ["variable"]);
  for (const attr of ["retain", "nonretain"])
    if (
      group.attributes[attr] !== undefined &&
      !["true", "false", "1", "0"].includes(group.attributes[attr]!)
    )
      fail("project.invalid", `${group.name}/@${attr}`);
  const constant = group.attributes.constant;
  if (constant !== undefined && !["true", "false", "1", "0"].includes(constant))
    fail("project.invalid", `${group.name}/@constant`);
  for (const variable of group.children.filter((child) => child.name === "variable")) {
    shape(variable, ["name", "address"], ["type", "initialValue"]);
    const type = required(variable, "type");
    const initialValue = readInitialValue(parsing, variable);
    variables.push({
      section: group.name as VariableDeclaration["section"],
      ...(["true", "1"].includes(constant ?? "") ? { constant: true } : {}),
      ...(["true", "1"].includes(group.attributes.retain ?? "") ? { retain: true } : {}),
      ...(["true", "1"].includes(group.attributes.nonretain ?? "") ? { nonRetain: true } : {}),
      name: attribute(variable, "name"),
      type: readType(parsing, type),
      ...(variable.attributes.address === undefined
        ? {}
        : { address: variable.attributes.address }),
      ...(initialValue === undefined ? {} : { initialValue }),
    });
  }
  return variables;
}
