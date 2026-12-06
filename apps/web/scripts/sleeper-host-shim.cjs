// For runs inside the Claude cloud sandbox: its network allows api.sleeper.app but not api.sleeper.com
// (same API). Preloaded with NODE_OPTIONS="--require ./scripts/sleeper-host-shim.cjs".
const orig = globalThis.fetch;
globalThis.fetch = (input, init) => {
  let url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.sleeper.com/")) url = url.replace("https://api.sleeper.com/", "https://api.sleeper.app/");
  return orig(url, init);
};
