// Shared defaults + glob matching (used by content script and popup)
const DEFAULTS = {
  enabled: true,
  filters: [{ pattern: "*.spec.ts", enabled: true }]
};

function patternToRegex(pattern) {
  const p = pattern.trim();
  if (!p) return null;
  // Trailing "/" = folder: matches any path that passes through that folder
  if (p.endsWith("/")) {
    const body = p.replace(/^\/+|\/+$/g, "");
    if (!body) return null;
    let re = "";
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "*") {
        if (body[i + 1] === "*") { re += ".*"; i++; } else re += "[^/]*";
      } else if (c === "?") re += "[^/]";
      else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
    return new RegExp((body.includes("/") ? "^" : "(^|/)") + re + "/", "i");
  }
  // No wildcard -> substring match on the full path
  if (!p.includes("*") && !p.includes("?")) {
    const esc = p.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    return new RegExp(esc, "i");
  }
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*") {
      if (p[i + 1] === "*") { re += ".*"; i++; } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  // Patterns without "/" match the file name anywhere in the tree
  const anchored = p.includes("/") ? "^" : "(^|/)";
  return new RegExp(anchored + re + "$", "i");
}
