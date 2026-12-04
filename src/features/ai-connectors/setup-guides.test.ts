import { describe, expect, it } from "vitest";
import { ASSISTANT_GUIDES, TEST_PROMPT } from "./setup-guides";

describe("assistant setup guides", () => {
  it("covers ChatGPT and Claude with a provider help link and numbered steps", () => {
    expect(ASSISTANT_GUIDES.map((guide) => guide.id)).toEqual(["chatgpt", "claude"]);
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
