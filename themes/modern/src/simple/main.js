import "./style.css";
import { project } from "../lib/site.js";
import { start } from "../lib/start.js";
import DirectoryPage from "./DirectoryPage.vue";
import PackagePage from "./PackagePage.vue";

const links = [...document.querySelectorAll("#links a")];
if (project) start(PackagePage, { links });
else start(DirectoryPage, { names: links.map((link) => link.textContent.trim()) });
