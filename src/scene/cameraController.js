import { Vec3 } from 'playcanvas';
import { sampleCoastHeight } from './terrain.js';

/**
 * Multi-mode camera controller:
 *  - 'follow': third-person orbit camera trailing the player character (drag orbit + wheel zoom)
 *  - 'preset': smooth guided scenic camera
 *  - 'explore': interactive free-fly camera (WASD/QE + drag)
 */
export class CameraController {
    constructor(cameraEntity, canvas) {
        this.camera = cameraEntity;
        this.canvas = canvas;
        this.mode = 'follow'; // 'follow' | 'preset' | 'explore'
        this.paused = false;
        this.orbitTime = 0.0;

        this.target = new Vec3(-118, 4.5, 86);
        this.pos = new Vec3(-112, 6.2, 78);
        this.yaw = -148.0;
        this.pitch = -11.0;

        // Third-person follow state looking past Yenai across the sparkling lagoon & spit
        this.followTarget = null;
        this.followYaw = 24.0;
        this.followPitch = 12.0;
        this.followDistance = 6.2;
        this._diveCamBlend = 0.0;
        this._waveGuard = 0.0;
        this._getWaterHeight = null;

        this._keys = new Set();
        this._dragging = false;
        this._lastX = 0;
        this._lastY = 0;

        this._bindEvents();
        this.applyPose(this.pos, this.target);
    }

    _bindEvents() {
        this._onDown = (e) => {
            if (e.button !== 0) return;
            this._dragging = true;
            this._lastX = e.clientX;
            this._lastY = e.clientY;
            if (this.mode === 'preset') {
                this.mode = 'explore';
            }
        };
        this._onMove = (e) => {
            if (!this._dragging) return;
            const dx = e.clientX - this._lastX;
            const dy = e.clientY - this._lastY;
            this._lastX = e.clientX;
            this._lastY = e.clientY;
            if (this.mode === 'follow') {
                const diving = Boolean(this.followTarget?.state?.isDiving);
                const minPitch = diving ? -58 : -18;
                const maxPitch = diving ? 68 : 62;
                this.followYaw -= dx * 0.25;
                this.followPitch = Math.max(minPitch, Math.min(maxPitch, this.followPitch + dy * 0.2));
            } else {
                this.yaw -= dx * 0.18;
                this.pitch = Math.max(-85, Math.min(85, this.pitch - dy * 0.16));
            }
        };
        this._onWheel = (e) => {
            if (this.mode !== 'follow') return;
            this.followDistance = Math.max(3.0, Math.min(20.0, this.followDistance + e.deltaY * 0.008));
        };
        this._onUp = () => {
            this._dragging = false;
        };
        this._onKeyDown = (e) => {
            this._keys.add(e.code);
        };
        this._onKeyUp = (e) => {
            this._keys.delete(e.code);
        };

        this.canvas.addEventListener('pointerdown', this._onDown);
        this.canvas.addEventListener('wheel', this._onWheel, { passive: true });
        window.addEventListener('pointermove', this._onMove);
        window.addEventListener('pointerup', this._onUp);
        window.addEventListener('keydown', this._onKeyDown);
        window.addEventListener('keyup', this._onKeyUp);
    }

    setFollowTarget(character) {
        this.followTarget = character;
        this.mode = 'follow';
    }

    setWaterHeightSampler(fn) {
        this._getWaterHeight = typeof fn === 'function' ? fn : null;
    }

    applyPose(posArrOrVec, targetArrOrVec) {
        if (Array.isArray(posArrOrVec)) {
            this.pos.set(posArrOrVec[0], posArrOrVec[1], posArrOrVec[2]);
        } else {
            this.pos.copy(posArrOrVec);
        }
        if (Array.isArray(targetArrOrVec)) {
            this.target.set(targetArrOrVec[0], targetArrOrVec[1], targetArrOrVec[2]);
        } else {
            this.target.copy(targetArrOrVec);
        }

        this.camera.setPosition(this.pos);
        this.camera.lookAt(this.target);

        const dir = this.target.clone().sub(this.pos).normalize();
        this.yaw = (Math.atan2(-dir.x, -dir.z) * 180.0) / Math.PI;
        this.pitch = (Math.asin(Math.max(-1, Math.min(1, dir.y))) * 180.0) / Math.PI;
    }

    setPresetView(view) {
        this.orbitTime = 0.0;
        this.mode = 'preset';
        this._basePos = new Vec3(view.pos[0], view.pos[1], view.pos[2]);
        this._baseTarget = new Vec3(view.target[0], view.target[1], view.target[2]);
        this._drift = view.drift ?? [5.0, 0.7, 3.0];
        this.applyPose(this._basePos, this._baseTarget);
    }

    toggleMode() {
        if (this.followTarget) {
            this.mode = this.mode === 'follow' ? 'explore' : 'follow';
        } else {
            this.mode = this.mode === 'explore' ? 'preset' : 'explore';
        }
        return this.mode;
    }

    update(dt, extInput = null) {
        const lookX = extInput?.lookX ?? 0;
        const lookY = extInput?.lookY ?? 0;
        const zoom = extInput?.zoom ?? 0;
        if (this.mode === 'preset' && (Math.abs(lookX) > 0.1 || Math.abs(lookY) > 0.1 || Math.abs(extInput?.moveForward ?? 0) > 0.1 || Math.abs(extInput?.moveRight ?? 0) > 0.1)) {
            this.mode = 'explore';
        }
        if (this.mode === 'follow' && this.followTarget) {
            const st = this.followTarget.state;
            if (lookX !== 0 || lookY !== 0) {
                const diving = Boolean(st?.isDiving);
                const minPitch = diving ? -58 : -18;
                const maxPitch = diving ? 68 : 62;
                this.followYaw -= lookX * 145.0 * dt;
                this.followPitch = Math.max(minPitch, Math.min(maxPitch, this.followPitch + lookY * 105.0 * dt));
            }
            if (zoom !== 0) {
                this.followDistance = Math.max(3.0, Math.min(20.0, this.followDistance + zoom * 10.0 * dt));
            }
            const focus = this.followTarget.getFocusPosition(new Vec3());
            // Drive camera cleanly above/below the wave near-clip band instead of lingering horizontally at y=waveHeight.
            const deepDive = Boolean(st?.isDiving && (st.diveDepth || 0.0) >= 0.42);
            const targetDiveBlend = deepDive ? 1.0 : 0.0;
            const diveRate = deepDive ? 6.5 : 8.5;
            this._diveCamBlend += (targetDiveBlend - this._diveCamBlend) * (1.0 - Math.exp(-diveRate * dt));
            if (this._diveCamBlend < 0.002 && targetDiveBlend === 0.0) this._diveCamBlend = 0.0;
            if (this._diveCamBlend > 0.998 && targetDiveBlend === 1.0) this._diveCamBlend = 1.0;

            // Smoothly pull closer when diving while preserving the player's actual left-mouse pitch angle
            // so looking down dives deeper and looking up swims toward the sunlit surface.
            const effDist = this.followDistance + (Math.min(this.followDistance, 4.6) - this.followDistance) * this._diveCamBlend;
            if (!st?.isDiving) {
                const clamped = Math.max(-18, Math.min(62, this.followPitch));
                if (clamped !== this.followPitch) {
                    this.followPitch += (clamped - this.followPitch) * (1.0 - Math.exp(-6.0 * dt));
                }
            }
            const effPitch = this.followPitch;

            const yawRad = (this.followYaw * Math.PI) / 180.0;
            const pitchRad = (effPitch * Math.PI) / 180.0;
            const cosP = Math.cos(pitchRad);

            const desiredX = focus.x + Math.sin(yawRad) * cosP * effDist;
            let desiredY = focus.y + Math.sin(pitchRad) * effDist;
            const desiredZ = focus.z + Math.cos(yawRad) * cosP * effDist;

            // Sample wave height around camera & slightly toward target (fast attack up, gentle release down)
            // so tall waves never clip through camera nearPlane (0.25m) exposing raw seabed while swimming.
            let rawWave = 0.0;
            let localWave = 0.0;
            if (this._getWaterHeight) {
                const wCam = this._getWaterHeight(desiredX, desiredZ);
                const wMid = this._getWaterHeight(desiredX * 0.65 + focus.x * 0.35, desiredZ * 0.65 + focus.z * 0.35);
                const wFocus = this._getWaterHeight(focus.x, focus.z);
                localWave = wCam;
                rawWave = Math.max(0.0, wCam, wMid, wFocus);
            }
            const guardRate = rawWave > this._waveGuard ? 16.0 : 2.6;
            this._waveGuard += (rawWave - this._waveGuard) * (1.0 - Math.exp(-guardRate * dt));

            const floorPad = 0.75 - 0.30 * this._diveCamBlend;
            const floorY = sampleCoastHeight(desiredX, desiredZ) + floorPad;
            const surfaceClearMin = Math.max(1.35, this._waveGuard + 1.45);
            let clampedY;
            if (deepDive) {
                // Stay comfortably submerged beneath local wave troughs so crests never slice nearClip.
                const subMax = Math.max(floorY, localWave - 0.85);
                clampedY = Math.max(floorY, Math.min(desiredY, subMax));
            } else {
                // Surface swimming & surfacing exit stay cleanly above tall crests (zero horizontal waterline slice).
                clampedY = Math.max(desiredY, floorY, surfaceClearMin);
            }

            // Extra snappy vertical cross right through the waterline band prevents half-water / half-seabed split frames.
            const followRate = st?.isSwimming ? 7.2 : 10.0;
            const inBand = this.pos.y > localWave - 0.85 && this.pos.y < surfaceClearMin;
            const vertRate = st?.isSwimming ? (inBand ? 24.0 : 8.5) : 10.0;
            const lerpXZ = 1.0 - Math.exp(-followRate * dt);
            const lerpY = 1.0 - Math.exp(-vertRate * dt);
            this.pos.x += (desiredX - this.pos.x) * lerpXZ;
            this.pos.y += (clampedY - this.pos.y) * lerpY;
            this.pos.z += (desiredZ - this.pos.z) * lerpXZ;
            this.target.copy(focus);
            this.yaw = this.followYaw;

            this.camera.setPosition(this.pos);
            this.camera.lookAt(this.target);
            return;
        }

        if (this.mode === 'preset' && this._basePos) {
            if (!this.paused) {
                this.orbitTime += dt;
            }
            const t = this.orbitTime * 0.16;
            const p = new Vec3(
                this._basePos.x + Math.sin(t) * this._drift[0],
                this._basePos.y + Math.sin(t * 0.7) * this._drift[1],
                this._basePos.z + (1.0 - Math.cos(t)) * this._drift[2]
            );
            this.applyPose(p, this._baseTarget);
            return;
        }

        // Interactive free-fly mode
        if (lookX !== 0 || lookY !== 0) {
            this.yaw -= lookX * 130.0 * dt;
            this.pitch = Math.max(-85, Math.min(85, this.pitch - lookY * 95.0 * dt));
        }
        this.camera.setEulerAngles(this.pitch, this.yaw, 0);
        const speed = (this._keys.has('ShiftLeft') || this._keys.has('ShiftRight') || Boolean(extInput?.sprint)) ? 36.0 : 14.0;
        const move = new Vec3();
        const moveFwd = (this._keys.has('KeyW') ? 1 : 0) - (this._keys.has('KeyS') ? 1 : 0) + (extInput?.moveForward ?? 0);
        const moveRight = (this._keys.has('KeyD') ? 1 : 0) - (this._keys.has('KeyA') ? 1 : 0) + (extInput?.moveRight ?? 0);
        const moveUp = (this._keys.has('KeyE') ? 1 : 0) - (this._keys.has('KeyQ') ? 1 : 0) + (extInput?.moveUp ?? 0);
        if (moveFwd !== 0) move.addScaled(this.camera.forward, Math.max(-1, Math.min(1, moveFwd)));
        if (moveRight !== 0) move.addScaled(this.camera.right, Math.max(-1, Math.min(1, moveRight)));
        if (moveUp !== 0) move.y += Math.max(-1, Math.min(1, moveUp));

        const moveLen = move.length();
        if (moveLen > 0) {
            const scale = moveLen > 1 ? 1 / moveLen : 1;
            move.mulScalar(scale * speed * dt);
            this.pos.add(move);
            const floorY = sampleCoastHeight(this.pos.x, this.pos.z) + 0.8;
            if (this.pos.y < floorY && floorY > -15) {
                this.pos.y = floorY;
            }
        }
        this.camera.setPosition(this.pos);
    }

    destroy() {
        this.canvas.removeEventListener('pointerdown', this._onDown);
        this.canvas.removeEventListener('wheel', this._onWheel);
        window.removeEventListener('pointermove', this._onMove);
        window.removeEventListener('pointerup', this._onUp);
        window.removeEventListener('keydown', this._onKeyDown);
        window.removeEventListener('keyup', this._onKeyUp);
    }
}
