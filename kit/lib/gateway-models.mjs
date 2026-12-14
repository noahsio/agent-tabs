import path from "node:path";

export const CAT_PREFIX = "!cat ";

/** The file a provider's `apiKey` points at, when it is one of ours (`!cat <keysDir>/…`). */
export function referencedKeyFile(keysDir, provider) {
  const apiKey = provider?.apiKey;
  if (typeof apiKey !== "string" || !apiKey.startsWith(CAT_PREFIX)) return undefined;
  const argument = apiKey.slice(CAT_PREFIX.length);
  const file = argument.startsWith("'") && argument.endsWith("'") && argument.length >= 2 ? argument.slice(1, -1).replace(/'\\''/g, "'") : argument;
  return path.dirname(file) === keysDir ? file : undefined;
}

// OmO compacts at 0.7 x 428000, about 300k tokens, for windows in this range.
const OPUS_COMPACTION = { id: "claude-opus-5-5", contextWindow: 428_000 };

/** Add a default without changing a user's override or the gateway's catalog. */
export function setOpusCompactionDefault(provider) {
  const { id, contextWindow } = OPUS_COMPACTION;
  const overrides = provider.modelOverrides ?? {};
  const opus = overrides[id] ?? {};
  if (Object.hasOwn(opus, "contextWindow")) return false;
  provider.modelOverrides = { ...overrides, [id]: { ...opus, contextWindow } };
  return true;
}
