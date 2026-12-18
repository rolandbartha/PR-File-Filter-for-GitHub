// Shared defaults + glob matching (used by content script and popup)
const DEFAULTS = {
  enabled: true,
  filters: [{ pattern: "*.spec.ts", enabled: true }]
};

const REGEX_SPECIAL = /[.+^${}()|[\]\\]/g;

// Glob -> regex source. "*" stays inside a folder, "**" crosses folders,
// "**/" may also match nothing (so "**/x" matches a top-level "x").
function globBody(p) {
  let re = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "*") {
      if (p[i + 1] === "*") {
        if (p[i + 2] === "/") { re += "(?:.*/)?"; i += 2; }
        else { re += ".*"; i++; }
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(REGEX_SPECIAL, "\\$&");
  }
  return re;
}

function patternToRegex(pattern) {
  const p = pattern.trim();
  if (!p) return null;
  // Trailing "/" = folder: matches any path that passes through that folder
  if (p.endsWith("/")) {
    const body = p.replace(/^\/+|\/+$/g, "");
    if (!body) return null;
    return new RegExp((body.includes("/") ? "^" : "(^|/)") + globBody(body) + "/", "i");
  }
  // No wildcard -> substring match on the full path
  if (!p.includes("*") && !p.includes("?")) {
    return new RegExp(p.replace(REGEX_SPECIAL, "\\$&"), "i");
  }
  // Patterns without "/" match the file name anywhere in the tree
  return new RegExp((p.includes("/") ? "^" : "(^|/)") + globBody(p) + "$", "i");
}

// True if a pattern would hide practically every file (e.g. "*" or ".")
function isTooBroad(pattern) {
  const re = patternToRegex(pattern);
  if (!re) return false;
  return ["a.ts", "src/b/c.js", "README.md", ".github/x.yml"].every((s) => re.test(s));
}
