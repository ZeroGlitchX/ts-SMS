import { SAMPLE_RATE } from "./psg.js";

// Schedule mono chunks against the audio device clock. The emulator never
// has to know about autoplay policy, the output sample rate or host volume.
export class AudioOutput {
    private output?: { context: AudioContext; gain: GainNode; input: BiquadFilterNode };
    private readonly sources = new Set<AudioBufferSourceNode>();
    private next = 0;
    private volume = 0.5;
    private muted = false;

    unlock() {
        if (!window.AudioContext || this.output?.context.state === "running") return;
        try {
            if (!this.output) {
                const context = new AudioContext({ latencyHint: "interactive" });
                const gain = context.createGain();
                gain.gain.value = this.muted ? 0 : this.volume;
                const filter = context.createBiquadFilter();
                filter.type = "highpass";
                filter.frequency.value = 20;
                filter.connect(gain).connect(context.destination);
                this.output = { context, gain, input: filter };
            }
            this.output.context.resume().catch(() => {}); // Retry on the next user gesture.
        } catch { /* Playback can continue on a device without audio. */ }
    }

    setVolume(volume: number, muted: boolean) {
        this.volume = volume;
        this.muted = muted;
        if (this.output) {
            const { context, gain } = this.output;
            gain.gain.setTargetAtTime(muted ? 0 : volume, context.currentTime, 0.005);
        }
        if (muted || !volume) this.clear();
    }

    enqueue(samples: Float32Array) {
        if (this.output?.context.state !== "running" || this.muted || !this.volume || !samples.length) return;
        const { context: ctx, input } = this.output;
        const now = ctx.currentTime;
        if (this.next > now + 0.12) this.clear();
        if (this.next <= now) this.next = now + 0.045;
        const source = ctx.createBufferSource();
        const buffer = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
        buffer.getChannelData(0).set(samples);
        source.buffer = buffer;
        source.connect(input);
        source.onended = () => {
            source.disconnect();
            this.sources.delete(source);
        };
        this.sources.add(source);
        source.start(this.next);
        this.next += buffer.duration;
    }

    clear() {
        for (const source of this.sources) {
            source.onended = null;
            source.stop();
            source.disconnect();
        }
        this.sources.clear();
        this.next = 0;
    }
}
