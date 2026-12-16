import { describe, expect, it } from "vitest";
import { makePmmFixture } from "../../test/fixtures/pmm";
import { readPmmScene } from "./pmm-scene";

const legacyLayout = async () => ({ bones: ["center", "ik"], morphs: ["base", "smile"], ikBones: [1] });

function legacyScene(mode: number, extra = Buffer.alloc(0)) {
    const data = Buffer.from(makePmmFixture({ legacy: true }));
    data[data.length - 9] = 0; // ground shadow off, followed by FPS cap and capture mode
    const tail = Buffer.alloc(49);
    tail.writeFloatLE(1.5, 4); // brightness, then one model's additive flag
    tail.writeFloatLE(1, 9); // common edge scale
    tail[13] = 1; // translucent ground shadow
    tail[14] = 1; // per-model edge scales
    tail.writeFloatLE(1, 15);
    tail[19] = 1; // physics mode and gravity
    tail[42] = 1; // self-shadow extension
    tail[43] = mode;
    tail.writeFloatLE(0.00981, 44);
    tail[48] = 0; // model self-shadow off
    return readPmmScene(Buffer.concat([data, tail, extra]), legacyLayout);
}

describe("PMM shadow settings", () => {
    it("reads ground and self-shadow separately in 0002", async () => {
        const scene = await readPmmScene(makePmmFixture(), legacyLayout);
        expect(scene).toMatchObject({
            groundShadowEnabled: true, groundShadowBrightness: 0.5, groundShadowBlendEnabled: false,
            selfShadowEnabled: true, selfShadowDistance: Math.fround(0.01125),
            selfShadowKeys: [{ slot: 0, frame: 0, mode: 1, distance: Math.fround(0.01125) }],
        });
    });

    it("accepts early 0001 saves without shadow extensions", async () => {
        const scene = await readPmmScene(makePmmFixture({ legacy: true }), legacyLayout);
        expect(scene.groundShadowEnabled).toBe(true);
        expect(scene.selfShadowEnabled).toBe(false);
        expect(scene.selfShadowKeys).toEqual([]);
    });

    it("seeds the initial mode and distance if 0001 ends before the key list", async () => {
        const scene = await legacyScene(2);
        expect(scene).toMatchObject({
            groundShadowEnabled: false, groundShadowBrightness: 1.5, groundShadowBlendEnabled: true,
            selfShadowEnabled: true, selfShadowDistance: Math.fround(0.00981),
            selfShadowKeys: [{ slot: 0, frame: 0, mode: 2, distance: Math.fround(0.00981) }],
        });
        expect(scene.models[0].castsShadow).toBe(false);
    });

    it("preserves keyed modes independently of the 0001 menu switch", async () => {
        const track = Buffer.alloc(1 + 18 + 4 + 4 + 18);
        track[0] = 1; // extension marker
        track.writeInt32LE(7, 9); // next key
        track[13] = 1;
        track.writeFloatLE(0.01125, 14);
        track.writeInt32LE(1, 19); // extra keys
        track.writeInt32LE(7, 23);
        track.writeInt32LE(12, 27);
        track[39] = 2;
        track.writeFloatLE(0.02, 40);
        const scene = await legacyScene(0, track);
        expect(scene.selfShadowEnabled).toBe(false);
        expect(scene.selfShadowKeys).toEqual([
            { slot: 0, frame: 0, mode: 1, distance: Math.fround(0.01125) },
            { slot: 7, frame: 12, mode: 2, distance: Math.fround(0.02) },
        ]);
    });
});
