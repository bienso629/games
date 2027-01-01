import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMinimapFocus } from '../src/scene/minimap.js';

test('resolveMinimapFocus tracks live jetski position while riding instead of frozen shore player state', () => {
    const player = {
        isRiding: true,
        state: { x: -114.0, y: -0.2, z: 33.0 }
    };
    const jetski = {
        state: { x: 84.5, y: -0.45, z: -120.2 }
    };
    const camPos = { x: 92.0, y: 6.0, z: -115.0 };

    // Riding in follow mode must follow the jetski and clamp wave-trough y to >= 0
    assert.deepEqual(resolveMinimapFocus('follow', player, jetski, camPos), {
        x: 84.5,
        y: 0,
        z: -120.2
    });

    // On foot / diving in follow mode must follow player state including underwater depth
    player.isRiding = false;
    player.state.y = -4.2;
    assert.deepEqual(resolveMinimapFocus('follow', player, jetski, camPos), {
        x: -114.0,
        y: -4.2,
        z: 33.0
    });

    // Free camera mode tracks camera position
    assert.deepEqual(resolveMinimapFocus('free', player, jetski, camPos), {
        x: 92.0,
        y: 6.0,
        z: -115.0
    });
});
