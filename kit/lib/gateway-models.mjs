import path from "node:path";

export const CAT_PREFIX = "!cat ";

export function isGatewayProtocol(value) {
  return value === "anthropic-messages" || value === "openai-responses" || value === "openai-completions";
}

/** The file a provider's `apiKey` points at, when it is one of ours (`!cat <keysDir>/…`). */
export function referencedKeyFile(keysDir, provider) {
  const apiKey = provider?.apiKey;
  if (typeof apiKey !== "string" || !apiKey.startsWith(CAT_PREFIX)) return undefined;
  const argument = apiKey.slice(CAT_PREFIX.length);
  const file = argument.startsWith("'") && argument.endsWith("'") && argument.length >= 2 ? argument.slice(1, -1).replace(/'\\''/g, "'") : argument;
  return path.dirname(file) === keysDir ? file : undefined;
}

// OmO compacts at about (contextWindow - 16k) x 0.7, so this ceiling keeps compaction near 290k tokens.
const COMPACTION_CONTEXT_WINDOW = 428_000;

/** Add defaults without changing the user's overrides or the gateway's catalog. */
export function setCompactionDefaults(provider) {
  if (!Array.isArray(provider.models)) return false;
  const overrides = provider.modelOverrides ?? {};
  const defaults = [];
  for (const model of provider.models) {
    if (typeof model?.id !== "string" || typeof model.contextWindow !== "number" || model.contextWindow <= COMPACTION_CONTEXT_WINDOW) continue;
    const override = overrides[model.id] ?? {};
    if (!Object.hasOwn(override, "contextWindow")) defaults.push([model.id, { ...override, contextWindow: COMPACTION_CONTEXT_WINDOW }]);
  }
  if (defaults.length === 0) return false;
  provider.modelOverrides = { ...overrides, ...Object.fromEntries(defaults) };
  return true;
}
