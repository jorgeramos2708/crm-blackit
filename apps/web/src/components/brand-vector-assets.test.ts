import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const assets = [
  ["blackit-mark.svg", "#ffffff"],
  ["blackit-mark-transparent.svg", "#ffffff"],
  ["blackit-mark-transparent-ink.svg", "#0f172a"],
  ["blackit-logo.svg", "#ffffff"],
] as const;

describe("logotipos vectoriales BLACKit!", () => {
  it.each(assets)(
    "%s usa paths nítidos y conserva los colores de marca",
    (file, detail) => {
      const svg = readFileSync(
        resolve(import.meta.dirname, "../../public", file),
        "utf8",
      );
      expect(svg).toContain('viewBox="0 0 2702 850"');
      expect(svg).toContain("<path");
      expect(svg).toContain('fill="#c4ff02"');
      expect(svg).toContain(`fill="${detail}"`);
      expect(svg).not.toContain("<image");
      expect(svg).not.toContain("<text");
    },
  );
});
