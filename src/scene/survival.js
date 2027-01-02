/**
 * Pure player survival vitals model (Health / Oxygen / Mana-Stamina) for Clean Ocean.
 * - Oxygen supports up to 3 full minutes (180 s) of continuous underwater diving.
 * - Mana (stamina) drains while sprinting on land or swimming in the ocean; hitting 0 locks movement
 *   for 5 s so the character stands still panting (on land) or treads water (at sea) to recover.
 * - Health drops when bitten by the Great White Shark; hitting 0 HP or 0 O2 respawns back on the island.
 */

export const MAX_HEALTH = 100;
export const MAX_OXYGEN = 100;
export const MAX_MANA = 100;

export const OXYGEN_DIVE_SECONDS = 180.0; // 3 minutes underwater
export const OXYGEN_DRAIN_PER_SEC = MAX_OXYGEN / OXYGEN_DIVE_SECONDS;
export const OXYGEN_RECOVER_PER_SEC = 28.0;

export const MANA_RUN_DRAIN_PER_SEC = MAX_MANA / 60.0; // Matches 60s continuous sprint limit
export const MANA_SWIM_DRAIN_PER_SEC = MAX_MANA / 42.0; // ~42s cruising swim before catching breath
export const MANA_SWIM_SPRINT_DRAIN_PER_SEC = MAX_MANA / 22.0; // ~22s fast swim / dive boost
export const MANA_WALK_RECOVER_PER_SEC = 8.5;
export const MANA_IDLE_RECOVER_PER_SEC = 20.0;
export const EXHAUST_REST_SEC = 5.0;

export const HEALTH_REGEN_LAND_PER_SEC = 6.0;
export const HEALTH_REGEN_DELAY_SEC = 4.0;
export const SHARK_BITE_DAMAGE_PLAYER = 34; // 3 bites lethal (100 -> 66 -> 32 -> 0)
export const SHARK_BITE_DAMAGE_JETSKI = 0; // Jetski hull shields rider from shark bites

export function createVitalsState() {
    return {
        health: MAX_HEALTH,
        oxygen: MAX_OXYGEN,
        mana: MAX_MANA,
        sinceDamageSec: HEALTH_REGEN_DELAY_SEC,
        hitFlash: 0,
        lastRespawnReason: null
    };
}

export function resetVitals(state) {
    state.health = MAX_HEALTH;
    state.oxygen = MAX_OXYGEN;
    state.mana = MAX_MANA;
    state.sinceDamageSec = HEALTH_REGEN_DELAY_SEC;
    state.hitFlash = 0;
    state.exhaustTimer = 0;
    state.runTimer = 0;
    state.isRunning = false;
}

export function applySharkBite(state, isRiding = false) {
    if (isRiding) {
        return { damage: 0, lethal: false, blocked: true, reason: null };
    }
    const dmg = SHARK_BITE_DAMAGE_PLAYER;
    state.health = Math.max(0, (state.health ?? MAX_HEALTH) - dmg);
    state.sinceDamageSec = 0;
    state.hitFlash = 1.0;
    if (state.health <= 0) {
        state.lastRespawnReason = 'shark';
        return { damage: dmg, lethal: true, blocked: false, reason: 'shark' };
    }
    return { damage: dmg, lethal: false, blocked: false, reason: null };
}

/**
 * Steps oxygen & health regeneration (mana/exhaustion integrates tightly inside stepCharacterPhysics).
 * Returns { respawnReason: 'oxygen' | 'shark' | null }.
 */
export function stepVitals(state, { dt, isDiving = false, isUnderwater = false, isRiding = false, isSwimming = false }) {
    state.health = state.health ?? MAX_HEALTH;
    state.oxygen = state.oxygen ?? MAX_OXYGEN;
    state.mana = state.mana ?? MAX_MANA;
    state.sinceDamageSec = (state.sinceDamageSec ?? HEALTH_REGEN_DELAY_SEC) + dt;
    state.hitFlash = Math.max(0, (state.hitFlash ?? 0) - dt * 2.4);

    if (state.health <= 0) {
        state.lastRespawnReason = 'shark';
        return { respawnReason: 'shark' };
    }

    const consumingO2 = !isRiding && (isDiving || isUnderwater);
    if (consumingO2) {
        state.oxygen = Math.max(0, state.oxygen - OXYGEN_DRAIN_PER_SEC * dt);
        if (state.oxygen <= 0) {
            state.lastRespawnReason = 'oxygen';
            return { respawnReason: 'oxygen' };
        }
    } else {
        state.oxygen = Math.min(MAX_OXYGEN, state.oxygen + OXYGEN_RECOVER_PER_SEC * dt);
    }

    // Gentle recovery once safely back on shore and out of combat for a few seconds.
    if (!isSwimming && !isDiving && !isRiding && state.sinceDamageSec >= HEALTH_REGEN_DELAY_SEC) {
        state.health = Math.min(MAX_HEALTH, state.health + HEALTH_REGEN_LAND_PER_SEC * dt);
    }

    return { respawnReason: null };
}

export function formatOxygenSeconds(oxygenPct) {
    const secs = Math.max(0, Math.ceil((Math.max(0, Math.min(MAX_OXYGEN, oxygenPct)) / MAX_OXYGEN) * OXYGEN_DIVE_SECONDS));
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
}
