import { parseConfiguration } from "@benchtop-plc/compiler";
import { describe, expect, it } from "vitest";
import { splitConfiguration } from "./configuration.js";
import { ParsingContext } from "./parsing.js";

const source = (declarations: string) =>
  `CONFIGURATION Plant RESOURCE Station ON Cpu
${declarations}
END_RESOURCE END_CONFIGURATION`;

describe("configuration exchange policy", () => {
  it("retains tasks declared after a program and binds the instance to them", () => {
    const text = source(`
TASK First (INTERVAL := T#10ms, PRIORITY := 0);
PROGRAM Instance WITH Later : Main (Enable := NOT (TRUE OR FALSE));
TASK Later (INTERVAL := T#20ms, PRIORITY := 1);`);

    expect(parseConfiguration(text).diagnostics).toContainEqual(
      expect.objectContaining({ code: "config.task-count" }),
    );
    expect(splitConfiguration(new ParsingContext(), text).tasks).toEqual([
      { name: "First", interval: "PT0.01S", priority: 0, instances: [] },
      {
        name: "Later",
        interval: "PT0.02S",
        priority: 1,
        instances: [{ name: "Instance", typeName: "Main" }],
      },
    ]);
  });

  it("exchanges a constant priority expression outside the executable subset", () => {
    const text = source(`TASK Cyclic (INTERVAL := T#10ms, PRIORITY := 1 + 2);
PROGRAM Instance WITH Cyclic : Main;`);

    expect(parseConfiguration(text).diagnostics).toContainEqual(
      expect.objectContaining({ code: "config.priority" }),
    );
    expect(splitConfiguration(new ParsingContext(), text).tasks[0]?.priority).toBe(3);
  });
});
