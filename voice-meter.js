// The visualizer reads the microphone locally; it never plays or uploads audio.
class VoiceMeter {
  constructor(bars) { this.bars = [...bars]; this.frame = 0; this.context = null; }
  async start(stream) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    this.context = new AudioContext();
    this.source = this.context.createMediaStreamSource(stream);
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 512;
    this.source.connect(this.analyser);
    await this.context.resume();
    if (!this.context || this.context.state === 'closed') return;
    const samples = new Float32Array(this.analyser.fftSize);
    const weights = [0.45, 0.8, 1, 0.8, 0.45];
    let level = 0;
    const draw = () => {
      this.analyser.getFloatTimeDomainData(samples);
      let power = 0;
      for (const sample of samples) power += sample * sample;
      const target = Math.min(1, Math.sqrt(power / samples.length) * 7);
      level += (target - level) * (target > level ? 0.55 : 0.16);
      this.bars.forEach((bar, i) => { bar.style.setProperty("--meter-height", `${8 + level * 52 * weights[i]}px`); });
      this.frame = requestAnimationFrame(draw);
    };
    draw();
  }
  stop() {
    cancelAnimationFrame(this.frame);
    this.source?.disconnect();
    const context = this.context; this.context = null;
    context?.close().catch(() => {});
    this.bars.forEach(bar => { bar.style.removeProperty('--meter-height'); });
  }
}
