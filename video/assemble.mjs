// Build out/<name>.mp4 from scripts/<name>.mjs.
//
// Sync: each scene lasts exactly n frames (n from its narration length). Its picture is
// rendered to exactly n frames and its audio to exactly n * 1600 samples (48 kHz / 30 fps),
// so the joined picture and joined audio line up to the sample. Audio is encoded once.
//
//   node assemble.mjs pitch
//   node assemble.mjs technical
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { duration, line } from "./voice.mjs";

const FPS = 30;
const RATE = 48000;
const SPF = RATE / FPS; // audio samples per video frame
const LEAD = 0.3; // silence before each line
const TAIL = 0.5; // silence after each line
const END = 1.2; // extra hold on the last scene

const name = process.argv[2];
if (!name) throw new Error("usage: node assemble.mjs <pitch|technical>");
const script = (await import(`./scripts/${name}.mjs`)).default;
const here = (p) => new URL(p, import.meta.url).pathname.slice(1);
const work = here(`out/work/${name}/`);
mkdirSync(work, { recursive: true });
const notes = JSON.parse(readFileSync(here("out/clips/notes.json"), "utf8"));

const ff = (args) => execFileSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], { stdio: "inherit" });
const probe = (file, entries) =>
  execFileSync("ffprobe", ["-v", "error", ...entries, "-of", "csv=p=0", file], { encoding: "utf8" }).trim();

const VIDEO = ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", String(FPS)];

let t = 0;
const parts = [];
const srt = [];
for (const [i, s] of script.scenes.entries()) {
  const last = i === script.scenes.length - 1;
  const wav = await line(s.say);
  const spoken = duration(wav);
  const frames = Math.ceil((LEAD + spoken + TAIL + (last ? END : 0)) * FPS);
  const secs = frames / FPS;
  const v = `${work}${String(i).padStart(2, "0")}-${s.id}.mp4`;
  const a = `${work}${String(i).padStart(2, "0")}-${s.id}.wav`;

  // Picture: exactly `frames` frames.
  const fadeIn = i === 0 ? ",fade=t=in:st=0:d=0.5" : "";
  const fadeOut = last ? `,fade=t=out:st=${(secs - 0.8).toFixed(3)}:d=0.8` : "";
  if (s.visual.clip) {
    const note = notes[s.visual.clip];
    if (!note) throw new Error(`clip ${s.visual.clip} not recorded`);
    const src = here(`out/clips/${s.visual.clip}.webm`);
    const start = note.ready + (s.visual.from ?? 0);
    const available = note.length - start - 0.3;
    // Fit the action to the narration: speed up a little rather than cut it off,
    // and hold the final frame when the narration runs longer.
    const speed = Math.min(Math.max(available / secs, 1), 1.35);
    ff([
      "-ss", start.toFixed(3), "-t", available.toFixed(3), "-i", src,
      "-vf",
      `crop=1536:864:0:0,scale=1920:1080:flags=lanczos,setpts=(PTS-STARTPTS)/${speed.toFixed(4)},fps=${FPS},` +
        `tpad=stop_mode=clone:stop_duration=${secs + 1}${fadeIn}${fadeOut}`,
      "-frames:v", String(frames), "-an", ...VIDEO, v,
    ]);
    if (speed > 1.001) console.log(`  ${s.id}: clip at ${speed.toFixed(2)}x to fit`);
  } else {
    const png = here(`out/frames/${s.visual.slide ?? s.visual.diagram}.png`);
    if (!existsSync(png)) throw new Error(`missing frame ${png}`);
    ff([
      "-loop", "1", "-framerate", String(FPS), "-i", png,
      "-vf", `scale=1920:1080,format=yuv420p${fadeIn}${fadeOut}`,
      "-frames:v", String(frames), "-an", ...VIDEO, v,
    ]);
  }

  // Sound: exactly frames * SPF samples, the line starting LEAD seconds in.
  const samples = frames * SPF;
  ff([
    "-i", wav,
    "-af",
    `aresample=${RATE},aformat=sample_fmts=s16:channel_layouts=stereo,adelay=${Math.round(LEAD * 1000)}:all=1,` +
      `apad=whole_len=${samples},atrim=end_sample=${samples}${last ? `,afade=t=out:st=${(secs - 0.8).toFixed(3)}:d=0.8` : ""}`,
    "-c:a", "pcm_s16le", a,
  ]);

  const got = Number(probe(v, ["-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames"]));
  const gotSamples = Math.round(Number(probe(a, ["-show_entries", "format=duration"])) * RATE);
  if (got !== frames || Math.abs(gotSamples - samples) > 1) {
    throw new Error(`${s.id}: ${got}/${frames} frames, ${gotSamples}/${samples} samples`);
  }

  // One caption per sentence, timed by its share of the line's characters.
  const sentences = (s.caption ?? s.say).match(/[^.!?]+[.!?]+["']?|\S[^.!?]*$/g).map((x) => x.trim());
  const chars = sentences.reduce((n, x) => n + x.length, 0);
  let at = t + LEAD;
  for (const text of sentences) {
    const span = (spoken * text.length) / chars;
    srt.push({ from: at, to: at + span, text });
    at += span;
  }
  parts.push({ v, a });
  t += secs;
  console.log(`${s.id.padEnd(16)} ${secs.toFixed(2).padStart(6)} s`);
}

// Join pictures without re-encoding, join sound as one PCM stream, encode audio once.
const list = (key) => parts.map((p) => `file '${p[key].replace(/'/g, "'\\''")}'`).join("\n");
writeFileSync(`${work}video.txt`, list("v"));
writeFileSync(`${work}audio.txt`, list("a"));
ff(["-f", "concat", "-safe", "0", "-i", `${work}video.txt`, "-c", "copy", `${work}video.mp4`]);
ff(["-f", "concat", "-safe", "0", "-i", `${work}audio.txt`, "-c", "copy", `${work}audio.wav`]);
const final = here(`out/${name}.mp4`);
ff([
  "-i", `${work}video.mp4`, "-i", `${work}audio.wav`,
  "-map", "0:v", "-map", "1:a", "-c:v", "copy",
  "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-ar", String(RATE),
  "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", final,
]);

// Captions, with the spoken-form spellings turned back into written ones.
const written = (s) =>
  s
    .replace(/\bpith\b/g, "Pyth")
    .replace(/pm A M M/g, "pm-AMM")
    .replace(/\bM C P\b/g, "MCP")
    .replace(/\bS D K\b/g, "SDK")
    .replace(/\bA P I\b/g, "API")
    .replace(/\bA M M\b/g, "AMM");
const stamp = (x) => {
  const ms = Math.round(x * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
writeFileSync(
  here(`out/${name}.srt`),
  srt.map((c, i) => `${i + 1}\n${stamp(c.from)} --> ${stamp(c.to)}\n${written(c.text)}\n`).join("\n"),
);

// Verify: picture and sound the same length, and equal to the planned total.
const vDur = Number(probe(final, ["-select_streams", "v:0", "-show_entries", "stream=duration"]));
const aDur = Number(probe(final, ["-select_streams", "a:0", "-show_entries", "stream=duration"]));
const vStart = Number(probe(final, ["-select_streams", "v:0", "-show_entries", "stream=start_time"]));
const aStart = Number(probe(final, ["-select_streams", "a:0", "-show_entries", "stream=start_time"]));
console.log(
  `\n${final}\n  planned ${t.toFixed(3)} s, video ${vDur.toFixed(3)} s, audio ${aDur.toFixed(3)} s,` +
    ` starts ${vStart.toFixed(3)} / ${aStart.toFixed(3)} s`,
);
// Both tracks start together and end within one AAC frame (21 ms) of each other.
if (Math.abs(vDur - t) > 1 / FPS || Math.abs(aDur - vDur) > 0.025 || Math.abs(aStart - vStart) > 0.001) {
  throw new Error("out of sync");
}
if (t > 300) throw new Error("longer than 5 minutes");
console.log("  in sync, under 5 minutes");
