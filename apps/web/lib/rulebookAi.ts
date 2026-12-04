// Server only: asks Claude to read a pasted rulebook (see lib/rulebook.ts).
// Needs ANTHROPIC_API_KEY in the deployment's environment variables.

import Anthropic from "@anthropic-ai/sdk";
import { READING_PROMPT, READING_SCHEMA, settingsGuide, type RawReading } from "./rulebook";

export const RULEBOOK_MODEL = "claude-opus-5-5";

export class RulebookSetupError extends Error {}

export async function readRulebook(text: string, leagueFacts: string): Promise<RawReading> {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new RulebookSetupError("Reading rulebooks isn't switched on yet: add an ANTHROPIC_API_KEY environment variable in Vercel and redeploy.");
  }
  const client = new Anthropic();
  const response = await client.messages.create({
    model: RULEBOOK_MODEL,
    max_tokens: 16000,
    output_config: { effort: "medium", format: { type: "json_schema", schema: READING_SCHEMA as unknown as Record<string, unknown> } },
    system: READING_PROMPT.replace("<SETTINGS>", settingsGuide()),
    messages: [
      {
        role: "user",
        content: `What the app already knows about this league from Sleeper: ${leagueFacts}\n\n<rulebook>\n${text}\n</rulebook>`,
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude couldn't read this text. Try pasting only the league rules.");
  if (response.stop_reason === "max_tokens") throw new Error("The rulebook is too long to read in one go. Paste the keeper, draft and playoff sections only.");
  const block = response.content.find((b) => b.type === "text");
  if (!block || block.type !== "text") throw new Error("Claude didn't return an answer. Try again.");
  return JSON.parse(block.text) as RawReading;
}
