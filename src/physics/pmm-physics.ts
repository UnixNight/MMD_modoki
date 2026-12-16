const STEP_MS = 1000 / 60;
const MAX_STEPS = 10;

type Playback = {
    currentFrameTime: number;
    animationFrameTimeDuration: number;
    timeScale: number;
    isAnimationPlaying: boolean;
    models: readonly { rigidBodyStates: Uint8Array; beforePhysics(frameTime: number): void }[];
};

/**
 * MMD updates the kinematic pose between 60 Hz Bullet steps. A single 30 Hz
 * target leaves the head in its final pose for both steps, stretching hair.
 * Advance only physics models here. Keep the final interval for Babylon's
 * normal scene hooks, so audio, camera and the playback clock advance once.
 */
export function advancePmmPhysics(runtime: Playback, deltaMs: number, step: (ms: number) => void): number {
    if (!runtime.isAnimationPlaying || !Number.isFinite(deltaMs) || deltaMs < 1.5 * STEP_MS) return deltaMs;
    if (!runtime.models.some(model => model.rigidBodyStates.length > 0)) return deltaMs;
    // Avoid another full skeleton evaluation for tiny jitter around a 60 Hz tick.
    // On a long stall bound pose evaluations, leaving Bullet to subdivide time.
    const count = Math.min(MAX_STEPS, Math.round(deltaMs / STEP_MS));
    const interval = Math.max(STEP_MS, deltaMs / MAX_STEPS);
    for (let i = 1; i < count; i++) {
        const frame = Math.min(runtime.animationFrameTimeDuration,
            runtime.currentFrameTime + i * interval * 0.03 * runtime.timeScale);
        for (const model of runtime.models) {
            if (model.rigidBodyStates.length) model.beforePhysics(frame);
        }
        step(interval);
    }
    return deltaMs - (count - 1) * interval;
}
