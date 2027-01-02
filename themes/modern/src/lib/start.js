import { node } from "./dom.js";
export function start(boot) {
  const plain = document.getElementById("plain");
  const stage = node("div");
  stage.id = "app";
  plain.before(stage);
  try {
    boot(stage);
    plain.remove();
  } catch (err) {
    console.error(err);
    stage.remove();
  }
  document.documentElement.classList.remove("js");
}
