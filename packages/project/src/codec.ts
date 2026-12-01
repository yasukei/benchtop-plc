import type { Diagnostic } from "@benchtop-plc/core";
import { ConfigurationError } from "./configuration.js";
import type { Project, ProjectResult } from "./model.js";
import { ParsingContext } from "./parsing.js";
import { ProjectError } from "./project-errors.js";
import { readTc6Project } from "./tc6-reader.js";
import { writeTc6Project } from "./tc6-writer.js";
import { parseXml, XmlParseError } from "./xml.js";

function readProjectWithContext(parsing: ParsingContext, xml: string): ProjectResult<Project> {
  const diagnostics: Diagnostic[] = [];
  try {
    return { value: readTc6Project(parsing, parseXml(xml), diagnostics), diagnostics };
  } catch (error) {
    if (error instanceof XmlParseError)
      diagnostics.push({ code: "project.invalid-xml", severity: "error", args: {} });
    else if (error instanceof ProjectError || error instanceof ConfigurationError)
      diagnostics.push(error.diagnostic);
    else throw error;
    return { value: null, diagnostics };
  }
}

/** Read the supported TC6 subset and return localizable diagnostics for invalid input. */
export function readProject(xml: string): ProjectResult<Project> {
  return readProjectWithContext(new ParsingContext(), xml);
}

/** Validate through the same supported-subset reader before returning an XML document. */
export function writeProject(project: Project): ProjectResult<string> {
  const parsing = new ParsingContext();
  try {
    const result = writeTc6Project(parsing, project);
    if (result.value === null) return result;
    const validation = readProjectWithContext(parsing, result.value);
    return { value: validation.value ? result.value : null, diagnostics: validation.diagnostics };
  } catch (error) {
    if (error instanceof ProjectError || error instanceof ConfigurationError)
      return { value: null, diagnostics: [error.diagnostic] };
    throw error;
  }
}
