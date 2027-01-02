// The JSON file list carries filenames, not parsed wheel fields. Parse the
// three trailing fields once per file, including optional build-number wheels.
const archNames = [
  ["x86_64", /(?:x86_64|amd64)$/], ["x86", /(?:i[3-6]86|x86|win32)$/],
  ["arm64", /(?:aarch64|arm64)$/], ["arm32", /(?:armv[67]l?|armhf)$/],
  ["ppc64le", /ppc64le$/], ["ppc64", /ppc64$/], ["s390x", /s390x$/],
  ["riscv64", /riscv64$/], ["wasm32", /wasm32$/],
];

export const wheelTags = name => /-([^-]+)-([^-]+)-([^-]+)\.whl$/i.exec(name);

export function fileTags({ name }) {
  const lower = name.toLowerCase();
  const match = wheelTags(lower);
  if (!match) {
    const source = /\.(?:zip|tgz|tar(?:\.(?:gz|bz2|xz|zst))?)$/.test(lower);
    return { format: source ? "source" : "other", platforms: [], python: [], abi: [] };
  }
  const platforms = [];
  for (const tag of match[3].split(".")) {
    const system = tag.split("_")[0];
    const platform = /^(?:manylinux|musllinux|macosx)_\d+_\d+/.exec(tag)?.[0] || system;
    const os = system.startsWith("win") ? "Windows" : system.startsWith("macosx") ? "macOS" : system.includes("linux") ? "Linux" : system;
    const cpu = tag.replace(/_(?:iphoneos|iphonesimulator|v8a|v7a)$/, "");
    if (cpu.endsWith("_universal2")) {
      platforms.push({ os, platform, architecture: "arm64" }, { os, platform, architecture: "x86_64" });
    } else {
      const arch = archNames.find(([, regex]) => regex.test(cpu))?.[0];
      platforms.push({ os, platform, architecture: arch || (tag === "any" ? "any" : "other") });
    }
  }
  return { format: "wheel", platforms, python: match[1].split("."), abi: match[2].split(".") };
}

export function filterFiles(files, filters, tags = files.map(fileTags)) {
  const needle = filters.name?.trim().toLowerCase();
  return files.filter((file, i) => {
    if (needle && !file.name.toLowerCase().includes(needle)) return false;
    if (filters.format && tags[i].format !== filters.format) return false;
    if (filters.python && !tags[i].python.includes(filters.python)) return false;
    if (filters.abi && !tags[i].abi.includes(filters.abi)) return false;
    const { os, architecture, platform, universal } = filters;
    if (!os && !architecture && !platform) return true;
    return tags[i].platforms.some(p => (universal && p.os === "any") || (
      (!os || os === p.os) && (!architecture || architecture === p.architecture) && (!platform || platform === p.platform)
    ));
  });
}
