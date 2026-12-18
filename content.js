(() => {
  let settings = DEFAULTS;
  let regexes = [];
  let showAll = false; // temporary override via the pill
  let timer = null;
  let pendingSince = 0;     // when the current burst of changes began
  let settingsVersion = 0;  // bumped whenever filters change
  let lastSig = "";         // page signature at the end of the previous apply()
  let needsCleanup = false; // we hid something/showed the pill, so leaving a PR page needs one more pass
  const matchCache = new Map(); // path -> boolean, cleared when filters change

  const DEBOUNCE_MS = 150;
  const MAX_WAIT_MS = 400;  // under constant DOM churn, still run at least this often
  const HIDE_ATTR = "data-prfilter-hidden";
  const MAX_WRAPPER_CHILDREN = 3; // a one-file wrapper is header + body; a list has many

  function isPrPage() {
    return /^\/[^/]+\/[^/]+\/pull\/\d+/.test(location.pathname);
  }

  function compile() {
    regexes = (settings.filters || [])
      .filter((f) => f.enabled)
      .map((f) => patternToRegex(f.pattern))
      .filter(Boolean);
    matchCache.clear();
    settingsVersion++;
  }

  function matches(path) {
    let hit = matchCache.get(path);
    if (hit === undefined) {
      hit = regexes.some((r) => r.test(path));
      if (matchCache.size > 5000) matchCache.clear();
      matchCache.set(path, hit);
    }
    return hit;
  }

  // Cheap fingerprint of the page; if it hasn't changed since the last pass there is nothing to redo.
  function pageSignature() {
    return [
      location.pathname,
      settingsVersion,
      showAll,
      document.querySelectorAll('[id^="diff-"]').length,
      document.querySelectorAll('li[role="treeitem"], li[data-tree-entry-type]').length,
      document.querySelectorAll(`[${HIDE_ATTR}]`).length // detects GitHub re-rendering away our marker
    ].join("|");
  }

  // Find every file block on the page along with its path.
  function collectFileBlocks() {
    const out = [];
    const seen = new Set();
    const add = (el, path) => {
      if (!el || !path || seen.has(el)) return;
      seen.add(el);
      out.push({ el, path: path.trim() });
    };

    // Classic + current diff containers
    document
      .querySelectorAll("[data-tagsearch-path], copilot-diff-entry[data-path], .file[data-path], div.file[data-file-path]")
      .forEach((el) => {
        const path =
          el.getAttribute("data-tagsearch-path") ||
          el.getAttribute("data-file-path") ||
          el.getAttribute("data-path");
        // Only leaf-most containers, never a wrapper around many files
        if (el.querySelector("[data-tagsearch-path], copilot-diff-entry, div.file[data-path]")) return;
        add(el, path);
      });

    // React-based diff view: div[id^="diff-"] holding exactly one file
    document.querySelectorAll('div[id^="diff-"]').forEach((el) => {
      if (seen.has(el) || el.querySelector('div[id^="diff-"]')) return;
      const link = el.querySelector('h3 a[title], a[class*="Link--primary"][title]');
      const path = link && link.getAttribute("title");
      if (path && path.includes(".")) add(el, path.replace(/[‎‏]/g, ""));
    });

    return out;
  }

  // Text of a tree row itself, without its nested children (no cloning)
  function ownLabel(li) {
    let t = "";
    for (const n of li.childNodes) {
      if (n.nodeType === 1 && n.matches("ul, li, [role='group']")) continue;
      t += n.textContent;
    }
    return t.trim();
  }

  // File-tree sidebar entries
  function collectTreeItems() {
    const out = [];
    document
      .querySelectorAll('li[data-tree-entry-type="file"], li[role="treeitem"]')
      .forEach((li) => {
        if (li.querySelector("li, ul, [role='group']") || li.getAttribute("data-tree-entry-type") === "directory") {
          const name = ownLabel(li);
          if (name) out.push({ el: li, path: name + "/", folder: true });
          return;
        }
        const a = li.querySelector('a[href*="#diff-"]');
        if (!a) return;
        const name = (a.getAttribute("title") || a.textContent || "").trim();
        if (!name) return;
        // Build the full path from ancestor folder rows
        let full = name;
        for (let p = li.parentElement && li.parentElement.closest("li"); p; p = p.parentElement && p.parentElement.closest("li")) {
          const seg = ownLabel(p);
          if (seg) full = seg + "/" + full;
        }
        const hash = (a.getAttribute("href") || "").split("#")[1] || "";
        out.push({ el: li, path: name, fullPath: full, diffId: hash });
      });
    return out;
  }

  function setHidden(el, hide) {
    if (hide) {
      if (!el.hasAttribute(HIDE_ATTR)) el.setAttribute(HIDE_ATTR, "1");
    } else if (el.hasAttribute(HIDE_ATTR)) {
      el.removeAttribute(HIDE_ATTR);
    }
  }

  // The matched element may be only the file header, with the code in a sibling.
  // Climb to a wrapper that is plausibly just this one file. Wrappers with many
  // children are file lists (GitHub lazy-loads more files into them): never hide those.
  function climbToFile(el, isOtherFile) {
    let cur = el;
    for (let i = 0; i < 3; i++) {
      const p = cur.parentElement;
      if (!p || p === document.body || p.matches("main, #files, [role='main'], form")) break;
      if (p.children.length > MAX_WRAPPER_CHILDREN) break;
      if (p.querySelector("[role='tree'], [role='treeitem']")) break;
      if (isOtherFile(p)) break;
      cur = p;
    }
    return cur;
  }

  function wholeFile(el, blocks) {
    return climbToFile(el, (p) => blocks.filter((b) => p.contains(b.el)).length !== 1);
  }

  function panelRoot(panel) {
    // Already contains the code: hide just this element
    if (panel.querySelector("table, [data-hunk], .blob-code, [class*='DiffLine'], [class*='diff-table']")) return panel;
    return climbToFile(panel, (p) => p.querySelectorAll('[id^="diff-"]').length > 1);
  }

  function apply() {
    if (!isPrPage() && !needsCleanup) return;
    if (pageSignature() === lastSig) return;
    const filtering = isPrPage() && settings.enabled && regexes.length > 0;
    const active = filtering && !showAll; // showAll only suspends hiding; counting continues
    const toHide = new Set();

    let count = 0;
    if (filtering) {
      const blocks = collectFileBlocks();
      const matchedIds = new Set();
      for (const { el, path } of blocks) {
        if (!matches(path)) continue;
        count++;
        if (active) toHide.add(wholeFile(el, blocks));
      }

      const tree = collectTreeItems();
      const folders = [];
      const leavesOf = new Map(); // folder row -> its file rows
      for (const t of tree) {
        if (t.folder) { folders.push(t); leavesOf.set(t.el, []); }
      }
      for (const t of tree) {
        if (t.folder) continue;
        for (let p = t.el.parentElement && t.el.parentElement.closest("li"); p; p = p.parentElement && p.parentElement.closest("li")) {
          if (leavesOf.has(p)) leavesOf.get(p).push(t);
        }
        if (!(matches(t.path) || (t.fullPath && matches(t.fullPath)))) continue;
        t.matched = true;
        if (t.diffId) matchedIds.add(t.diffId);
        if (!active) continue;
        toHide.add(t.el);
        const panel = t.diffId && document.getElementById(t.diffId);
        if (panel) toHide.add(panelRoot(panel));
      }
      count = Math.max(count, matchedIds.size);

      if (active) {
        // Folder rows matched by name, and folders whose files are all hidden
        const hiddenWithin = (el) => {
          for (let n = el; n; n = n.parentElement) if (toHide.has(n)) return true;
          return false;
        };
        for (const f of folders) if (matches(f.path)) toHide.add(f.el);
        for (const f of folders.slice().reverse()) {
          const leaves = leavesOf.get(f.el);
          if (leaves.length && leaves.every((t) => hiddenWithin(t.el))) toHide.add(f.el);
        }
      }
    }

    // Un-hide anything we hid earlier that should now be visible
    document.querySelectorAll(`[${HIDE_ATTR}]`).forEach((el) => {
      if (!toHide.has(el)) setHidden(el, false);
    });
    toHide.forEach((el) => setHidden(el, true));
    updatePill(filtering ? count : 0);
    needsCleanup = filtering;
    lastSig = pageSignature();
  }

  function schedule() {
    // Debounce bursts of DOM changes, but cap the delay so filtered files don't
    // linger on screen while GitHub keeps loading more diffs.
    const now = Date.now();
    if (!pendingSince) pendingSince = now;
    clearTimeout(timer);
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, MAX_WAIT_MS - (now - pendingSince)));
    timer = setTimeout(() => {
      pendingSince = 0;
      apply();
    }, wait);
  }

  function updatePill(count) {
    let pill = document.getElementById("prfilter-pill");
    if (!count) {
      pill?.remove();
      return;
    }
    if (!pill) {
      pill = document.createElement("button");
      pill.id = "prfilter-pill";
      Object.assign(pill.style, {
        position: "fixed", bottom: "16px", right: "16px", zIndex: 2147483647,
        padding: "6px 12px", borderRadius: "999px", border: "1px solid #d0d7de",
        background: "#f6f8fa", color: "#24292f", font: "12px system-ui, sans-serif",
        cursor: "pointer", boxShadow: "0 1px 4px rgba(0,0,0,.2)"
      });
      pill.addEventListener("click", () => { showAll = !showAll; apply(); });
      document.body.appendChild(pill);
    }
    pill.textContent = showAll
      ? `Showing ${count} filtered file${count === 1 ? "" : "s"} (click to hide)`
      : `${count} file${count === 1 ? "" : "s"} hidden by filter (click to show)`;
  }

  function load() {
    chrome.storage.sync.get(DEFAULTS, (s) => {
      settings = s;
      compile();
      schedule();
    });
  }

  chrome.storage.onChanged.addListener(load);
  const style = document.createElement("style");
  style.textContent = `[${HIDE_ATTR}] { display: none !important; }`;
  document.documentElement.appendChild(style);
  const isOurs = (n) => n.id === "prfilter-pill";
  new MutationObserver((muts) => {
    // Nothing to do off PR pages (unless we still need to clean up after leaving one)
    if (!needsCleanup && !isPrPage()) return;
    for (const m of muts) {
      if (m.target.id === "prfilter-pill") continue;
      let ours = m.addedNodes.length + m.removedNodes.length > 0;
      for (const n of m.addedNodes) if (!isOurs(n)) { ours = false; break; }
      if (ours) for (const n of m.removedNodes) if (!isOurs(n)) { ours = false; break; }
      if (!ours) return schedule(); // first real change is enough
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("turbo:render", schedule);
  window.addEventListener("popstate", schedule);
  load();
})();
