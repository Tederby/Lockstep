/**
 * Synthesized Web Audio API board SFX (lightweight, zero external audio downloads,
 * complements Discord Voice Channel SFX with tactile board feedback).
 */
class BoardSfxEngine {
  private audioCtx: AudioContext | null = null;
  public enabled = true;

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    try {
      if (!this.audioCtx) {
        const Ctor =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return null;
        this.audioCtx = new Ctor();
      }
      if (this.audioCtx.state === 'suspended') {
        void this.audioCtx.resume();
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private playTone(
    freq: number,
    dur: number,
    type: OscillatorType = 'triangle',
    gainVal = 0.08,
    slideTo?: number
  ): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slideTo) {
        osc.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
      }
      gain.gain.setValueAtTime(gainVal, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch {
      // ignore autoplay blocks
    }
  }

  public tap(): void {
    this.playTone(310, 0.06, 'triangle', 0.07, 210);
  }

  public confirm(): void {
    this.playTone(220, 0.14, 'sine', 0.1, 140);
    window.setTimeout(() => this.playTone(165, 0.18, 'triangle', 0.08, 120), 60);
  }

  public step(): void {
    this.playTone(170 + Math.random() * 35, 0.045, 'triangle', 0.045, 105);
  }

  public clueExplicit(): void {
    this.playTone(520, 0.16, 'sine', 0.07, 660);
  }

  public clueImplicit(): void {
    this.playTone(260, 0.18, 'sine', 0.055, 210);
  }

  public alert(): void {
    this.playTone(150, 0.35, 'sawtooth', 0.06, 95);
  }
}

export const boardSfx = new BoardSfxEngine();
