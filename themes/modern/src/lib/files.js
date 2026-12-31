/* Reading the names of package files. */
import { markRaw } from "vue";
import { normal, project } from "./site.js";

const machine = (tag) => {
  if (/arm64|aarch64/.test(tag)) return "ARM64";
  if (/x86_64|amd64/.test(tag)) return "x86-64";
  if (/universal2/.test(tag)) return "通用";
  if (/i[36]86|win32/.test(tag)) return "32 位";
  return tag.replace(/^.*?linux(_\d+_\d+|\d+)?_/, "");
};
const platform = (tags) => {
  const [tag] = tags.split("."); // Several tags name the same system.
  if (tag === "any") return "任意平台";
  if (/^win/.test(tag)) return `Windows ${machine(tag)}`;
  if (/^macosx_\d+_\d+/.test(tag)) {
    const [, major, minor] = tag.match(/macosx_(\d+)_(\d+)/);
    return `macOS ${major === "10" ? `10.${minor}` : major}+ ${/arm64$/.test(tag) ? "Apple 芯片" : /x86_64$/.test(tag) ? "Intel" : "通用"}`;
  }
  if (/^ios/.test(tag)) return `iOS ${/simulator$/.test(tag) ? "模拟器" : "设备"} ${machine(tag)}`;
  if (/^android/.test(tag)) return `Android ${machine(tag)}`;
  if (/musllinux/.test(tag)) return `Linux ${machine(tag)}（musl）`;
  if (/linux/.test(tag)) return `Linux ${machine(tag)}`;
  return tag;
};
const python = (tag, abi) => {
  if (tag === "py2.py3") return "Python 2 和 3";
  const [, kind, major, minor] = tag.split(".").pop().match(/^([a-z]+)(\d)(\d*)$/) || [];
  if (!kind) return tag;
  const names = { py: "Python", cp: "CPython", pp: "PyPy" };
  const label = `${names[kind] || kind} ${minor ? `${major}.${minor}` : major}`;
  return /abi3/.test(abi) ? `${label}+` : /^cp\d+t$/.test(abi) ? `${label}（无 GIL）` : label;
};
/** The platform without its lowest system version, so that builds line up. */
const family = (tag) => platform(tag).replace(/ [\d.]+\+/, "");

const readFile = (link) => {
  const name = link.textContent.trim();
  const [extension] = name.match(/\.(whl|egg|zip|tgz|tbz2|exe|msi|rpm|deb|tar(\.\w+)?)$/i) || [""];
  const stem = extension ? name.slice(0, -extension.length) : name;
  const [, algorithm, hash] = link.hash.match(/^#(\w+)=([0-9a-f]+)$/i) || [];
  const file = { name, href: link.href, url: link.href.split("#")[0], algorithm, hash };
  const parts = stem.split("-");
  if (/whl/i.test(extension) && parts.length >= 5) {
    const [py, abi, plat] = parts.slice(-3);
    return { ...file, version: parts[1], py, abi, plat, kind: "wheel", python: python(py, abi), about: `${platform(plat)}，${python(py, abi)}` };
  }
  let version = "";
  for (let at = 1; at < stem.length && !version; at += 1) {
    if (/[-_.]/.test(stem[at]) && normal(stem.slice(0, at)) === project) version = stem.slice(at + 1);
  }
  if (/egg/i.test(extension)) version = version.replace(/-py\d.*$/, "");
  const source = /^\.(zip|tgz|tbz2|tar)/i.test(extension);
  return { ...file, version: version || "其他文件", kind: source ? "source" : "other", about: source ? "源码包" : "安装程序或旧格式" };
};

/** Version -> files, newest version first, wheels for any platform on top. */
export const readVersions = (links) => {
  const versions = new Map();
  for (const link of [...links].reverse()) { // The server lists oldest first.
    const file = markRaw(readFile(link));
    if (!versions.has(file.version)) versions.set(file.version, []);
    versions.get(file.version).unshift(file);
  }
  for (const files of versions.values()) {
    files.sort((one, two) => (one.kind === "source") - (two.kind === "source") || (one.plat !== "any") - (two.plat !== "any"));
  }
  return versions;
};

/** The system of the visitor, as far as the browser tells. */
const system = () => {
  const name = navigator.userAgentData?.platform || navigator.platform || "";
  if (/^win/i.test(name)) return "Windows x86-64";
  if (/^mac/i.test(name)) return "macOS Apple 芯片";
  if (/^linux/i.test(name)) return /aarch|arm/i.test(name) ? "Linux ARM64" : "Linux x86-64";
  return "";
};

/** Many builds of one version: platforms down, Python versions across. */
export const arrange = (files) => {
  const builds = files.filter((file) => file.kind === "wheel" && file.plat !== "any");
  if (builds.length < 4) return null;
  const rank = (file) => (/^pp/.test(file.py) ? 1e4 : 0) + Number((file.py.match(/\d+/) || ["0"])[0].slice(1) || 0) * 10 + (/t$/.test(file.abi) ? 1 : 0);
  const rows = new Map(), columns = new Map();
  for (const file of builds.toSorted((one, two) => rank(one) - rank(two))) {
    const full = python(file.py, file.abi), column = full.replace(/^(CPython|Python) /, "").replace("（无 GIL）", "t");
    columns.set(column, full);
    const own = family(file.plat);
    let row = own;
    // Two builds for one place differ in the system version they need.
    while (rows.get(row)?.has(column)) {
      const least = file.plat.match(/linux_?\d+_\d+|\d+_\d+/)?.[0].replace(/^\D+/, "").replace("_", ".");
      row = row === own ? `${own}（${least || "另一构建"}）` : `${row} `;
    }
    if (!rows.has(row)) rows.set(row, new Map());
    rows.get(row).set(column, file);
  }
  const mine = system(), here = rows.has(mine) ? mine : "";
  const best = here && [...rows.get(here).values()].filter((file) => /^cp3\d+$/.test(file.py) && !/t$/.test(file.abi)).at(-1);
  // The visitor's own system first, then the common ones.
  const common = [here || "Windows", "Windows", "macOS", "Linux", ""];
  const turn = (kind) => common.findIndex((name) => kind.startsWith(name));
  const kinds = [...rows.keys()].sort((one, two) => turn(one) - turn(two) || one.localeCompare(two, "zh-CN"));
  const usual = (kind) => (here && kind.startsWith(here)) || /^(Windows (x86-64|ARM64)|macOS .*|Linux (x86-64|ARM64))$/.test(kind);
  return {
    best: best || null,
    others: files.filter((file) => !builds.includes(file)),
    columns: [...columns].map(([name, full]) => ({ name, full })),
    // Most people need one of a few systems: fold the rare ones away.
    rows: kinds.map((kind) => ({ kind, cells: rows.get(kind), files: [...rows.get(kind).values()], rare: kinds.length > 8 && !usual(kind) })),
  };
};
