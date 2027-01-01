import { createApp, watchEffect } from "vue";
import { t } from "./i18n.js";
import { project } from "./site.js";

/** Put the app in place of the plain page, which stays if the app fails. */
export const start = (component, props) => {
  const plain = document.getElementById("plain"), stage = document.createElement("div");
  stage.id = "app";
  plain.before(stage);
  const app = createApp(component, props);
  watchEffect(() => {
    document.title = project === undefined ? t("site") : `${project || t("all")} - ${t("site")}`;
  });
  let failed = false;
  app.config.errorHandler = (error) => {
    failed = true;
    console.error(error);
  };
  app.mount(stage);
  if (failed) {
    app.unmount();
    stage.remove();
  } else plain.remove();
  document.documentElement.classList.remove("js");
};

/* A project's wheel moves between the index and its version dial. */
const links = () => [...document.querySelectorAll("a[data-project-link]")];
const name = (link, value) => {
  if (!link) return;
  const wheel = link.querySelector(".wheel");
  if (wheel) wheel.style.viewTransitionName = value;
};
document.addEventListener("click", (event) => {
  if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey) name(event.target.closest("a[data-project-link]"), "project");
});
addEventListener("pageshow", () => links().forEach((link) => name(link, "")));
addEventListener("pagereveal", ({ viewTransition }) => {
  const from = viewTransition && globalThis.navigation?.activation?.from?.url?.split("#")[0];
  const link = from && links().find((item) => item.href === from);
  name(link, "project");
  viewTransition?.finished.finally(() => name(link, ""));
});
