import { describe, expect, it } from "vitest";
import { ASSISTANT_GUIDES, splitCode, stepText, TEST_PROMPT } from "./setup-guides";

describe("assistant setup guides", () => {
  it("covers ChatGPT, Claude, Claude Desktop and Codex with a help link and steps", () => {
    expect(ASSISTANT_GUIDES.map((guide) => guide.id)).toEqual([
      "chatgpt",
      "claude",
      "claude-desktop",
      "codex",
    ]);
    for (const guide of ASSISTANT_GUIDES) {
      expect(guide.helpUrl.startsWith("https://")).toBe(true);
      expect(guide.steps.length).toBeGreaterThanOrEqual(4);
      expect(guide.steps.every((step) => step.length < 200)).toBe(true);
    }
  });

  it("uses a test question that does not depend on a manager scope", () => {
    expect(TEST_PROMPT).toMatch(/staff directory/);
  });
});

describe("step rendering helpers", () => {
  it("fills in the address placeholder", () => {
    expect(stepText("Type `codex mcp add kazi --url {address}`", "https://k.test/api/mcp")).toBe(
      "Type `codex mcp add kazi --url https://k.test/api/mcp`",
    );
  });

  it("separates code spans from plain text", () => {
    expect(splitCode("Type `codex` now")).toEqual([
      { text: "Type ", code: false },
      { text: "codex", code: true },
      { text: " now", code: false },
    ]);
  });
});
