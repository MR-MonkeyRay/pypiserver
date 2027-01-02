import { node } from "../lib/dom.js";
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

  const root = node("section", "cmd-dock");

  const tabs = node("div", "cmd-tabs");
  tabs.setAttribute("role", "group");

  const glider = node("span", "cmd-tab-glider");
  glider.setAttribute("aria-hidden", "true");

  const btnPip = node("button");
  btnPip.type = "button";
  btnPip.className = "cmd-tab";
  btnPip.textContent = "pip";

  const btnUv = node("button");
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

  const pre = node("pre", "cmd-code mono");
  pre.tabIndex = 0;

  const copyBtn = node("button");
  copyBtn.type = "button";
  copyBtn.className = "cmd-copy-btn";

  const manual = node("label", "cmd-manual");
  manual.hidden = true;
  const hint = node("span");
  const input = node("input", "mono");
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

  const sources = node("details", "cmd-sources");
  const summary = node("summary");
  const note = node("span");
  sources.append(summary, note);
  root.append(tabs, pre, copyBtn, manual, sources);

  const renderCommandTokens = (cmd) => {
    pre.textContent = "";
    const promptSpan = node("span", "cmd-prompt");
    promptSpan.textContent = "$";
    pre.appendChild(promptSpan);

    const parts = cmd.split(/(\s+)/);
    parts.forEach((part) => {
      if (!part) return;
      if (/^\s+$/.test(part)) {
        pre.appendChild(document.createTextNode(part));
        return;
      }
      const span = node("span");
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
