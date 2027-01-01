/**
 * Curated lighting/sea-state presets and lightweight Studio control panel.
 */

export const PRESETS = [
    {
        id: 'cove-morning',
        name: 'Sandbar Morning',
        ocean: { windSpeed: 6.5, swellStrength: 0.40, choppiness: 0.96, amplitude: 0.72, clarity: 25.0, foamStrength: 0.68, roughness: 0.035 },
        sky: { sunElevationDeg: 28, sunAzimuthDeg: 24, haze: 0.30 },
        view: { pos: [-38, 38.0, -225], target: [-92, 2.0, 108], drift: [10.0, 0.8, 4.0] }
    },
    {
        id: 'golden-hour',
        name: 'Golden Channel',
        ocean: { windSpeed: 8.5, swellStrength: 0.55, choppiness: 1.15, amplitude: 0.85, clarity: 18.0, foamStrength: 0.78, roughness: 0.044 },
        sky: { sunElevationDeg: 6.5, sunAzimuthDeg: 112, haze: 0.76 },
        view: { pos: [88, 24.0, -206], target: [-86, 2.8, 106], drift: [7.0, 0.6, 3.0] }
    },
    {
        id: 'turquoise-shelf',
        name: 'Lagoon & Reef',
        ocean: { windSpeed: 4.5, swellStrength: 0.28, choppiness: 0.70, amplitude: 0.52, clarity: 28.0, foamStrength: 0.45, roughness: 0.028 },
        sky: { sunElevationDeg: 52, sunAzimuthDeg: -22, haze: 0.28 },
        view: { pos: [120, 138.0, -395], target: [42, 0.0, 32], drift: [10.0, 0.5, 2.5] }
    },
    {
        id: 'heavy-weather',
        name: 'Palm Beach',
        ocean: { windSpeed: 5.5, swellStrength: 0.35, choppiness: 0.82, amplitude: 0.60, clarity: 26.0, foamStrength: 0.65, roughness: 0.032 },
        sky: { sunElevationDeg: 26, sunAzimuthDeg: 26, haze: 0.28 },
        view: { pos: [-112, 6.2, 82], target: [-144, 10.6, 108], drift: [2.5, 0.25, 1.2] }
    },
    {
        id: 'afterglow',
        name: 'Afterglow',
        ocean: { windSpeed: 5.5, swellStrength: 0.40, choppiness: 0.88, amplitude: 0.72, clarity: 14.0, foamStrength: 0.52, roughness: 0.038 },
        sky: { sunElevationDeg: -1.6, sunAzimuthDeg: 118, haze: 0.75 },
        view: { pos: [42, 20.0, -172], target: [-92, 3.0, 108], drift: [5.0, 0.5, 3.0] }
    },
    {
        id: 'storm-tempest',
        name: 'Storm Tempest',
        storm: 1.0,
        ocean: {
            windSpeed: 21.0,
            swellStrength: 1.05,
            choppiness: 1.22,
            amplitude: 0.92,
            clarity: 6.5,
            foamStrength: 1.35,
            roughness: 0.068,
            deepColor: [0.004, 0.014, 0.025],
            shallowColor: [0.018, 0.056, 0.074]
        },
        sky: { sunElevationDeg: 14.0, sunAzimuthDeg: 132, haze: 2.35 },
        view: { pos: [-265, 20.0, -495], target: [-410, 12.0, -680], drift: [6.5, 0.35, 2.5] }
    }
];

export function mountControls({ onPreset, onOceanChange, onSkyChange, onToggleDive, onOpenCharacters, initialFft = null }) {
    const contextMenu = document.getElementById('context-menu');
    const presetNav = document.getElementById('preset-bar');
    const panel = document.getElementById('studio-panel');
    const toggleBtn = document.getElementById('btn-studio');
    const diveBtn = document.getElementById('btn-dive');
    const charBtn = document.getElementById('btn-characters');
    const fsBtn = document.getElementById('btn-fullscreen');
    const fsNotice = document.getElementById('fs-notice');
    let fsNoticeTimer = null;
    let fsNoticeCanRetry = false;

    let menuIndex = -1;

    const getMenuButtons = () => (contextMenu ? Array.from(contextMenu.querySelectorAll('button')) : []);

    const clearMenuHighlight = () => {
        getMenuButtons().forEach((b) => b.classList.remove('gp-selected'));
        menuIndex = -1;
    };

    const setMenuSelection = (idx) => {
        const btns = getMenuButtons();
        if (btns.length === 0) return -1;
        menuIndex = ((idx % btns.length) + btns.length) % btns.length;
        btns.forEach((b, i) => b.classList.toggle('gp-selected', i === menuIndex));
        btns[menuIndex].scrollIntoView?.({ block: 'nearest' });
        return menuIndex;
    };

    const moveMenuSelection = (delta = 1) => {
        if (!contextMenu || contextMenu.hidden) return -1;
        if (menuIndex < 0) return setMenuSelection(delta < 0 ? getMenuButtons().length - 1 : 0);
        return setMenuSelection(menuIndex + delta);
    };

    const activateMenuSelection = () => {
        if (!contextMenu || contextMenu.hidden) return false;
        const btns = getMenuButtons();
        const target = btns[menuIndex >= 0 ? menuIndex : 0];
        if (!target) return false;
        target.click();
        return true;
    };

    const closeMenu = () => {
        if (contextMenu) {
            clearMenuHighlight();
            if (document.activeElement instanceof HTMLElement && contextMenu.contains(document.activeElement)) {
                document.activeElement.blur();
            }
            contextMenu.hidden = true;
        }
    };

    const setBtnLabel = (btn, text) => {
        if (!btn) return;
        const label = btn.querySelector('span');
        if (label) label.textContent = text;
        else btn.textContent = text;
    };

    const sliders = {
        windSpeed: document.getElementById('ctrl-wind'),
        swellStrength: document.getElementById('ctrl-swell'),
        choppiness: document.getElementById('ctrl-chop'),
        clarity: document.getElementById('ctrl-clarity'),
        sunElevationDeg: document.getElementById('ctrl-sun-el'),
        sunAzimuthDeg: document.getElementById('ctrl-sun-az'),
        haze: document.getElementById('ctrl-haze')
    };
    const qualitySel = document.getElementById('ctrl-quality');

    function syncOutputs(preset) {
        for (const [k, el] of Object.entries(sliders)) {
            if (!el) continue;
            const val = k in preset.ocean ? preset.ocean[k] : preset.sky[k];
            el.value = String(val);
            const out = document.querySelector(`output[for="${el.id}"]`);
            if (out) out.textContent = Number(val).toFixed(k === 'clarity' || k === 'sunAzimuthDeg' ? 0 : 1);
        }
    }

    PRESETS.forEach((p, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.setAttribute('role', 'menuitem');
        btn.innerHTML = `<span>${idx + 1}. ${p.name}</span><span class="hint">${idx + 1}</span>`;
        btn.dataset.preset = p.id;
        btn.addEventListener('click', () => {
            setActivePreset(p.id);
            syncOutputs(p);
            onPreset(p);
            closeMenu();
        });
        presetNav.appendChild(btn);
    });

    let activePresetIdx = 0;

    function setActivePreset(id) {
        const idx = PRESETS.findIndex((p) => p.id === id);
        if (idx >= 0) activePresetIdx = idx;
        presetNav.querySelectorAll('button').forEach((b) => {
            b.classList.toggle('active', b.dataset.preset === id);
        });
    }

    const cyclePreset = (delta = 1) => {
        const nextIdx = (activePresetIdx + delta + PRESETS.length) % PRESETS.length;
        const p = PRESETS[nextIdx];
        setActivePreset(p.id);
        syncOutputs(p);
        onPreset(p);
        closeMenu();
        return p;
    };

    const toggleStudio = () => {
        panel.hidden = !panel.hidden;
        toggleBtn?.setAttribute('aria-pressed', String(!panel.hidden));
        closeMenu();
        return !panel.hidden;
    };

    const openMenuAt = (x, y) => {
        if (!contextMenu) return;
        contextMenu.hidden = false;
        const rect = contextMenu.getBoundingClientRect();
        const pad = 8;
        const left = Math.max(pad, Math.min(window.innerWidth - rect.width - pad, x));
        const top = Math.max(pad, Math.min(window.innerHeight - rect.height - pad, y));
        contextMenu.style.left = `${left}px`;
        contextMenu.style.top = `${top}px`;
    };

    const toggleMenu = () => {
        if (!contextMenu) return false;
        if (!contextMenu.hidden) {
            closeMenu();
            return false;
        }
        contextMenu.hidden = false;
        const rect = contextMenu.getBoundingClientRect();
        openMenuAt((window.innerWidth - rect.width) * 0.5, (window.innerHeight - rect.height) * 0.5);
        setMenuSelection(0);
        return true;
    };

    // Sync gamepad highlight when user hovers menu buttons with mouse/pointer.
    contextMenu?.addEventListener('pointerover', (e) => {
        const btn = e.target?.closest?.('button');
        if (!btn) return;
        const idx = getMenuButtons().indexOf(btn);
        if (idx >= 0) setMenuSelection(idx);
    });

    const bindSlider = (key, target) => {
        const el = sliders[key];
        if (!el) return;
        el.addEventListener('input', () => {
            const v = Number(el.value);
            const out = document.querySelector(`output[for="${el.id}"]`);
            if (out) out.textContent = v.toFixed(key === 'clarity' || key === 'sunAzimuthDeg' ? 0 : 1);
            target({ [key]: v });
        });
    };

    bindSlider('windSpeed', onOceanChange);
    bindSlider('swellStrength', onOceanChange);
    bindSlider('choppiness', onOceanChange);
    bindSlider('clarity', onOceanChange);
    bindSlider('sunElevationDeg', onSkyChange);
    bindSlider('sunAzimuthDeg', onSkyChange);
    bindSlider('haze', onSkyChange);

    if (qualitySel && initialFft) {
        qualitySel.value = String(initialFft);
    }
    qualitySel?.addEventListener('change', () => {
        onOceanChange({ fftSize: Number(qualitySel.value) });
    });

    toggleBtn?.addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        toggleBtn.setAttribute('aria-pressed', String(!panel.hidden));
        closeMenu();
    });

    function setDiveActive(active) {
        if (!diveBtn) return;
        const on = Boolean(active);
        setBtnLabel(diveBtn, on ? 'Surface' : 'Dive');
        diveBtn.setAttribute('aria-pressed', String(on));
    }

    diveBtn?.addEventListener('click', () => {
        if (!onToggleDive) return;
        setDiveActive(onToggleDive());
        closeMenu();
    });

    charBtn?.addEventListener('click', () => {
        closeMenu();
        onOpenCharacters?.();
    });

    const hideFsNotice = () => {
        if (fsNoticeTimer) {
            clearTimeout(fsNoticeTimer);
            fsNoticeTimer = null;
        }
        fsNoticeCanRetry = false;
        if (fsNotice) fsNotice.hidden = true;
    };

    const showFsNotice = (message, canRetry = false) => {
        if (!fsNotice) return;
        if (fsNoticeTimer) clearTimeout(fsNoticeTimer);
        fsNoticeCanRetry = canRetry;
        fsNotice.textContent = message;
        fsNotice.hidden = false;
        fsNoticeTimer = setTimeout(hideFsNotice, 6500);
    };

    const syncFsMenuItem = () => {
        if (!fsBtn) return;
        const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        setBtnLabel(fsBtn, active ? 'Exit Fullscreen' : 'Fullscreen');
        fsBtn.setAttribute('aria-pressed', String(active));
        if (active) hideFsNotice();
    };

    const toggleFullscreen = () => {
        const active = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
        if (active) {
            const exit = document.exitFullscreen || document.webkitExitFullscreen;
            if (!exit) {
                showFsNotice('Không thể thoát toàn màn hình từ trình duyệt này.');
                return;
            }
            try {
                Promise.resolve(exit.call(document)).catch(() => {
                    showFsNotice('Hãy bấm ESC hoặc chạm nút Fullscreen để thoát.');
                });
            } catch {
                showFsNotice('Hãy bấm ESC hoặc chạm nút Fullscreen để thoát.');
            }
            return;
        }

        const rootEl = document.documentElement;
        const req = rootEl.requestFullscreen || rootEl.webkitRequestFullscreen;
        const supported = Boolean(req) && (document.fullscreenEnabled !== false || document.webkitFullscreenEnabled === true);
        if (!supported) {
            showFsNotice('Trình duyệt không hỗ trợ Fullscreen. Trên iPad chọn Chia sẻ -> Thêm vào Màn hình chính.');
            return;
        }
        try {
            Promise.resolve(req.call(rootEl)).then(hideFsNotice).catch(() => {
                // Gamepad polling runs outside a browser user-activation gesture, so browsers reject requestFullscreen().
                showFsNotice('Trình duyệt chặn Fullscreen từ tay cầm. Chạm vào đây để bật toàn màn hình.', true);
            });
        } catch {
            showFsNotice('Trình duyệt chặn Fullscreen từ tay cầm. Chạm vào đây để bật toàn màn hình.', true);
        }
    };

    fsBtn?.addEventListener('click', () => {
        toggleFullscreen();
        closeMenu();
    });
    fsNotice?.addEventListener('click', () => {
        if (fsNoticeCanRetry) {
            hideFsNotice();
            toggleFullscreen();
        } else {
            hideFsNotice();
        }
    });
    document.addEventListener('fullscreenchange', syncFsMenuItem);
    document.addEventListener('webkitfullscreenchange', syncFsMenuItem);
    syncFsMenuItem();

    // Right-click anywhere opens the unified controls & scene context menu clamped inside viewport.
    window.addEventListener('contextmenu', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        e.preventDefault();
        openMenuAt(e.clientX, e.clientY);
    });

    contextMenu?.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
    });

    window.addEventListener('pointerdown', (e) => {
        if (!contextMenu || contextMenu.hidden) return;
        if (e.button === 2) return;
        if (!contextMenu.contains(e.target)) closeMenu();
    });

    const GAME_PREVENT_KEYS = new Set([
        'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Tab', 'Slash', 'Quote', 'Backspace'
    ]);

    const isNativeControl = (target) => Boolean(target?.closest?.('#error-overlay, input, select'));

    // Keep text selection and accidental HTML drags off the game canvas/HUD.
    document.addEventListener('selectstart', (e) => {
        if (isNativeControl(e.target)) return;
        e.preventDefault();
    });
    document.addEventListener('dragstart', (e) => {
        if (isNativeControl(e.target)) return;
        e.preventDefault();
    });

    // Drop focus off buttons right after click so Space/Arrow stay bound to gameplay, never UI buttons.
    document.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('button');
        if (btn && btn instanceof HTMLElement) btn.blur();
    });

    window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === 'Escape') {
            closeMenu();
            return;
        }
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        if (GAME_PREVENT_KEYS.has(e.code)) {
            e.preventDefault();
        }
        if (e.key === 'h' || e.key === 'H') {
            panel.hidden = !panel.hidden;
            toggleBtn?.setAttribute('aria-pressed', String(!panel.hidden));
            closeMenu();
        } else if ((e.key === 'v' || e.key === 'V') && onToggleDive) {
            setDiveActive(onToggleDive());
            closeMenu();
        } else if (e.key >= '1' && e.key <= String(PRESETS.length)) {
            const p = PRESETS[Number(e.key) - 1];
            setActivePreset(p.id);
            syncOutputs(p);
            onPreset(p);
            closeMenu();
        }
    });

    setActivePreset(PRESETS[0].id);
    syncOutputs(PRESETS[0]);
    return {
        setActivePreset,
        syncOutputs,
        setDiveActive,
        closeMenu,
        toggleMenu,
        moveMenuSelection,
        activateMenuSelection,
        toggleStudio,
        cyclePreset,
        isMenuOpen: () => Boolean(contextMenu && !contextMenu.hidden)
    };
}
