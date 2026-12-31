import { createApp } from "vue";

/** Put the app in place of the plain page, which stays if the app fails. */
export const start = (component, props) => {
  const plain = document.getElementById("plain"), stage = document.createElement("div");
  stage.id = "app";
  plain.before(stage);
  const app = createApp(component, props);
  let failed = false;
  app.config.errorHandler = (error) => {
    failed = true;
    console.error(error);
  };
  app.mount(stage);
  if (failed) stage.remove();
  else plain.remove();
  document.documentElement.classList.remove("js");
};

/* A project name moves between a list and the title of its own page. */
const links = () => [...document.querySelectorAll("a[data-project-link]")];
const name = (link, value) => {
  if (link) (link.querySelector("b") || link).style.viewTransitionName = value;
};
document.addEventListener("click", ({ target }) => name(target.closest("a[data-project-link]"), "project"));
addEventListener("pageshow", () => links().forEach((link) => name(link, "")));
addEventListener("pagereveal", ({ viewTransition }) => {
  const from = viewTransition && globalThis.navigation?.activation?.from?.url?.split("#")[0];
  const link = from && links().find((item) => item.href === from);
  name(link, "project");
  viewTransition?.finished.finally(() => name(link, ""));
});
