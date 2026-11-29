import fs from "node:fs";
const startMark = "// __CHAHUAHUI_DEV_ONLY__";
const endMark = "// __CHAHUAHUI_DEV_ONLY_END__";
for (const rel of ["index.js", "lib/store.js"]) {
  const lines = fs.readFileSync(rel, "utf8").split(/\r?\n/);
  const inBlock = new Array(lines.length).fill(false);
  let depth = 0;
  lines.forEach((line, i) => {
    const t = line.trim();
    if (t === startMark) { depth += 1; inBlock[i] = true; return; }
    if (t === endMark) { depth -= 1; inBlock[i] = true; return; }
    inBlock[i] = depth > 0;
  });
  console.log("==", rel, "unbalanced depth:", depth);
  lines.forEach((line, i) => {
    if (/DEV_TOOLS|localDevHooks|\/probe|\/proactive\/tick|tasteProbe|analyzePersonalityOnce|chahuahui_ping|devRemoveThreadRange|devSetRolledWatermark|内测/.test(line) && !inBlock[i]) {
      console.log(`  ${i + 1}: ${line.trim().slice(0, 120)}`);
    }
  });
}
