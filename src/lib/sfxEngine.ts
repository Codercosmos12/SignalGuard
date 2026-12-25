// Synthesized cybersecurity sound engine using browser Web Audio API (zero external audio files).
// All cues use filtered noise, sine/triangle pitch envelopes, and a subtle stereo delay bus.

export type SfxPanDirection = 'left' | 'right' | 'up' | 'down' | 'diagonal';
export type SfxSeverity = 'low' | 'medium' | 'high';

const MASTER_GAIN_NORMAL = 0.16;
const MASTER_GAIN_DUCKED = 0.08;

class SfxEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayWet: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private activeNodes = new Set<AudioScheduledSourceNode>();
  private enabled = true;
  private voiceActive = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      try {
        const ctx = new AudioCtx();
        const master = ctx.createGain();
        master.gain.value = this.enabled
          ? this.voiceActive
            ? MASTER_GAIN_DUCKED
            : MASTER_GAIN_NORMAL
          : 0;
        master.connect(ctx.destination);

        // Short stereo-feeling delay bus for subtle polished tail
        const delay = ctx.createDelay(0.5);
        delay.delayTime.value = 0.095;
        const feedback = ctx.createGain();
        feedback.gain.value = 0.18;
        const wet = ctx.createGain();
        wet.gain.value = 0.22;

        delay.connect(feedback);
        feedback.connect(delay);
        delay.connect(wet);
        wet.connect(master);

        this.ctx = ctx;
        this.masterGain = master;
        this.delayNode = delay;
        this.delayFeedback = feedback;
        this.delayWet = wet;
        this.noiseBuffer = this.createNoiseBuffer(ctx, 0.6);
      } catch {
        return null;
      }
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private track(node: AudioScheduledSourceNode): void {
    this.activeNodes.add(node);
    node.onended = () => {
      this.activeNodes.delete(node);
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors after stop
      }
    };
  }

  private updateMasterGain(): void {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;
    const target = this.enabled
      ? this.voiceActive
        ? MASTER_GAIN_DUCKED
        : MASTER_GAIN_NORMAL
      : 0;
    try {
      master.gain.setTargetAtTime(target, ctx.currentTime, 0.045);
    } catch {
      master.gain.value = target;
    }
  }

  private connectOutput(source: AudioNode, useDelay = false): void {
    if (!this.masterGain) return;
    source.connect(this.masterGain);
    if (useDelay && this.delayNode) {
      source.connect(this.delayNode);
    }
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    this.updateMasterGain();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.stopAll();
    }
    this.updateMasterGain();
  }

  public setVoiceActive(active: boolean): void {
    if (this.voiceActive === active) return;
    this.voiceActive = active;
    this.updateMasterGain();
  }

  public stopAll(): void {
    for (const node of Array.from(this.activeNodes)) {
      try {
        node.stop();
        node.disconnect();
      } catch {
        // Already stopped or disconnected
      }
    }
    this.activeNodes.clear();
  }

  /**
   * a) Filtered white-noise sweep (280 Hz -> 1600 Hz -> 420 Hz over 220ms)
   *    panned left-to-right or right-to-left matching panel slide direction.
   */
  public playPanelWhoosh(direction: SfxPanDirection = 'left'): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dur = 0.22;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.65;
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(1600, now + 0.095);
    filter.frequency.exponentialRampToValueAtTime(420, now + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.75, now + 0.06);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(env);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      const startPan = direction === 'right' ? -0.65 : direction === 'left' ? 0.65 : -0.35;
      const endPan = -startPan;
      panner.pan.setValueAtTime(startPan, now);
      panner.pan.linearRampToValueAtTime(endPan, now + dur);
      env.connect(panner);
      this.connectOutput(panner, true);
    } else {
      this.connectOutput(env, true);
    }

    this.track(src);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  /**
   * b) Crisp 28ms high-frequency sine/triangle micro-blip (880 Hz + stepIndex * 95 Hz).
   */
  public playTelemetryTick(stepIndex = 0): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const dur = 0.028;
    const baseFreq = Math.min(2400, 880 + Math.max(0, stepIndex) * 95);

    const osc = ctx.createOscillator();
    osc.type = stepIndex % 2 === 0 ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, now + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.32, now + 0.004);
    env.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(env);
    this.connectOutput(env, false);

    this.track(osc);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  /**
   * c) Low sub-pulse (110 Hz -> 58 Hz) paired with a tight dual-tone sonar ping.
   */
  public playThreatLock(severity: SfxSeverity = 'medium'): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const pingGainScale = severity === 'high' ? 0.36 : severity === 'low' ? 0.2 : 0.28;

    // Sub-pulse
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(110, now);
    sub.frequency.exponentialRampToValueAtTime(58, now + 0.26);

    const subEnv = ctx.createGain();
    subEnv.gain.setValueAtTime(0.001, now);
    subEnv.gain.linearRampToValueAtTime(0.62, now + 0.018);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.29);

    sub.connect(subEnv);
    this.connectOutput(subEnv, false);
    this.track(sub);
    sub.start(now);
    sub.stop(now + 0.31);

    // Dual-tone sonar ping
    const freqs = severity === 'high' ? [740, 1108.7] : [659.25, 987.77];
    freqs.forEach((f, idx) => {
      const start = now + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(pingGainScale, start + 0.008);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.19);

      osc.connect(env);
      this.connectOutput(env, true);
      this.track(osc);
      osc.start(start);
      osc.stop(start + 0.21);
    });
  }

  /**
   * d) Metallic resonant filter sweep + crisp downward thud when intercepting override_attempt.
   */
  public playShieldDeflect(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer || ctx.state !== 'running') return;

    const now = ctx.currentTime;

    // Metallic resonant noise sweep
    const noise = ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 8.5;
    bp.frequency.setValueAtTime(2400, now);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.26);

    const nEnv = ctx.createGain();
    nEnv.gain.setValueAtTime(0.001, now);
    nEnv.gain.linearRampToValueAtTime(0.7, now + 0.012);
    nEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    noise.connect(bp);
    bp.connect(nEnv);
    this.connectOutput(nEnv, true);
    this.track(noise);
    noise.start(now);
    noise.stop(now + 0.3);

    // Crisp downward triangle thud
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(165, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.2);

    const tEnv = ctx.createGain();
    tEnv.gain.setValueAtTime(0.001, now);
    tEnv.gain.linearRampToValueAtTime(0.8, now + 0.008);
    tEnv.gain.exponentialRampToValueAtTime(0.001, now + 0.22);

    thud.connect(tEnv);
    this.connectOutput(tEnv, false);
    this.track(thud);
    thud.start(now);
    thud.stop(now + 0.24);
  }

  /**
   * e) Warm, glassy ascending triad (C5, E5, G5, B5 soft sine harmonics with gentle decay).
   */
  public playSafeChord(): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 987.77]; // C5, E5, G5, B5

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.065;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.24, start + 0.025);
      env.gain.exponentialRampToValueAtTime(0.001, start + 0.85);

      osc.connect(env);
      this.connectOutput(env, true);
      this.track(osc);
      osc.start(start);
      osc.stop(start + 0.9);
    });
  }
}

export const sfxEngine = new SfxEngine();
