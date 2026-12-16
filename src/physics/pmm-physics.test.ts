import { expect, it, vi } from "vitest";
import { advancePmmPhysics } from "./pmm-physics";

function playback() {
    return {
        currentFrameTime: 129, animationFrameTimeDuration: 733, timeScale: 1, isAnimationPlaying: true,
        models: [{ rigidBodyStates: new Uint8Array(4), beforePhysics: vi.fn() },
            { rigidBodyStates: new Uint8Array(), beforePhysics: vi.fn() }],
    };
}

it("samples the animated pose halfway through a 30 fps frame without advancing camera or clock", () => {
    const runtime = playback();
    const steps: number[] = [];
    const remaining = advancePmmPhysics(runtime, 1000 / 30, dt => steps.push(dt));
    expect(runtime.models[0].beforePhysics).toHaveBeenCalledExactlyOnceWith(129.5);
    expect(runtime.models[1].beforePhysics).not.toHaveBeenCalled();
    expect(runtime.currentFrameTime).toBe(129);
    expect(steps).toEqual([1000 / 60]);
    expect(remaining).toBeCloseTo(1000 / 60);
});

it("keeps the normal render step for short, paused and unphysical frames", () => {
    const runtime = playback();
    const step = vi.fn();
    for (const dt of [0, 8, 1000 / 60, 16.8]) expect(advancePmmPhysics(runtime, dt, step)).toBe(dt);
    expect(advancePmmPhysics({ ...runtime, isAnimationPlaying: false }, 40, step)).toBe(40);
    expect(advancePmmPhysics({ ...runtime, models: [] }, 40, step)).toBe(40);
    expect(step).not.toHaveBeenCalled();
});

it("respects playback speed and timeline end and bounds work after a stall", () => {
    const runtime = { ...playback(), timeScale: 2, animationFrameTimeDuration: 130 };
    const steps: number[] = [];
    const remaining = advancePmmPhysics(runtime, 500, dt => steps.push(dt));
    expect(runtime.models[0].beforePhysics).toHaveBeenCalledWith(130);
    expect(runtime.models[0].beforePhysics.mock.calls.every(([frame]) => frame <= 130)).toBe(true);
    expect(steps.length).toBeLessThanOrEqual(10);
    expect(steps.reduce((sum, dt) => sum + dt, remaining)).toBeCloseTo(500);
});
