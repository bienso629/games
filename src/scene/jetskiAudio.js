import { bindAudioUnlockListeners, configurePlaybackAudioSession, resumeAudioContext } from './audioSession.js';

/**
 * Procedural Web Audio API jet-ski engine synthesizer (clean-room, zero external audio files).
 * Layers a warm 2-stroke/4-stroke rumble, harmonic exhaust pulse, and velocity-scaled water-jet
 * hull hiss responding live to throttle, speed, turbo boost, and carving turns.
 */
export function createJetskiAudio() {
    let ctx = null;
    let masterGain = null;
    let oscMain = null;
    let oscSub = null;
    let oscHarm = null;
    let engineFilter = null;
    let engineGain = null;
    let jetFilter = null;
    let jetGain = null;
    let muted = false;
    let destroyed = false;

    function ensureInit() {
        if (destroyed || ctx) return Boolean(ctx);
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return false;
        try {
            configurePlaybackAudioSession();
            ctx = new AudioCtx();
            masterGain = ctx.createGain();
            masterGain.gain.value = 0.0;
            masterGain.connect(ctx.destination);

            // Soft saturation shaper adds realistic watercraft exhaust grit without harsh clipping.
            const shaper = ctx.createWaveShaper();
            const curve = new Float32Array(256);
            for (let i = 0; i < 256; i++) {
                const x = (i * 2) / 255 - 1;
                curve[i] = Math.tanh(x * 1.9);
            }
            shaper.curve = curve;

            engineFilter = ctx.createBiquadFilter();
            engineFilter.type = 'lowpass';
            engineFilter.frequency.value = 220;
            engineFilter.Q.value = 2.6;

            engineGain = ctx.createGain();
            engineGain.gain.value = 0.0;

            oscMain = ctx.createOscillator();
            oscMain.type = 'sawtooth';
            oscMain.frequency.value = 54;

            oscSub = ctx.createOscillator();
            oscSub.type = 'triangle';
            oscSub.frequency.value = 27;

            oscHarm = ctx.createOscillator();
            oscHarm.type = 'square';
            oscHarm.frequency.value = 81;

            const subGain = ctx.createGain();
            subGain.gain.value = 0.65;
            const harmGain = ctx.createGain();
            harmGain.gain.value = 0.14;

            oscMain.connect(shaper);
            oscSub.connect(subGain);
            subGain.connect(shaper);
            oscHarm.connect(harmGain);
            harmGain.connect(shaper);

            shaper.connect(engineFilter);
            engineFilter.connect(engineGain);
            engineGain.connect(masterGain);

            // Filtered noise for jet-pump water rush and bow spray hiss at speed.
            const bufLen = ctx.sampleRate * 2;
            const noiseBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
            const ch = noiseBuf.getChannelData(0);
            let b0 = 0, b1 = 0, b2 = 0;
            for (let i = 0; i < bufLen; i++) {
                const w = Math.random() * 2 - 1;
                b0 = 0.997 * b0 + w * 0.029;
                b1 = 0.985 * b1 + w * 0.032;
                b2 = 0.950 * b2 + w * 0.048;
                ch[i] = (b0 + b1 + b2 + w * 0.18) * 0.5;
            }
            const noise = ctx.createBufferSource();
            noise.buffer = noiseBuf;
            noise.loop = true;

            jetFilter = ctx.createBiquadFilter();
            jetFilter.type = 'bandpass';
            jetFilter.frequency.value = 520;
            jetFilter.Q.value = 0.9;

            jetGain = ctx.createGain();
            jetGain.gain.value = 0.0;

            noise.connect(jetFilter);
            jetFilter.connect(jetGain);
            jetGain.connect(masterGain);

            oscMain.start();
            oscSub.start();
            oscHarm.start();
            noise.start();
            return true;
        } catch {
            ctx = null;
            return false;
        }
    }

    function unlock() {
        if (!ensureInit() || !ctx) return;
        if (ctx.state !== 'running') {
            resumeAudioContext(ctx);
        }
    }

    // Unlock eagerly on the first real touch/pointer/click/key gesture so mounting via PS gamepad works on iPadOS.
    const unbindUnlock = bindAudioUnlockListeners(unlock);

    return {
        unlock,
        setMuted(flag) {
            muted = Boolean(flag);
            if (ctx && masterGain) {
                masterGain.gain.setTargetAtTime(muted ? 0.0 : 0.34, ctx.currentTime, 0.06);
            }
        },
        update(mounted, speed, throttle, boost, steer) {
            if (destroyed || !ctx || ctx.state !== 'running') return;
            const now = ctx.currentTime;
            const targetMaster = mounted && !muted ? 0.34 : 0.0;
            masterGain.gain.setTargetAtTime(targetMaster, now, mounted ? 0.08 : 0.16);
            if (!mounted || muted) return;

            const speedNorm = Math.min(1.0, Math.abs(speed) / 38.0);
            const thrMag = Math.min(1.0, Math.abs(throttle));
            const rpmNorm = Math.min(1.0, speedNorm * 0.72 + thrMag * (boost ? 0.42 : 0.25));

            // Smooth engine pitch climb: 52 Hz deep idle -> ~160 Hz cruise -> ~218 Hz turbo wide-open.
            const baseHz = 52.0 + rpmNorm * (boost ? 166.0 : 128.0) + Math.abs(steer) * speedNorm * 10.0;
            oscMain.frequency.setTargetAtTime(baseHz, now, 0.07);
            oscSub.frequency.setTargetAtTime(baseHz * 0.5, now, 0.07);
            oscHarm.frequency.setTargetAtTime(baseHz * 1.5, now, 0.07);

            engineFilter.frequency.setTargetAtTime(210.0 + rpmNorm * 1280.0, now, 0.08);
            engineGain.gain.setTargetAtTime(0.14 + rpmNorm * 0.30, now, 0.08);

            // Water-jet roar swells with speed and sharp carving turns.
            const carve = Math.abs(steer) * speedNorm * 0.24;
            jetFilter.frequency.setTargetAtTime(420.0 + speedNorm * 1900.0 + carve * 750.0, now, 0.08);
            jetGain.gain.setTargetAtTime(Math.min(0.42, speedNorm * 0.28 + carve), now, 0.08);
        },
        destroy() {
            destroyed = true;
            unbindUnlock();
            if (ctx) {
                try { ctx.close(); } catch {}
                ctx = null;
            }
        }
    };
}
