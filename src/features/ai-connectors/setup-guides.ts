/**
 * Plain-language setup steps for each assistant. Menu names change over time, so
 * each guide links to the provider's own help article as the source of truth.
 */
export type AssistantGuide = {
  id: "chatgpt" | "claude";
  name: string;
  /** Who can do this step: some plans need an administrator to switch it on. */
  planNote: string;
  helpUrl: string;
  steps: string[];
};

export const ASSISTANT_GUIDES: AssistantGuide[] = [
  {
    id: "chatgpt",
    name: "ChatGPT",
    planNote:
      "Developer mode and custom connectors are not on every plan. If you don't see them, ask your administrator or check OpenAI's help article.",
    helpUrl: "https://help.openai.com/en/articles/12584461",
    steps: [
      "Open ChatGPT in a web browser on a computer. The app on phones doesn't add connectors.",
      "Go to Settings, then Apps, then Advanced settings, and turn on Developer mode.",
      "Back in Apps, click Create. Name it Kazi, paste the Kazi address from above, choose OAuth, and click Create.",
      "A Kazi sign-in window opens. Sign in if asked, then click Allow.",
      "Start a new chat, click the + button, choose More, then Developer Mode, and switch Kazi on.",
    ],
  },
  {
    id: "claude",
    name: "Claude",
    planNote:
      "On Team and Enterprise plans an administrator adds Kazi first, then each person connects their own account.",
    helpUrl:
      "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
    steps: [
      "Open claude.ai in a web browser and go to Customize, then Connectors. Some versions call this Settings, then Connectors.",
      "Click Add custom connector.",
      "Name it Kazi, paste the Kazi address from above, and click Add.",
      "A Kazi sign-in window opens. Sign in if asked, then click Allow.",
      "Start a new chat, click the + button, choose Connectors, and switch Kazi on.",
    ],
  },
];

/** Example question that shows the connection works. Kept inside what everyone can see. */
export const TEST_PROMPT = "List the people in the staff directory, grouped by department.";
