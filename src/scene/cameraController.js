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
                this.followYaw -= dx * 0.25;
                this.followPitch = Math.max(-18, Math.min(62, this.followPitch + dy * 0.2));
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

    update(dt) {
        if (this.mode === 'follow' && this.followTarget) {
            const focus = this.followTarget.getFocusPosition(new Vec3());
            const yawRad = (this.followYaw * Math.PI) / 180.0;
            const pitchRad = (this.followPitch * Math.PI) / 180.0;
            const cosP = Math.cos(pitchRad);

            const desiredX = focus.x + Math.sin(yawRad) * cosP * this.followDistance;
            const desiredY = focus.y + Math.sin(pitchRad) * this.followDistance;
            const desiredZ = focus.z + Math.cos(yawRad) * cosP * this.followDistance;
            const floorY = sampleCoastHeight(desiredX, desiredZ) + 0.75;
            const clampedY = Math.max(desiredY, floorY, 0.85);

            const lerp = 1.0 - Math.exp(-10.0 * dt);
            this.pos.x += (desiredX - this.pos.x) * lerp;
            this.pos.y += (clampedY - this.pos.y) * lerp;
            this.pos.z += (desiredZ - this.pos.z) * lerp;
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
        this.camera.setEulerAngles(this.pitch, this.yaw, 0);
        const speed = (this._keys.has('ShiftLeft') || this._keys.has('ShiftRight')) ? 36.0 : 14.0;
        const move = new Vec3();
        if (this._keys.has('KeyW')) move.add(this.camera.forward);
        if (this._keys.has('KeyS')) move.sub(this.camera.forward);
        if (this._keys.has('KeyD')) move.add(this.camera.right);
        if (this._keys.has('KeyA')) move.sub(this.camera.right);
        if (this._keys.has('KeyE')) move.y += 1.0;
        if (this._keys.has('KeyQ')) move.y -= 1.0;

        if (move.lengthSq() > 0) {
            move.normalize().mulScalar(speed * dt);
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
