import { describe, expect, it } from "vitest";
import { makePmmFixture } from "../../test/fixtures/pmm";
import { readPmmModel } from "./pmm-model";
import { PmmReader } from "./pmm-reader";
import { deserializeModelAnimation } from "./project-codec";

function modelReader(data: Uint8Array) {
    const reader = new PmmReader(data);
    reader.skip(55); // PMM 0002 header
    return reader;
}

describe("PMM model keyframes", () => {
    it("follows sparse IDs to build editable tracks, preserving curves, physics, IK and visibility", () => {
        const model = readPmmModel(modelReader(makePmmFixture()));
        const animation = deserializeModelAnimation(model.animation, "test");
        if (!animation) throw new Error("Expected a model animation");
        const [center, ik] = animation.movableBoneTracks;
        expect(center.name).toBe("センター");
        expect([...center.frameNumbers]).toEqual([0, 12, 30]);
        expect([...center.positions]).toEqual([0, 0, 0, 3, 2, 1, 6, 0, 0]);
        expect([...center.positionInterpolations.slice(12, 24)]).toEqual([12, 90, 25, 110, 13, 90, 25, 110, 14, 90, 25, 110]);
        expect([...center.rotationInterpolations.slice(4, 8)]).toEqual([15, 90, 25, 110]);
        expect([...center.physicsToggles]).toEqual([1, 0, 1]);
        expect([...ik.frameNumbers]).toEqual([0]);
        expect([...animation.morphTracks[0].weights]).toEqual([0, 0.75]);
        const property = animation.propertyTrack;
        expect([...property.frameNumbers]).toEqual([0, 30]);
        expect([...property.visibles]).toEqual([1, 0]);
        expect(property.ikBoneNames).toEqual(["左足ＩＫ"]);
        expect([...property.getIkState(0)]).toEqual([1, 0]);
    });

    it("ignores the empty outside-parent slot but keeps a subsequent detach", () => {
        const model = readPmmModel(modelReader(makePmmFixture({ withParent: true })));
        expect(model.parents).toEqual([
            { frame: 0, childBone: 0, model: 9, bone: 1 },
            { frame: 30, childBone: 0, model: -1, bone: 0 },
        ]);
    });

    it.each([7, 99])("rejects a cyclic or missing sparse link to slot %i", next => {
        const data = Buffer.from(makePmmFixture());
        // Slot 3 (frame 30) is the last key in the chain 0 → 7 → 3.
        const record = data.indexOf(Buffer.from([3, 0, 0, 0, 30, 0, 0, 0, 7, 0, 0, 0]));
        expect(record).toBeGreaterThan(0);
        data.writeInt32LE(next, record + 12);
        expect(() => readPmmModel(modelReader(data))).toThrow("Broken PMM model key chain");
    });
});
