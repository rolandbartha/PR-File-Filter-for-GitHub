(() => {
  let settings = DEFAULTS;
  let regexes = [];
  let showAll = false; // temporary override via the pill
  let hiddenCount = 0;
  let timer = null;

  const HIDE_ATTR = "data-prfilter-hidden";

  function isPrFilesPage() {
    return /^\/[^/]+\/[^/]+\/pull\/\d+/.test(location.pathname);
  }

  function compile() {
    regexes = (settings.filters || [])
      .filter((f) => f.enabled)
      .map((f) => patternToRegex(f.pattern))
      .filter(Boolean);
  }

  function matches(path) {
    return regexes.some((r) => r.test(path));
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

  // File-tree sidebar entries
  function collectTreeItems() {
    const out = [];
    document
      .querySelectorAll('li[data-tree-entry-type="file"], li[role="treeitem"]')
      .forEach((li) => {
        if (li.querySelector("li, ul, [role='group']") || li.getAttribute("data-tree-entry-type") === "directory") {
          // Folder row: label is its own text, without the nested children
          const clone = li.cloneNode(true);
          clone.querySelectorAll("ul, [role='group'], li li").forEach((n) => n.remove());
          const name = clone.textContent.trim();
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
          const c = p.cloneNode(true);
          c.querySelectorAll("ul, [role='group'], li li").forEach((n) => n.remove());
          const seg = c.textContent.trim();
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

  // The matched element may be only the file header, with the code diff in a sibling.
  // Climb to the largest ancestor that still contains just this one file.
  function wholeFile(el, blocks) {
    let cur = el;
    for (let i = 0; i < 4; i++) {
      const p = cur.parentElement;
      if (!p || p === document.body || p.matches("main, #files, [role='main'], form")) break;
      if (p.querySelector("[role='tree'], [role='treeitem']")) break;
      const inside = blocks.filter((b) => p.contains(b.el)).length;
      if (inside !== 1) break;
      cur = p;
    }
    return cur;
  }

  // The element with id="diff-<hash>" may be just an anchor/header; if a following
  // sibling holds the code, hide up to the next file's anchor as well.
  function panelRoot(panel) {
    if (panel.querySelector(".diff-table, table, [class*='diff-'], [data-hunk], .blob-code, [class*='DiffLine']")) return panel;
    // Looks like a bare header: climb to the wrapper holding only this file
    let cur = panel;
    for (let i = 0; i < 3; i++) {
      const p = cur.parentElement;
      if (!p || p === document.body || p.matches("main, #files, [role='main'], form")) break;
      const others = p.querySelectorAll('[id^="diff-"]');
      if (others.length > 1) break;
      cur = p;
    }
    return cur;
  }

  function apply() {
    if (!isPrFilesPage()) return updatePill(0);

    const active = settings.enabled && !showAll && regexes.length > 0;
    const blocks = collectFileBlocks();
    let count = 0;
    const toHide = new Set();
    const matchedIds = new Set();
    for (const { el, path } of blocks) {
      if (!(settings.enabled && regexes.length && matches(path))) continue;
      count++;
      if (active) toHide.add(wholeFile(el, blocks));
    }
    if (active) {
      const tree = collectTreeItems();
      for (const { el, path, fullPath, diffId, folder } of tree) {
        if (!(matches(path) || (fullPath && matches(fullPath)))) continue;
        toHide.add(el); // files by name, folders by "name/"
        // Remove the file's diff panel too, found via the tree link's #diff-<hash>
        const panel = diffId && document.getElementById(diffId);
        if (panel) {
          toHide.add(panelRoot(panel));
          matchedIds.add(diffId);
        }
      }
      // Also hide folders whose files are all hidden
      const hiddenWithin = (el) => toHide.has(el) || [...toHide].some((h) => h.contains(el));
      for (const { el, folder } of tree) {
        if (!folder || toHide.has(el)) continue;
        const leaves = tree.filter((t) => !t.folder && el.contains(t.el));
        if (leaves.length && leaves.every((t) => hiddenWithin(t.el))) toHide.add(el);
      }
    }
    // Un-hide anything we hid earlier that should now be visible
    document.querySelectorAll(`[${HIDE_ATTR}]`).forEach((el) => {
      if (!toHide.has(el)) setHidden(el, false);
    });
    toHide.forEach((el) => setHidden(el, true));
    count = Math.max(count, matchedIds.size);
    hiddenCount = count;
    updatePill(count);
  }

  function schedule() {
    // Debounce: GitHub mutates the DOM constantly while loading/scrolling diffs
    clearTimeout(timer);
    timer = setTimeout(apply, 250);
  }

  function updatePill(count) {
    let pill = document.getElementById("prfilter-pill");
    if (!count || !isPrFilesPage()) {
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
  new MutationObserver((muts) => {
    // Ignore our own pill being added/removed
    if (muts.every((m) => m.target.id === "prfilter-pill" || [...m.addedNodes, ...m.removedNodes].every((n) => n.id === "prfilter-pill"))) return;
    schedule();
  }).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener("turbo:render", schedule);
  window.addEventListener("popstate", schedule);
  load();
})();
