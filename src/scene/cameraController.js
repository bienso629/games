import { Vec3 } from 'playcanvas';
import { sampleCoastHeight } from './terrain.js';

/**
 * Third-person follow orbit camera trailing the player character or mounted jetski
 * (mouse/touch drag orbit + wheel/D-pad zoom + gamepad right stick).
 */
export class CameraController {
    constructor(cameraEntity, canvas) {
        this.camera = cameraEntity;
        this.canvas = canvas;
        this.mode = 'follow';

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
        };
        this._onMove = (e) => {
            if (!this._dragging) return;
            const dx = e.clientX - this._lastX;
            const dy = e.clientY - this._lastY;
            this._lastX = e.clientX;
            this._lastY = e.clientY;
            const diving = Boolean(this.followTarget?.state?.isDiving);
            const minPitch = diving ? -58 : -18;
            const maxPitch = diving ? 68 : 62;
            this.followYaw -= dx * 0.25;
            this.followPitch = Math.max(minPitch, Math.min(maxPitch, this.followPitch + dy * 0.2));
        };
        this._onWheel = (e) => {
            this.followDistance = Math.max(3.0, Math.min(20.0, this.followDistance + e.deltaY * 0.008));
        };
        this._onUp = () => {
            this._dragging = false;
        };

        this.canvas.addEventListener('pointerdown', this._onDown);
        this.canvas.addEventListener('wheel', this._onWheel, { passive: true });
        window.addEventListener('pointermove', this._onMove);
        window.addEventListener('pointerup', this._onUp);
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

    update(dt, extInput = null) {
        if (!this.followTarget) return;

        const lookX = extInput?.lookX ?? 0;
        const lookY = extInput?.lookY ?? 0;
        const zoom = extInput?.zoom ?? 0;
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

        // Smoothly pull closer when diving while preserving the player's actual pitch angle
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
        const desiredY = focus.y + Math.sin(pitchRad) * effDist;
        const desiredZ = focus.z + Math.cos(yawRad) * cosP * effDist;

        // Sample wave height around camera & slightly toward target (fast attack up, gentle release down)
        // so tall waves never clip through camera nearPlane exposing raw seabed while swimming.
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
    }

    destroy() {
        this.canvas.removeEventListener('pointerdown', this._onDown);
        this.canvas.removeEventListener('wheel', this._onWheel);
        window.removeEventListener('pointermove', this._onMove);
        window.removeEventListener('pointerup', this._onUp);
    }
}
