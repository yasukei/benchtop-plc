import type { Diagnostic } from "@benchtop-plc/core";
import type { JsonValue } from "./model.js";
import { encodePanel } from "./panel.js";
import type { ParsingContext } from "./parsing.js";
import { fail } from "./project-errors.js";
import { attribute, shape } from "./tc6-schema.js";
import {
  element,
  escapeXml,
  INTERFACE_NAMESPACE,
  PANEL_NAMESPACE,
  SOURCE_NAMESPACE,
  TC6_NAMESPACE,
  type XmlNode,
} from "./xml.js";

function validJson(value: unknown, seen = new Set<object>(), depth = 0): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value !== "object" || depth > 128 || seen.has(value)) return false;
  if (
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) !== Object.prototype &&
    Object.getPrototypeOf(value) !== null
  )
    return false;
  seen.add(value);
  const entries: unknown[] = Array.isArray(value) ? Array.from(value) : Object.values(value);
  const valid = entries.every((entry) => validJson(entry, seen, depth + 1));
  seen.delete(value);
  return valid;
}

function readPanel(text: string): JsonValue {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    fail("project.invalid", "addData/panel");
  }
  if (!validJson(parsed)) fail("project.invalid", "addData/panel");
  return parsed;
}

export function readExtensions(
  parsing: ParsingContext,
  root: XmlNode,
  diagnostics: Diagnostic[],
): { panel: JsonValue; sources: Map<XmlNode, string>; interfaces: string[] } {
  let panel: JsonValue = null;
  const interfaces: string[] = [];
  const sources = new Map<XmlNode, string>();
  const visit = (node: XmlNode): void => {
    const seen = new Set<string>();
    for (const child of node.children) {
      if (child.uri !== TC6_NAMESPACE || child.name !== "addData") {
        visit(child);
        continue;
      }
      shape(child, [], ["data"]);
      for (const data of child.children) {
        if (data.name !== "data") continue;
        const name = attribute(data, "name");
        for (const key of Object.keys(data.attributes)) {
          if (key !== "name" && key !== "handleUnknown")
            fail("project.unsupported", `addData/data/@${key}`);
        }
        if (
          !["preserve", "discard", "implementation"].includes(attribute(data, "handleUnknown")) ||
          data.children.length !== 1 ||
          data.text.trim()
        )
          fail("project.invalid", `addData/${name}`);
        const known =
          (node === root &&
            (name === PANEL_NAMESPACE ||
              name === SOURCE_NAMESPACE ||
              name === INTERFACE_NAMESPACE)) ||
          (node.uri === TC6_NAMESPACE &&
            ["pou", "dataType", "configuration"].includes(node.name) &&
            name === SOURCE_NAMESPACE);
        if (!known) {
          diagnostics.push({ code: "project.dropped-data", severity: "warning", args: { name } });
          continue;
        }
        if (seen.has(name)) fail("project.invalid", `addData/${name}[2]`);
        seen.add(name);
        if (data.children.length !== 1) fail("project.invalid", `addData/${name}`);
        const payload = data.children[0]!;
        if (name === INTERFACE_NAMESPACE) {
          if (
            data.attributes.handleUnknown !== "discard" ||
            payload.uri !== name ||
            payload.name !== "interfaces" ||
            payload.attributes.version !== "1" ||
            Object.keys(payload.attributes).length !== 1 ||
            payload.text.trim()
          )
            fail("project.invalid", "addData/interfaces");
          for (const source of payload.children) {
            if (
              source.uri !== name ||
              source.name !== "source" ||
              Object.keys(source.attributes).length ||
              source.children.length ||
              (parsing.pou(source.text).ast ?? parsing.pou(source.text, true).ast)?.kind !==
                "interface"
            )
              fail("project.invalid", "addData/interfaces/source");
            interfaces.push(source.text);
          }
          continue;
        }
        if (
          payload.uri !== name ||
          payload.name !== (name === PANEL_NAMESPACE ? "panel" : "source") ||
          !(name === PANEL_NAMESPACE ? ["1", "2"] : ["1"]).includes(
            payload.attributes.version ?? "",
          ) ||
          Object.keys(payload.attributes).length !== 1 ||
          payload.children.length
        ) {
          fail("project.unsupported", `addData/${name}`);
        }
        if (name === PANEL_NAMESPACE) {
          panel = readPanel(payload.text);
        } else sources.set(node, payload.text);
      }
    }
  };
  visit(root);
  return { panel, sources, interfaces };
}

export function sourceXml(source: string): string {
  return element(
    "data",
    { name: SOURCE_NAMESPACE, handleUnknown: "discard" },
    element("source:source", { version: "1" }, escapeXml(source)),
  );
}

export function projectExtensionsXml(panel: JsonValue, interfaceSources: string[]): string {
  if (!validJson(panel)) fail("project.invalid", "panel");
  const encoded = encodePanel(panel);
  const json = JSON.stringify(encoded.value);
  if (json === undefined) fail("project.invalid", "panel");

  const panelXml = element(
    "data",
    { name: PANEL_NAMESPACE, handleUnknown: "discard" },
    element("panel:panel", { version: encoded.version }, escapeXml(json)),
  );
  const interfacesXml = interfaceSources.length
    ? element(
        "data",
        { name: INTERFACE_NAMESPACE, handleUnknown: "discard" },
        element(
          "interfaces",
          { xmlns: INTERFACE_NAMESPACE, version: "1" },
          interfaceSources.map((source) => element("source", {}, escapeXml(source))).join(""),
        ),
      )
    : "";
  return element("addData", {}, panelXml + interfacesXml);
}
