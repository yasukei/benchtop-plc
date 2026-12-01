import { fail } from "./project-errors.js";
import { TC6_NAMESPACE, type XmlNode } from "./xml.js";

export function shape(node: XmlNode, attributes: string[], children: string[], text = false): void {
  if (node.uri !== TC6_NAMESPACE) fail("project.unsupported", `{${node.uri}}${node.name}`);
  for (const key of Object.keys(node.attributes)) {
    if (!attributes.includes(key)) fail("project.unsupported", `${node.name}/@${key}`);
  }
  for (const child of node.children) {
    if (child.uri !== TC6_NAMESPACE || ![...children, "addData"].includes(child.name)) {
      fail("project.unsupported", `${node.name}/{${child.uri}}${child.name}`);
    }
  }
  if (!text && node.text.trim()) fail("project.invalid", `${node.name}/text()`);
  one(node, "addData", false);
}

export function one(node: XmlNode, name: string, required = true): XmlNode | undefined {
  const found = node.children.filter((child) => child.uri === TC6_NAMESPACE && child.name === name);
  if (found.length > 1) fail("project.unsupported", `${node.name}/${name}[2]`);
  if (!found.length && required) fail("project.missing", `${node.name}/${name}`);
  return found[0];
}

export function required(node: XmlNode, name: string): XmlNode {
  return one(node, name)!;
}

export function attribute(node: XmlNode, name: string): string {
  const value = node.attributes[name];
  if (value === undefined) fail("project.missing", `${node.name}/@${name}`);
  return value;
}

export function leaf(node: XmlNode, attributes: string[]): void {
  shape(node, attributes, []);
}

export const elementaryTypes = new Set(
  "BOOL SINT INT DINT LINT USINT UINT UDINT ULINT REAL LREAL TIME DATE DT TOD BYTE WORD DWORD LWORD".split(
    " ",
  ),
);
// Older project files used these element names, absent from TC6 v2.01. Read only.
export const legacyTimeTypes = ["LTIME", "LDATE", "LTOD", "LDT"];
export const xmlTypes: Record<string, string> = {
  STRING: "string",
  WSTRING: "wstring",
  TIME_OF_DAY: "TOD",
  DATE_AND_TIME: "DT",
  LTIME_OF_DAY: "LTOD",
  LDATE_AND_TIME: "LDT",
};
