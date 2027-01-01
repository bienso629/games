import test from 'node:test';
import assert from 'node:assert/strict';
import {
    PS_BUTTONS,
    STICK_DEADZONE,
    applyStickDeadzone,
    formatGamepadLabel,
    mapGamepadSnapshot,
    createGamepadManager
} from '../src/scene/gamepad.js';

function makeButtons(overrides = {}) {
    const arr = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    for (const [idx, val] of Object.entries(overrides)) {
        const i = Number(idx);
        if (typeof val === 'number') {
            arr[i] = { pressed: val > 0.5, value: val };
        } else {
            arr[i] = { pressed: Boolean(val), value: val ? 1 : 0 };
        }
    }
    return arr;
}

function makePad({ id = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', axes = [0, 0, 0, 0], buttons = makeButtons(), connected = true, index = 0 } = {}) {
    return { id, mapping: 'standard', connected, index, axes, buttons };
}

test('applyStickDeadzone zeroes drift inside threshold and rescales smoothly to 1', () => {
    assert.deepEqual(applyStickDeadzone(0.08, -0.06), { x: 0, y: 0 });
    assert.deepEqual(applyStickDeadzone(STICK_DEADZONE * 0.9, 0), { x: 0, y: 0 });

    const mid = applyStickDeadzone(0.57, 0);
    assert.ok(Math.abs(mid.x - 0.5) < 1e-3, `expected ~0.5 mid deflection, got ${mid.x}`);
    assert.equal(mid.y, 0);

    const full = applyStickDeadzone(0, -1);
    assert.equal(full.x, 0);
    assert.ok(Math.abs(full.y + 1) < 1e-6);

    const diag = applyStickDeadzone(1, 1);
    assert.ok(Math.hypot(diag.x, diag.y) <= 1.0001);
});

test('formatGamepadLabel recognizes DualSense, DualShock, Sony pads, and generic controllers', () => {
    assert.equal(formatGamepadLabel('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)'), 'DualSense');
    assert.equal(formatGamepadLabel('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)'), 'DualShock');
    assert.equal(formatGamepadLabel('Sony Interactive Entertainment Controller'), 'PS Pad');
    assert.equal(formatGamepadLabel('Xbox Wireless Controller'), 'Gamepad');
});

test('mapGamepadSnapshot maps sticks, analog R2/L2 triggers, sprint, zoom, and rising edges', () => {
    const pad = makePad({
        axes: [0.6, -1.0, -0.5, 0.75],
        buttons: makeButtons({
            [PS_BUTTONS.CROSS]: true,
            [PS_BUTTONS.CIRCLE]: true,
            [PS_BUTTONS.SQUARE]: true,
            [PS_BUTTONS.TRIANGLE]: true,
            [PS_BUTTONS.OPTIONS]: true,
            [PS_BUTTONS.DPAD_RIGHT]: true,
            [PS_BUTTONS.DPAD_DOWN]: true,
            [PS_BUTTONS.R2]: 0.77
        })
    });

    const first = mapGamepadSnapshot(pad, []);
    assert.equal(first.snapshot.connected, true);
    assert.equal(first.snapshot.label, 'DualSense');
    assert.ok(first.snapshot.forward > 0.85);
    assert.ok(first.snapshot.right > 0.4);
    assert.ok(first.snapshot.lookX < -0.35);
    assert.ok(first.snapshot.lookY > 0.65);
    assert.ok(first.snapshot.jetskiForward > 0.7 && first.snapshot.jetskiForward < 0.8);
    assert.equal(first.snapshot.zoom, 1);
    assert.equal(first.snapshot.sprint, true);
    assert.equal(first.snapshot.jump, true);
    assert.equal(first.snapshot.toggleDive, true);
    assert.equal(first.snapshot.mount, true);
    assert.equal(first.snapshot.toggleStudio, true);
    assert.equal(first.snapshot.toggleMenu, true);
    assert.equal(first.snapshot.menuStep, 1);
    assert.equal(first.snapshot.menuConfirm, true);
    assert.equal(first.snapshot.menuCancel, true);
    assert.equal(first.snapshot.presetStep, 1);

    // Holding the same buttons on the next frame suppresses repeat edge triggers
    const second = mapGamepadSnapshot(pad, first.pressed);
    assert.equal(second.snapshot.sprint, true);
    assert.equal(second.snapshot.zoom, 1);
    assert.equal(second.snapshot.jump, false);
    assert.equal(second.snapshot.toggleDive, false);
    assert.equal(second.snapshot.mount, false);
    assert.equal(second.snapshot.toggleStudio, false);
    assert.equal(second.snapshot.toggleMenu, false);
    assert.equal(second.snapshot.menuStep, 0);
    assert.equal(second.snapshot.menuConfirm, false);
    assert.equal(second.snapshot.menuCancel, false);
    assert.equal(second.snapshot.presetStep, 0);
});

test('mapGamepadSnapshot falls back to left stick Y for jetski throttle when triggers are idle and supports L2 reverse', () => {
    const stickOnly = makePad({ axes: [0, -1, 0, 0] });
    const s1 = mapGamepadSnapshot(stickOnly, []).snapshot;
    assert.ok(s1.jetskiForward > 0.99);
    assert.equal(s1.sprint, false);

    const reverse = makePad({
        axes: [0, -0.5, 0, 0],
        buttons: makeButtons({ [PS_BUTTONS.L2]: 1.0, [PS_BUTTONS.L3]: true })
    });
    const s2 = mapGamepadSnapshot(reverse, []).snapshot;
    assert.ok(s2.jetskiForward < -0.99);
    assert.equal(s2.sprint, true);

    const off = mapGamepadSnapshot(null, []).snapshot;
    assert.equal(off.connected, false);
    assert.equal(off.forward, 0);
    assert.equal(off.sprint, false);
});

test('createGamepadManager tracks connection changes and suppresses gameplay when blocked', () => {
    const origDesc = Object.getOwnPropertyDescriptor(globalThis.navigator, 'getGamepads');
    let pads = [];
    Object.defineProperty(globalThis.navigator, 'getGamepads', {
        configurable: true,
        value: () => pads
    });

    const events = [];
    const manager = createGamepadManager({
        onConnectionChange: (connected, label) => events.push({ connected, label })
    });

    try {
        assert.equal(manager.poll().connected, false);
        assert.equal(events.length, 0);

        pads = [makePad({
            axes: [0, -1, 0, 0],
            buttons: makeButtons({ [PS_BUTTONS.CROSS]: true, [PS_BUTTONS.R1]: true })
        })];

        const blocked = manager.poll(true);
        assert.equal(blocked.connected, true);
        assert.equal(blocked.forward, 0);
        assert.equal(blocked.jump, false);
        assert.equal(blocked.sprint, false);
        assert.deepEqual(events, [{ connected: true, label: 'DualSense' }]);

        // Button stayed held when unblocking -> no phantom jump edge
        const unblocked = manager.poll(false);
        assert.ok(unblocked.forward > 0.99);
        assert.equal(unblocked.sprint, true);
        assert.equal(unblocked.jump, false);
        assert.equal(unblocked.menuStep, 0);

        // Returning stick to center then pushing down emits a single menuStep = 1 edge
        pads = [makePad({ axes: [0, 0, 0, 0] })];
        assert.equal(manager.poll(false).menuStep, 0);
        pads = [makePad({ axes: [0, 0.9, 0, 0] })];
        assert.equal(manager.poll(false).menuStep, 1);
        assert.equal(manager.poll(false).menuStep, 0);
        pads = [makePad({ axes: [0, 0, 0, 0] })];
        assert.equal(manager.poll(false).menuStep, 0);
        pads = [makePad({ axes: [0, -0.9, 0, 0] })];
        assert.equal(manager.poll(false).menuStep, -1);

        pads = [];
        const gone = manager.poll(false);
        assert.equal(gone.connected, false);
        assert.deepEqual(events, [
            { connected: true, label: 'DualSense' },
            { connected: false, label: '' }
        ]);
    } finally {
        manager.destroy();
        if (origDesc) {
            Object.defineProperty(globalThis.navigator, 'getGamepads', origDesc);
        } else {
            delete globalThis.navigator.getGamepads;
        }
    }
});
