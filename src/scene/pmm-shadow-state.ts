import type { ProjectLightingState } from "../types";

export type PmmShadows = NonNullable<ProjectLightingState["pmmShadows"]>;

export function readPmmShadows(lighting: ProjectLightingState): PmmShadows | undefined {
    const data = lighting.pmmShadows;
    if (!lighting.pmmLighting || !data) return undefined;
    const ground = data.ground;
    const keys = Array.isArray(data.keys) ? data.keys
        .filter(k => k && Number.isSafeInteger(k.frame) && k.frame >= 0 && typeof k.enabled === "boolean")
        .map(({ frame, enabled }) => ({ frame, enabled }))
        .sort((a, b) => a.frame - b.frame) : [];
    return {
        ground: ground && Number.isFinite(ground.brightness) ? {
            brightness: Math.max(0, Math.min(2, ground.brightness)), blendEnabled: ground.blendEnabled === true,
        } : undefined,
        keys,
    };
}

export function pmmSelfShadowAt(keys: PmmShadows["keys"], frame: number): boolean {
    let start = 0, end = keys.length;
    while (start < end) {
        const mid = (start + end) >>> 1;
        if (keys[mid].frame <= frame) start = mid + 1;
        else end = mid;
    }
    return keys[start - 1]?.enabled ?? true;
}
