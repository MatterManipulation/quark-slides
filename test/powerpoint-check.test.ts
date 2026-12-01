// The PowerPoint check, with `ssh` and `scp` that reach no machine: a run whose results don't
// come back leaves what an earlier run brought back as it was.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const script = join(import.meta.dirname, "../scripts/powerpoint-check.sh");
let folder = "";
afterEach(() => rmSync(folder, { recursive: true, force: true }));

it("a failed run deletes nothing an earlier run brought back", () => {
  folder = mkdtempSync(join(tmpdir(), "slides-pp-check-"));
  const bin = join(folder, "bin");
  mkdirSync(bin);
  // ssh answers every command but PowerPoint's run, which fails; scp sends to the machine, and
  // brings nothing back from it, noting each copy it was asked for.
  const asked = join(folder, "scp.log");
  writeFileSync(
    join(bin, "ssh"),
    '#!/bin/sh\ncase "$*" in *powerpoint-check.ps1*) exit 1 ;; esac\nexit 0\n',
  );
  writeFileSync(
    join(bin, "scp"),
    `#!/bin/sh\necho "$*" >> '${asked}'\nfor last; do :; done\ncase "$last" in box:*) exit 0 ;; esac\nexit 1\n`,
  );
  for (const tool of ["ssh", "scp"]) chmodSync(join(bin, tool), 0o755);
  const deck = join(folder, "Plan.pptx");
  writeFileSync(deck, "not looked at");
  const out = join(folder, "out");
  const earlier = join(out, "Plan", "Slide1.PNG");
  mkdirSync(join(out, "Plan"), { recursive: true });
  writeFileSync(earlier, "an earlier run's picture");

  const ran = spawnSync("sh", [script, "-m", "box", "-o", out, deck], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
    encoding: "utf8",
  });
  expect(ran.status).toBe(1);
  // It went on to bring Plan's results back, into a fresh run folder, which got nothing.
  const copies = readFileSync(asked, "utf8").trim().split("\n");
  expect(copies).toHaveLength(2);
  expect(copies[1]).toMatch(
    /box:slides-check\/run-[^/]+\/Plan box:slides-check\/run-[^/]+\/Plan\.facts\.json /,
  );
  const runs = readdirSync(out).filter((name) => name.startsWith("run-"));
  expect(runs).toHaveLength(1);
  expect(readdirSync(join(out, runs[0] ?? ""))).toEqual([]);
  expect(ran.stderr).toContain("Plan: nothing came back");
  expect(existsSync(earlier)).toBe(true);
  expect(readFileSync(earlier, "utf8")).toBe("an earlier run's picture");
});
