let settings = DEFAULTS;
const list = document.getElementById("list");
const enabled = document.getElementById("enabled");

function save() {
  chrome.storage.sync.set(settings);
  render();
}

function render() {
  enabled.checked = settings.enabled;
  list.innerHTML = "";
  if (!settings.filters.length) {
    list.innerHTML = '<li class="empty">No filters yet.</li>';
  }
  settings.filters.forEach((f, i) => {
    const li = document.createElement("li");
    if (!f.enabled) li.className = "off";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = f.enabled;
    cb.onchange = () => { f.enabled = cb.checked; save(); };
    const code = document.createElement("code");
    code.textContent = f.pattern;
    const del = document.createElement("button");
    del.textContent = "×";
    del.title = "Remove";
    del.onclick = () => { settings.filters.splice(i, 1); save(); };
    li.append(cb, code, del);
    list.append(li);
  });
}

enabled.onchange = () => { settings.enabled = enabled.checked; save(); };

document.getElementById("add").onsubmit = (e) => {
  e.preventDefault();
  const input = document.getElementById("pattern");
  const pattern = input.value.trim();
  const msg = document.getElementById("msg");
  msg.textContent = "";
  if (isTooBroad(pattern)) {
    msg.textContent = "That pattern would hide every file. Be more specific.";
    return;
  }
  if (pattern && !settings.filters.some((f) => f.pattern === pattern)) {
    settings.filters.push({ pattern, enabled: true });
    save();
  }
  input.value = "";
};

// Don't allow edits until stored settings are loaded (would overwrite them with defaults)
const controls = document.querySelectorAll("#enabled, #pattern, #add button");
controls.forEach((c) => (c.disabled = true));
chrome.storage.sync.get(DEFAULTS, (s) => {
  settings = s;
  controls.forEach((c) => (c.disabled = false));
  render();
});
