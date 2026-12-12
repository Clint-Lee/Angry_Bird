// Angry Birds Remastered - Complete Engine & Game Controller
// Integrates Matter.js 2D Physics, HD Sprites, 10 Multi-World Levels, Web Audio Synthesizer

const {
    Engine,
    Bodies,
    Body,
    Composite,
    Constraint,
    Vector,
    Events,
    Query
} = Matter;

const VIEW_WIDTH = 1280;
const VIEW_HEIGHT = 720;
const WORLD_WIDTH = 2240;
const WORLD_HEIGHT = 760;
const GROUND_Y = 660;
const SLING_POS = { x: 240, y: GROUND_Y - 142 };
const MAX_STRETCH = 124;

// Calibrated authentic Angry Birds ballistics: slower, graceful launch speed + exact long-range arc
const WORLD_GRAVITY_Y = 0.142;
const BIRD_AIR_FRICTION = 0.0005;
const LAUNCH_SPEED_NORMAL = 0.066;
const LAUNCH_SPEED_KING = 0.086;

// Classic Angry Birds rule: Red & Terence have NO mid-air tap skill!
const ACTIVE_ABILITY_BIRDS = new Set(['yellow', 'blue', 'bomb', 'matilda', 'hal']);

// =========================================================================
// LOCALSTORAGE PROGRESSION & SETTINGS MANAGER
// =========================================================================
class SaveManager {
    static STORAGE_KEY = 'tianshu_angry_birds_save_v2';
    static LEGACY_KEYS = ['ab_current_level', 'ab_highscores', 'ab_stars', 'tianshu_angry_birds_save_v1'];
    static _saveCount = 0;

    static normalize(raw) {
        const maxLevels = (typeof window !== 'undefined' && Array.isArray(window.GAME_LEVELS))
            ? window.GAME_LEVELS.length
            : 120;
        const data = (raw && typeof raw === 'object') ? { ...raw } : {};

        data.currentLevelIndex = Math.max(0, Math.min(maxLevels - 1, parseInt(data.currentLevelIndex, 10) || 0));

        // Deduplicate & sanitize arrays
        const rawSeen = Array.isArray(data.seenBirds) ? data.seenBirds : ['red'];
        const seenSet = new Set(['red']);
        rawSeen.forEach(b => {
            if (typeof b === 'string' && b.trim()) seenSet.add(b.trim());
        });
        data.seenBirds = Array.from(seenSet);

        const levelScores = {};
        Object.entries(data.levelScores || {}).forEach(([k, v]) => {
            const idx = parseInt(k, 10);
            const score = Math.floor(Number(v));
            if (!isNaN(idx) && idx >= 0 && idx < maxLevels && Number.isFinite(score) && score > 0) {
                levelScores[idx] = Math.max(levelScores[idx] || 0, score);
            }
        });
        data.levelScores = levelScores;

        const levelStars = {};
        Object.entries(data.levelStars || {}).forEach(([k, v]) => {
            const idx = parseInt(k, 10);
            const stars = Math.max(0, Math.min(3, Math.floor(Number(v) || 0)));
            if (!isNaN(idx) && idx >= 0 && idx < maxLevels && stars > 0) {
                levelStars[idx] = Math.max(levelStars[idx] || 0, stars);
            }
        });
        data.levelStars = levelStars;

        const unlockedSet = new Set([0]);
        if (Array.isArray(data.unlockedLevels)) {
            data.unlockedLevels.forEach(v => {
                const idx = parseInt(v, 10);
                if (!isNaN(idx) && idx >= 0 && idx < maxLevels) unlockedSet.add(idx);
            });
        }
        Object.keys(levelStars).forEach(k => {
            const idx = parseInt(k, 10);
            if (!isNaN(idx) && idx >= 0 && idx < maxLevels) {
                unlockedSet.add(idx);
                if (idx + 1 < maxLevels) unlockedSet.add(idx + 1);
            }
        });
        data.unlockedLevels = Array.from(unlockedSet).sort((a, b) => a - b);

        data.settings = Object.assign({
            sfxVolume: 0.8,
            bgmVolume: 0.5,
            sfxEnabled: true,
            bgmEnabled: false,
            trajectoryGuide: true,
            screenShake: true
        }, data.settings || {});

        return data;
    }

    static cleanupStorage() {
        try {
            if (typeof localStorage === 'undefined') return;
            // Remove migrated legacy keys & known temporary cache prefixes to reduce browser storage bloat
            this.LEGACY_KEYS.forEach(k => localStorage.removeItem(k));
            const staleKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (!key || key === this.STORAGE_KEY) continue;
                if (
                    key.startsWith('ab_temp_') ||
                    key.startsWith('ab_cache_') ||
                    key.startsWith('angry_birds_tmp_')
                ) {
                    staleKeys.push(key);
                }
            }
            staleKeys.forEach(k => localStorage.removeItem(k));
        } catch (e) {}
    }

    static load() {
        let data = null;
        try {
            const raw = localStorage.getItem(this.STORAGE_KEY);
            if (raw) data = JSON.parse(raw);
        } catch (e) {
            console.warn('Failed to parse localStorage save data:', e);
        }

        if (!data || typeof data !== 'object') {
            data = {};
        }

        // Migrate legacy localStorage keys once, merging best scores/stars cleanly
        let migratedLegacy = false;
        try {
            const rawLegacyLevel = localStorage.getItem('ab_current_level');
            if (rawLegacyLevel !== null) {
                migratedLegacy = true;
                const legacyLevel = parseInt(rawLegacyLevel, 10);
                if (!isNaN(legacyLevel) && legacyLevel > 0 && !data.currentLevelIndex) {
                    data.currentLevelIndex = legacyLevel;
                }
            }
            const rawLegacyScores = localStorage.getItem('ab_highscores');
            if (rawLegacyScores) {
                migratedLegacy = true;
                const legacyScores = JSON.parse(rawLegacyScores);
                const mergedScores = { ...(data.levelScores || {}) };
                Object.entries(legacyScores || {}).forEach(([k, v]) => {
                    mergedScores[k] = Math.max(Number(mergedScores[k]) || 0, Number(v) || 0);
                });
                data.levelScores = mergedScores;
            }
            const rawLegacyStars = localStorage.getItem('ab_stars');
            if (rawLegacyStars) {
                migratedLegacy = true;
                const legacyStars = JSON.parse(rawLegacyStars);
                const mergedStars = { ...(data.levelStars || {}) };
                Object.entries(legacyStars || {}).forEach(([k, v]) => {
                    mergedStars[k] = Math.max(Number(mergedStars[k]) || 0, Number(v) || 0);
                });
                data.levelStars = mergedStars;
            }
        } catch (e) {}

        const normalized = this.normalize(data);
        // Clean up duplicate/legacy keys on startup and persist consolidated format if migrated
        this.cleanupStorage();
        if (migratedLegacy) {
            this.save(normalized);
        }
        return normalized;
    }

    static save(data) {
        try {
            const normalized = this.normalize(data);
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(normalized));
            this._saveCount = (this._saveCount + 1) % 8;
            if (this._saveCount === 0) {
                this.cleanupStorage();
            }
        } catch (e) {
            console.warn('Failed to save to localStorage:', e);
        }
    }

    static reset() {
        try {
            localStorage.removeItem(this.STORAGE_KEY);
            this.cleanupStorage();
        } catch (e) {}
        return this.load();
    }
}

class AngryBirdsMaster {
    constructor() {
        this.canvas = document.getElementById('gameCanvas');
        this.ctx = this.canvas.getContext('2d');
        this.viewWidth = VIEW_WIDTH;
        this.viewHeight = VIEW_HEIGHT;
        this.dpr = 1;
        this.levelRightEdge = 1790;
        this.canvas.width = VIEW_WIDTH;
        this.canvas.height = VIEW_HEIGHT;

        // Matter.js 2D Physics Engine with tuned classic gravity & solver iterations
        this.engine = Engine.create({
            gravity: { x: 0, y: WORLD_GRAVITY_Y, scale: 0.001 },
            positionIterations: 16,
            velocityIterations: 12
        });
        this.world = this.engine.world;

        // Camera System with Full-Screen Responsive Panoramic Framing & Dynamic Panning
        this.camera = {
            x: 20,
            y: -20,
            zoom: 0.74,
            targetX: 20,
            targetY: -20,
            targetZoom: 0.74,
            shake: 0,
            mode: 'wide'
        };

        // Persistent LocalStorage Progress & Settings
        this.saveData = SaveManager.load();
        const totalLevels = window.GAME_LEVELS ? window.GAME_LEVELS.length : 120;
        this.currentLevelIndex = Math.max(0, Math.min(this.saveData.currentLevelIndex || 0, totalLevels - 1));
        this.unlockedLevels = this.saveData.unlockedLevels || [0];
        this.highScores = this.saveData.levelScores || {};
        this.starsUnlocked = this.saveData.levelStars || {};
        this.settings = this.saveData.settings;
        this.seenBirds = new Set(Array.isArray(this.saveData.seenBirds) ? this.saveData.seenBirds : ['red']);
        this.isTutorialActive = false;
        this.activeTutorialBird = 'yellow';
        this.tutorialAnimTimer = null;
        this.tutorialStartTime = 0;
        this.selectedWorldTab = (window.GAME_LEVELS && window.GAME_LEVELS[this.currentLevelIndex])
            ? window.GAME_LEVELS[this.currentLevelIndex].world
            : 'meadow';

        // Apply audio settings to SoundFX synthesizer
        if (window.soundFX) {
            window.soundFX.setSFXVolume(this.settings.sfxVolume);
            window.soundFX.setBGMVolume(this.settings.bgmVolume);
            window.soundFX.setEnabled(this.settings.sfxEnabled);
            window.soundFX.setBGMEnabled(this.settings.bgmEnabled);
        }

        // Game State
        this.score = 0;
        this.levelScore = 0;
        this.state = 'AIMING'; // AIMING, DRAGGING, VICTORY_SETTLING, WON, LOST
        this.kingSlingActive = false;
        this.timeScale = 1.0;
        this.targetTimeScale = 1.0;
        this.levelStartTime = 0;
        this.pendingTimers = [];

        // Entities
        this.birdsQueue = [];
        this.currentBird = null;
        this.birdEntranceState = null; // Staged entrance animation (1.0s delay, anticipation squash, hop & landing)
        this.slingRecoil = null; // Slingshot elastic twang recoil oscillation
        this.slingBounce = null; // Slingshot pouch trampoline bounce when bird lands
        this.birdLandingSquash = null; // Squash and stretch on landing
        this.activeFlyingBirds = [];
        this.flightPathTrail = [];
        this.pigs = [];
        this.blocks = [];
        this.tnts = [];
        this.bouncyPads = [];
        this.constraints = [];
        this.particles = [];
        this.floatingTexts = [];
        this.smokeTrails = [];
        this.debrisEffects = [];
        this.shotCombo = 0;
        this.comboExpiresAt = 0;
        this.comboBonusScore = 0;
        this.ambientMotes = [];

        // Mouse & Touch Input
        this.mouse = { x: 0, y: 0, worldX: 0, worldY: 0, isDown: false };
        this.isDraggingSling = false;
        this.isPanningCamera = false;
        this.isFirstBirdLaunched = false;
        this.panStartX = 0;
        this.camStartX = 0;
        this.lastStretchDist = 0;
        this.lastStretchTime = 0;
        this.dragOffset = { x: 0, y: 0 };
        this.settleTimer = 0;
        this.nextAmbientPigOinkAt = performance.now() + 2800 + Math.random() * 2400;
        this.lastTime = performance.now();

        // Setup
        this.setupResponsiveViewport();
        this.initBoundaries();
        this.setupPhysicsEvents();
        this.setupInputListeners();
        this.setupUI();

        // Load level
        this.loadLevel(this.currentLevelIndex);

        // Run Main Loop
        requestAnimationFrame((t) => this.loop(t));
    }

    setupResponsiveViewport() {
        const update = () => this.syncViewportSize(true);
        update();
        if (typeof window !== 'undefined') {
            window.addEventListener('resize', update);
        }
        const wrapper = this.canvas?.parentElement;
        if (wrapper && typeof ResizeObserver !== 'undefined') {
            this._resizeObserver = new ResizeObserver(() => this.syncViewportSize(true));
            this._resizeObserver.observe(wrapper);
        }
    }

    syncViewportSize(snapCamera = false) {
        const wrapper = this.canvas?.parentElement;
        const rect = wrapper ? wrapper.getBoundingClientRect() : null;
        const cssW = Math.max(320, Math.round(rect && rect.width > 40 ? rect.width : VIEW_WIDTH));
        const cssH = Math.max(220, Math.round(rect && rect.height > 40 ? rect.height : VIEW_HEIGHT));
        const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1);

        if (this.viewWidth !== cssW || this.viewHeight !== cssH || this.dpr !== dpr) {
            this.viewWidth = cssW;
            this.viewHeight = cssH;
            this.dpr = dpr;
            this.canvas.width = Math.round(cssW * dpr);
            this.canvas.height = Math.round(cssH * dpr);
        }

        if (snapCamera && this.camera && this.camera.mode === 'wide') {
            const wide = this.getWideFraming();
            this.camera.targetZoom = wide.zoom;
            this.camera.zoom = wide.zoom;
            this.camera.targetX = wide.x;
            this.camera.x = wide.x;
            this.camera.targetY = wide.y;
            this.camera.y = wide.y;
        }
    }

    computeLevelRightEdge() {
        let maxX = 1790;
        const expand = (b) => {
            if (b && b.bounds && Number.isFinite(b.bounds.max.x)) {
                maxX = Math.max(maxX, b.bounds.max.x);
            } else if (b && b.position) {
                const r = b.customData?.radius || (b.customData?.width ? b.customData.width / 2 : 30);
                maxX = Math.max(maxX, b.position.x + r);
            }
        };
        (this.pigs || []).forEach(expand);
        (this.blocks || []).forEach(expand);
        (this.tnts || []).forEach(expand);
        this.levelRightEdge = Math.min(WORLD_WIDTH - 40, Math.max(1760, Math.round(maxX)));
    }

    getWideFraming() {
        const leftAnchor = 8; // Reserve queue + slingshot x=240
        const rightAnchor = Math.min(WORLD_WIDTH, Math.max(1820, (this.levelRightEdge || 1790) + 65));
        const requiredWorldSpanX = Math.max(1780, rightAnchor - leftAnchor);
        const requiredWorldSpanY = 740; // Sky headroom (-20) down to GROUND_Y + 60 (720)
        const vw = this.viewWidth || VIEW_WIDTH;
        const vh = this.viewHeight || VIEW_HEIGHT;

        const fitZoomX = vw / requiredWorldSpanX;
        const fitZoomY = vh / requiredWorldSpanY;
        const zoom = Math.max(0.24, Math.min(1.45, Math.min(fitZoomX, fitZoomY)));

        const extraWorldW = Math.max(0, vw / zoom - requiredWorldSpanX);
        const x = leftAnchor - extraWorldW * 0.5;
        const y = (GROUND_Y + 46) - (vh / zoom);
        return { zoom, x, y };
    }

    saveProgress() {
        this.saveData.currentLevelIndex = this.currentLevelIndex;
        this.saveData.unlockedLevels = Array.from(new Set(this.unlockedLevels));
        this.saveData.levelScores = this.highScores;
        this.saveData.levelStars = this.starsUnlocked;
        this.saveData.settings = this.settings;
        this.saveData.seenBirds = Array.from(this.seenBirds);
        SaveManager.save(this.saveData);
    }

    // =========================================================================
    // PHYSICS WORLD SETUP & COLLISION DETECTORS
    // =========================================================================
    initBoundaries() {
        // Ground physics collider
        const ground = Bodies.rectangle(WORLD_WIDTH / 2, GROUND_Y + 50, WORLD_WIDTH + 1600, 100, {
            isStatic: true,
            friction: 0.95,
            frictionStatic: 1.0,
            restitution: 0.01,
            label: 'ground'
        });

        // Left & Right world boundaries
        const leftWall = Bodies.rectangle(-120, WORLD_HEIGHT / 2, 200, WORLD_HEIGHT * 2, {
            isStatic: true,
            label: 'wall'
        });
        const rightWall = Bodies.rectangle(WORLD_WIDTH + 150, WORLD_HEIGHT / 2, 200, WORLD_HEIGHT * 2, {
            isStatic: true,
            label: 'wall'
        });

        Composite.add(this.world, [ground, leftWall, rightWall]);
    }

    addTimer(fn, ms) {
        const id = setTimeout(() => {
            this.pendingTimers = this.pendingTimers.filter(t => t !== id);
            fn();
        }, ms);
        this.pendingTimers.push(id);
        return id;
    }

    clearAllTimers() {
        this.pendingTimers.forEach(id => clearTimeout(id));
        this.pendingTimers = [];
    }

    setupPhysicsEvents() {
        // Track pre-impact velocity & apply realistic structural weight to non-bird dynamic bodies
        // (Birds remain on pure WORLD_GRAVITY_Y so aiming trajectory prediction is 100.0% exact!)
        Events.on(this.engine, 'beforeUpdate', () => {
            const now = performance.now();
            const inSettlingGrace = (now - this.levelStartTime) < 1200 && !this.activeFlyingBirds.some(b => b.customData?.inFlight);
            const bodies = Composite.allBodies(this.world);
            for (let i = 0; i < bodies.length; i++) {
                const b = bodies[i];
                if (b.isStatic || !b.customData) continue;
                b.customData.prevVel = { x: b.velocity.x, y: b.velocity.y };

                if (inSettlingGrace && b.customData.type !== 'bird') {
                    // Micro-settling damping: zero out initial solver penetration jitter & stabilize towers
                    Body.setVelocity(b, {
                        x: b.velocity.x * 0.5,
                        y: Math.min(b.velocity.y, 1.2)
                    });
                    Body.setAngularVelocity(b, b.angularVelocity * 0.4);
                } else if (b.customData.type !== 'bird') {
                    Body.applyForce(b, b.position, {
                        x: 0,
                        y: 0.000085 * (b.mass || 1)
                    });
                }
            }
        });

        Events.on(this.engine, 'collisionStart', (e) => {
            e.pairs.forEach(pair => {
                this.handleCollision(pair.bodyA, pair.bodyB);
            });
        });
    }

    getBirdMaterialMultiplier(birdType, material) {
        // Authentic Classic Angry Birds Material Affinities:
        // - The Blues (blue): shatters Glass/Ice (3.8x), weak vs Stone (0.35x)
        // - Chuck (yellow): slices through Wood (3.8x), weak vs Stone (0.45x)
        // - Bomb (bomb): heavy iron shell crushes Stone (2.2x)
        // - Terence (terence): unstoppable juggernaut crushes everything (4.5x)
        // - Red (red): balanced classic brawler (1.35x wood/glass, 0.85x stone)
        if (birdType === 'terence') return 4.5;
        if (birdType === 'blue') {
            if (material === 'glass') return 3.8;
            if (material === 'wood') return 0.65;
            return 0.35;
        }
        if (birdType === 'yellow') {
            if (material === 'wood') return 5.5; // Empowered Chuck punches through multiple timber layers!
            if (material === 'glass') return 1.5;
            return 0.75;
        }
        if (birdType === 'hal') {
            if (material === 'wood') return 3.2;
            if (material === 'glass') return 2.6;
            return 1.6;
        }
        if (birdType === 'bomb') {
            if (material === 'stone') return 2.5;
            return 1.6;
        }
        if (birdType === 'matilda') {
            if (material === 'wood') return 2.0;
            return 1.4;
        }
        if (birdType === 'red') {
            if (material === 'stone') return 0.85;
            return 1.35;
        }
        return 1.0;
    }

    handleCollision(bodyA, bodyB) {
        const velA = bodyA.customData?.prevVel || bodyA.velocity;
        const velB = bodyB.customData?.prevVel || bodyB.velocity;
        const relSpeedPrev = Math.hypot(velA.x - velB.x, velA.y - velB.y);
        const relSpeedNow = Math.hypot(bodyA.velocity.x - bodyB.velocity.x, bodyA.velocity.y - bodyB.velocity.y);
        const relSpeed = Math.max(relSpeedPrev, relSpeedNow);

        // Initial 1200ms tower-settling grace period on level load so micro-settling never chips HP or clicks
        const inSettlingGrace = (performance.now() - this.levelStartTime) < 1200 && !this.activeFlyingBirds.some(b => b.customData?.inFlight);
        const involvesBird = bodyA.customData?.type === 'bird' || bodyB.customData?.type === 'bird';
        if (inSettlingGrace && !involvesBird) {
            return;
        }

        [bodyA, bodyB].forEach((target, idx) => {
            const hitter = idx === 0 ? bodyB : bodyA;
            if (!target.customData) return;
            const d = target.customData;

            // Bouncy Pad trampolines (calibrated for graceful world physics)
            if (d.type === 'bouncypad' && !hitter.isStatic) {
                d.bounceAnim = performance.now() / 1000;
                window.soundFX.playBounce();
                this.addCameraShake(3);
                const bounceNormal = { x: Math.sin(target.angle), y: -Math.cos(target.angle) };
                const curVel = hitter.customData?.prevVel || hitter.velocity;
                const speed = Math.max(8.8, Math.hypot(curVel.x, curVel.y) * 1.28);
                Body.setVelocity(hitter, {
                    x: bounceNormal.x * speed + curVel.x * 0.38,
                    y: bounceNormal.y * speed
                });
                return;
            }

            // Flag bird contact
            if (d.type === 'bird') {
                const firstImpact = !d.collided;
                d.collided = true;
                if (relSpeed > 3.2 && (firstImpact || Math.random() < 0.35)) {
                    const fColor = this.getBirdFeatherColor(d.birdType);
                    for (let f = 0; f < (firstImpact ? 4 : 2); f++) {
                        this.createFeather(target.position.x, target.position.y, fColor);
                    }
                    if (firstImpact && relSpeed > 6.0) {
                        this.debrisEffects.push({
                            type: 'ring',
                            x: target.position.x,
                            y: target.position.y,
                            radius: 8,
                            maxRadius: 48,
                            alpha: 0.75,
                            color: fColor
                        });
                    }
                }
                // Bomb bird starts glowing red-hot fuse countdown on impact
                if (d.birdType === 'bomb' && !d.detonateTimer && !d.exploded) {
                    d.detonateTimer = this.addTimer(() => {
                        if (!d.exploded) this.detonateBomb(target);
                    }, 1000);
                }
            }

            // TNT explosive detonation
            if (d.type === 'tnt' && !d.exploded) {
                if (relSpeed > 1.9 || hitter.customData?.type === 'bird') {
                    this.detonateTNT(target);
                    return;
                }
            }

            // Egg Bomb detonation
            if (d.type === 'eggbomb' && !d.exploded) {
                if (relSpeed > 1.15) {
                    this.detonateEgg(target);
                    return;
                }
            }

            // Damage to Pigs (Supports direct bird hits AND heavy materials falling from above!)
            if (d.type === 'pig' && !d.dead) {
                const isBird = hitter.customData?.type === 'bird';
                const isAbove = hitter.position.y < target.position.y - 4;
                const downwardSpeed = Math.max(0, hitter.velocity.y - (target.velocity.y > 0 ? target.velocity.y : 0));
                const minThreshold = (isAbove && !isBird) ? 0.42 : (isBird ? 0.95 : 0.60);

                if (relSpeed > minThreshold || (isAbove && downwardSpeed > 0.32)) {
                    let dmg = 0;
                    if (isBird) {
                        const isTerence = hitter.customData?.birdType === 'terence';
                        const massFactor = isTerence ? Math.min(24, hitter.mass || 1) : Math.min(9.5, hitter.mass || 1);
                        dmg = Math.pow(relSpeed, 1.38) * massFactor * 5.2;
                    } else {
                        // Falling block, timber plank, stone boulder, or roof falling on pig!
                        const blockMass = Math.max(1, hitter.mass || 1);
                        // Base velocity impact
                        dmg = Math.pow(Math.max(relSpeed, downwardSpeed), 1.35) * Math.min(24, blockMass) * 4.2;

                        // Gravity crushing bonus when falling from above onto the pig's head/body!
                        if (isAbove) {
                            const gravityCrush = blockMass * Math.max(0.65, downwardSpeed) * 6.8;
                            dmg += gravityCrush;
                            // Heavy block guarantee: if block has mass >= 2.2, crush heavily!
                            if (blockMass >= 2.2 && (downwardSpeed > 0.25 || relSpeed > 0.38)) {
                                dmg = Math.max(dmg, blockMass * 8.5);
                            }
                        }
                    }

                    const hpBefore = d.hp;
                    d.hp -= dmg;

                    // Knock off combat helmet if hp dropped below 55%
                    if (d.hasHelmet && d.hp / d.maxHp < 0.55) {
                        d.hasHelmet = false;
                        this.spawnHelmetDebris(target.position.x, target.position.y - d.radius * 0.6);
                    }

                    // Authentic Pig Grunt & Squeal (Plays heavy pain grunt on crushed hits!)
                    if (window.soundFX) {
                        if (isAbove && (hitter.mass || 1) > 2.5) {
                            window.soundFX.playPigCrush();
                        } else {
                            window.soundFX.playPigGrunt(Math.min(1.5, Math.max(0.7, dmg / 25)), isAbove);
                        }
                    }

                    this.createSparks(target.position.x, target.position.y, '#bef264', 6);
                    this.createScorePopup(`-${Math.round(dmg)}`, target.position.x, target.position.y - 18, '#bef264');

                    // High impact slow-motion
                    if (relSpeed > 7.0 || (isAbove && (hitter.mass || 1) > 8 && downwardSpeed > 2.0)) {
                        this.triggerSlowMo(0.25, 200);
                        this.addCameraShake(6);
                    }

                    if (d.hp <= 0) {
                        this.destroyPig(target);
                        // Carry-through momentum if bird crushed pig at speed
                        if (isBird && hitter.customData?.prevVel) {
                            const pv = hitter.customData.prevVel;
                            const isTerence = hitter.customData?.birdType === 'terence';
                            const carry = isTerence ? 0.90 : Math.min(0.80, Math.max(0.45, 1 - hpBefore / (dmg * 1.4)));
                            Body.setVelocity(hitter, { x: pv.x * carry, y: pv.y * carry });
                        }
                    }
                }
            }

            // Damage to Destructible Blocks & Roofs
            if (d.type === 'block' && !d.dead && !target.isStatic) {
                if (relSpeed > 1.12) {
                    const birdType = hitter.customData?.birdType;
                    const materialMult = birdType ? this.getBirdMaterialMultiplier(birdType, d.material) : 1.0;

                    const isTerence = birdType === 'terence';
                    const isChuckDashed = birdType === 'yellow' && hitter.customData?.abilityUsed;
                    const massFactor = isTerence ? Math.min(18, hitter.mass || 1) : Math.min(6.5, hitter.mass || 1);
                    const abilityBoost = isChuckDashed ? 1.55 : 1.0;
                    const dmg = Math.pow(relSpeed, 1.36) * massFactor * 3.3 * materialMult * abilityBoost;
                    const hpBefore = d.hp;
                    d.hp -= dmg;

                    // Material sounds & sparks
                    if (d.material === 'wood') {
                        window.soundFX.playHitWood(Math.min(2.5, relSpeed / 3.8));
                        this.createSparks(target.position.x, target.position.y, '#d97706', 4);
                    } else if (d.material === 'glass') {
                        window.soundFX.playHitGlass(Math.min(2.5, relSpeed / 3.8));
                        this.createSparks(target.position.x, target.position.y, '#7dd3fc', 6);
                    } else if (d.material === 'stone') {
                        window.soundFX.playHitStone(Math.min(2.5, relSpeed / 3.8));
                        this.createSparks(target.position.x, target.position.y, '#94a3b8', 4);
                    }

                    if (d.hp <= 0) {
                        this.destroyBlock(target);

                        // Authentic Angry Birds Smash-Through Momentum!
                        // Birds plow cleanly through shattered glass/wood instead of bouncing backward off broken air
                        if (hitter.customData?.type === 'bird' && hitter.customData.prevVel) {
                            const pv = hitter.customData.prevVel;
                            const pvSpeed = Math.hypot(pv.x, pv.y);
                            if (pvSpeed > 1.8) {
                                const isSpecialistMatch =
                                    isTerence ||
                                    (birdType === 'blue' && d.material === 'glass') ||
                                    (birdType === 'yellow' && d.material === 'wood') ||
                                    (birdType === 'hal');
                                const isChuckDashed = birdType === 'yellow' && hitter.customData?.abilityUsed;
                                const baseCarry = isChuckDashed ? 0.92 : (isSpecialistMatch ? 0.84 : 0.56);
                                const overkillCarry = Math.min(0.94, Math.max(0.38, (1 - hpBefore / (dmg * 1.25)) * 0.30 + baseCarry * 0.72));
                                Body.setVelocity(hitter, {
                                    x: pv.x * overkillCarry,
                                    y: pv.y * overkillCarry
                                });
                            }
                        }
                    }
                }
            }
        });
    }

    // =========================================================================
    // DESTRUCTION & EXPLOSIONS
    // =========================================================================
    destroyPig(pigBody) {
        pigBody.customData.dead = true;
        const pos = pigBody.position;
        const pType = pigBody.customData.pigType;
        window.soundFX.playPigPop();

        const points = pType === 'king' ? 15000 : pType === 'foreman' ? 8000 : pType === 'helmet' ? 6000 : 5000;
        this.addScore(points, pos.x, pos.y);
        this.registerDestruction(pos.x, pos.y, points, 'pig');

        this.addCameraShake(pType === 'king' ? 14 : 6);
        this.createPigDebris(pos.x, pos.y, pigBody.customData.radius || 20);
        this.debrisEffects.push({
            type: 'ring',
            x: pos.x,
            y: pos.y,
            radius: 10,
            maxRadius: pType === 'king' ? 110 : 62,
            alpha: 0.9,
            color: pType === 'king' ? '#facc15' : '#bef264'
        });
        this.createScorePopup(`+${points}`, pos.x, pos.y - 10, '#facc15', pType === 'king' ? 1.45 : 1.15);

        // Check if King Pig was destroyed
        if (pType === 'king') {
            this.triggerSlowMo(0.15, 600);
            window.soundFX.playWin();
        }

        Composite.remove(this.world, pigBody);
        this.pigs = this.pigs.filter(p => p !== pigBody);
        this.checkWinLoss();
    }

    createPigDebris(x, y, radius) {
        // Green cloud puff
        this.createExplosionSmoke(x, y, '#bef264', 32);

        // 2 Flying Green Pig Ears tumbling into the air!
        [-1, 1].forEach(side => {
            this.particles.push({
                type: 'pigEar',
                x: x + side * 8,
                y: y - 8,
                vx: side * (2.2 + Math.random() * 3),
                vy: -5.5 - Math.random() * 3,
                radius: radius * 0.35,
                angle: 0,
                vRot: side * 0.22,
                alpha: 1.0,
                decay: 0.016,
                gravity: 0.22
            });
        });

        // 1 Flying Pig Snout!
        this.particles.push({
            type: 'pigSnout',
            x: x,
            y: y,
            vx: (Math.random() - 0.5) * 2.5,
            vy: -6.5 - Math.random() * 2,
            radius: radius * 0.42,
            angle: 0,
            vRot: 0.16,
            alpha: 1.0,
            decay: 0.015,
            gravity: 0.22
        });

        // Golden comic stars bursting outwards!
        for (let i = 0; i < 5; i++) {
            const ang = (i / 5) * Math.PI * 2 + 0.3;
            this.particles.push({
                type: 'star',
                x: x,
                y: y,
                vx: Math.cos(ang) * 4.8,
                vy: Math.sin(ang) * 4.8 - 1.2,
                radius: 12,
                color: '#fde047',
                alpha: 1.0,
                decay: 0.032
            });
        }
    }

    destroyBlock(blockBody) {
        blockBody.customData.dead = true;
        const pos = blockBody.position;
        const mat = blockBody.customData.material;
        const pts = mat === 'stone' ? 800 : mat === 'wood' ? 500 : 400;

        this.createBlockDebris(blockBody);
        this.addScore(pts, pos.x, pos.y);
        this.registerDestruction(pos.x, pos.y, pts, 'block');

        Composite.remove(this.world, blockBody);
        this.blocks = this.blocks.filter(b => b !== blockBody);
    }

    createBlockDebris(blockBody) {
        const { x, y } = blockBody.position;
        const d = blockBody.customData;
        const mat = d.material;
        const w = d.width || 30;
        const h = d.height || 30;

        if (mat === 'wood') {
            for (let i = 0; i < 6; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 2.5 + Math.random() * 5.5;
                this.particles.push({
                    type: 'splinter',
                    x: x + (Math.random() - 0.5) * w * 0.6,
                    y: y + (Math.random() - 0.5) * h * 0.6,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed - 2.5,
                    w: 6 + Math.random() * 10,
                    h: 3 + Math.random() * 4,
                    angle: Math.random() * Math.PI,
                    vRot: (Math.random() - 0.5) * 0.35,
                    color: i % 2 === 0 ? '#b45309' : '#d97706',
                    alpha: 1.0,
                    decay: 0.016 + Math.random() * 0.01,
                    gravity: 0.22
                });
            }
        } else if (mat === 'stone') {
            for (let i = 0; i < 7; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 2.0 + Math.random() * 5.0;
                this.particles.push({
                    type: 'stoneChunk',
                    x: x + (Math.random() - 0.5) * w * 0.6,
                    y: y + (Math.random() - 0.5) * h * 0.6,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed - 2.0,
                    radius: 4 + Math.random() * 6,
                    angle: Math.random() * Math.PI,
                    vRot: (Math.random() - 0.5) * 0.25,
                    color: i % 2 === 0 ? '#64748b' : '#94a3b8',
                    alpha: 1.0,
                    decay: 0.014 + Math.random() * 0.01,
                    gravity: 0.28
                });
            }
        } else if (mat === 'glass') {
            for (let i = 0; i < 8; i++) {
                const angle = Math.random() * Math.PI * 2;
                const speed = 3.0 + Math.random() * 6.5;
                this.particles.push({
                    type: 'shard',
                    x: x + (Math.random() - 0.5) * w * 0.6,
                    y: y + (Math.random() - 0.5) * h * 0.6,
                    vx: Math.cos(angle) * speed,
                    vy: Math.sin(angle) * speed - 2.0,
                    size: 4 + Math.random() * 7,
                    angle: Math.random() * Math.PI,
                    vRot: (Math.random() - 0.5) * 0.4,
                    color: i % 2 === 0 ? '#e0f2fe' : '#7dd3fc',
                    alpha: 0.95,
                    decay: 0.02 + Math.random() * 0.015,
                    gravity: 0.2
                });
            }
        }

        // Comic impact star
        this.particles.push({
            type: 'star',
            x: x,
            y: y,
            vx: 0,
            vy: -0.5,
            radius: Math.min(26, Math.max(14, (w + h) * 0.22)),
            color: '#fef08a',
            alpha: 1.0,
            decay: 0.045
        });
    }

    createFeather(x, y, color = '#ef4444') {
        this.particles.push({
            type: 'feather',
            x: x,
            y: y,
            vx: (Math.random() - 0.5) * 1.5,
            vy: 0.8 + Math.random() * 1.0,
            swaySpeed: 4 + Math.random() * 3,
            swayAmp: 1.5 + Math.random() * 2,
            color: color,
            alpha: 0.9,
            decay: 0.014,
            angle: Math.random() * Math.PI
        });
    }

    detonateTNT(tntBody) {
        tntBody.customData.exploded = true;
        const pos = { x: tntBody.position.x, y: tntBody.position.y };
        window.soundFX.playExplosion(1.2);

        this.addCameraShake(16);
        this.triggerSlowMo(0.2, 350);
        this.createFireball(pos.x, pos.y, 160);
        this.addScore(4000, pos.x, pos.y);
        this.registerDestruction(pos.x, pos.y, 4000, 'tnt');
        this.createScorePopup('+4000', pos.x, pos.y - 20, '#ef4444', 1.35);

        this.applyRadialBlast(pos, 250, 0.08, 380);

        Composite.remove(this.world, tntBody);
        this.tnts = this.tnts.filter(t => t !== tntBody);
    }

    detonateBomb(bombBird) {
        bombBird.customData.exploded = true;
        const pos = { x: bombBird.position.x, y: bombBird.position.y };
        window.soundFX.playExplosion(1.4);

        this.addCameraShake(18);
        this.triggerSlowMo(0.2, 400);
        this.createFireball(pos.x, pos.y, 210);
        this.addScore(3000, pos.x, pos.y);

        this.applyRadialBlast(pos, 290, 0.095, 450);

        Composite.remove(this.world, bombBird);
        this.activeFlyingBirds = this.activeFlyingBirds.filter(b => b !== bombBird);
        if (this.currentBird === bombBird) this.currentBird = null;
        this.checkDefeatCondition();
    }

    detonateEgg(eggBody) {
        eggBody.customData.exploded = true;
        const pos = { x: eggBody.position.x, y: eggBody.position.y };
        window.soundFX.playExplosion(0.9);

        this.addCameraShake(11);
        this.createFireball(pos.x, pos.y, 140);
        this.addScore(2500, pos.x, pos.y);
        this.applyRadialBlast(pos, 220, 0.07, 320);

        Composite.remove(this.world, eggBody);
        this.blocks = this.blocks.filter(b => b !== eggBody);
    }

    applyRadialBlast(center, radius, forceMagnitude, maxDamage) {
        const bodies = Composite.allBodies(this.world);
        bodies.forEach(b => {
            if (b.isStatic || b.customData?.type === 'ground') return;
            const distVec = Vector.sub(b.position, center);
            const dist = Vector.magnitude(distVec);

            if (dist < radius && dist > 1) {
                const norm = Vector.normalise(distVec);
                const falloff = Math.pow(1 - dist / radius, 1.2);
                const impulse = Vector.mult(norm, forceMagnitude * falloff * (b.mass || 1));
                Body.applyForce(b, b.position, impulse);

                if (b.customData) {
                    const dmg = maxDamage * falloff;
                    if (b.customData.type === 'pig') {
                        b.customData.hp -= dmg;
                        if (b.customData.hp <= 0 && !b.customData.dead) {
                            this.destroyPig(b);
                        }
                    } else if (b.customData.type === 'block') {
                        b.customData.hp -= dmg;
                        if (b.customData.hp <= 0 && !b.customData.dead) {
                            this.destroyBlock(b);
                        }
                    } else if (b.customData.type === 'tnt' && !b.customData.exploded) {
                        this.addTimer(() => {
                            if (!b.customData.exploded) this.detonateTNT(b);
                        }, 55 + Math.random() * 80);
                    }
                }
            }
        });
    }

    // =========================================================================
    // LEVEL BUILDER HELPER METHODS (Invoked by levels.js)
    // =========================================================================
    addBlock(x, y, width, height, material) {
        let hp = 100;
        let density = 0.0024;
        let friction = 0.90;
        let restitution = 0.02;

        if (material === 'glass') {
            hp = 40;
            density = 0.0015;
            friction = 0.72;
            restitution = 0.02;
        } else if (material === 'stone') {
            hp = 290;
            density = 0.0060;
            friction = 0.95;
            restitution = 0.01;
        }

        const block = Bodies.rectangle(x, y, width, height, {
            density,
            friction,
            frictionStatic: 1.0,
            restitution,
            label: 'block',
            customData: {
                type: 'block',
                shape: 'rect',
                material,
                width,
                height,
                maxHp: hp,
                hp,
                dead: false
            }
        });

        Composite.add(this.world, block);
        this.blocks.push(block);
        return block;
    }

    addRoof(x, y, width, height, material) {
        const verts = [
            { x: 0, y: -height * (2 / 3) },
            { x: width / 2, y: height * (1 / 3) },
            { x: -width / 2, y: height * (1 / 3) }
        ];
        const roof = Bodies.fromVertices(x, y, [verts], {
            density: material === 'stone' ? 0.005 : 0.0022,
            friction: 0.88,
            frictionStatic: 1.0,
            restitution: 0.02,
            label: 'block',
            customData: {
                type: 'block',
                shape: 'roof',
                material,
                width,
                height,
                maxHp: material === 'stone' ? 250 : 105,
                hp: material === 'stone' ? 250 : 105,
                dead: false
            }
        });
        Composite.add(this.world, roof);
        this.blocks.push(roof);
        return roof;
    }

    addBoulder(x, y, radius, material = 'stone') {
        const boulder = Bodies.circle(x, y, radius, {
            density: 0.0075,
            friction: 0.45,
            restitution: 0.18,
            label: 'boulder',
            customData: {
                type: 'block',
                shape: 'boulder',
                material,
                radius,
                maxHp: 320,
                hp: 320,
                dead: false
            }
        });
        Composite.add(this.world, boulder);
        this.blocks.push(boulder);
        return boulder;
    }

    addPig(x, y, pigType = 'normal') {
        let radius = 22;
        let hp = 48; // Balanced armor: harder than v1, fair to topple

        if (pigType === 'small') {
            radius = 16;
            hp = 28;
        } else if (pigType === 'helmet') {
            radius = 23;
            hp = 100;
        } else if (pigType === 'foreman') {
            radius = 26;
            hp = 135;
        } else if (pigType === 'king') {
            radius = 36;
            hp = 260;
        }

        const pig = Bodies.circle(x, y, radius, {
            density: 0.0028,
            friction: 0.85,
            restitution: 0.08,
            label: 'pig',
            customData: {
                type: 'pig',
                pigType,
                radius,
                maxHp: hp,
                hp,
                hasHelmet: pigType === 'helmet',
                dead: false,
                seed: Math.random() * 10
            }
        });

        Composite.add(this.world, pig);
        this.pigs.push(pig);
        return pig;
    }

    addTNT(x, y) {
        const size = 42;
        const tnt = Bodies.rectangle(x, y, size, size, {
            density: 0.0032,
            friction: 0.90,
            frictionStatic: 1.0,
            restitution: 0.02,
            label: 'tnt',
            customData: {
                type: 'tnt',
                size,
                exploded: false
            }
        });
        Composite.add(this.world, tnt);
        this.tnts.push(tnt);
        return tnt;
    }

    addStaticPlatform(x, y, width, height, angle = 0, material = 'stone') {
        const plat = Bodies.rectangle(x, y, width, height, {
            isStatic: true,
            angle,
            friction: 0.8,
            restitution: 0.1,
            label: 'platform',
            customData: {
                type: 'block',
                shape: 'rect',
                material,
                width,
                height,
                hp: Infinity,
                maxHp: Infinity
            }
        });
        Composite.add(this.world, plat);
        this.blocks.push(plat);
        return plat;
    }

    addBouncyPad(x, y, width, height, angle = 0) {
        const pad = Bodies.rectangle(x, y, width, height, {
            isStatic: true,
            angle,
            restitution: 1.8,
            friction: 0.1,
            label: 'bouncypad',
            customData: {
                type: 'bouncypad',
                width,
                height,
                bounceAnim: 0
            }
        });
        Composite.add(this.world, pad);
        this.bouncyPads.push(pad);
        return pad;
    }

    addHangingTNT(anchorX, anchorY, tntX, tntY) {
        const tnt = this.addTNT(tntX, tntY);
        const joint = Constraint.create({
            pointA: { x: anchorX, y: anchorY },
            bodyB: tnt,
            pointB: { x: 0, y: -tnt.customData.size / 2 },
            stiffness: 0.95,
            length: Math.hypot(tntX - anchorX, tntY - anchorY)
        });
        Composite.add(this.world, joint);
        this.constraints.push(joint);
    }

    addPendulumBall(anchorX, anchorY, ballX, ballY, radius) {
        const ball = Bodies.circle(ballX, ballY, radius, {
            density: 0.012, // massive steel iron
            friction: 0.3,
            restitution: 0.25,
            label: 'wreckingball',
            customData: {
                type: 'wreckingball',
                radius,
                material: 'stone',
                maxHp: Infinity,
                hp: Infinity
            }
        });
        Composite.add(this.world, ball);
        this.blocks.push(ball);

        const joint = Constraint.create({
            pointA: { x: anchorX, y: anchorY },
            bodyB: ball,
            stiffness: 0.98,
            length: Math.hypot(ballX - anchorX, ballY - anchorY)
        });
        Composite.add(this.world, joint);
        this.constraints.push(joint);
    }

    // =========================================================================
    // LEVEL LIFECYCLE & BIRDS MANAGEMENT
    // =========================================================================
    loadLevel(index) {
        if (!window.GAME_LEVELS || window.GAME_LEVELS.length === 0) return;
        this.clearAllTimers();
        this.timeScale = 1.0;
        this.targetTimeScale = 1.0;
        this.isDraggingSling = false;
        this.isPanningCamera = false;
        this.isFirstBirdLaunched = false;

        this.currentLevelIndex = Math.max(0, Math.min(index, window.GAME_LEVELS.length - 1));
        const levelData = window.GAME_LEVELS[this.currentLevelIndex];
        if (levelData) this.selectedWorldTab = levelData.world;
        this.saveProgress();

        // Remove ALL level bodies (including static platforms, bouncy pads & unlaunched sling bird!)
        const allBodies = Composite.allBodies(this.world);
        allBodies.forEach(b => {
            if (b.label !== 'ground' && b.label !== 'wall') {
                Composite.remove(this.world, b);
            }
        });
        this.constraints.forEach(c => Composite.remove(this.world, c));
        this.constraints = [];

        // Clear references
        this.pigs = [];
        this.blocks = [];
        this.tnts = [];
        this.bouncyPads = [];
        this.activeFlyingBirds = [];
        this.flightPathTrail = [];
        this.currentBird = null;
        this.birdEntranceState = null;
        this.slingRecoil = null;
        this.slingBounce = null;
        this.birdLandingSquash = null;
        this.particles = [];
        this.floatingTexts = [];
        this.smokeTrails = [];
        this.debrisEffects = [];
        this.shotCombo = 0;
        this.comboExpiresAt = 0;
        this.comboBonusScore = 0;
        this.ambientMotes = [];

        this.levelScore = 0;
        this.levelStartTime = performance.now();
        this.nextAmbientPigOinkAt = this.levelStartTime + 2600 + Math.random() * 2600;
        this.resetShotCombo();
        this.ambientMotes = [];
        this.state = 'AIMING';
        this.hideModal();

        // Build Level Layout
        levelData.build(this, GROUND_Y);
        this.computeLevelRightEdge();

        // Populate Birds Queue & Place First Bird on Sling
        this.birdsQueue = [...levelData.birds];
        if (this.birdsQueue.length > 0) {
            const firstBird = this.birdsQueue.shift();
            this.prepareBirdOnSling(firstBird);
        }

        // Frame panoramic camera cleanly to keep both sling/birds & all pigs visible at any viewport size
        this.syncViewportSize(false);
        if (this.camera.mode === 'close') {
            this.camera.targetZoom = 0.90;
            this.camera.targetX = 20;
            this.camera.targetY = -20;
        } else {
            const wide = this.getWideFraming();
            this.camera.targetZoom = wide.zoom;
            this.camera.zoom = wide.zoom;
            this.camera.targetX = wide.x;
            this.camera.x = wide.x;
            this.camera.targetY = wide.y;
            this.camera.y = wide.y;
        }

        this.updateHUD();

        // Check if any bird in this level is newly encountered!
        const unseenBird = levelData.birds.find(b => !this.seenBirds.has(b));
        if (unseenBird) {
            this.showBirdTutorialModal(unseenBird, true);
        }
    }

    getBirdRadius(birdType) {
        if (birdType === 'blue') return 13;
        if (birdType === 'yellow') return 17;
        if (birdType === 'hal') return 19;
        if (birdType === 'bomb') return 24;
        if (birdType === 'matilda') return 23;
        if (birdType === 'terence') return 34;
        return 18; // red
    }

    createBirdBody(x, y, birdType) {
        const radius = this.getBirdRadius(birdType);
        let density = 0.0042; // Red: solid classic mass for knocking over pillars

        if (birdType === 'blue') density = 0.0030;
        else if (birdType === 'yellow') density = 0.0036;
        else if (birdType === 'hal') density = 0.0040;
        else if (birdType === 'bomb') density = 0.0062;
        else if (birdType === 'matilda') density = 0.0040;
        else if (birdType === 'terence') density = 0.018; // Massive wrecking ball mass!

        const bird = Bodies.circle(x, y, radius, {
            density,
            friction: 0.75,
            frictionAir: BIRD_AIR_FRICTION,
            restitution: 0.38,
            isStatic: true,
            label: 'bird',
            customData: {
                type: 'bird',
                birdType,
                radius,
                inFlight: false,
                abilityUsed: false,
                collided: false,
                exploded: false,
                detonateTimer: null,
                lastTrailPos: null,
                trailCount: 0
            }
        });

        Composite.add(this.world, bird);
        return bird;
    }

    prepareBirdOnSling(birdType) {
        if (this.currentBird) {
            Composite.remove(this.world, this.currentBird);
        }
        this.currentBird = this.createBirdBody(SLING_POS.x, SLING_POS.y, birdType);
        if (this.state !== 'VICTORY_SETTLING' && this.state !== 'WON') {
            this.state = 'AIMING';
        }
        this.updateBirdsInventoryUI();
    }

    launchBird() {
        if (!this.currentBird) return;
        this.resetShotCombo();

        // Ensure 1.0x physics clock so trajectory matches aiming arc 1:1
        this.timeScale = 1.0;
        this.targetTimeScale = 1.0;

        const stretch = Vector.sub(SLING_POS, this.currentBird.position);
        const speedFactor = this.kingSlingActive ? LAUNCH_SPEED_KING : LAUNCH_SPEED_NORMAL;
        const launchVelocity = {
            x: stretch.x * speedFactor,
            y: stretch.y * speedFactor
        };

        const launchedBird = this.currentBird;
        this.currentBird = null;
        this.isDraggingSling = false;
        this.isFirstBirdLaunched = true;

        Body.setStatic(launchedBird, false);
        Body.setVelocity(launchedBird, launchVelocity);

        launchedBird.customData.inFlight = true;
        launchedBird.customData.launchTime = performance.now();
        launchedBird.customData.lastTrailPos = { x: launchedBird.position.x, y: launchedBird.position.y };
        launchedBird.customData.trailCount = 1;
        this.activeFlyingBirds.push(launchedBird);

        window.soundFX.playLaunch(launchedBird.customData.birdType);

        // Slingshot twang recoil vibration
        const dist = Math.hypot(stretch.x, stretch.y);
        this.slingRecoil = {
            startTime: performance.now(),
            power: Math.min(1.0, dist / MAX_STRETCH)
        };

        // Reset previous shot's reference trail and start recording this shot's clean pre-impact arc
        this.flightPathTrail = [{
            x: launchedBird.position.x,
            y: launchedBird.position.y,
            kind: 'dot',
            step: 0
        }];

        // Terence Ground Quake sound on launch
        if (launchedBird.customData.birdType === 'terence') {
            window.soundFX.playEarthquake();
            this.addCameraShake(7);
        }

        // Wait 1.0s before queuing and hopping the next bird onto the slingshot!
        this.scheduleNextBirdEntrance(1000);
    }

    scheduleNextBirdEntrance(delayMs = 1000) {
        if (this.birdsQueue.length === 0 || this.state === 'VICTORY_SETTLING' || this.state === 'WON') {
            this.updateBirdsInventoryUI();
            return;
        }

        const candidateType = this.birdsQueue[0];
        const startX = SLING_POS.x - 92; // Positioned neatly at the foot of the slingshot hillock!
        const startY = GROUND_Y - 12;

        this.birdEntranceState = {
            phase: 'waiting', // 'waiting' -> 'anticipating' -> 'hopping' -> 'landing'
            birdType: candidateType,
            queueStartTime: performance.now(),
            delayMs: delayMs,
            jumpStartTime: performance.now() + delayMs,
            jumpDuration: 540, // 540ms high graceful arc up onto the hillock slingshot
            startX: startX,
            startY: startY,
            targetX: SLING_POS.x,
            targetY: SLING_POS.y,
            groundShift: 0
        };
    }

    triggerBirdAbility(specificBird = null) {
        const bird = specificBird || this.activeFlyingBirds[this.activeFlyingBirds.length - 1];
        if (!bird || !bird.customData || !bird.customData.inFlight || bird.customData.abilityUsed || bird.customData.collided) {
            return;
        }

        const bData = bird.customData;
        // Authentic Angry Birds: Red and Terence have NO active mid-air tap skill!
        if (!ACTIVE_ABILITY_BIRDS.has(bData.birdType)) {
            return;
        }

        bData.abilityUsed = true;
        const pos = bird.position;
        const vel = bird.velocity;

        // Mark ability activation ring on persistent sky reference trail
        this.flightPathTrail.push({
            x: pos.x,
            y: pos.y,
            kind: 'ability',
            birdType: bData.birdType
        });

        if (bData.birdType === 'yellow') {
            // Chuck Super Sonic Dash: sharp forward burst calibrated to slice through wood!
            window.soundFX.playDash();
            this.addCameraShake(6);
            let dir = Vector.normalise(vel);
            if (Vector.magnitude(vel) < 0.3) dir = { x: 1, y: -0.12 };
            Body.setVelocity(bird, Vector.mult(dir, 22.0));
            this.createSparks(pos.x, pos.y, '#fde047', 28);

        } else if (bData.birdType === 'hal') {
            // Hal Boomerang Reverse: reverse horizontal direction with boomerang whip!
            if (window.soundFX?.playBoomerang) window.soundFX.playBoomerang();
            else window.soundFX.playDash();
            this.addCameraShake(5);
            const curVx = bird.velocity.x;
            const revVx = Math.min(-15.5, -Math.abs(curVx) * 1.35 - 3.2);
            Body.setVelocity(bird, { x: revVx, y: bird.velocity.y * 0.4 - 2.8 });
            this.createSparks(pos.x, pos.y, '#22c55e', 24);

        } else if (bData.birdType === 'blue') {
            // The Blues Triple Split into 3 ice-shattering projectiles!
            window.soundFX.playSplit();
            const curVel = Vector.mult(bird.velocity, 1.06);
            Body.setVelocity(bird, curVel);
            const r = bData.radius;

            // Spawn Upper & Lower Blue birds
            [-0.18, 0.18].forEach(angOffset => {
                const rotVel = Vector.rotate(curVel, angOffset);
                const clone = Bodies.circle(pos.x, pos.y, r, {
                    density: bird.density,
                    friction: 0.7,
                    restitution: 0.4,
                    frictionAir: BIRD_AIR_FRICTION,
                    label: 'bird',
                    customData: {
                        type: 'bird',
                        birdType: 'blue',
                        radius: r,
                        inFlight: true,
                        abilityUsed: true,
                        collided: false,
                        launchTime: performance.now(),
                        lastTrailPos: { x: pos.x, y: pos.y },
                        trailCount: bData.trailCount || 1
                    }
                });
                Body.setVelocity(clone, rotVel);
                Composite.add(this.world, clone);
                this.activeFlyingBirds.push(clone);
            });
            this.createSparks(pos.x, pos.y, '#38bdf8', 18);

        } else if (bData.birdType === 'bomb') {
            // Instant Shockwave Blast!
            if (bData.detonateTimer) clearTimeout(bData.detonateTimer);
            this.detonateBomb(bird);

        } else if (bData.birdType === 'matilda') {
            // Matilda Drops Egg Bomb & Jet Rockets Upward!
            window.soundFX.playEggDrop();
            this.addCameraShake(5);

            // Spawn explosive egg
            const egg = Bodies.circle(pos.x, pos.y + 18, 14, {
                density: 0.005,
                restitution: 0.1,
                label: 'eggbomb',
                customData: {
                    type: 'eggbomb',
                    radius: 14,
                    exploded: false
                }
            });
            Body.setVelocity(egg, { x: vel.x * 0.18, y: Math.max(6.2, vel.y + 5.8) });
            Composite.add(this.world, egg);
            this.blocks.push(egg);

            // Matilda jet recoil boost (launches upward & forward!)
            Body.setVelocity(bird, { x: vel.x * 0.92 + 1.8, y: -7.2 });
            this.createExplosionSmoke(pos.x, pos.y + 15, '#fef08a', 15);
        }
    }

    scheduleNextBirdCheck() {
        this.checkDefeatCondition();
    }

    checkDefeatCondition() {
        if (this.state === 'WON' || this.state === 'LOST' || this.state === 'VICTORY_SETTLING') return;

        // Check win first if last pig died
        if (this.pigs.length === 0) {
            this.checkWinLoss();
            return;
        }

        // If birds remain in queue, entrance anim active, or ready on sling, cannot lose yet
        if (this.birdsQueue.length > 0 || this.currentBird || this.birdEntranceState) {
            return;
        }

        // If there are still active projectiles flying or bouncing
        if (this.activeFlyingBirds.length > 0) {
            return;
        }

        // Wait if falling rubble, rolling boulders, or egg bombs are still moving fast!
        const hasMovingRubble = this.blocks.some(b => !b.isStatic && Math.hypot(b.velocity.x, b.velocity.y) > 0.75) ||
                                this.pigs.some(p => Math.hypot(p.velocity.x, p.velocity.y) > 0.75);
        if (hasMovingRubble) {
            return;
        }

        // All birds used, all motion ceased, and pigs survived!
        if (this.pigs.length > 0) {
            this.state = 'LOST';
            window.soundFX.playLose();
            this.addTimer(() => {
                if (this.state === 'LOST') {
                    this.showGameOverModal(false);
                }
            }, 900);
        }
    }

    computeStarsForScore(score) {
        const levelData = window.GAME_LEVELS[this.currentLevelIndex];
        const par = levelData?.parScore || 30000;
        if (score >= par) return 3;
        if (score >= Math.round(par * 0.72)) return 2;
        return 1;
    }

    checkWinLoss() {
        if (this.pigs.length === 0 && this.state !== 'WON' && this.state !== 'VICTORY_SETTLING') {
            this.state = 'VICTORY_SETTLING';
            this.isDraggingSling = false;

            // Let collapsing fortress rubble finish shattering for 950ms, then pop each unused bird for +10,000!
            this.addTimer(() => {
                if (this.state !== 'VICTORY_SETTLING') return;

                // Gather every remaining unused bird & its world position for classic +10,000 celebration!
                const bonusBirds = [];
                if (this.currentBird) {
                    bonusBirds.push({
                        birdType: this.currentBird.customData.birdType,
                        x: this.currentBird.position.x,
                        y: this.currentBird.position.y,
                        clearCurrent: true
                    });
                }
                if (this.birdEntranceState) {
                    bonusBirds.push({
                        birdType: this.birdEntranceState.birdType,
                        x: this.birdEntranceState.startX,
                        y: this.birdEntranceState.startY - 18,
                        clearEntrance: true
                    });
                    // Note: if phase was 'waiting'/'anticipating', birdsQueue[0] IS birdEntranceState.birdType!
                    const remainingQueue = (this.birdEntranceState.phase === 'waiting' || this.birdEntranceState.phase === 'anticipating')
                        ? this.birdsQueue.slice(1)
                        : this.birdsQueue.slice(0);
                    remainingQueue.forEach((bType, idx) => {
                        bonusBirds.push({
                            birdType: bType,
                            x: (SLING_POS.x - 92) - (idx + 1) * 44,
                            y: GROUND_Y - 28,
                            popQueue: true
                        });
                    });
                } else {
                    this.birdsQueue.forEach((bType, idx) => {
                        bonusBirds.push({
                            birdType: bType,
                            x: (SLING_POS.x - 92) - idx * 44,
                            y: GROUND_Y - 28,
                            popQueue: true
                        });
                    });
                }

                // Staggered +10,000 unused bird celebration pops!
                bonusBirds.forEach((info, i) => {
                    this.addTimer(() => {
                        if (info.clearCurrent && this.currentBird) {
                            Composite.remove(this.world, this.currentBird);
                            this.currentBird = null;
                        }
                        if (info.clearEntrance) {
                            if (this.birdEntranceState && (this.birdEntranceState.phase === 'waiting' || this.birdEntranceState.phase === 'anticipating')) {
                                this.birdsQueue.shift();
                            }
                            this.birdEntranceState = null;
                        }
                        if (info.popQueue && this.birdsQueue.length > 0) {
                            this.birdsQueue.shift();
                        }
                        this.updateBirdsInventoryUI();

                        const fColor = info.birdType === 'yellow' ? '#facc15' :
                                       info.birdType === 'blue' ? '#38bdf8' :
                                       info.birdType === 'bomb' ? '#334155' :
                                       info.birdType === 'matilda' ? '#f8fafc' : '#ef4444';
                        for (let f = 0; f < 6; f++) {
                            this.createFeather(info.x + (Math.random() - 0.5) * 20, info.y - 10, fColor);
                        }
                        this.createSparks(info.x, info.y, '#fde047', 10);
                        if (window.soundFX?.playBirdHop) window.soundFX.playBirdHop();

                        this.addScore(10000, info.x, info.y);
                        this.createScorePopup('+10000', info.x, info.y - 24, '#4ade80');
                    }, i * 260);
                });

                const finishDelay = bonusBirds.length * 260 + 650;
                this.addTimer(() => {
                    this.state = 'WON';
                    window.soundFX.playWin();
                    const stars = this.computeStarsForScore(this.levelScore);
                    this.starsUnlocked[this.currentLevelIndex] = Math.max(this.starsUnlocked[this.currentLevelIndex] || 0, stars);

                    // Unlock next sequential level
                    const nextIdx = this.currentLevelIndex + 1;
                    if (window.GAME_LEVELS && nextIdx < window.GAME_LEVELS.length && !this.unlockedLevels.includes(nextIdx)) {
                        this.unlockedLevels.push(nextIdx);
                        if (window.soundFX?.playLevelUnlock) window.soundFX.playLevelUnlock();
                    }

                    this.saveProgress();
                    this.showGameOverModal(true, stars);
                }, finishDelay);
            }, 950);

            return true;
        }
        return false;
    }

    addScore(points, x, y) {
        this.score += points;
        this.levelScore += points;

        const best = this.highScores[this.currentLevelIndex] || 0;
        if (this.levelScore > best) {
            this.highScores[this.currentLevelIndex] = this.levelScore;
            this.saveProgress();
        }

        this.updateHUD();
    }

    triggerEarthquake() {
        // Mighty Quake power-up
        window.soundFX.playEarthquake();
        this.addCameraShake(24);
        this.triggerSlowMo(0.3, 800);
        this.blocks.forEach(b => {
            if (!b.isStatic) {
                Body.applyForce(b, b.position, {
                    x: (Math.random() - 0.5) * 0.05 * b.mass,
                    y: -0.06 * b.mass
                });
            }
        });
        this.pigs.forEach(p => {
            p.customData.hp -= 45;
            if (p.customData.hp <= 0 && !p.customData.dead) {
                this.destroyPig(p);
            }
        });
    }

    // =========================================================================
    // VISUAL PARTICLES & VFX
    // =========================================================================
    createFireball(x, y, radius) {
        const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        // 双层冲击波：外扩炽橙主环 + 内层白热闪光核
        this.debrisEffects.push({
            type: 'ring',
            x, y,
            radius: 10,
            maxRadius: radius,
            alpha: 1.0,
            color: '#f97316',
            additive: true
        });
        if (!reduced) {
            this.debrisEffects.push({
                type: 'core_flash',
                x, y,
                radius: Math.max(12, radius * 0.18),
                maxRadius: radius * 0.58,
                alpha: 0.95,
                decay: 0.08,
                color: '#fef08a',
                additive: true
            });
        }

        // 4 阶色温火球与焦烟像素火星（白热 -> 亮琥珀 -> 赤红 -> 焦烟）
        const ramp = ['#fef08a', '#fb923c', '#ef4444', '#334155'];
        const count = reduced ? 16 : 36;
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const spd = 2 + Math.random() * 9;
            const tier = i % ramp.length;
            this.particles.push({
                type: tier < 2 ? 'fire_spark' : 'fire',
                x, y,
                vx: Math.cos(angle) * spd,
                vy: Math.sin(angle) * spd - 2,
                radius: tier === 3 ? 5 + Math.random() * 6 : 3 + Math.random() * 6,
                color: ramp[tier],
                gravity: tier === 3 ? -0.04 : 0.18,
                alpha: 1.0,
                decay: (tier < 2 ? 0.032 : 0.02) + Math.random() * 0.02
            });
        }
    }

    createExplosionSmoke(x, y, color, count = 20) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const spd = 1.5 + Math.random() * 6;
            this.particles.push({
                x, y,
                vx: Math.cos(angle) * spd,
                vy: Math.sin(angle) * spd - 1,
                radius: 3 + Math.random() * 6,
                color,
                alpha: 0.95,
                decay: 0.022 + Math.random() * 0.02
            });
        }
    }

    createSparks(x, y, color, count = 6) {
        for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const spd = 2 + Math.random() * 5;
            this.particles.push({
                x, y,
                vx: Math.cos(angle) * spd,
                vy: Math.sin(angle) * spd,
                radius: 2 + Math.random() * 3,
                color,
                alpha: 1.0,
                decay: 0.035 + Math.random() * 0.03
            });
        }
    }

    spawnHelmetDebris(x, y) {
        this.createSparks(x, y, '#94a3b8', 10);
        this.particles.push({
            type: 'helmet',
            x,
            y,
            vx: -2.5 + Math.random() * 5,
            vy: -5.8 - Math.random() * 2,
            radius: 22,
            angle: 0,
            vRot: (Math.random() > 0.5 ? 1 : -1) * 0.22,
            alpha: 1.0,
            decay: 0.012,
            gravity: 0.22
        });
        this.createScorePopup('钢盔击飞!', x, y - 24, '#cbd5e1');
    }

    getBirdFeatherColor(birdType) {
        const colors = {
            red: '#ef4444',
            yellow: '#facc15',
            blue: '#38bdf8',
            bomb: '#334155',
            matilda: '#f8fafc',
            hal: '#22c55e',
            terence: '#b91c1c'
        };
        return colors[birdType] || '#ef4444';
    }

    resetShotCombo() {
        this.shotCombo = 0;
        this.comboExpiresAt = 0;
        this.comboBonusScore = 0;
        this.updateComboHUD();
    }

    updateComboHUD() {
        const pill = document.getElementById('comboHudPill');
        const multEl = document.getElementById('comboMultText');
        const bonusEl = document.getElementById('comboBonusText');
        if (!pill || !multEl || !bonusEl) return;

        if (this.shotCombo >= 2) {
            pill.classList.remove('hidden');
            multEl.textContent = `x${this.shotCombo}`;
            bonusEl.textContent = `+${this.comboBonusScore.toLocaleString()}`;
            pill.classList.remove('pop');
            void pill.offsetWidth;
            pill.classList.add('pop');
        } else {
            pill.classList.add('hidden');
            pill.classList.remove('pop');
        }
    }

    registerDestruction(x, y, basePoints, kind = 'block') {
        const now = performance.now();
        if (now <= this.comboExpiresAt) {
            this.shotCombo += 1;
        } else {
            this.shotCombo = 1;
            this.comboBonusScore = 0;
        }
        this.comboExpiresAt = now + 1750;

        if (this.shotCombo >= 2) {
            const mult = Math.min(1.5, (this.shotCombo - 1) * 0.25);
            const bonus = Math.max(100, Math.round(basePoints * mult));
            this.comboBonusScore += bonus;
            this.addScore(bonus, x, y);

            if (this.shotCombo === 3 || this.shotCombo === 5 || this.shotCombo === 8 || this.shotCombo % 5 === 0) {
                const label = this.shotCombo >= 8
                    ? `狂潮清场 x${this.shotCombo}!`
                    : this.shotCombo >= 5
                        ? `连锁爆破 x${this.shotCombo}!`
                        : `连击 x${this.shotCombo}!`;
                this.createScorePopup(label, x, y - 34, '#fde047', 1.45);
                this.debrisEffects.push({
                    type: 'ring',
                    x,
                    y,
                    radius: 12,
                    maxRadius: 95,
                    alpha: 0.9,
                    color: '#fde047'
                });
            }
        }
        this.updateComboHUD();
    }

    createScorePopup(text, x, y, color = '#fef08a', scale = 1.0) {
        this.floatingTexts.push({
            text, x, y,
            alpha: 1.0,
            color,
            vy: -1.65,
            scale: Math.max(1.0, scale)
        });
    }

    addCameraShake(amount) {
        if (this.settings && this.settings.screenShake === false) return;
        this.camera.shake = Math.min(30, this.camera.shake + amount);
    }

    triggerSlowMo(scale, durationMs) {
        this.targetTimeScale = scale;
        this.addTimer(() => {
            this.targetTimeScale = 1.0;
        }, durationMs);
    }

    // =========================================================================
    // INPUT LISTENERS & SLINGSHOT CONTROLS
    // =========================================================================
    setupInputListeners() {
        const toWorldCoords = (clientX, clientY) => {
            const rect = this.canvas.getBoundingClientRect();
            const vw = this.viewWidth || VIEW_WIDTH;
            const vh = this.viewHeight || VIEW_HEIGHT;
            const screenX = (clientX - rect.left) * (vw / Math.max(1, rect.width));
            const screenY = (clientY - rect.top) * (vh / Math.max(1, rect.height));

            // Invert camera transform
            const worldX = (screenX / this.camera.zoom) + this.camera.x;
            const worldY = (screenY / this.camera.zoom) + this.camera.y;
            return { screenX, screenY, worldX, worldY };
        };

        const onDown = (e) => {
            window.soundFX.init();
            if (this.state === 'VICTORY_SETTLING' || this.state === 'WON' || this.state === 'LOST') return;

            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            const coords = toWorldCoords(clientX, clientY);

            this.mouse.isDown = true;
            this.mouse.worldX = coords.worldX;
            this.mouse.worldY = coords.worldY;

            // 1. Priority: if an active flying bird WITH an authentic tap ability is mid-air before collision, trigger it!
            const canTriggerBird = this.activeFlyingBirds.find(b =>
                b.customData &&
                b.customData.inFlight &&
                ACTIVE_ABILITY_BIRDS.has(b.customData.birdType) &&
                !b.customData.abilityUsed &&
                !b.customData.collided &&
                !b.customData.exploded
            );

            // Still allow grabbing the slingshot directly if next bird is already on the sling and user clicked right on the sling
            if (this.currentBird) {
                const distToBird = Math.hypot(coords.worldX - this.currentBird.position.x, coords.worldY - this.currentBird.position.y);
                const distToSling = Math.hypot(coords.worldX - SLING_POS.x, coords.worldY - SLING_POS.y);

                if (distToBird < 85 || distToSling < 90) {
                    this.state = 'DRAGGING';
                    this.isDraggingSling = true;
                    this.timeScale = 1.0;
                    this.targetTimeScale = 1.0;
                    this.lastStretchDist = 0;
                    this.lastStretchTime = performance.now();
                    window.soundFX.playStretch(0.3);
                    return;
                }
            }

            if (canTriggerBird) {
                this.triggerBirdAbility(canTriggerBird);
                return;
            }

            // Otherwise, pan screen overview
            this.isPanningCamera = true;
            this.panStartX = clientX;
            this.camStartX = this.camera.targetX;
        };

        const onMove = (e) => {
            const clientX = e.touches ? e.touches[0].clientX : e.clientX;
            const clientY = e.touches ? e.touches[0].clientY : e.clientY;
            const coords = toWorldCoords(clientX, clientY);

            this.mouse.worldX = coords.worldX;
            this.mouse.worldY = coords.worldY;

            if (this.isDraggingSling && this.currentBird) {
                let dragVec = {
                    x: coords.worldX - SLING_POS.x,
                    y: coords.worldY - SLING_POS.y
                };

                const dist = Math.hypot(dragVec.x, dragVec.y);
                if (dist > MAX_STRETCH) {
                    const factor = MAX_STRETCH / dist;
                    dragVec.x *= factor;
                    dragVec.y *= factor;
                }

                // Prevent dragging the bird below ground surface (makes high mortar angles effortless!)
                const birdR = this.currentBird.customData?.radius || 18;
                const maxDragY = (GROUND_Y - birdR - 4) - SLING_POS.y;
                if (dragVec.y > maxDragY) {
                    dragVec.y = maxDragY;
                }

                Body.setPosition(this.currentBird, {
                    x: SLING_POS.x + dragVec.x,
                    y: SLING_POS.y + dragVec.y
                });

                // Throttled rubber creak audio
                const clampedDist = Math.hypot(dragVec.x, dragVec.y);
                if (Math.abs(clampedDist - this.lastStretchDist) > 18 && (performance.now() - this.lastStretchTime > 120)) {
                    window.soundFX.playStretch(clampedDist / MAX_STRETCH);
                    this.lastStretchTime = performance.now();
                    this.lastStretchDist = clampedDist;
                }
            } else if (this.isPanningCamera) {
                const dx = (clientX - this.panStartX) / this.camera.zoom;
                const vw = this.viewWidth || VIEW_WIDTH;
                const minCamX = Math.min(0, this.getWideFraming().x);
                const maxCamX = Math.max(0, WORLD_WIDTH - vw / this.camera.zoom);
                this.camera.targetX = Math.max(minCamX, Math.min(maxCamX, this.camStartX - dx));
            }
        };

        const onUp = () => {
            this.isPanningCamera = false;
            if (this.isDraggingSling && this.currentBird) {
                this.isDraggingSling = false;
                this.mouse.isDown = false;
                const stretch = Vector.sub(SLING_POS, this.currentBird.position);
                const dist = Math.hypot(stretch.x, stretch.y);

                // Authentic cancel zone: only fire if pulled meaningfully backward (stretch.x > 10 && dist > 20)
                if (dist > 20 && stretch.x > 10) {
                    this.launchBird();
                } else {
                    // Gently snap bird back to slingshot pouch without wasting ammo
                    Body.setPosition(this.currentBird, SLING_POS);
                    this.slingBounce = { startTime: performance.now(), amplitude: 5 };
                    this.state = 'AIMING';
                }
            }
        };

        this.canvas.addEventListener('mousedown', onDown);
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);

        this.canvas.addEventListener('touchstart', onDown, { passive: true });
        window.addEventListener('touchmove', onMove, { passive: true });
        window.addEventListener('touchend', onUp);

        // Desktop Keyboard Shortcuts: Space = Trigger Mid-Air Ability, R = Quick Restart Level
        window.addEventListener('keydown', (e) => {
            if (e.code === 'Space') {
                const canTriggerBird = this.activeFlyingBirds.find(b =>
                    b.customData &&
                    b.customData.inFlight &&
                    ACTIVE_ABILITY_BIRDS.has(b.customData.birdType) &&
                    !b.customData.abilityUsed &&
                    !b.customData.collided &&
                    !b.customData.exploded
                );
                if (canTriggerBird) {
                    e.preventDefault();
                    this.triggerBirdAbility(canTriggerBird);
                }
            } else if (e.key === 'r' || e.key === 'R') {
                this.loadLevel(this.currentLevelIndex);
            }
        });
    }

    setupUI() {
        // Navigation links
        const arcadeBtn = document.getElementById('arcadeLobbyBtn');
        if (arcadeBtn) {
            if (window.location.pathname.includes('/games/arcade/angry-birds')) {
                arcadeBtn.href = '/games/arcade/';
            } else if (window.location.pathname.includes('angry-birds')) {
                arcadeBtn.href = '../';
            } else {
                arcadeBtn.href = './arcade/index.html';
            }
        }
        const badgeBtn = document.getElementById('badgePortalBtn');
        if (badgeBtn) {
            badgeBtn.href = window.location.origin.includes('39.97.50.218') ? '/' : 'https://39.97.50.218:8080/';
        }

        // Restart button
        document.getElementById('restartBtn')?.addEventListener('click', () => {
            if (window.soundFX?.playClick) window.soundFX.playClick();
            this.loadLevel(this.currentLevelIndex);
        });

        // King Sling power-up button
        document.getElementById('kingSlingBtn')?.addEventListener('click', (e) => {
            this.kingSlingActive = !this.kingSlingActive;
            e.currentTarget.classList.toggle('active', this.kingSlingActive);
            e.currentTarget.innerText = this.kingSlingActive ? '👑 黄金弹弓: 激活' : '👑 黄金弹弓';
            window.soundFX.playWin();
        });

        // Mighty Quake power-up button
        document.getElementById('earthquakeBtn')?.addEventListener('click', () => {
            this.triggerEarthquake();
        });

        // View Mode toggle button
        document.getElementById('viewModeBtn')?.addEventListener('click', (e) => {
            this.camera.mode = this.camera.mode === 'wide' ? 'close' : 'wide';
            const isWide = this.camera.mode === 'wide';
            e.currentTarget.innerText = isWide ? '🔍 视角: 全景' : '🎯 视角: 特写';
            e.currentTarget.classList.toggle('active', !isWide);
            if (isWide) {
                const wide = this.getWideFraming();
                this.camera.targetZoom = wide.zoom;
                this.camera.targetX = wide.x;
                this.camera.targetY = wide.y;
            } else {
                this.camera.targetZoom = 0.90;
            }
        });

        // Bird Codex / Tutorial modal buttons
        document.getElementById('birdBookBtn')?.addEventListener('click', () => {
            this.showBirdTutorialModal(this.activeTutorialBird || 'yellow', false);
        });
        document.getElementById('openTutorialFromSettingsBtn')?.addEventListener('click', () => {
            this.hideModal();
            this.showBirdTutorialModal(this.activeTutorialBird || 'yellow', false);
        });
        document.getElementById('closeTutorialBtn')?.addEventListener('click', () => {
            this.hideBirdTutorialModal();
        });
        document.getElementById('confirmTutorialBtn')?.addEventListener('click', () => {
            if (window.soundFX?.playClick) window.soundFX.playClick();
            this.hideBirdTutorialModal();
        });

        // Tutorial Tabs switching
        document.querySelectorAll('#tutorialTabs .tut-tab-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const b = e.currentTarget.dataset.bird;
                if (b) {
                    if (window.soundFX?.playClick) window.soundFX.playClick();
                    this.showBirdTutorialModal(b, false);
                }
            });
        });

        // Level Select button
        document.getElementById('levelSelectBtn')?.addEventListener('click', () => {
            this.showLevelSelectModal();
        });
        document.getElementById('closeLevelSelectBtn')?.addEventListener('click', () => {
            this.hideModal();
        });

        // Settings modal button & close
        document.getElementById('settingsBtn')?.addEventListener('click', () => {
            this.showSettingsModal();
        });
        document.getElementById('closeSettingsBtn')?.addEventListener('click', () => {
            this.hideModal();
        });

        // Settings Controls Binding
        document.getElementById('sfxVolumeSlider')?.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            this.settings.sfxVolume = val / 100;
            window.soundFX?.setSFXVolume(this.settings.sfxVolume);
            const numEl = document.getElementById('sfxVolumeText');
            if (numEl) numEl.innerText = `${val}%`;
            this.saveProgress();
        });

        document.getElementById('bgmVolumeSlider')?.addEventListener('input', (e) => {
            const val = parseInt(e.target.value, 10);
            this.settings.bgmVolume = val / 100;
            window.soundFX?.setBGMVolume(this.settings.bgmVolume);
            const numEl = document.getElementById('bgmVolumeText');
            if (numEl) numEl.innerText = `${val}%`;
            this.saveProgress();
        });

        document.getElementById('sfxToggleBtn')?.addEventListener('click', (e) => {
            this.settings.sfxEnabled = !this.settings.sfxEnabled;
            window.soundFX?.setEnabled(this.settings.sfxEnabled);
            e.currentTarget.innerText = this.settings.sfxEnabled ? '开' : '关';
            e.currentTarget.classList.toggle('active', this.settings.sfxEnabled);
            this.saveProgress();
        });

        document.getElementById('bgmToggleBtn')?.addEventListener('click', (e) => {
            this.settings.bgmEnabled = !this.settings.bgmEnabled;
            window.soundFX?.setBGMEnabled(this.settings.bgmEnabled);
            e.currentTarget.innerText = this.settings.bgmEnabled ? '开' : '关';
            e.currentTarget.classList.toggle('active', this.settings.bgmEnabled);
            this.saveProgress();
        });

        document.getElementById('trajectoryToggleBtn')?.addEventListener('click', (e) => {
            this.settings.trajectoryGuide = this.settings.trajectoryGuide === false ? true : false;
            e.currentTarget.innerText = this.settings.trajectoryGuide ? '开启' : '关闭';
            e.currentTarget.classList.toggle('active', this.settings.trajectoryGuide);
            this.saveProgress();
        });

        document.getElementById('screenShakeToggleBtn')?.addEventListener('click', (e) => {
            this.settings.screenShake = this.settings.screenShake === false ? true : false;
            e.currentTarget.innerText = this.settings.screenShake ? '开启' : '关闭';
            e.currentTarget.classList.toggle('active', this.settings.screenShake);
            this.saveProgress();
        });

        document.getElementById('resetSaveDataBtn')?.addEventListener('click', () => {
            if (confirm('确定要清除所有关卡解锁进度、通关星星与历史最高分吗？此操作无法撤销！')) {
                this.saveData = SaveManager.reset();
                this.currentLevelIndex = 0;
                this.unlockedLevels = [0];
                this.highScores = {};
                this.starsUnlocked = {};
                this.settings = this.saveData.settings;
                this.hideModal();
                this.loadLevel(0);
            }
        });

        // Modal Action buttons
        document.getElementById('modalBtn')?.addEventListener('click', () => {
            if (this.state === 'WON') {
                if (this.currentLevelIndex < window.GAME_LEVELS.length - 1) {
                    this.loadLevel(this.currentLevelIndex + 1);
                } else {
                    this.loadLevel(0);
                }
            } else {
                this.loadLevel(this.currentLevelIndex);
            }
        });

        document.getElementById('modalRetryBtn')?.addEventListener('click', () => {
            this.hideModal();
            this.loadLevel(this.currentLevelIndex);
        });

        document.getElementById('modalSelectBtn')?.addEventListener('click', () => {
            this.hideModal();
            this.showLevelSelectModal();
        });
    }

    updateHUD() {
        const levelData = window.GAME_LEVELS[this.currentLevelIndex];
        const worldData = window.GAME_WORLDS.find(w => w.id === levelData.world);

        const lvlEl = document.getElementById('currentLevel');
        if (lvlEl) {
            lvlEl.innerText = levelData.name;
            lvlEl.style.background = worldData ? worldData.accent : '#f1c40f';
        }

        const scoreEl = document.getElementById('currentScore');
        if (scoreEl) scoreEl.innerText = this.levelScore;

        const bestEl = document.getElementById('highScore');
        if (bestEl) bestEl.innerText = this.highScores[this.currentLevelIndex] || 0;

        const subEl = document.getElementById('levelSubtitle');
        if (subEl) subEl.innerText = levelData.subtitle;

        // Live 3-Star Progress Bar on HUD
        const par = levelData?.parScore || 30000;
        const pct = Math.min(100, Math.round((this.levelScore / par) * 100));
        const fillEl = document.getElementById('starProgressFill');
        if (fillEl) fillEl.style.width = `${pct}%`;

        const hudStarsEl = document.getElementById('hudStars');
        if (hudStarsEl) {
            const earned = this.levelScore <= 0 ? 0 : (this.levelScore >= par ? 3 : this.levelScore >= Math.round(par * 0.72) ? 2 : 1);
            hudStarsEl.innerText = '⭐'.repeat(earned) + '☆'.repeat(3 - earned);
        }
    }

    updateBirdsInventoryUI() {
        const queueContainer = document.getElementById('birdsQueue');
        if (!queueContainer) return;
        queueContainer.innerHTML = '';

        if (this.currentBird) {
            const activeEl = document.createElement('div');
            activeEl.className = `bird-pill ${this.currentBird.customData.birdType} active`;
            activeEl.innerText = this.getBirdDisplayName(this.currentBird.customData.birdType);
            queueContainer.appendChild(activeEl);
        }

        this.birdsQueue.forEach(type => {
            const pill = document.createElement('div');
            pill.className = `bird-pill ${type}`;
            pill.innerText = this.getBirdDisplayName(type);
            queueContainer.appendChild(pill);
        });
    }

    getBirdDisplayName(type) {
        const map = {
            red: '怒红鸟',
            yellow: '飞镖黄',
            blue: '蓝弟弟',
            bomb: '炸弹黑',
            matilda: '白公主',
            terence: '泰伦斯'
        };
        return map[type] || type.toUpperCase();
    }

    showGameOverModal(won, stars = 1) {
        const modal = document.getElementById('gameOverModal');
        const title = document.getElementById('modalTitle');
        const desc = document.getElementById('modalDesc');
        const starsEl = document.getElementById('modalStars');
        const btn = document.getElementById('modalBtn');
        const recordTag = document.getElementById('modalRecordTag');
        if (!modal) return;

        modal.classList.remove('hidden');

        if (won) {
            title.innerText = '关卡大捷！';
            title.style.color = '#4ade80';
            starsEl.innerText = '⭐'.repeat(stars) + '☆'.repeat(3 - stars);
            desc.innerText = `本关得分: ${this.levelScore} | 剩余小鸟奖励已结算！`;
            btn.innerText = this.currentLevelIndex < window.GAME_LEVELS.length - 1 ? '下一关 ➔' : '重玩全套 ↻';
            if (recordTag) recordTag.innerText = '💾 进度与得分已自动保存至本地';
        } else {
            title.innerText = '挑战失败';
            title.style.color = '#ef4444';
            starsEl.innerText = '💀';
            desc.innerText = '弹药耗尽，绿猪们还在嘲笑你！再来一次？';
            btn.innerText = '重新挑战 ↻';
            if (recordTag) recordTag.innerText = '💡 提示: 优先击破承重石块与TNT';
        }
    }

    hideModal() {
        const modal = document.getElementById('gameOverModal');
        if (modal) modal.classList.add('hidden');
        const levelModal = document.getElementById('levelSelectModal');
        if (levelModal) levelModal.classList.add('hidden');
        const settingsModal = document.getElementById('settingsModal');
        if (settingsModal) settingsModal.classList.add('hidden');
        this.hideBirdTutorialModal();
    }

    static BIRD_TUTORIAL_DATA = {
        red: {
            name: '愤怒小鸟 (Red)',
            desc: '鸟群的领袖！拥有扎实的撞击冲力和坚毅斗志，飞行轨迹沉稳平顺，适合均衡应对木头与玻璃结构。',
            specialty: '坚毅冲击 · 扎实弹射',
            affinity: '木质与玻璃结构 (1.35x 伤害)',
            tag: '📖 小鸟技能图鉴'
        },
        yellow: {
            name: '极速小鸟 (Chuck)',
            desc: '飞行途中点击屏幕，瞬间爆发超音速向前冲刺！木头材料的绝对克星，破木如切豆腐！',
            specialty: '超音速冲刺 · 强力穿透',
            affinity: '木质结构 (5.5x 爆破伤害)',
            tag: '🎉 新伙伴加入战场！'
        },
        blue: {
            name: '分裂鸟 (The Blues)',
            desc: '飞行途中点击屏幕，一分为三散成扇形箭羽！冰晶与玻璃结构的终极克星，一触即碎！',
            specialty: '三重分身 · 扇形覆盖',
            affinity: '冰晶与玻璃 (3.8x 伤害)',
            tag: '🎉 新伙伴加入战场！'
        },
        matilda: {
            name: '弹射鸟 (Matilda)',
            desc: '飞行中点击屏幕垂直向下投掷一颗高爆鸟蛋，同时本体向斜上方借力疾冲，实施双重打击！',
            specialty: '下蛋轰炸 · 借力爬升',
            affinity: '深井碉堡与双层建筑',
            tag: '🎉 新伙伴加入战场！'
        },
        bomb: {
            name: '炸弹鸟 (Bomb Bird)',
            desc: '触碰障碍或飞行中点击屏幕，引爆毁灭性烈焰冲击波！坚硬花岗岩与密集掩体的克星！',
            specialty: '高爆震撼波 · 范围轰炸',
            affinity: '坚硬岩石 (2.5x 伤害)',
            tag: '🎉 新伙伴加入战场！'
        },
        hal: {
            name: '回旋鸟 (Hal)',
            desc: '飞行途中点击屏幕，瞬间如同回旋镖一样逆向折返加速，从后方直捣猪猪防线盲区与后方弱点！',
            specialty: '逆风回旋 · 盲区折返',
            affinity: '回形掩体与后背死角 (3.2x 伤害)',
            tag: '🎉 新伙伴加入战场！'
        },
        terence: {
            name: '愤怒愤怒小鸟 (Terence)',
            desc: '拥有令人畏惧的超级吨位与恐怖狂怒！无需任何技能，凭借纯粹重力平推前方一切要塞！',
            specialty: '绝对重力 · 势不可挡',
            affinity: '多层花岗岩与皇家壁垒 (4.5x 伤害)',
            tag: '🎉 新伙伴加入战场！'
        }
    };

    showBirdTutorialModal(birdType = 'yellow', isFirstEncounter = true) {
        const modal = document.getElementById('birdTutorialModal');
        if (!modal) return;

        this.isTutorialActive = true;
        this.activeTutorialBird = birdType;
        this.tutorialStartTime = performance.now();

        // Record that user has seen this bird
        this.seenBirds.add(birdType);
        this.saveProgress();

        if (window.soundFX?.playMenuOpen) window.soundFX.playMenuOpen();

        const data = AngryBirdsMaster.BIRD_TUTORIAL_DATA[birdType] || AngryBirdsMaster.BIRD_TUTORIAL_DATA.yellow;

        const tagEl = document.getElementById('tutorialTag');
        if (tagEl) tagEl.innerText = isFirstEncounter ? '🎉 新伙伴加入战场！' : '📖 小鸟技能图鉴';

        const nameEl = document.getElementById('tutorialBirdName');
        if (nameEl) nameEl.innerText = data.name;

        const descEl = document.getElementById('tutorialBirdDesc');
        if (descEl) descEl.innerText = data.desc;

        const specEl = document.getElementById('tutSpecialty');
        if (specEl) specEl.innerHTML = `<strong>技能特性:</strong> ${data.specialty}`;

        const affEl = document.getElementById('tutAffinity');
        if (affEl) affEl.innerHTML = `<strong>克制材料:</strong> ${data.affinity}`;

        const badgeEl = document.getElementById('tutorialTipBadge');
        if (badgeEl) {
            badgeEl.innerText = (birdType === 'terence' || birdType === 'red')
                ? '💡 纯重力碾压，无需中途点击'
                : '💡 飞行途中点击屏幕释放技能';
        }

        const confirmBtn = document.getElementById('confirmTutorialBtn');
        if (confirmBtn) confirmBtn.innerText = isFirstEncounter ? '🚀 开始弹射！' : '确定';

        // Update active tab button
        document.querySelectorAll('#tutorialTabs .tut-tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.bird === birdType);
        });

        modal.classList.remove('hidden');

        // Launch animation loop on tutorialCanvas
        const loopStep = (t) => {
            if (!this.isTutorialActive) return;
            this.renderTutorialAnimation(this.activeTutorialBird, t);
            this.tutorialAnimTimer = requestAnimationFrame(loopStep);
        };
        if (this.tutorialAnimTimer) cancelAnimationFrame(this.tutorialAnimTimer);
        this.tutorialAnimTimer = requestAnimationFrame(loopStep);
    }

    hideBirdTutorialModal() {
        this.isTutorialActive = false;
        if (this.tutorialAnimTimer) {
            cancelAnimationFrame(this.tutorialAnimTimer);
            this.tutorialAnimTimer = null;
        }
        const modal = document.getElementById('birdTutorialModal');
        if (modal) modal.classList.add('hidden');
    }

    renderTutorialAnimation(birdType, timestamp) {
        const cvs = document.getElementById('tutorialCanvas');
        if (!cvs) return;
        const ctx = cvs.getContext('2d');
        const W = cvs.width;
        const H = cvs.height;
        const GY = 165; // Ground surface on tutorial canvas
        const spr = window.spriteRenderer || window.gameSprites;

        // 1. Cheerful, Vivid Cartoon Sky Gradient
        const skyGrad = ctx.createLinearGradient(0, 0, 0, GY);
        skyGrad.addColorStop(0, '#38bdf8');
        skyGrad.addColorStop(0.55, '#93c5fd');
        skyGrad.addColorStop(1, '#e0f2fe');
        ctx.fillStyle = skyGrad;
        ctx.fillRect(0, 0, W, H);

        // Fluffy cartoon clouds in sky
        ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
        [
            { x: 50, y: 35, r: 16 },
            { x: 70, y: 30, r: 22 },
            { x: 95, y: 35, r: 18 },
            { x: 260, y: 40, r: 14 },
            { x: 280, y: 34, r: 20 },
            { x: 305, y: 40, r: 15 },
            { x: 390, y: 28, r: 18 },
            { x: 412, y: 22, r: 24 }
        ].forEach(c => {
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
        });

        // Distant rolling green hills
        ctx.fillStyle = '#86efac';
        ctx.beginPath();
        ctx.moveTo(0, GY);
        ctx.quadraticCurveTo(W * 0.25, GY - 30, W * 0.5, GY - 12);
        ctx.quadraticCurveTo(W * 0.75, GY + 5, W, GY - 18);
        ctx.lineTo(W, GY);
        ctx.closePath();
        ctx.fill();

        // 2. Grassy Turf & Warm Soil Bed
        ctx.fillStyle = '#15803d';
        ctx.fillRect(0, GY, W, H - GY);
        // Bright green grass blade rim
        ctx.fillStyle = '#22c55e';
        ctx.fillRect(0, GY - 2, W, 5);
        // Rich earth layer below
        ctx.fillStyle = '#78350f';
        ctx.fillRect(0, GY + 14, W, H - GY - 14);

        // 3. Slingshot at X = 55, Y = 130
        const slingX = 55;
        const slingY = 130;
        ctx.fillStyle = '#92400e';
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 1.8;
        ctx.fillRect(slingX - 5, slingY, 10, GY - slingY);
        ctx.strokeRect(slingX - 5, slingY, 10, GY - slingY);
        ctx.beginPath();
        ctx.moveTo(slingX - 5, slingY + 6);
        ctx.lineTo(slingX - 16, slingY - 14);
        ctx.lineTo(slingX - 8, slingY - 16);
        ctx.lineTo(slingX, slingY + 4);
        ctx.lineTo(slingX + 8, slingY - 16);
        ctx.lineTo(slingX + 16, slingY - 14);
        ctx.lineTo(slingX + 5, slingY + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 3.8s loop cycle
        const loopDur = 3.8;
        const T = ((timestamp - this.tutorialStartTime) / 1000) % loopDur;

        let birdX = 35;
        let birdY = 138;
        let birdAngle = 0;
        let inFlight = false;
        let abilityActive = false;
        let targetBroken = false;

        if (T < 0.45) {
            const stretchT = Math.min(1, T / 0.35);
            birdX = slingX - stretchT * 26;
            birdY = slingY + stretchT * 8;

            ctx.strokeStyle = '#991b1b';
            ctx.lineWidth = 3.5;
            ctx.beginPath();
            ctx.moveTo(slingX - 12, slingY - 12);
            ctx.lineTo(birdX, birdY);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(slingX + 12, slingY - 12);
            ctx.lineTo(birdX, birdY);
            ctx.stroke();
        } else {
            inFlight = true;
            const ft = T - 0.45;

            ctx.strokeStyle = '#991b1b';
            ctx.lineWidth = 2.5;
            ctx.beginPath();
            ctx.moveTo(slingX - 12, slingY - 12);
            ctx.lineTo(slingX, slingY - 6);
            ctx.lineTo(slingX + 12, slingY - 12);
            ctx.stroke();

            if (ft < 0.85) {
                birdX = 35 + ft * 175;
                birdY = 138 - ft * 140 + 0.5 * 180 * ft * ft;
                birdAngle = Math.atan2(-140 + 180 * ft, 175);
            } else {
                abilityActive = true;
                const at = ft - 0.85;

                if (birdType === 'yellow') {
                    birdX = 185 + at * 460;
                    birdY = 96 + at * 18;
                    birdAngle = 0.06;
                    targetBroken = birdX >= 355;
                } else if (birdType === 'blue') {
                    birdX = 185 + at * 210;
                    birdY = 96 + at * 28;
                    birdAngle = 0.15;
                    targetBroken = birdX >= 350;
                } else if (birdType === 'bomb') {
                    birdX = Math.min(350, 185 + at * 190);
                    birdY = Math.min(142, 96 + at * 48);
                    targetBroken = birdX >= 345;
                } else if (birdType === 'matilda') {
                    birdX = 185 + at * 140;
                    birdY = Math.max(25, 96 - at * 95);
                    birdAngle = -0.45;
                    targetBroken = at >= 0.35;
                } else if (birdType === 'hal') {
                    // Hal Boomerang: loops past and whips back toward left!
                    birdX = 185 + Math.cos(at * 3.8) * 75 - at * 45;
                    birdY = 85 + Math.sin(at * 3.8) * 35 + at * 35;
                    birdAngle = Math.PI - 0.3;
                    targetBroken = at >= 0.72;
                } else if (birdType === 'terence') {
                    birdX = 185 + at * 220;
                    birdY = 96 + at * 42;
                    birdAngle = 0.22;
                    targetBroken = birdX >= 340;
                } else {
                    birdX = 185 + at * 180;
                    birdY = 96 - (0.85 + at) * 115 + 0.5 * 180 * Math.pow(0.85 + at, 2);
                    birdAngle = 0.28;
                    targetBroken = birdX >= 345;
                }
            }
        }

        // Draw Target Obstacle on Right (at X = 365)
        const targetX = 365;
        if (!targetBroken) {
            if (birdType === 'yellow') {
                ctx.fillStyle = '#d97706';
                ctx.strokeStyle = '#78350f';
                ctx.lineWidth = 1.6;
                for (let i = 0; i < 3; i++) {
                    ctx.fillRect(targetX - 10, GY - 72 + i * 24, 20, 22);
                    ctx.strokeRect(targetX - 10, GY - 72 + i * 24, 20, 22);
                }
                if (spr && spr.drawPigAt) {
                    spr.drawPigAt(ctx, targetX + 28, GY - 16, 'normal', 16, timestamp / 1000);
                }
            } else if (birdType === 'blue') {
                ctx.fillStyle = 'rgba(125, 211, 252, 0.85)';
                ctx.strokeStyle = '#0284c7';
                ctx.lineWidth = 1.6;
                ctx.fillRect(targetX - 12, GY - 78, 24, 78);
                ctx.strokeRect(targetX - 12, GY - 78, 24, 78);
                if (spr && spr.drawPigAt) {
                    spr.drawPigAt(ctx, targetX + 28, GY - 16, 'small', 14, timestamp / 1000);
                }
            } else if (birdType === 'bomb') {
                ctx.fillStyle = '#64748b';
                ctx.strokeStyle = '#1e293b';
                ctx.lineWidth = 2;
                ctx.fillRect(targetX - 15, GY - 65, 30, 65);
                ctx.strokeRect(targetX - 15, GY - 65, 30, 65);
                ctx.fillStyle = '#ef4444';
                ctx.fillRect(targetX + 22, GY - 24, 24, 24);
                ctx.fillStyle = '#ffffff';
                ctx.font = 'bold 9px sans-serif';
                ctx.fillText('TNT', targetX + 26, GY - 9);
            } else if (birdType === 'matilda') {
                ctx.fillStyle = '#78350f';
                ctx.fillRect(230, GY - 15, 60, 15);
                if (spr && spr.drawPigAt) {
                    spr.drawPigAt(ctx, 260, GY - 16, 'helmet', 16, timestamp / 1000);
                }
            } else if (birdType === 'hal') {
                // Hal target: Bunker with rear opening!
                ctx.fillStyle = '#b45309';
                ctx.fillRect(285, GY - 55, 18, 55);
                ctx.fillRect(285, GY - 70, 75, 15);
                if (spr && spr.drawPigAt) {
                    spr.drawPigAt(ctx, 335, GY - 16, 'normal', 16, timestamp / 1000);
                }
            } else {
                ctx.fillStyle = '#64748b';
                ctx.fillRect(targetX - 12, GY - 75, 24, 75);
                if (spr && spr.drawPigAt) {
                    spr.drawPigAt(ctx, targetX + 28, GY - 16, 'foreman', 18, timestamp / 1000);
                }
            }
        } else {
            const breakT = T - (birdType === 'matilda' ? 1.65 : birdType === 'hal' ? 2.0 : 1.7);
            const fade = Math.max(0, 1 - breakT * 0.7);

            if (birdType === 'bomb' || birdType === 'matilda') {
                const blastX = birdType === 'matilda' ? 260 : targetX;
                const blastR = Math.min(50, breakT * 95);
                ctx.save();
                ctx.beginPath();
                ctx.arc(blastX, GY - 20, blastR, 0, Math.PI * 2);
                ctx.fillStyle = `rgba(249, 115, 22, ${fade * 0.75})`;
                ctx.fill();
                ctx.strokeStyle = `rgba(254, 240, 138, ${fade})`;
                ctx.lineWidth = 3;
                ctx.stroke();
                ctx.restore();
            }

            for (let i = 0; i < 8; i++) {
                const ang = (i / 8) * Math.PI * 2;
                const spd = 24 + i * 8;
                const px = targetX + Math.cos(ang) * spd * breakT;
                const py = (GY - 35) + Math.sin(ang) * spd * breakT + 0.5 * 120 * breakT * breakT;
                ctx.fillStyle = birdType === 'blue' ? `rgba(125, 211, 252, ${fade})` :
                                birdType === 'yellow' ? `rgba(245, 158, 11, ${fade})` : `rgba(148, 163, 184, ${fade})`;
                ctx.fillRect(px, py, 6, 6);
            }

            ctx.save();
            ctx.font = '900 16px sans-serif';
            ctx.fillStyle = `rgba(34, 197, 94, ${fade})`;
            ctx.strokeStyle = `rgba(15, 23, 42, ${fade * 0.8})`;
            ctx.lineWidth = 3;
            const popText = birdType === 'bomb' ? '+10000!' : '+5000!';
            ctx.strokeText(popText, targetX - 10, Math.max(30, GY - 55 - breakT * 35));
            ctx.fillText(popText, targetX - 10, Math.max(30, GY - 55 - breakT * 35));
            ctx.restore();
        }

        // Tap Hand Indicator (Appears at T = 1.05 ~ 1.45)
        if (birdType !== 'terence' && birdType !== 'red') {
            if (T >= 1.05 && T < 1.45) {
                const tapT = (T - 1.05) / 0.40;
                const tapX = 185;
                const tapY = 95;

                ctx.save();
                ctx.beginPath();
                ctx.arc(tapX, tapY, 12 + tapT * 26, 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(250, 204, 21, ${1 - tapT})`;
                ctx.lineWidth = 3;
                ctx.stroke();

                ctx.fillStyle = '#facc15';
                ctx.beginPath();
                ctx.arc(tapX, tapY, 7, 0, Math.PI * 2);
                ctx.fill();

                ctx.font = '900 14px sans-serif';
                ctx.fillStyle = '#fde047';
                ctx.strokeStyle = '#0f172a';
                ctx.lineWidth = 3;
                ctx.strokeText('TAP!', tapX + 12, tapY - 8);
                ctx.fillText('TAP!', tapX + 12, tapY - 8);
                ctx.restore();
            }
        }

        // Matilda's Dropped Egg Bomb
        if (birdType === 'matilda' && abilityActive) {
            const eggT = T - 1.30;
            if (eggT >= 0 && eggT < 0.45) {
                const eggY = 100 + eggT * 180;
                ctx.save();
                ctx.fillStyle = '#f8fafc';
                ctx.strokeStyle = '#64748b';
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.ellipse(220, eggY, 7, 9, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
                ctx.restore();
            }
        }

        // Draw The Bird (or 3 birds for Blue split!)
        if ((inFlight && !targetBroken) || T < 1.7) {
            if (birdType === 'blue' && abilityActive) {
                [-18, 0, 18].forEach(dy => {
                    if (spr && spr.drawBirdAt) {
                        spr.drawBirdAt(ctx, birdX, birdY + dy, birdAngle, 'blue', 11, timestamp / 1000, { inFlight: true });
                    }
                });
            } else {
                if (spr && spr.drawBirdAt) {
                    const r = this.getBirdRadius ? this.getBirdRadius(birdType) : 16;
                    const flags = {
                        inFlight: inFlight,
                        abilityUsed: abilityActive,
                        fuseArmed: birdType === 'bomb' && abilityActive
                    };
                    spr.drawBirdAt(ctx, birdX, birdY, birdAngle, birdType, r * 0.85, timestamp / 1000, flags);
                }
            }

            if (birdType === 'yellow' && abilityActive && birdX < 360) {
                ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
                ctx.lineWidth = 2.5;
                for (let i = -1; i <= 1; i++) {
                    ctx.beginPath();
                    ctx.moveTo(birdX - 35, birdY + i * 8);
                    ctx.lineTo(birdX - 10, birdY + i * 8);
                    ctx.stroke();
                }
            }
        }
    }

    showLevelSelectModal() {
        const modal = document.getElementById('levelSelectModal');
        const tabsContainer = document.getElementById('worldTabs');
        const introTitle = document.getElementById('worldIntroTitle');
        const introDesc = document.getElementById('worldIntroDesc');
        const list = document.getElementById('levelSelectList');
        if (!modal || !list) return;

        if (window.soundFX?.playMenuOpen) window.soundFX.playMenuOpen();

        // 1. Determine active world tab
        const currentWorld = (window.GAME_LEVELS && window.GAME_LEVELS[this.currentLevelIndex])
            ? window.GAME_LEVELS[this.currentLevelIndex].world
            : 'meadow';
        if (!this.selectedWorldTab) this.selectedWorldTab = currentWorld;

        // 2. Render World Tabs
        if (tabsContainer && window.GAME_WORLDS) {
            tabsContainer.innerHTML = '';
            window.GAME_WORLDS.forEach(w => {
                const worldLevels = window.GAME_LEVELS.filter(l => l.world === w.id);
                const worldStars = worldLevels.reduce((acc, l) => {
                    const idx = window.GAME_LEVELS.indexOf(l);
                    return acc + (this.starsUnlocked[idx] || 0);
                }, 0);
                const maxStars = worldLevels.length * 3;

                const tabBtn = document.createElement('button');
                tabBtn.className = `world-tab-btn ${this.selectedWorldTab === w.id ? 'active' : ''}`;
                tabBtn.innerHTML = `
                    <span>${w.themeIcon || '🌍'} ${w.name}</span>
                    <span class="tab-stars">⭐ ${worldStars}/${maxStars}</span>
                `;
                tabBtn.addEventListener('click', () => {
                    if (window.soundFX?.playClick) window.soundFX.playClick();
                    this.selectedWorldTab = w.id;
                    this.showLevelSelectModal();
                });
                tabsContainer.appendChild(tabBtn);
            });
        }

        // 3. Update World Intro Banner
        const activeWorldObj = window.GAME_WORLDS?.find(w => w.id === this.selectedWorldTab);
        if (introTitle && activeWorldObj) introTitle.innerText = `${activeWorldObj.themeIcon || '🌍'} ${activeWorldObj.name}`;
        if (introDesc && activeWorldObj) introDesc.innerText = activeWorldObj.desc || activeWorldObj.description || '';

        // 4. Render Level Cards for Selected World
        list.innerHTML = '';
        window.GAME_LEVELS.forEach((lvl, idx) => {
            if (lvl.world !== this.selectedWorldTab) return;

            const card = document.createElement('div');
            const isUnlocked = this.unlockedLevels.includes(idx);
            const stars = this.starsUnlocked[idx] || 0;
            const starText = stars > 0 ? '⭐'.repeat(stars) + '☆'.repeat(3 - stars) : (isUnlocked ? '未通关' : '未解锁');
            const world = window.GAME_WORLDS.find(w => w.id === lvl.world) || {};
            const isCurrent = idx === this.currentLevelIndex;

            card.className = `level-select-card ${isCurrent ? 'current' : ''} ${!isUnlocked ? 'locked' : ''}`;
            card.innerHTML = `
                <div class="lvl-head">
                    <span class="lvl-num" style="background:${world.accent || '#facc15'}">${lvl.name}</span>
                    <span class="lvl-stars">${starText}</span>
                </div>
                <div class="lvl-desc">${lvl.subtitle}</div>
                <div class="lvl-score">
                    <span>${isUnlocked ? `历史最佳: ${(this.highScores[idx] || 0).toLocaleString()}` : '<span class="lvl-lock-hint">🔒 通关前一关后解锁</span>'}</span>
                    ${isCurrent ? '<span style="color:#4ade80;font-weight:800;">[进行中]</span>' : ''}
                </div>
            `;

            if (isUnlocked) {
                card.addEventListener('click', () => {
                    if (window.soundFX?.playClick) window.soundFX.playClick();
                    this.hideModal();
                    this.loadLevel(idx);
                });
            } else {
                card.title = '该关卡尚未解锁，请先通关前置关卡！';
                card.addEventListener('click', () => {
                    if (window.soundFX?.playCancel) window.soundFX.playCancel();
                });
            }

            list.appendChild(card);
        });

        modal.classList.remove('hidden');
    }

    showSettingsModal() {
        const modal = document.getElementById('settingsModal');
        if (!modal) return;
        if (window.soundFX?.playMenuOpen) window.soundFX.playMenuOpen();

        // 1. Sync controls to current settings
        const sfxSlider = document.getElementById('sfxVolumeSlider');
        const sfxText = document.getElementById('sfxVolumeText');
        const sfxToggle = document.getElementById('sfxToggleBtn');
        const bgmSlider = document.getElementById('bgmVolumeSlider');
        const bgmText = document.getElementById('bgmVolumeText');
        const bgmToggle = document.getElementById('bgmToggleBtn');
        const trajToggle = document.getElementById('trajectoryToggleBtn');
        const shakeToggle = document.getElementById('screenShakeToggleBtn');

        if (sfxSlider) sfxSlider.value = Math.round(this.settings.sfxVolume * 100);
        if (sfxText) sfxText.innerText = `${Math.round(this.settings.sfxVolume * 100)}%`;
        if (sfxToggle) {
            sfxToggle.innerText = this.settings.sfxEnabled ? '开' : '关';
            sfxToggle.classList.toggle('active', this.settings.sfxEnabled);
        }

        if (bgmSlider) bgmSlider.value = Math.round(this.settings.bgmVolume * 100);
        if (bgmText) bgmText.innerText = `${Math.round(this.settings.bgmVolume * 100)}%`;
        if (bgmToggle) {
            bgmToggle.innerText = this.settings.bgmEnabled ? '开' : '关';
            bgmToggle.classList.toggle('active', this.settings.bgmEnabled);
        }

        if (trajToggle) {
            const on = this.settings.trajectoryGuide !== false;
            trajToggle.innerText = on ? '开启' : '关闭';
            trajToggle.classList.toggle('active', on);
        }

        if (shakeToggle) {
            const on = this.settings.screenShake !== false;
            shakeToggle.innerText = on ? '开启' : '关闭';
            shakeToggle.classList.toggle('active', on);
        }

        // 2. Compute Lifetime Statistics from LocalStorage
        let totalStars = 0;
        let clearedCount = 0;
        let totalScore = 0;
        const totalLevels = window.GAME_LEVELS ? window.GAME_LEVELS.length : 120;
        const maxStars = totalLevels * 3;

        Object.keys(this.starsUnlocked).forEach(k => {
            const s = this.starsUnlocked[k] || 0;
            if (s > 0) {
                totalStars += s;
                clearedCount++;
            }
        });

        Object.keys(this.highScores).forEach(k => {
            totalScore += (this.highScores[k] || 0);
        });

        const starEl = document.getElementById('statStarsCount');
        if (starEl) starEl.innerText = `${totalStars} / ${maxStars} ⭐`;

        const clearedEl = document.getElementById('statLevelsCleared');
        if (clearedEl) clearedEl.innerText = `${clearedCount} / ${totalLevels}`;

        const scoreEl = document.getElementById('statTotalScore');
        if (scoreEl) scoreEl.innerText = `${totalScore.toLocaleString()} 分`;

        modal.classList.remove('hidden');
    }

    // =========================================================================
    // MAIN GAME LOOP & DYNAMIC CAMERA
    // =========================================================================
    loop(timestamp) {
        const dt = Math.min(0.1, (timestamp - this.lastTime) / 1000);
        this.lastTime = timestamp;

        if (!this.isTutorialActive) {
            // Smooth time-scale interpolation (for matrix slow-motion effects)
            this.timeScale += (this.targetTimeScale - this.timeScale) * 0.15;

            // Update Physics
            Engine.update(this.engine, (1000 / 60) * this.timeScale);

            // Update Logic, Camera & Effects
            this.update(dt, timestamp / 1000);
        }

        // Render Everything
        this.render(timestamp / 1000);

        requestAnimationFrame((t) => this.loop(t));
    }

    update(dt, time) {
        const now = performance.now();

        // 0. Pre-Launch Fortress Stabilization Lock
        // Prevents premature physics jitter, sliding, or tower collapse before player fires!
        if (!this.isFirstBirdLaunched) {
            for (let i = 0; i < this.blocks.length; i++) {
                const b = this.blocks[i];
                if (!b.isStatic) {
                    if (Math.abs(b.velocity.x) > 0.0005 || Math.abs(b.angularVelocity) > 0.0002) {
                        Body.setVelocity(b, { x: 0, y: Math.min(0.4, b.velocity.y) });
                        Body.setAngularVelocity(b, 0);
                    }
                }
            }
            for (let i = 0; i < this.pigs.length; i++) {
                const p = this.pigs[i];
                if (!p.isStatic) {
                    if (Math.abs(p.velocity.x) > 0.0005 || Math.abs(p.angularVelocity) > 0.0002) {
                        Body.setVelocity(p, { x: 0, y: Math.min(0.4, p.velocity.y) });
                        Body.setAngularVelocity(p, 0);
                    }
                }
            }
        }

        // 1. Update Next Bird Entrance Animation (1.0s delay + anticipation squash + majestic hop)
        if (this.birdEntranceState) {
            const ent = this.birdEntranceState;
            const elapsedSinceQueue = now - ent.queueStartTime;

            if (ent.phase === 'waiting') {
                if (elapsedSinceQueue >= ent.delayMs - 220) {
                    ent.phase = 'anticipating';
                    // Anticipation dust puff at feet
                    this.createSparks(ent.startX, ent.startY + 6, '#fef3c7', 4);
                }
            } else if (ent.phase === 'anticipating') {
                if (now >= ent.jumpStartTime) {
                    ent.phase = 'hopping';
                    // Shift the candidate off the queue now that it is airborne
                    const candidateType = this.birdsQueue.shift();
                    this.updateBirdsInventoryUI();
                    ent.groundShift = 44; // Remaining queue birds will glide forward 44px
                    // Jump dust burst ring & jump chirp sound
                    this.createSparks(ent.startX, ent.startY + 6, '#ffffff', 8);
                    if (window.soundFX?.playBirdHop) window.soundFX.playBirdHop();
                }
            } else if (ent.phase === 'hopping') {
                // Smoothly decay remaining ground birds shift
                ent.groundShift += (0 - ent.groundShift) * 0.14;

                const jumpElapsed = now - ent.jumpStartTime;
                if (jumpElapsed >= ent.jumpDuration) {
                    // Landed in slingshot!
                    const landedType = ent.birdType;
                    this.birdEntranceState = null;
                    this.prepareBirdOnSling(landedType);

                    // Slingshot bounce & bird squash
                    this.slingBounce = { startTime: now, amplitude: 14 };
                    this.birdLandingSquash = { startTime: now, duration: 220 };

                    if (window.soundFX?.playBounce) window.soundFX.playBounce();
                    this.createSparks(SLING_POS.x, SLING_POS.y + 10, '#ffffff', 6);
                }
            }
        }

        // 2. Update Active Flying Birds
        for (let i = this.activeFlyingBirds.length - 1; i >= 0; i--) {
            const b = this.activeFlyingBirds[i];
            const bx = b.position.x;
            const by = b.position.y;
            const vel = b.velocity;
            const speed = Math.hypot(vel.x, vel.y);
            const flightTime = performance.now() - (b.customData.launchTime || performance.now());

            // Orient bird towards velocity vector while in air before collision
            if (speed > 0.8 && !b.customData.collided) {
                const ang = Math.atan2(vel.y, vel.x);
                Body.setAngle(b, ang);
                Body.setAngularVelocity(b, 0);
            }

            // In-flight falling feathers
            if (speed > 2.0 && !b.customData.collided) {
                if (!b.customData.lastFeatherTime || now - b.customData.lastFeatherTime > 240) {
                    b.customData.lastFeatherTime = now;
                    const fColor = b.customData.birdType === 'yellow' ? '#facc15' :
                                   b.customData.birdType === 'blue' ? '#38bdf8' :
                                   b.customData.birdType === 'bomb' ? '#334155' :
                                   b.customData.birdType === 'matilda' ? '#f8fafc' : '#ef4444';
                    this.createFeather(bx, by, fColor);
                }
            }

            // Flight smoke puff trail
            if (speed > 2.2 && !b.customData.collided) {
                this.smokeTrails.push({
                    x: bx,
                    y: by,
                    radius: (b.customData.radius || 18) * 0.26,
                    alpha: 0.45
                });
            }

            // Clean pre-impact flight path record (classic Angry Birds reference dots!)
            if (!b.customData.collided) {
                const lastPt = b.customData.lastTrailPos || { x: bx, y: by };
                const trailDist = Math.hypot(bx - lastPt.x, by - lastPt.y);
                if (trailDist > 26) {
                    const stepIdx = b.customData.trailCount || 0;
                    b.customData.trailCount = stepIdx + 1;
                    b.customData.lastTrailPos = { x: bx, y: by };
                    this.flightPathTrail.push({
                        x: bx,
                        y: by,
                        kind: 'dot',
                        step: stepIdx
                    });
                }
            }

            // Expiration conditions: off-screen or settled (calibrated for slower graceful flight)
            const isOffScreen = bx > WORLD_WIDTH + 90 || bx < -90 || by > GROUND_Y + 140;
            const isStopped = speed < 0.25 && flightTime > 2600;
            const isTimeout = flightTime > 9500;

            if (isOffScreen || isStopped || isTimeout) {
                this.createSparks(bx, by, '#ffffff', 8);
                Composite.remove(this.world, b);
                this.activeFlyingBirds.splice(i, 1);
            }
        }

        // 3. Continuous Heavy Weight Crushing on Pigs (Collapsing roofs & beams crushing pigs)
        if (this.pigs.length > 0 && this.blocks.length > 0) {
            for (let pIdx = this.pigs.length - 1; pIdx >= 0; pIdx--) {
                const pig = this.pigs[pIdx];
                if (!pig || pig.customData?.dead) continue;
                const pPos = pig.position;
                const pR = pig.customData.radius || 20;

                for (let b of this.blocks) {
                    if (b.isStatic || b.customData?.dead) continue;
                    const bPos = b.position;
                    const bHalfW = (b.customData?.width || 30) / 2 + pR * 0.75;
                    const bHalfH = (b.customData?.height || 30) / 2 + pR;

                    // Block is resting directly above the pig
                    if (Math.abs(bPos.x - pPos.x) < bHalfW && bPos.y < pPos.y && (pPos.y - bPos.y) < bHalfH + 6) {
                        const mass = b.mass || 1;
                        if (mass >= 2.0 && b.velocity.y >= -0.2) {
                            const squishDmg = 0.65 * Math.min(6.0, mass) * (dt * 60);
                            pig.customData.hp -= squishDmg;

                            if (Math.random() < 0.06) {
                                window.soundFX?.playPigGrunt(0.9, true);
                                this.createSparks(pPos.x, pPos.y, '#bef264', 3);
                            }

                            if (pig.customData.hp <= 0) {
                                this.destroyPig(pig);
                                break;
                            }
                        }
                    }
                }
            }
        }

        // 3b. Ambient Pig Oinks/Snorts while pigs remain on the map
        if (this.pigs.length > 0 && (this.state === 'AIMING' || this.state === 'DRAGGING' || this.state === 'FLYING')) {
            if (now >= this.nextAmbientPigOinkAt) {
                const livePigs = this.pigs.filter(p => p && !p.customData?.dead);
                if (livePigs.length > 0) {
                    const vocalPig = livePigs[Math.floor(Math.random() * livePigs.length)];
                    window.soundFX?.playPigIdleOink?.(vocalPig.customData?.size || 'medium');
                }
                const densityBoost = Math.min(1800, livePigs.length * 220);
                this.nextAmbientPigOinkAt = now + (4200 - densityBoost) + Math.random() * 4200;
            }
        }

        // 4. Camera Framing & Responsive Panoramic Overview
        const vw = this.viewWidth || VIEW_WIDTH;
        const vh = this.viewHeight || VIEW_HEIGHT;
        if (this.camera.mode === 'wide') {
            const wide = this.getWideFraming();
            this.camera.targetZoom = wide.zoom;
            this.camera.targetY = wide.y;
            this.camera.targetX = wide.x;
        } else {
            // Close-up cinematic follow mode
            this.camera.targetZoom = Math.max(0.55, Math.min(1.15, (vw / VIEW_WIDTH) * 0.90));
            if (this.activeFlyingBirds.length > 0) {
                const lead = this.activeFlyingBirds[this.activeFlyingBirds.length - 1];
                const curZoom = this.camera.zoom;
                const maxCamX = Math.max(0, WORLD_WIDTH - vw / curZoom);
                this.camera.targetX = Math.max(0, Math.min(maxCamX, lead.position.x - (vw / curZoom) * 0.45));
                this.camera.targetY = Math.max(-80, Math.min(40, lead.position.y - (vh / curZoom) * 0.52));
            } else if (this.currentBird) {
                this.camera.targetX = 40;
                this.camera.targetY = (GROUND_Y + 46) - (vh / this.camera.targetZoom);
            }
        }

        // Check if level conditions were triggered
        this.checkDefeatCondition();

        // Camera smooth dampening
        this.camera.x += (this.camera.targetX - this.camera.x) * 0.08;
        this.camera.y += (this.camera.targetY - this.camera.y) * 0.08;
        this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * 0.06;

        // Camera shake decay
        if (this.camera.shake > 0) {
            this.camera.shake *= 0.88;
            if (this.camera.shake < 0.2) this.camera.shake = 0;
        }

        // Update smoke trails
        for (let i = this.smokeTrails.length - 1; i >= 0; i--) {
            const st = this.smokeTrails[i];
            st.radius += 0.25;
            st.alpha -= 0.015;
            if (st.alpha <= 0) this.smokeTrails.splice(i, 1);
        }

        // Update particles with rotation, tumble & sway (in-place compaction)
        let pWrite = 0;
        for (let i = 0; i < this.particles.length; i++) {
            const p = this.particles[i];
            p.x += p.vx;
            p.y += p.vy;
            p.vy += p.gravity !== undefined ? p.gravity : 0.22;
            if (p.vRot) p.angle = (p.angle || 0) + p.vRot;
            if (p.type === 'feather') {
                p.x += Math.sin((time + i) * p.swaySpeed) * p.swayAmp * 0.15;
            }
            p.alpha -= p.decay;
            if (p.alpha > 0 && p.y <= GROUND_Y + 40) {
                this.particles[pWrite++] = p;
            }
        }
        this.particles.length = pWrite;

        // Update shockwave rings & core flashes (in-place compaction)
        let rWrite = 0;
        for (let i = 0; i < this.debrisEffects.length; i++) {
            const ring = this.debrisEffects[i];
            ring.radius += (ring.maxRadius - ring.radius) * (ring.type === 'core_flash' ? 0.22 : 0.14);
            ring.alpha -= (ring.decay || 0.035);
            if (ring.alpha > 0) {
                this.debrisEffects[rWrite++] = ring;
            }
        }
        this.debrisEffects.length = rWrite;

        // Expire combo banner cleanly when destruction chain ends
        if (this.shotCombo > 0 && performance.now() > this.comboExpiresAt) {
            this.resetShotCombo();
        }

        // Subtle atmospheric motes matched to current world
        const curLevel = window.GAME_LEVELS[this.currentLevelIndex];
        this.updateAmbientMotes(curLevel ? curLevel.world : 'meadow');

        // Update floating texts with crisp spring settle
        for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
            const ft = this.floatingTexts[i];
            ft.y += ft.vy;
            if (ft.scale && ft.scale > 1.0) {
                ft.scale = Math.max(1.0, ft.scale - 0.028);
            }
            ft.alpha -= 0.015;
            if (ft.alpha <= 0) this.floatingTexts.splice(i, 1);
        }
    }

    updateAmbientMotes(worldKey) {
        const targetCount = 18;
        while (this.ambientMotes.length < targetCount) {
            const isLava = worldKey === 'volcano';
            this.ambientMotes.push({
                x: Math.random() * WORLD_WIDTH,
                y: isLava ? (GROUND_Y - 10 - Math.random() * 140) : Math.random() * (GROUND_Y - 20),
                vx: worldKey === 'snow' ? -0.35 - Math.random() * 0.45 : (Math.random() - 0.5) * 0.45,
                vy: isLava ? (-0.6 - Math.random() * 0.9) : (worldKey === 'snow' ? (0.45 + Math.random() * 0.65) : (Math.random() - 0.5) * 0.25),
                r: isLava ? (1.8 + Math.random() * 2.4) : (1.5 + Math.random() * 2.4),
                phase: Math.random() * Math.PI * 2
            });
        }
        for (let i = 0; i < this.ambientMotes.length; i++) {
            const m = this.ambientMotes[i];
            m.x += m.vx + Math.sin(m.phase) * 0.2;
            m.y += m.vy;
            m.phase += 0.035;
            if (m.x < -20) m.x = WORLD_WIDTH + 10;
            if (m.x > WORLD_WIDTH + 20) m.x = -10;
            if (m.y < -20) m.y = GROUND_Y - 12;
            if (m.y > GROUND_Y) m.y = worldKey === 'volcano' ? (GROUND_Y - 10) : 10;
        }
    }

    drawAmbientMotes(worldKey, time) {
        if (!this.ambientMotes || this.ambientMotes.length === 0) return;
        const palette = {
            meadow: 'rgba(254, 249, 195, 0.52)',
            desert: 'rgba(253, 186, 116, 0.42)',
            snow: 'rgba(240, 249, 255, 0.72)',
            castle: 'rgba(196, 181, 253, 0.48)',
            volcano: 'rgba(251, 146, 60, 0.78)',
            bamboo: 'rgba(110, 231, 183, 0.62)',
            sky: 'rgba(254, 240, 138, 0.68)',
            space: 'rgba(192, 132, 252, 0.74)'
        };
        this.ctx.save();
        this.ctx.fillStyle = palette[worldKey] || palette.meadow;
        for (let i = 0; i < this.ambientMotes.length; i++) {
            const m = this.ambientMotes[i];
            const tw = 0.55 + 0.45 * Math.sin(time * 2.2 + m.phase);
            this.ctx.globalAlpha = tw;
            this.ctx.beginPath();
            this.ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
            this.ctx.fill();
        }
        this.ctx.restore();
    }

    getSlingshotVibe() {
        const now = performance.now();
        let vx = 0;
        let vy = 0;

        if (this.slingRecoil) {
            const dt = (now - this.slingRecoil.startTime) / 1000;
            if (dt < 0.65) {
                const amp = this.slingRecoil.power * Math.exp(-dt * 6.5);
                vx = Math.sin(dt * 32) * amp * 20;
                vy = Math.cos(dt * 28) * amp * 10;
            } else {
                this.slingRecoil = null;
            }
        }

        if (this.slingBounce) {
            const dt = (now - this.slingBounce.startTime) / 1000;
            if (dt < 0.45) {
                const amp = this.slingBounce.amplitude * Math.exp(-dt * 8);
                vy += Math.sin(dt * 26) * amp;
            } else {
                this.slingBounce = null;
            }
        }

        if (vx !== 0 || vy !== 0) {
            return { x: vx, y: vy };
        }
        return null;
    }

    // =========================================================================
    // RENDERING PIPELINE (Screen space -> World Space -> VFX Layer)
    // =========================================================================
    render(time) {
        const levelData = window.GAME_LEVELS[this.currentLevelIndex];
        const worldKey = levelData ? levelData.world : 'meadow';
        const vw = this.viewWidth || VIEW_WIDTH;
        const vh = this.viewHeight || VIEW_HEIGHT;
        const dpr = this.dpr || 1;

        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        // 1. Draw Parallax Background (Screen space)
        window.spriteRenderer.drawWorldBackground(
            this.ctx,
            worldKey,
            this.camera,
            vw,
            vh,
            WORLD_WIDTH,
            GROUND_Y,
            time
        );

        // 2. Begin World Space Transform (Zoom, Pan, Screen Shake)
        this.ctx.save();
        const shakeX = (Math.random() - 0.5) * this.camera.shake;
        const shakeY = (Math.random() - 0.5) * this.camera.shake;
        this.ctx.translate(shakeX, shakeY);
        this.ctx.scale(this.camera.zoom, this.camera.zoom);
        this.ctx.translate(-this.camera.x, -this.camera.y);

        // 3. Draw Foreground Ground Cap & Turf BEFORE slingshot mound so hillock blends over flat turf!
        window.spriteRenderer.drawForegroundGround(this.ctx, worldKey, WORLD_WIDTH, GROUND_Y, WORLD_HEIGHT);
        this.drawAmbientMotes(worldKey, time);

        // 4. Draw Persistent Flight Path Trail & Full-Arc Aim Trajectory Guide
        this.drawFlightPathTrail();

        // 5. Back Slingshot Stand, Launcher Hillock & Rear Elastic Band
        const vibe = this.getSlingshotVibe();
        let pullPos = null;
        let slingBirdRadius = 18;

        if (this.isDraggingSling && this.currentBird) {
            pullPos = this.currentBird.position;
            slingBirdRadius = this.currentBird.customData?.radius || 18;
        } else if (this.currentBird && this.state === 'AIMING') {
            pullPos = vibe ? { x: SLING_POS.x + vibe.x, y: SLING_POS.y + vibe.y } : SLING_POS;
            slingBirdRadius = this.currentBird.customData?.radius || 18;
        } else if (vibe) {
            // Elastic snap recoil after bird launch
            pullPos = { x: SLING_POS.x + vibe.x, y: SLING_POS.y + vibe.y };
            slingBirdRadius = 0;
        }

        window.spriteRenderer.drawSlingshotBack(
            this.ctx,
            SLING_POS,
            GROUND_Y,
            pullPos,
            this.kingSlingActive,
            worldKey,
            MAX_STRETCH
        );

        // 6. Physics Entities (Chains, Blocks, Roofs, TNT, Boulders)
        window.spriteRenderer.drawPendulumAndChains(this.ctx, this.constraints);

        this.blocks.forEach(b => {
            if (b.customData?.type === 'eggbomb') {
                window.spriteRenderer.drawEggBomb(this.ctx, b);
            } else if (b.customData?.type === 'wreckingball') {
                window.spriteRenderer.drawWreckingBall(this.ctx, b);
            } else {
                window.spriteRenderer.drawBlock(this.ctx, b);
            }
        });

        this.tnts.forEach(t => window.spriteRenderer.drawTNT(this.ctx, t));
        this.bouncyPads.forEach(pad => window.spriteRenderer.drawBouncyPad(this.ctx, pad, time));

        // 7. Green Pigs (With real-time threat detection towards incoming birds!)
        const leadBird = this.activeFlyingBirds[0] || (this.isDraggingSling ? this.currentBird : null);
        const threatPos = leadBird ? leadBird.position : null;
        const isFast = leadBird ? Math.hypot(leadBird.velocity.x, leadBird.velocity.y) > 3.2 : false;

        this.pigs.forEach(p => window.spriteRenderer.drawPig(this.ctx, p, threatPos, isFast, time));

        // 8. Draw Full-Arc Aiming Trajectory ON TOP of background/fortress so reticle & dots are crystal clear!
        if (this.isDraggingSling && this.currentBird) {
            this.drawTrajectoryDots(time);
        }

        // 9. Smoke Trails
        this.drawSmokeTrails();

        // 10. Active Flying Birds (with armed ability halo indicator!)
        this.activeFlyingBirds.forEach(b => {
            const bt = b.customData?.birdType;
            const skillArmed = bt && bt !== 'red' && bt !== 'terence' && !b.customData?.abilityUsed && !b.customData?.collided;
            if (skillArmed) {
                this.ctx.save();
                this.ctx.strokeStyle = `rgba(250, 204, 21, ${(0.35 + 0.25 * Math.sin(time * 10)).toFixed(2)})`;
                this.ctx.lineWidth = 2.5;
                this.ctx.setLineDash([5, 4]);
                this.ctx.beginPath();
                this.ctx.arc(b.position.x, b.position.y, (b.customData?.radius || 18) + 8, time * 2, time * 2 + Math.PI * 2);
                this.ctx.stroke();
                this.ctx.restore();
            }
            window.spriteRenderer.drawBird(this.ctx, b, time, 'flying');
        });

        // 11. Current Slingshot Bird, Hopping Bird & Reserve Queue
        if (this.currentBird) {
            let customScale = null;
            if (this.birdLandingSquash) {
                const sqElapsed = performance.now() - this.birdLandingSquash.startTime;
                if (sqElapsed < this.birdLandingSquash.duration) {
                    const p = sqElapsed / this.birdLandingSquash.duration;
                    const sq = Math.sin(p * Math.PI) * (1 - p) * 0.32;
                    customScale = { x: 1 + sq, y: 1 - sq };
                } else {
                    this.birdLandingSquash = null;
                }
            }
            window.spriteRenderer.drawBird(this.ctx, this.currentBird, time, this.isDraggingSling ? 'dragging' : 'idle', customScale);
        }
        this.drawHoppingBird(time);
        this.drawReserveBirdsOnGround(time);

        // 12. Front Slingshot Fork Prong & Near Elastic Band (True 3D Fork Depth!)
        window.spriteRenderer.drawSlingshotFront(
            this.ctx,
            SLING_POS,
            pullPos,
            slingBirdRadius,
            this.kingSlingActive
        );

        // 13. Debris, Particles & Floating Score Text
        this.drawShockwaveRings();
        this.drawParticles();
        this.drawFloatingScores();

        this.ctx.restore();

        // 14. Screen-Space Ability Hints (Only for Chuck / Blues / Bomb / Matilda!)
        this.drawScreenHints();
    }

    drawFlightPathTrail() {
        if (!this.flightPathTrail || this.flightPathTrail.length < 2) return;
        this.ctx.save();
        this.flightPathTrail.forEach((pt, i) => {
            if (pt.kind === 'ability') {
                // Mid-air ability activation burst ring (classic Angry Birds cloud/star marker)
                this.ctx.strokeStyle = '#0f172a';
                this.ctx.lineWidth = 3.5;
                this.ctx.beginPath();
                this.ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
                this.ctx.stroke();

                this.ctx.strokeStyle = '#fde047';
                this.ctx.lineWidth = 2.2;
                this.ctx.beginPath();
                this.ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
                this.ctx.stroke();
                return;
            }

            // Classic alternating large & small white puff dots with crisp dark outlines
            const stepNum = pt.step !== undefined ? pt.step : i;
            const r = (stepNum % 2 === 0) ? 4.4 : 2.8;
            this.ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
            this.ctx.strokeStyle = 'rgba(15, 23, 42, 0.62)';
            this.ctx.lineWidth = 1.6;
            this.ctx.beginPath();
            this.ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.stroke();
        });
        this.ctx.restore();
    }

    drawTrajectoryDots(time = 0) {
        if (!this.currentBird) return;
        if (this.settings && this.settings.trajectoryGuide === false) return;

        const stretch = Vector.sub(SLING_POS, this.currentBird.position);
        const dist = Math.hypot(stretch.x, stretch.y);

        // If inside safe cancel zone or pulled forward, show gentle cancel indicator
        if (dist <= 20 || stretch.x <= 10) {
            if (dist > 5) {
                this.ctx.save();
                this.ctx.font = '800 16px "Fredoka", sans-serif';
                this.ctx.fillStyle = '#cbd5e1';
                this.ctx.strokeStyle = '#0f172a';
                this.ctx.lineWidth = 3.5;
                this.ctx.textAlign = 'center';
                this.ctx.strokeText('↺ 松手取消发射', SLING_POS.x, SLING_POS.y - 54);
                this.ctx.fillText('↺ 松手取消发射', SLING_POS.x, SLING_POS.y - 54);
                this.ctx.restore();
            }
            return;
        }

        // Exact machine-precision Matter.js integration (matches real bird flight to < 0.001px!)
        const speedFactor = this.kingSlingActive ? LAUNCH_SPEED_KING : LAUNCH_SPEED_NORMAL;
        let vx = stretch.x * speedFactor;
        let vy = stretch.y * speedFactor;
        let simX = this.currentBird.position.x;
        let simY = this.currentBird.position.y;

        const dt = 1000 / 60;
        const gStep = WORLD_GRAVITY_Y * 0.001 * dt * dt;
        const airMul = 1 - BIRD_AIR_FRICTION;
        const birdR = this.currentBird.customData?.radius || 18;
        const hitProbeR = birdR * 0.58;

        const obstacles = [
            ...this.blocks,
            ...this.pigs,
            ...this.tnts,
            ...this.bouncyPads
        ];

        const pathPoints = [{ x: simX, y: simY }];
        const dotPoints = [];
        let impactPt = null;
        let hitTargetType = null;
        const maxSteps = 340;

        for (let i = 1; i <= maxSteps; i++) {
            vx = vx * airMul;
            vy = vy * airMul + gStep;
            simX += vx;
            simY += vy;

            pathPoints.push({ x: simX, y: simY });

            if (i >= 3 && i % 4 === 0) {
                dotPoints.push({ x: simX, y: simY, step: i });
            }

            // 1. Check Ground Impact
            if (simY + hitProbeR >= GROUND_Y) {
                impactPt = { x: simX, y: GROUND_Y - 2 };
                hitTargetType = 'ground';
                break;
            }

            // 2. Check Structure / Pig / TNT / BouncyPad Impact
            if (i >= 4 && simX > SLING_POS.x + 35) {
                const candidates = Query.region(obstacles, {
                    min: { x: simX - hitProbeR, y: simY - hitProbeR },
                    max: { x: simX + hitProbeR, y: simY + hitProbeR }
                });
                if (candidates.length > 0) {
                    const probePts = [
                        { x: simX, y: simY },
                        { x: simX + hitProbeR * 0.85, y: simY },
                        { x: simX, y: simY + hitProbeR * 0.85 },
                        { x: simX, y: simY - hitProbeR * 0.85 }
                    ];
                    let hitBody = null;
                    for (let p = 0; p < probePts.length; p++) {
                        const hits = Query.point(candidates, probePts[p]);
                        if (hits.length > 0) {
                            hitBody = hits[0];
                            break;
                        }
                    }
                    if (hitBody) {
                        impactPt = { x: simX, y: simY };
                        hitTargetType = hitBody.customData?.type || 'block';
                        break;
                    }
                }
            }

            if (simX > WORLD_WIDTH + 60) break;
        }

        this.ctx.save();

        // Layer A: Subtle luminous guide curve underneath dots so full parabola is Effortlessly readable
        if (pathPoints.length > 2) {
            this.ctx.strokeStyle = this.kingSlingActive
                ? 'rgba(253, 224, 71, 0.38)'
                : 'rgba(255, 255, 255, 0.30)';
            this.ctx.lineWidth = 3.2;
            this.ctx.setLineDash([8, 8]);
            this.ctx.lineDashOffset = -time * 26;
            this.ctx.beginPath();
            this.ctx.moveTo(pathPoints[0].x, pathPoints[0].y);
            for (let k = 1; k < pathPoints.length; k++) {
                this.ctx.lineTo(pathPoints[k].x, pathPoints[k].y);
            }
            this.ctx.stroke();
            this.ctx.lineDashOffset = 0;
            this.ctx.setLineDash([]);
        }

        // Layer B: High-contrast Outlined Sling-Scope Trajectory Dots (alternating rhythm!)
        const totalDots = Math.max(1, dotPoints.length);
        dotPoints.forEach((pt, idx) => {
            const progress = idx / totalDots;
            const alpha = Math.max(0.45, 1.0 - progress * 0.42);
            const isMajor = idx % 2 === 0;
            const r = isMajor
                ? Math.max(4.4, 6.6 - progress * 1.8)
                : Math.max(2.9, 4.3 - progress * 1.1);

            // Bold dark cartoon border for 100% visibility against bright sky & clouds
            this.ctx.fillStyle = this.kingSlingActive
                ? `rgba(253, 224, 71, ${alpha})`
                : `rgba(255, 255, 255, ${alpha})`;
            this.ctx.strokeStyle = `rgba(15, 23, 42, ${alpha * 0.92})`;
            this.ctx.lineWidth = 2.2;
            this.ctx.beginPath();
            this.ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.stroke();

            // Warm golden core on major dots
            if (isMajor) {
                this.ctx.fillStyle = this.kingSlingActive
                    ? `rgba(255, 255, 255, ${alpha})`
                    : `rgba(250, 204, 21, ${alpha})`;
                this.ctx.beginPath();
                this.ctx.arc(pt.x, pt.y, r * 0.45, 0, Math.PI * 2);
                this.ctx.fill();
            }
        });

        // Layer C: Pulsing Target Bullseye Reticle at exact predicted impact point!
        if (impactPt) {
            const pulse = 1 + Math.sin(time * 9) * 0.14;
            const isCriticalTarget = hitTargetType === 'pig' || hitTargetType === 'tnt';
            const isBounceTarget = hitTargetType === 'bouncypad';
            const ringColor = isCriticalTarget ? '#ef4444' : isBounceTarget ? '#f43f5e' : '#facc15';
            const ringR = 16 * pulse;

            // Subtle radial target aura so impact ring pops over bright ice or dark volcanic stone
            const auraGrad = this.ctx.createRadialGradient(
                impactPt.x, impactPt.y, 2,
                impactPt.x, impactPt.y, ringR + 10
            );
            auraGrad.addColorStop(0, isCriticalTarget ? 'rgba(239, 68, 68, 0.28)' : 'rgba(250, 204, 21, 0.22)');
            auraGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
            this.ctx.fillStyle = auraGrad;
            this.ctx.beginPath();
            this.ctx.arc(impactPt.x, impactPt.y, ringR + 10, 0, Math.PI * 2);
            this.ctx.fill();

            // Dark outer shadow ring
            this.ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
            this.ctx.lineWidth = 5.5;
            this.ctx.beginPath();
            this.ctx.arc(impactPt.x, impactPt.y, ringR, 0, Math.PI * 2);
            this.ctx.stroke();

            // Bright target ring
            this.ctx.strokeStyle = ringColor;
            this.ctx.lineWidth = 3;
            this.ctx.beginPath();
            this.ctx.arc(impactPt.x, impactPt.y, ringR, 0, Math.PI * 2);
            this.ctx.stroke();

            // Crosshair ticks
            for (let c = 0; c < 4; c++) {
                const ang = c * (Math.PI / 2) + time * 1.4;
                this.ctx.strokeStyle = '#ffffff';
                this.ctx.lineWidth = 2.2;
                this.ctx.beginPath();
                this.ctx.moveTo(impactPt.x + Math.cos(ang) * (ringR - 5), impactPt.y + Math.sin(ang) * (ringR - 5));
                this.ctx.lineTo(impactPt.x + Math.cos(ang) * (ringR + 5), impactPt.y + Math.sin(ang) * (ringR + 5));
                this.ctx.stroke();
            }

            // Bullseye center dot
            this.ctx.fillStyle = '#ffffff';
            this.ctx.strokeStyle = '#0f172a';
            this.ctx.lineWidth = 1.8;
            this.ctx.beginPath();
            this.ctx.arc(impactPt.x, impactPt.y, 4.2, 0, Math.PI * 2);
            this.ctx.fill();
            this.ctx.stroke();
        }

        // Layer D: Crisp HUD Pill Badge showing Pull Power & Launch Angle while aiming
        const powerPct = Math.min(100, Math.round((dist / MAX_STRETCH) * 100));
        const elevDeg = Math.round(Math.atan2(-stretch.y, stretch.x) * (180 / Math.PI));
        const label = `${powerPct}% · ${elevDeg}°`;
        const badgeX = SLING_POS.x;
        const badgeY = SLING_POS.y - 60;
        this.ctx.font = '800 13px "Fredoka", sans-serif';
        const pillW = Math.max(82, this.ctx.measureText(label).width + 20);
        const pillH = 24;
        const rx = badgeX - pillW / 2;
        const ry = badgeY - pillH / 2;

        this.ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
        this.ctx.strokeStyle = powerPct >= 95 ? 'rgba(253, 224, 71, 0.85)' : 'rgba(148, 163, 184, 0.45)';
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        if (typeof this.ctx.roundRect === 'function') {
            this.ctx.roundRect(rx, ry, pillW, pillH, 999);
        } else {
            this.ctx.rect(rx, ry, pillW, pillH);
        }
        this.ctx.fill();
        this.ctx.stroke();

        this.ctx.fillStyle = powerPct >= 95 ? '#fde047' : '#f8fafc';
        this.ctx.textAlign = 'center';
        this.ctx.textBaseline = 'middle';
        this.ctx.fillText(label, badgeX, badgeY + 0.5);

        const skillTips = {
            red: '均衡撞击',
            yellow: '点击加速破木',
            blue: '点击分裂破冰',
            bomb: '爆炸破石',
            matilda: '点击投蛋轰炸',
            terence: '超重贯穿',
            hal: '点击回旋'
        };
        const curType = this.currentBird?.customData?.birdType;
        if (curType && skillTips[curType]) {
            this.ctx.font = '700 11.5px "Fredoka", sans-serif';
            this.ctx.fillStyle = 'rgba(226, 232, 240, 0.9)';
            this.ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
            this.ctx.lineWidth = 2.6;
            this.ctx.strokeText(skillTips[curType], badgeX, ry - 11);
            this.ctx.fillText(skillTips[curType], badgeX, ry - 11);
        }

        this.ctx.restore();
    }

    drawReserveBirdsOnGround(time) {
        const startX = SLING_POS.x - 92; // Neatly lined up at the base of the launcher hillock!
        const ent = this.birdEntranceState;
        const groundBaseY = GROUND_Y - 12;

        if (ent && (ent.phase === 'waiting' || ent.phase === 'anticipating')) {
            const candidateType = ent.birdType;
            const r = this.getBirdRadius(candidateType);

            if (ent.phase === 'waiting') {
                const lookAngle = -0.22;
                const hop = Math.abs(Math.sin(time * 3)) * 3;
                window.spriteRenderer.drawBirdAt(this.ctx, startX, groundBaseY - hop - r, lookAngle, candidateType, r, time, { idle: true });
            } else {
                const squashX = 1.28;
                const squashY = 0.72;
                window.spriteRenderer.drawBirdAt(this.ctx, startX, groundBaseY - (r * squashY), 0, candidateType, r, time, {
                    idle: false,
                    scaleX: squashX,
                    scaleY: squashY
                });
            }

            // Remaining queue birds behind candidate
            this.birdsQueue.slice(1).forEach((birdType, idx) => {
                const bx = startX - (idx + 1) * 44;
                const bRadius = this.getBirdRadius(birdType);
                const hop = Math.abs(Math.sin(time * 3 + idx * 0.7)) * 3.5;
                window.spriteRenderer.drawBirdAt(this.ctx, bx, groundBaseY - hop - bRadius, 0, birdType, bRadius, time, { idle: true });
            });
        } else {
            // Normal queue display (or queue shifting forward while hopping)
            const shiftOffset = ent && ent.phase === 'hopping' ? ent.groundShift : 0;
            const isHopping = ent && ent.phase === 'hopping';

            this.birdsQueue.forEach((birdType, idx) => {
                const bx = (startX - idx * 44) - shiftOffset;
                const r = this.getBirdRadius(birdType);
                const hop = isHopping
                    ? Math.sin(Math.min(1, Math.max(0, 1 - (shiftOffset / 44))) * Math.PI) * 7
                    : Math.abs(Math.sin(time * 3 + idx * 0.7)) * 3.5;

                window.spriteRenderer.drawBirdAt(this.ctx, bx, groundBaseY - hop - r, 0, birdType, r, time, { idle: true });
            });
        }
    }

    drawHoppingBird(time) {
        if (!this.birdEntranceState || this.birdEntranceState.phase !== 'hopping') return;
        const ent = this.birdEntranceState;
        const now = performance.now();
        const elapsed = now - ent.jumpStartTime;
        if (elapsed < 0) return;

        const p = Math.min(1, elapsed / ent.jumpDuration);
        const curX = ent.startX + (ent.targetX - ent.startX) * p;
        const jumpY = Math.sin(p * Math.PI) * 105; // 105px high proud jump!
        const curY = (ent.startY + (ent.targetY - ent.startY) * p) - jumpY;

        // Dynamic forward rotation + tilt
        const rot = Math.sin(p * Math.PI) * 0.32;
        const r = this.getBirdRadius(ent.birdType);

        // Dynamic stretch & squash during jump
        let scaleX = 1.0;
        let scaleY = 1.0;
        if (p < 0.22) {
            // Takeoff stretch
            scaleX = 0.86;
            scaleY = 1.20;
        } else if (p > 0.82) {
            // Landing preparation
            scaleX = 1.12;
            scaleY = 0.90;
        }

        window.spriteRenderer.drawBirdAt(this.ctx, curX, curY, rot, ent.birdType, r, time, {
            idle: false,
            scaleX,
            scaleY,
            flapping: true // flutter wings!
        });
    }

    drawSmokeTrails() {
        this.smokeTrails.forEach(st => {
            this.ctx.fillStyle = `rgba(255, 255, 255, ${st.alpha})`;
            this.ctx.beginPath();
            this.ctx.arc(st.x, st.y, st.radius, 0, Math.PI * 2);
            this.ctx.fill();
        });
    }

    drawShockwaveRings() {
        this.ctx.save();
        for (let i = 0; i < this.debrisEffects.length; i++) {
            const ring = this.debrisEffects[i];
            const alpha = Math.max(0, ring.alpha);
            if (ring.type === 'core_flash') {
                this.ctx.globalCompositeOperation = 'lighter';
                this.ctx.globalAlpha = alpha * 0.72;
                this.ctx.fillStyle = ring.color;
                this.ctx.beginPath();
                this.ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
                this.ctx.fill();
            } else {
                this.ctx.globalCompositeOperation = ring.additive ? 'lighter' : 'source-over';
                this.ctx.strokeStyle = ring.color;
                this.ctx.lineWidth = 4 * alpha;
                this.ctx.globalAlpha = alpha;
                this.ctx.beginPath();
                this.ctx.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
                this.ctx.stroke();
            }
        }
        this.ctx.restore();
    }

    drawParticles() {
        this.ctx.save();
        this.particles.forEach(p => {
            this.ctx.globalAlpha = Math.max(0, p.alpha);
            if (p.type === 'splinter') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = p.color;
                this.ctx.strokeStyle = '#2b1708';
                this.ctx.lineWidth = 1;
                this.ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
                this.ctx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
                this.ctx.restore();
            } else if (p.type === 'shard') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = p.color;
                this.ctx.strokeStyle = '#ffffff';
                this.ctx.lineWidth = 1;
                this.ctx.beginPath();
                this.ctx.moveTo(0, -p.size);
                this.ctx.lineTo(p.size * 0.55, 0);
                this.ctx.lineTo(0, p.size * 0.8);
                this.ctx.lineTo(-p.size * 0.55, 0);
                this.ctx.closePath();
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.restore();
            } else if (p.type === 'stoneChunk') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = p.color;
                this.ctx.strokeStyle = '#1e293b';
                this.ctx.lineWidth = 1.2;
                this.ctx.beginPath();
                this.ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.restore();
            } else if (p.type === 'feather') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = p.color;
                this.ctx.strokeStyle = '#ffffff';
                this.ctx.lineWidth = 0.8;
                this.ctx.beginPath();
                this.ctx.ellipse(0, 0, 7, 3.5, 0.35, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.restore();
            } else if (p.type === 'pigEar') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = '#65a30d';
                this.ctx.strokeStyle = '#1a2e05';
                this.ctx.lineWidth = 1.5;
                this.ctx.beginPath();
                this.ctx.ellipse(0, 0, p.radius * 0.7, p.radius, 0, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.fillStyle = '#365314';
                this.ctx.beginPath();
                this.ctx.ellipse(0, 2, p.radius * 0.35, p.radius * 0.5, 0, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.restore();
            } else if (p.type === 'pigSnout') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = '#84cc16';
                this.ctx.strokeStyle = '#1a2e05';
                this.ctx.lineWidth = 1.6;
                this.ctx.beginPath();
                this.ctx.ellipse(0, 0, p.radius, p.radius * 0.75, 0, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.fillStyle = '#14532d';
                this.ctx.beginPath();
                this.ctx.arc(-p.radius * 0.35, 0, p.radius * 0.22, 0, Math.PI * 2);
                this.ctx.arc(p.radius * 0.35, 0, p.radius * 0.22, 0, Math.PI * 2);
                this.ctx.fill();
                this.ctx.restore();
            } else if (p.type === 'helmet') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.rotate(p.angle || 0);
                this.ctx.fillStyle = '#64748b';
                this.ctx.strokeStyle = '#0f172a';
                this.ctx.lineWidth = 2.2;
                this.ctx.beginPath();
                this.ctx.arc(0, 0, p.radius, Math.PI, Math.PI * 2);
                this.ctx.closePath();
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.restore();
            } else if (p.type === 'star') {
                this.ctx.save();
                this.ctx.translate(p.x, p.y);
                this.ctx.fillStyle = p.color;
                this.ctx.strokeStyle = '#d97706';
                this.ctx.lineWidth = 1.2;
                const r = p.radius;
                this.ctx.beginPath();
                for (let s = 0; s < 8; s++) {
                    const a = (s * Math.PI) / 4;
                    const rad = s % 2 === 0 ? r : r * 0.38;
                    const sx = Math.cos(a) * rad;
                    const sy = Math.sin(a) * rad;
                    if (s === 0) this.ctx.moveTo(sx, sy);
                    else this.ctx.lineTo(sx, sy);
                }
                this.ctx.closePath();
                this.ctx.fill();
                this.ctx.stroke();
                this.ctx.restore();
            } else if (p.type === 'fire_spark') {
                const sz = Math.max(2, Math.round((p.radius || 3) * (0.6 + p.alpha * 0.5)));
                this.ctx.fillStyle = p.color;
                this.ctx.fillRect(Math.round(p.x - sz * 0.5), Math.round(p.y - sz * 0.5), sz, sz);
            } else {
                this.ctx.fillStyle = p.color;
                this.ctx.beginPath();
                this.ctx.arc(p.x, p.y, p.radius || 3, 0, Math.PI * 2);
                this.ctx.fill();
            }
        });
        this.ctx.globalAlpha = 1.0;
        this.ctx.restore();
    }

    drawFloatingScores() {
        this.ctx.save();
        this.floatingTexts.forEach(ft => {
            const sc = ft.scale || 1.0;
            this.ctx.save();
            this.ctx.translate(ft.x, ft.y);
            this.ctx.scale(sc, sc);
            this.ctx.font = '900 24px "Fredoka", Impact, sans-serif';
            this.ctx.fillStyle = ft.color;
            this.ctx.strokeStyle = '#09090b';
            this.ctx.lineWidth = 4;
            this.ctx.globalAlpha = Math.max(0, ft.alpha);
            this.ctx.textAlign = 'center';
            this.ctx.strokeText(ft.text, 0, 0);
            this.ctx.fillText(ft.text, 0, 0);
            this.ctx.restore();
        });
        this.ctx.restore();
    }

    drawScreenHints() {
        if (this.activeFlyingBirds.length > 0) {
            const b = this.activeFlyingBirds.find(
                bird =>
                    bird.customData &&
                    ACTIVE_ABILITY_BIRDS.has(bird.customData.birdType) &&
                    !bird.customData.abilityUsed &&
                    !bird.customData.collided
            );
            if (b) {
                const type = b.customData.birdType;
                let text = '';
                if (type === 'yellow') text = '⚡ 点击屏幕 / 按空格：极速小鸟超音速冲刺（破木克星）！';
                else if (type === 'blue') text = '🔵 点击屏幕 / 按空格：分裂鸟一分为三（破冰克星）！';
                else if (type === 'bomb') text = '💣 点击屏幕 / 按空格：炸弹鸟引爆巨型烈焰波！';
                else if (type === 'matilda') text = '🥚 点击屏幕 / 按空格：弹射鸟垂直下蛋并反冲升空！';
                else if (type === 'hal') text = '🟢 点击屏幕 / 按空格：回旋鸟逆风折返，背击偷袭！';

                if (text) {
                    this.ctx.save();
                    this.ctx.font = '800 19px "Fredoka", sans-serif';
                    this.ctx.fillStyle = '#fef08a';
                    this.ctx.strokeStyle = '#0f172a';
                    this.ctx.lineWidth = 4;
                    this.ctx.textAlign = 'center';
                    const vw = this.viewWidth || VIEW_WIDTH;
                    this.ctx.strokeText(text, vw / 2, 54);
                    this.ctx.fillText(text, vw / 2, 54);
                    this.ctx.restore();
                }
            }
        }
    }
}

window.AngryBirdsMaster = AngryBirdsMaster;

// Global bootstrap with fallback if DOM is already ready
if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => {
        window.game = new AngryBirdsMaster();
    });
} else {
    window.game = new AngryBirdsMaster();
}
