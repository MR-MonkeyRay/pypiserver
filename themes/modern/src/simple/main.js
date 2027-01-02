import { createAppShell } from "../components/AppShell.js";
import { mountDirectoryView } from "../components/DirectoryView.js";
import { createCommandDock } from "../components/CommandDock.js";
import { host, project, simple, untrusted } from "../lib/site.js";
import { start } from "../lib/start.js";
import { errorKey, loadReleases } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { mountPackageView } from "./PackageView.js";

async function showProject(ctx) {
  const status = document.createElement("p");
  status.className = "dir-note";
  status.setAttribute("role", "status");
  status.textContent = t("loading");
  ctx.mainContent.replaceChildren(status);
  let data;
  try {
    data = await loadReleases(project);
  } catch (error) {
    const retry = document.createElement("button");
    retry.className = "btn-ghost";
    retry.textContent = t("retry");
    retry.onclick = () => showProject(ctx);
    const full = document.createElement("a");
    full.className = "link-btn";
    full.href = "?full=1";
    full.textContent = t("fullIndex");
    status.replaceChildren(t(errorKey(error, "releasesFailed")), " ", retry, " ", full);
    return;
  }
  status.remove();
  mountPackageView(ctx, data);
}

start((stage) => {
  if (project) {
    const ctx = createAppShell({ initialNames: [] });
    stage.appendChild(ctx.shell);
    showProject(ctx);
  } else {
    const links = [...document.querySelectorAll("#links a")];
    const names = links.map((a) => a.textContent.trim()).filter(Boolean);
    const ctx = createAppShell({ initialNames: names });
    ctx.mainContent.appendChild(createCommandDock({
      storageKey: "pypi_setup_tool",
      getChoices: () => ({
        pip: `pip install --extra-index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""} <package>`,
        uv: `uv pip install --extra-index-url ${simple}${untrusted ? ` --allow-insecure-host ${host}` : ""} <package>`,
      }),
    }));
    mountDirectoryView(ctx);
    stage.appendChild(ctx.shell);
  }
});
