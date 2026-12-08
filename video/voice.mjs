// Narration with Fish Audio. Reads FISH_API_KEY from the project .env (never printed).
// Each scene's line is cached by a hash of voice, model, settings and text, so editing one
// line only re-generates that line.
//
//   node voice.mjs pitch          generate every line of scripts/pitch.mjs
//   node voice.mjs test "Hello"   one test clip
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const VOICE = "bef874658e3d45878ec53a1f52e1b6dc"; // "Naranan Professional Developer"
const MODELS = ["s3-pro", "s3-pro-free"];
const SETTINGS = { format: "wav", sample_rate: 44100, latency: "normal", normalize: true, prosody: { speed: 0.92, volume: 0 } };

const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
const KEY = env.match(/^FISH_API_KEY=(.*)$/m)?.[1].trim().replace(/^["']|["']$/g, "");
if (!KEY) throw new Error("Set FISH_API_KEY in the project .env");

const cache = new URL("cache/voice/", import.meta.url);
mkdirSync(cache, { recursive: true });

export const duration = (file) =>
  Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {
      encoding: "utf8",
    }).trim(),
  );

let model = process.env.FISH_MODEL || MODELS[0];

async function synth(text) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", model },
      body: JSON.stringify({ text, reference_id: VOICE, ...SETTINGS }),
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    const body = (await res.text()).slice(0, 300);
    if (res.status === 402 && model !== "s3-pro-free") {
      console.log("no API credit for s3-pro, falling back to s3-pro-free");
      model = "s3-pro-free";
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
      continue;
    }
    throw new Error(`Fish Audio HTTP ${res.status}: ${body}`);
  }
  throw new Error("Fish Audio kept failing");
}

/** Path of a WAV for this text, generating it if needed. */
export async function line(text) {
  const id = createHash("sha256").update(JSON.stringify([VOICE, model, SETTINGS, text])).digest("hex").slice(0, 20);
  const file = new URL(`${id}.wav`, cache).pathname.slice(1);
  if (!existsSync(file)) {
    writeFileSync(file, await synth(text));
    const secs = duration(file);
    const words = text.split(/\s+/).length;
    const rate = words / secs;
    // A rate far outside normal speech means a cut-off or long silence.
    if (rate < 1.6 || rate > 4.3) console.warn(`  check pacing: ${rate.toFixed(2)} words/s for "${text.slice(0, 50)}..."`);
  }
  return file;
}

if (process.argv[1].endsWith("voice.mjs")) {
  const [mode, arg] = process.argv.slice(2);
  if (mode === "test") {
    const f = await line(arg ?? "Solvane. Know what you pay, and what you get.");
    console.log(f, duration(f).toFixed(2), "s, model", model);
  } else {
    const script = (await import(`./scripts/${mode}.mjs`)).default;
    let total = 0;
    for (const s of script.scenes) {
      const f = await line(s.say);
      const d = duration(f);
      total += d;
      console.log(`${s.id.padEnd(16)} ${d.toFixed(2).padStart(6)} s  ${(s.say.split(/\s+/).length / d).toFixed(2)} w/s`);
    }
    console.log(`total ${total.toFixed(1)} s, model ${model}`);
  }
}
