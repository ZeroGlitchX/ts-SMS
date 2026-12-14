import { SAMPLE_RATE } from "../dist/psg.js";

// Schedule mono chunks against the audio device clock. The emulator never
// has to know about autoplay policy, the output sample rate or host volume.
export class AudioOutput {
    context = null;
    sources = new Set();
    next = 0;
    volume = 0.5;
    muted = false;

    unlock() {
        if (!window.AudioContext || this.context?.state === "running") return;
        try {
            if (!this.context) {
                const context = new AudioContext({ latencyHint: "interactive" });
                this.gain = context.createGain();
                this.gain.gain.value = this.muted ? 0 : this.volume;
                const filter = context.createBiquadFilter();
                filter.type = "highpass";
                filter.frequency.value = 20;
                filter.connect(this.gain).connect(context.destination);
                this.input = filter;
                this.context = context;
            }
            this.context.resume().catch(() => {}); // Retry on the next user gesture.
        } catch { /* Playback can continue on a device without audio. */ }
    }

    setVolume(volume, muted) {
        this.volume = volume;
        this.muted = muted;
        if (this.context) {
            this.gain.gain.setTargetAtTime(muted ? 0 : volume, this.context.currentTime, 0.005);
        }
        if (muted || !volume) this.clear();
    }

    enqueue(samples) {
        const ctx = this.context;
        if (ctx?.state !== "running" || this.muted || !this.volume || !samples.length) return;
        const now = ctx.currentTime;
        if (this.next > now + 0.12) this.clear();
        if (this.next <= now) this.next = now + 0.045;
        const source = ctx.createBufferSource();
        const buffer = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
        buffer.copyToChannel(samples, 0);
        source.buffer = buffer;
        source.connect(this.input);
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
