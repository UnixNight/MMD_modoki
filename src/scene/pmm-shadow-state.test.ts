import { expect, it } from "vitest";
import type { ProjectLightingState } from "../types";
import { pmmSelfShadowAt, readPmmShadows } from "./pmm-shadow-state";

const lighting: ProjectLightingState = {
    x: -0.5, y: -1, z: 0.5, intensity: 1, ambientIntensity: 0, temperatureKelvin: 6500,
    shadowEnabled: true, shadowDarkness: 0.5,
    pmmLighting: true, pmmShadows: {
        ground: { brightness: 5, blendEnabled: true },
        keys: [{ frame: 20, enabled: true }, { frame: 10, enabled: false }, { frame: -1, enabled: false }],
    },
};

it("normalizes only imported shadows and leaves the saved settings unmodified", () => {
    expect(readPmmShadows({ ...lighting, pmmLighting: false })).toBeUndefined();
    expect(readPmmShadows({ ...lighting, pmmShadows: undefined })).toBeUndefined();
    expect(readPmmShadows(lighting)).toEqual({
        ground: { brightness: 2, blendEnabled: true },
        keys: [{ frame: 10, enabled: false }, { frame: 20, enabled: true }],
    });
    expect(lighting.pmmShadows?.keys[0].frame).toBe(20);
});

it("holds the last self-shadow switch across subframes and backward seeks", () => {
    const keys = readPmmShadows(lighting)?.keys ?? [];
    expect([0, 10, 19.99, 20, 500, 15].map(frame => pmmSelfShadowAt(keys, frame)))
        .toEqual([true, false, false, true, true, false]);
    expect(pmmSelfShadowAt([], 0)).toBe(true);
});
