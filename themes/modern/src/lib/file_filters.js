// The JSON file list carries filenames, not parsed wheel fields. Parse the
// three trailing fields once per file, including optional build-number wheels.
const archNames = [
  ["x86_64", /(?:x86_64|amd64)$/], ["x86", /(?:i[3-6]86|x86|win32)$/],
  ["arm64", /(?:aarch64|arm64)$/], ["arm32", /(?:armv[67]l?|armhf)$/],
  ["ppc64le", /ppc64le$/], ["ppc64", /ppc64$/], ["s390x", /s390x$/],
  ["riscv64", /riscv64$/], ["wasm32", /wasm32$/],
];

export function fileTags({ name }) {
  const lower = name.toLowerCase();
  const match = /-([^-]+)-[^-]+-([^-]+)\.whl$/.exec(lower);
  if (!match) {
    const source = /\.(?:zip|tgz|tar(?:\.(?:gz|bz2|xz|zst))?)$/.test(lower);
    return { format: source ? "source" : "other", os: [], architecture: [], python: [] };
  }
  const os = new Set(), architecture = new Set();
  for (const tag of match[2].split(".")) {
    const system = tag.split("_")[0];
    os.add(system.startsWith("win") ? "Windows" : system.startsWith("macosx") ? "macOS" : system.includes("linux") ? "Linux" : system);
    if (tag.endsWith("_universal2")) {
      architecture.add("arm64");
      architecture.add("x86_64");
    } else architecture.add(archNames.find(([, regex]) => regex.test(tag))?.[0] || (tag === "any" ? "any" : "other"));
  }
  return { format: "wheel", os: [...os], architecture: [...architecture], python: match[1].split(".") };
}

export function filterFiles(files, filters, tags = files.map(fileTags)) {
  const needle = filters.name?.trim().toLowerCase();
  return files.filter((file, i) => {
    if (needle && !file.name.toLowerCase().includes(needle)) return false;
    if (filters.format && tags[i].format !== filters.format) return false;
    for (const key of ["os", "architecture", "python"]) {
      if (filters[key] && !tags[i][key].includes(filters[key])) return false;
    }
    return true;
  });
}
