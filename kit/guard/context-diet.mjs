// Long eval/bash output is expensive to keep re-reading in Claude sessions. Keep the head and tail in context
// and leave the whole output in a file the model can read with offset/limit if it needs the middle.
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const LIMIT = 12_000;
const HEAD = 8_000;
const TAIL = 3_000;
const SPILL_DIR = join(tmpdir(), "omo-context-diet");

export default function contextDiet(pi) {
  pi.on("tool_result", (event, ctx) => {
    if (ctx?.model?.api !== "anthropic-messages" || (event.toolName !== "eval" && event.toolName !== "bash") || !Array.isArray(event.content)) return;
    const texts = event.content.filter((block) => block.type === "text" && typeof block.text === "string");
    const full = texts.map((block) => block.text).join("\n");
    if (full.length <= LIMIT) return;
    mkdirSync(SPILL_DIR, { recursive: true, mode: 0o700 });
    const file = join(SPILL_DIR, `${event.toolCallId.replace(/[^A-Za-z0-9_-]/g, "_")}.txt`);
    writeFileSync(file, full, { mode: 0o600 });
    const cut = full.length - HEAD - TAIL;
    const note = `\n\n[... ${cut} characters cut to keep the context small; the whole output (${full.length} characters) is in ${file} - read it with offset/limit if you need the middle ...]\n\n`;
    const others = event.content.filter((block) => !texts.includes(block));
    return { content: [{ type: "text", text: full.slice(0, HEAD) + note + full.slice(-TAIL) }, ...others] };
  });
}
