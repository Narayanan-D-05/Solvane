// Independent check: where speech starts in each final video vs when each scene starts.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

for (const name of ["pitch", "technical"]) {
  const dir = `out/work/${name}/`;
  const parts = readFileSync(`${dir}video.txt`, "utf8")
    .trim()
    .split("\n")
    .map((l) => l.slice(6, -1));
  let t = 0;
  const starts = [];
  for (const p of parts) {
    starts.push({ scene: p.split("/").pop().slice(3, -4), at: t + 0.3 });
    t += Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p], { encoding: "utf8" }));
  }
  const err = spawnSync("ffmpeg", ["-hide_banner", "-i", `out/${name}.mp4`, "-af", "silencedetect=n=-38dB:d=0.25", "-f", "null", "-"], {
    encoding: "utf8",
  }).stderr;
  const ends = [...err.matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]));
  const offs = starts.map((s) => ends.reduce((b, e) => (Math.abs(e - s.at) < Math.abs(b - s.at) ? e : b), Infinity) - s.at);
  console.log(
    `${name}: ${starts.length} scenes, speech starts ${(Math.min(...offs) * 1000).toFixed(0)} to ${(Math.max(...offs) * 1000).toFixed(0)} ms after each scene's lead-in, total ${t.toFixed(2)} s`,
  );
}
