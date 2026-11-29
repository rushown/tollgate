// usage: node tts.mjs <scenes.json> <outdir> [voice]
import { KokoroTTS } from "kokoro-js";
import fs from "node:fs";
const [, , file, out, voice = "am_michael"] = process.argv;
const scenes = JSON.parse(fs.readFileSync(file, "utf8"));
fs.mkdirSync(out, { recursive: true });
const tts = await KokoroTTS.from_pretrained("onnx-community/Kokoro-82M-v1.0-ONNX", { dtype: "q8", device: "cpu" });
for (const s of scenes) {
  const audio = await tts.generate(s.say, { voice, speed: s.speed ?? 1.0 });
  await audio.save(`${out}/${s.id}.wav`);
  console.log(s.id, (audio.audio.length / audio.sampling_rate).toFixed(2));
}
