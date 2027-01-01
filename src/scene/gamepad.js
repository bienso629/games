/**
 * Clean-room Web Gamepad API adapter tuned for PlayStation DualShock 4 / DualSense
 * and standard-mapped controllers across desktop browsers and iPadOS Safari.
 */

export const STICK_DEADZONE = 0.14;
export const TRIGGER_DEADZONE = 0.08;

// W3C "standard" button layout (matches DualShock 4 / DualSense on Chrome, Edge, Safari/iPadOS).
export const PS_BUTTONS = {
    CROSS: 0,
    CIRCLE: 1,
    SQUARE: 2,
    TRIANGLE: 3,
    L1: 4,
    R1: 5,
    L2: 6,
    R2: 7,
    SHARE: 8,
    OPTIONS: 9,
    L3: 10,
    R3: 11,
    DPAD_UP: 12,
    DPAD_DOWN: 13,
    DPAD_LEFT: 14,
    DPAD_RIGHT: 15
};

const NEUTRAL_SNAPSHOT = Object.freeze({
    connected: false,
    id: '',
    label: '',
    forward: 0,
    right: 0,
    jetskiForward: 0,
    lookX: 0,
    lookY: 0,
    zoom: 0,
    sprint: false,
    jump: false,
    toggleDive: false,
    mount: false,
    toggleStudio: false,
    toggleMenu: false,
    menuStep: 0,
    menuConfirm: false,
    menuCancel: false,
    presetStep: 0
});

/**
 * Applies circular deadzone and smooth [0..1] radial rescaling so subtle stick drift stays zero.
 */
export function applyStickDeadzone(rawX = 0, rawY = 0, deadzone = STICK_DEADZONE) {
    const x = Number.isFinite(rawX) ? rawX : 0;
    const y = Number.isFinite(rawY) ? rawY : 0;
    const mag = Math.hypot(x, y);
    if (mag <= deadzone) return { x: 0, y: 0 };
    const clampedMag = Math.min(1, mag);
    const scaled = (clampedMag - deadzone) / (1 - deadzone);
    const k = scaled / mag;
    return { x: x * k, y: y * k };
}

function readTrigger(btn, deadzone = TRIGGER_DEADZONE) {
    if (!btn) return 0;
    const raw = typeof btn === 'object' ? (btn.value ?? (btn.pressed ? 1 : 0)) : Number(btn);
    if (!Number.isFinite(raw) || raw <= deadzone) return 0;
    return Math.min(1, (raw - deadzone) / (1 - deadzone));
}

function isPressed(btn) {
    if (!btn) return false;
    return Boolean(btn.pressed || (btn.value ?? 0) > 0.5);
}

/**
 * Returns a short, readable badge name for connected PlayStation or generic controllers.
 */
export function formatGamepadLabel(id = '') {
    const s = String(id || '');
    if (/dualsense/i.test(s) || /054c.*(0ce6|0df2)/i.test(s)) return 'DualSense';
    if (/dualshock/i.test(s) || /054c.*(05c4|09cc)/i.test(s) || (/^\s*wireless controller\b/i.test(s) && !/xbox|microsoft|045e/i.test(s))) return 'DualShock';
    if (/playstation|sony|054c/i.test(s)) return 'PS Pad';
    return 'Gamepad';
}

/**
 * Pure mapper converting a Gamepad object + previous button pressed array into game actions.
 */
export function mapGamepadSnapshot(gp, prevPressed = []) {
    if (!gp || gp.connected === false) {
        return { snapshot: { ...NEUTRAL_SNAPSHOT }, pressed: [] };
    }

    const axes = gp.axes || [];
    const buttons = gp.buttons || [];
    const pressed = new Array(buttons.length);
    for (let i = 0; i < buttons.length; i++) {
        pressed[i] = isPressed(buttons[i]);
    }
    const edge = (idx) => Boolean(pressed[idx] && !prevPressed[idx]);

    const left = applyStickDeadzone(axes[0] ?? 0, axes[1] ?? 0);
    const right = applyStickDeadzone(axes[2] ?? 0, axes[3] ?? 0);
    const l2 = readTrigger(buttons[PS_BUTTONS.L2]);
    const r2 = readTrigger(buttons[PS_BUTTONS.R2]);
    const triggerAxis = r2 - l2;

    const forward = -left.y;
    const strafe = left.x;
    const jetskiForward = Math.abs(triggerAxis) > 0.02 ? triggerAxis : forward;

    const dpadUp = pressed[PS_BUTTONS.DPAD_UP] ? 1 : 0;
    const dpadDown = pressed[PS_BUTTONS.DPAD_DOWN] ? 1 : 0;
    const menuStep = edge(PS_BUTTONS.DPAD_DOWN) ? 1 : (edge(PS_BUTTONS.DPAD_UP) ? -1 : 0);
    const presetStep = edge(PS_BUTTONS.DPAD_RIGHT) ? 1 : (edge(PS_BUTTONS.DPAD_LEFT) ? -1 : 0);

    const sprint = Boolean(
        pressed[PS_BUTTONS.R1] ||
        pressed[PS_BUTTONS.L3] ||
        r2 > 0.25
    );

    const id = String(gp.id || '');
    return {
        snapshot: {
            connected: true,
            id,
            label: formatGamepadLabel(id),
            forward,
            right: strafe,
            jetskiForward,
            lookX: right.x,
            lookY: right.y,
            zoom: dpadDown - dpadUp,
            sprint,
            jump: edge(PS_BUTTONS.CROSS),
            toggleDive: edge(PS_BUTTONS.CIRCLE),
            mount: edge(PS_BUTTONS.SQUARE),
            toggleStudio: edge(PS_BUTTONS.TRIANGLE),
            toggleMenu: edge(PS_BUTTONS.OPTIONS),
            menuStep,
            menuConfirm: edge(PS_BUTTONS.CROSS),
            menuCancel: edge(PS_BUTTONS.TRIANGLE),
            presetStep
        },
        pressed
    };
}

function pickActiveGamepad(list) {
    if (!list) return null;
    let fallback = null;
    for (let i = 0; i < list.length; i++) {
        const gp = list[i];
        if (!gp || gp.connected === false) continue;
        if (gp.mapping === 'standard' || /dualsense|dualshock|playstation|sony|054c/i.test(gp.id || '')) {
            return gp;
        }
        if (!fallback) fallback = gp;
    }
    return fallback;
}

/**
 * Stateful Web Gamepad API manager polling the first active PlayStation/standard controller.
 */
export function createGamepadManager({ onConnectionChange = null } = {}) {
    let prevPressed = [];
    let prevStickMenuDir = 0;
    let lastConnected = false;
    let lastLabel = '';
    let lastActiveId = '';

    const notifyIfChanged = (connected, label) => {
        if (connected === lastConnected && label === lastLabel) return;
        lastConnected = connected;
        lastLabel = label;
        onConnectionChange?.(connected, label);
    };

    const readRaw = () => {
        if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
            return null;
        }
        try {
            return pickActiveGamepad(navigator.getGamepads());
        } catch {
            return null;
        }
    };

    const onConnected = (e) => {
        const gp = e?.gamepad || readRaw();
        if (gp && gp.connected !== false) {
            notifyIfChanged(true, formatGamepadLabel(gp.id || ''));
        }
    };

    const onDisconnected = () => {
        const gp = readRaw();
        if (gp) {
            notifyIfChanged(true, formatGamepadLabel(gp.id || ''));
        } else {
            prevPressed = [];
            lastActiveId = '';
            notifyIfChanged(false, '');
        }
    };

    if (typeof window !== 'undefined') {
        window.addEventListener('gamepadconnected', onConnected);
        window.addEventListener('gamepaddisconnected', onDisconnected);
    }

    return {
        poll(blocked = false) {
            const gp = readRaw();
            if (!gp) {
                prevPressed = [];
                prevStickMenuDir = 0;
                lastActiveId = '';
                notifyIfChanged(false, '');
                return NEUTRAL_SNAPSHOT;
            }
            const idKey = `${gp.index ?? 0}:${gp.id || ''}`;
            if (idKey !== lastActiveId) {
                prevPressed = [];
                prevStickMenuDir = 0;
                lastActiveId = idKey;
            }
            const { snapshot, pressed } = mapGamepadSnapshot(gp, prevPressed);
            prevPressed = pressed;
            const leftY = -snapshot.forward;
            let stickDir = prevStickMenuDir;
            if (leftY > 0.55) stickDir = 1;
            else if (leftY < -0.55) stickDir = -1;
            else if (Math.abs(leftY) < 0.35) stickDir = 0;
            const stickMenuStep = (stickDir !== 0 && stickDir !== prevStickMenuDir) ? stickDir : 0;
            prevStickMenuDir = stickDir;
            if (snapshot.menuStep === 0 && stickMenuStep !== 0) {
                snapshot.menuStep = stickMenuStep;
            }
            notifyIfChanged(true, snapshot.label);
            if (blocked) {
                return { ...NEUTRAL_SNAPSHOT, connected: true, id: snapshot.id, label: snapshot.label };
            }
            return snapshot;
        },
        get connected() {
            return lastConnected;
        },
        get label() {
            return lastLabel;
        },
        destroy() {
            if (typeof window !== 'undefined') {
                window.removeEventListener('gamepadconnected', onConnected);
                window.removeEventListener('gamepaddisconnected', onDisconnected);
            }
        }
    };
}
