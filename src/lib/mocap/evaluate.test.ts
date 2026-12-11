// `TAKES=<folder of exported take .json files> pnpm evaluate` prints quality measures for each
// take (see evaluate.ts). Skipped in the normal test run, which has no takes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evaluate } from "./evaluate";

const dir = process.env.TAKES;

/** Take files in the folder, or in its subfolders as the old app stored them (<id>/take.json). */
function takeFiles(root: string): string[] {
  return readdirSync(root).flatMap(name => {
    const path = join(root, name);
    if (statSync(path).isDirectory()) return takeFiles(path);
    return name.endsWith(".json") ? [path] : [];
  });
}

describe.skipIf(!dir)("take quality", () => {
  it("measures each take", () => {
    const rows = takeFiles(dir!).map(file => evaluate(JSON.parse(readFileSync(file, "utf8"))));
    expect(rows.length).toBeGreaterThan(0);
    console.log(JSON.stringify(rows, null, 2));
  });
});
