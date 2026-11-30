import config from "./internal/config";

// SSRF guard for REQUEST buttons on notification cards (SPBL-2302): the card data says which URL the bot calls,
// so only HTTPS Speybl hosts (and the configured Speybl AI backend) are allowed, never internal Azure addresses.
export const isAllowedCallbackUrl = (url: unknown, speyblAiBase = config.SpeyblAiBase): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(String(url));
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (speyblAiBase) {
    try {
      const base = new URL(speyblAiBase);
      if (parsed.protocol === base.protocol && parsed.host === base.host) {
        return true;
      }
    } catch {
      // ignore a malformed SPEYBL_AI_BASE, the Speybl host rule below still applies
    }
  }
  return parsed.protocol === "https:" && (host === "speybl.com" || host.endsWith(".speybl.com"));
};
