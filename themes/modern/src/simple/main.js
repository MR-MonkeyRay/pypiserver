import { createAppShell } from "../components/AppShell.js";
import { mountDirectoryView } from "../components/DirectoryView.js";
import { createCommandDock } from "../components/CommandDock.js";
import { host, project, simple, untrusted } from "../lib/site.js";
import { start } from "../lib/start.js";
import { mountPackageView } from "./PackageView.js";

const links = [...document.querySelectorAll("#links a")];

start((stage) => {
  if (project) {
    const ctx = createAppShell({ initialNames: [] });
    mountPackageView(ctx, links);
    stage.appendChild(ctx.shell);
  } else {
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
