import { copyText } from "../components/clipboard.js";
import { iconCheck, iconCopy } from "../components/icons.js";
import { t } from "../lib/i18n.js";
import { versionLabel } from "../lib/release_files.js";
import { publicUrl, releaseHash } from "../lib/release_url.js";
import { say } from "../lib/say.js";
import { loc } from "../lib/site.js";
import { translateAction } from "./FileList.js";

export function releaseCopy() {
  let manual, copied, copyTimer, copyId = 0;
  function clearCopy() {
    copyId++;
    manual?.remove();
    manual = null;
    if (!copied) return;
    clearTimeout(copyTimer);
    copied.classList.remove("copied");
    if (copied.matches(".ver-copy-link")) copied.innerHTML = iconCopy(15);
    else {
      copied.innerHTML = iconCopy(12) + "<span></span>";
      translateAction(copied);
    }
    copied = null;
  }

  async function copy(action, item, filters) {
    clearCopy();
    const id = copyId;
    const link = action === item.link;
    let value = action.value;
    if (link) {
      const url = publicUrl(loc().href);
      url.hash = releaseHash(item.version, filters);
      value = url.href;
    }
    const ok = await copyText(value);
    if (id !== copyId || !action.isConnected || item.card.hidden) return;
    if (!ok) {
      manual = document.createElement("label");
      manual.className = link ? "ver-link-manual" : "hash-manual";
      manual.dataset.message = link ? "copyLinkFailed" : action.dataset.label ? "manualFile" : "copyFailed";
      const input = document.createElement("input");
      input.className = "mono";
      input.readOnly = true;
      input.value = value;
      const message = t(manual.dataset.message);
      manual.append(message, input);
      if (link) action.parentNode.after(manual);
      else action.closest(".file-row").append(manual);
      input.focus();
      input.select();
      say(message);
      return;
    }
    copied = action;
    action.classList.add("copied");
    action.innerHTML = iconCheck(14) + "<span>" + t("copied") + "</span>";
    say(link ? t("copiedVersionLink", versionLabel(item.version)) : t("copiedWhat", action.name || t(action.dataset.label)));
    copyTimer = setTimeout(clearCopy, 1600);
  }

  function clearIfInside(node) {
    if (node.contains(copied || manual || null)) clearCopy();
  }

  function translateCopy() {
    if (manual) manual.firstChild.data = t(manual.dataset.message);
    if (copied) copied.lastElementChild.textContent = t("copied");
  }
  return { copy, clearCopy, clearIfInside, translateCopy };
}
