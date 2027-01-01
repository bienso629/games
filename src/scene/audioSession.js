/**
 * Shared iPadOS/Safari-safe Web Audio unlock helper.
 * Ensures Silent Mode does not mute game audio (via AudioSession API where supported)
 * and unlocks/resumes suspended or interrupted AudioContexts on the first trusted gesture.
 */

const UNLOCK_EVENTS = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click', 'keydown'];

export function configurePlaybackAudioSession() {
    if (typeof navigator === 'undefined') return;
    try {
        if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
            navigator.audioSession.type = 'playback';
        }
    } catch {
        // Unsupported browser or restricted session policy.
    }
}

export function resumeAudioContext(ctx) {
    if (!ctx) return;
    configurePlaybackAudioSession();
    try {
        if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
            ctx.resume().catch(() => {});
        }
        // Trigger a 1-sample silent buffer inside the trusted gesture to wake iPadOS Safari WebKit.
        if (typeof ctx.createBuffer === 'function' && typeof ctx.createBufferSource === 'function') {
            const buf = ctx.createBuffer(1, 1, 22050);
            const src = ctx.createBufferSource();
            src.buffer = buf;
            src.connect(ctx.destination);
            src.start(0);
        }
    } catch {
        // Ignore unlock errors outside user gestures.
    }
}

export function bindAudioUnlockListeners(onUnlock) {
    if (typeof window === 'undefined' || typeof onUnlock !== 'function') {
        return () => {};
    }
    const opts = { capture: true, passive: true };
    for (const evt of UNLOCK_EVENTS) {
        window.addEventListener(evt, onUnlock, opts);
    }
    return () => {
        for (const evt of UNLOCK_EVENTS) {
            window.removeEventListener(evt, onUnlock, opts);
        }
    };
}
