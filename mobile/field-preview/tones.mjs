// Original Kirei UI tones. Offline PCM synthesis, no samples or third-party assets.
import { writeFileSync } from "node:fs";
const rate = 44100;
export function synthesize(voices) {
  const count = Math.ceil(
    Math.max(...voices.map((v) => v.start + v.duration)) * rate,
  );
  const pcm = new Float64Array(count);
  for (const v of voices) {
    let phase = 0;
    const length = Math.round(v.duration * rate),
      offset = Math.round(v.start * rate);
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const frequency =
        v.from * Math.pow(v.to / v.from, Math.min(1, t / (v.duration * 0.76)));
      const envelope =
        t < 0.009
          ? (v.amplitude * t) / 0.009
          : v.amplitude *
            Math.exp(
              (Math.log(0.0001 / v.amplitude) * (t - 0.009)) /
                (v.duration - 0.009),
            );
      pcm[offset + i] += Math.sin(phase) * envelope;
      phase += (2 * Math.PI * frequency) / rate;
    }
  }
  const wav = Buffer.alloc(44 + count * 2);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(count * 2, 40);
  pcm.forEach((value, i) =>
    wav.writeInt16LE(
      Math.round(Math.max(-1, Math.min(1, value)) * 32767),
      44 + i * 2,
    ),
  );
  return wav;
}
export const send = [
  { start: 0, duration: 0.132, from: 450, to: 820, amplitude: 0.075 },
];
export const receive = [
  { start: 0, duration: 0.095, from: 740, to: 630, amplitude: 0.06 },
  { start: 0.072, duration: 0.132, from: 930, to: 860, amplitude: 0.046 },
];
if (process.argv.includes("--write")) {
  writeFileSync(
    new URL("../src/field-preview/chat-sent.wav", import.meta.url),
    synthesize(send),
  );
  writeFileSync(
    new URL("../src/field-preview/chat-received.wav", import.meta.url),
    synthesize(receive),
  );
}
