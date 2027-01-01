import test from 'node:test';
import assert from 'node:assert/strict';
import { configurePlaybackAudioSession, resumeAudioContext } from '../src/scene/audioSession.js';

test('configurePlaybackAudioSession sets navigator.audioSession.type to playback safely', () => {
    const origDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'audioSession');
    const session = { type: 'ambient' };
    Object.defineProperty(globalThis.navigator, 'audioSession', { configurable: true, value: session });
    try {
        configurePlaybackAudioSession();
        assert.equal(session.type, 'playback');
    } finally {
        if (origDesc) Object.defineProperty(globalThis.navigator, 'audioSession', origDesc);
        else delete globalThis.navigator.audioSession;
    }
});

test('resumeAudioContext resumes suspended and interrupted contexts and plays a 1-sample unlock buffer', () => {
    for (const initialState of ['suspended', 'interrupted']) {
        let resumed = 0;
        let started = 0;
        const ctx = {
            state: initialState,
            destination: {},
            resume: async () => { resumed += 1; },
            createBuffer: () => ({}),
            createBufferSource: () => ({
                buffer: null,
                connect() {},
                start() { started += 1; }
            })
        };
        resumeAudioContext(ctx);
        assert.equal(resumed, 1, `expected resume() for state=${initialState}`);
        assert.equal(started, 1, `expected silent buffer start() for state=${initialState}`);
    }
});
