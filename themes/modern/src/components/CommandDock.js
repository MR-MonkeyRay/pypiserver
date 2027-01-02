import { t } from "../lib/i18n.js";
import { untrusted } from "../lib/site.js";
import { say } from "../lib/say.js";
import { ref, watchEffect } from "../lib/state.js";
import { copyText } from "./clipboard.js";
import { iconCheck, iconCopy } from "./icons.js";

const readTool = (storageKey) => {
  try {
    const v = localStorage.getItem(storageKey);
    if (v === "pip" || v === "uv") return v;
  } catch {}
  return "pip";
};

export function createCommandDock({ storageKey = "pypi_tool", getChoices }) {
  const activeTool = ref(readTool(storageKey));
  const copied = ref(false);
  let copyTimer = null;

  const root = document.createElement("section");
  root.className = "cmd-dock";

  const tabs = document.createElement("div");
  tabs.className = "cmd-tabs";
  tabs.setAttribute("role", "group");

  const glider = document.createElement("span");
  glider.className = "cmd-tab-glider";
  glider.setAttribute("aria-hidden", "true");

  const btnPip = document.createElement("button");
  btnPip.type = "button";
  btnPip.className = "cmd-tab";
  btnPip.textContent = "pip";

  const btnUv = document.createElement("button");
  btnUv.type = "button";
  btnUv.className = "cmd-tab";
  btnUv.textContent = "uv";

  const setTool = (tool) => {
    activeTool.value = tool;
    try { localStorage.setItem(storageKey, tool); } catch {}
  };
  btnPip.addEventListener("click", () => setTool("pip"));
  btnUv.addEventListener("click", () => setTool("uv"));
  tabs.append(glider, btnPip, btnUv);

  const pre = document.createElement("pre");
  pre.className = "cmd-code mono";
  pre.tabIndex = 0;

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "cmd-copy-btn";

  const manual = document.createElement("label");
  manual.className = "cmd-manual";
  manual.hidden = true;
  const hint = document.createElement("span");
  const input = document.createElement("input");
  input.className = "mono";
  input.readOnly = true;
  input.addEventListener("click", () => input.select());
  manual.append(hint, input);
  let current;
  copyBtn.addEventListener("click", async () => {
    const choices = getChoices();
    const cmd = choices[activeTool.value] || choices.pip;
    const success = await copyText(cmd);
    if (cmd !== current) return;
    manual.hidden = success;
    if (!success) {
      copied.value = false;
      input.value = cmd;
      input.focus();
      input.select();
      say(t("manualCommand"));
    } else {
      copied.value = true;
      say(t("copiedWhat", t("copyCommand")));
      clearTimeout(copyTimer);
      copyTimer = setTimeout(() => { copied.value = false; }, 1600);
    }
  });

  const sources = document.createElement("details");
  sources.className = "cmd-sources";
  const summary = document.createElement("summary");
  const note = document.createElement("span");
  sources.append(summary, note);
  root.append(tabs, pre, copyBtn, manual, sources);

  const renderCommandTokens = (cmd) => {
    pre.textContent = "";
    const promptSpan = document.createElement("span");
    promptSpan.className = "cmd-prompt";
    promptSpan.textContent = "$";
    pre.appendChild(promptSpan);

    const parts = cmd.split(/(\s+)/);
    parts.forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) {
        pre.appendChild(document.createTextNode(part));
        return;
      }
      const span = document.createElement("span");
      if (/^https?:\/\//.test(part) || part.includes("==")) {
        span.className = "cmd-hl";
      } else if (part.startsWith("--")) {
        span.className = "cmd-flag";
      }
      span.textContent = part;
      pre.appendChild(span);
    });
  };

  watchEffect(() => {
    tabs.setAttribute("aria-label", t("tools"));
    const tool = activeTool.value;
    tabs.dataset.active = tool;
    summary.textContent = t(untrusted ? "httpIndex" : "indexPolicy");
    note.textContent = t(tool === "pip" ? "pipPolicy" : "uvPolicy");
    btnPip.classList.toggle("on", tool === "pip");
    btnPip.setAttribute("aria-pressed", String(tool === "pip"));
    btnUv.classList.toggle("on", tool === "uv");
    btnUv.setAttribute("aria-pressed", String(tool === "uv"));

    const choices = getChoices();
    const cmd = choices[tool] || choices.pip;
    hint.textContent = t("manualCommand");
    if (current !== cmd) {
      current = cmd;
      clearTimeout(copyTimer);
      copied.value = false;
      manual.hidden = true;
      renderCommandTokens(cmd);
    }

    const isCopied = copied.value;
    copyBtn.classList.toggle("copied", isCopied);
    copyBtn.setAttribute("aria-label", t("copyCommand"));
    copyBtn.innerHTML = `${isCopied ? iconCheck(14) : iconCopy(14)}<span>${t(isCopied ? "copied" : "copy")}</span>`;
  });

  return root;
}
