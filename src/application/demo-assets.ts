// Four bars at 96 BPM, synthesized from scratch so the demo has no external samples.
export function demoBeat() {
  const rate = 44100
  const beat = 60 / 96
  const frames = rate * 16 * beat
  const wav = Buffer.alloc(44 + frames * 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(frames * 2, 40)
  const chords = [[41,57,60,64,67], [40,55,59,62,67], [33,55,60,64,71], [36,55,59,62,64]]
  const sine = (cycles: number) => Math.sin(2 * Math.PI * cycles)
  const hz = (note: number) => 440 * 2 ** ((note - 69) / 12)
  let seed = 42, last = 0
  for (let i = 0; i < frames; i++) {
    const t = i / rate
    const bar = t % (beat * 4)
    const chord = chords[Math.floor(t / (4 * beat))]
    const sixteenth = beat / 4
    const step = Math.floor(bar / sixteenth)
    const age = bar % sixteenth
    const noise = (seed = seed * 16807 % 2147483647) / 1073741824 - 1
    const high = noise - last
    last = noise
    let mix = 0
    if ([0,6,10,11].includes(step))
      mix += .8 * sine(48 * age + 2.2 * (1 - Math.exp(-42 * age))) * Math.exp(-20 * age)
    if (step === 4 || step === 12)
      mix += (.34 * noise + .17 * sine(184 * age)) * Math.exp(-25 * age)
    if (step % 2 === 0 || step === 15)
      mix += high * (step % 4 === 0 ? .06 : .14) * Math.exp(-80 * age)
    const fade = Math.min(1, bar * 55, (4 * beat - bar) * 12)
    mix += .24 * sine(hz(chord[0]) * bar) * Math.exp(-1.2 * bar) * fade
    for (let n = 1; n < chord.length; n++) {
      const phase = hz(chord[n]) * bar
      mix += .087 * sine(phase + .25 * sine(phase * 2)) * Math.exp(-1.6 * bar) * fade
      const delay = bar - [0, .5, 1.75, 2.5, 3.5][n] * beat
      if (delay > 0) mix += .13 * sine(hz(chord[5-n] + 12) * delay) * Math.exp(-6 * delay) * Math.min(1, delay * 160) * fade
    }
    wav.writeInt16LE(Math.round(30000 * Math.tanh(mix)), 44 + i * 2)
  }
  return wav
}

// Minimal one-page prop for testing the attachment flow. No rights or terms.
export function demoPdf() {
  const content = [
    '0.06 0.07 0.08 rg 0 0 612 792 re f',
    '0.76 0.98 0.39 rg BT /F1 16 Tf 52 710 Td (BeatSend   /   OFFLINE DEMO) Tj ET',
    '1 1 1 rg BT /F1 40 Tf 52 596 Td (Night Drive) Tj ET',
    'BT /F1 18 Tf 52 552 Td (Mira Vale    /    WAV    /    $49.00) Tj ET',
    'BT /F1 16 Tf 52 466 Td (Sample recipient    Alex Rivera) Tj ET',
    'BT /F1 15 Tf 52 222 Td (Your finished license PDF will appear here.) Tj ET',
    '0.76 0.98 0.39 rg BT /F1 17 Tf 52 80 Td (SAMPLE ONLY   /   NO RIGHTS GRANTED) Tj ET',
  ].join('\n')
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object,i) => {
    const offset = pdf.length
    pdf += `${i+1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10,'0') + ' 00000 n \n'
  })
  const xref = pdf.length
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf)
}
