import { describe, expect, it, vi } from "vitest";
import { makePmdFixture, makePmmFixture } from "../../test/fixtures/pmm";
import type { MmdModokiProjectFile } from "../types";
import { pmmAssetCandidates } from "./pmm-assets";
import { importPmmProject } from "./pmm-import";
import { readPmmModel } from "./pmm-model";
import { PmmReader } from "./pmm-reader";
import { deserializeCameraTrack } from "./project-codec";

const defaults = {
    camera: {}, lighting: { intensity: 1 }, viewport: {}, physics: {}, effects: { dofEnabled: false },
} as MmdModokiProjectFile;

function files() {
    return {
        fileExists: vi.fn(async () => true),
        readBinaryFile: vi.fn(async () => makePmdFixture()),
    };
}

describe("PMM project conversion", () => {
    it("restores native camera, light, gravity and accessory keys alongside the active model", async () => {
        const disk = files();
        const source = makePmmFixture({ modelPath: "モデル\\試験.pmx", accessoryPath: "prop.x" });
        const { project, warnings } = await importPmmProject(source, "C:\\work\\test.PMM", defaults, disk);
        expect(disk.readBinaryFile).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
        expect(project.output).toMatchObject({ width: 1280, height: 720, startFrame: 0, endFrame: 30,
            frameRangeMode: "custom", frameStartEnabled: true });
        expect(project.scene).toMatchObject({
            currentFrame: 12, activeModelPath: "C:/work/モデル/試験.pmx",
            activeModelInstanceId: "pmm-0", timelineTarget: "model",
        });
        const keys = project.keyframes;
        expect(keys.modelAnimations[0].modelInstanceId).toBe(project.scene.activeModelInstanceId);
        const camera = deserializeCameraTrack(keys.cameraAnimation);
        expect([...camera.frameNumbers]).toEqual([0, 12]);
        expect([...camera.distances]).toEqual([-40, -30]);
        expect([...camera.fovs]).toEqual([30, 42]);
        expect([...camera.positions]).toEqual([0, 10, 0, 5, 8, 1]);
        expect([...camera.rotations]).toEqual([0, 0, 0, 0.25, -0.5, 0]);
        expect([...camera.fovInterpolations.slice(0, 4)]).toEqual([17, 90, 25, 110]);
        expect(keys.lightAnimation.colors).toEqual([1, 1, 1, 0.5, 0.75, 1]);
        expect(keys.lightAnimation.directions).toEqual([-0.5, -1, 0.5, 0, -1, 0]);
        expect(keys.gravityAnimation.frameNumbers).toEqual([0, 12]);
        expect(keys.gravityAnimation.accelerations[1]).toBe(6);
        expect(project.accessories[0]).toMatchObject({
            path: "C:/work/prop.x", parentModelInstanceId: "pmm-0", parentBoneName: "センター",
            transform: { scale: 2, position: { x: 4, y: 5, z: 6 } },
        });
        expect(keys.accessoryTransformAnimations[0].rotations[5]).toBeCloseTo(90);
    });

    it("obtains legacy table sizes from the original PMD, including its base morph", async () => {
        const disk = files();
        const { project } = await importPmmProject(makePmmFixture({ legacy: true }), "/a/s.pmm", defaults, disk);
        expect(disk.readBinaryFile).toHaveBeenCalledWith("/a/fixture.pmd");
        const animation = project.keyframes.modelAnimations[0].animation;
        expect(animation.movableBoneTracks[0].frameNumbers).toEqual([0, 12, 30]);
        expect(animation.morphTracks[1]).toMatchObject({ name: "表情テスト", weights: [0, 0.75] });
        expect(animation.propertyTrack.ikBoneNames).toEqual(["左足ＩＫ"]);
        expect(project.keyframes.cameraAnimation.fovs).toEqual([30, 42]);
        expect(project.scene.currentFrame).toBe(12);
    });

    it("distinguishes copies of the same PMX by slot and resolves a forward parent link", async () => {
        const block = (bytes: Uint8Array) => {
            const reader = new PmmReader(bytes);
            reader.skip(55);
            readPmmModel(reader);
            return bytes.slice(55, reader.offset);
        };
        const source = makePmmFixture();
        const child = block(makePmmFixture({ withParent: true }));
        const parent = block(source);
        parent[0] = 9;
        const header = source.slice(0, 55);
        header[53] = 9;
        header[54] = 2;
        const data = Buffer.concat([header, child, parent, source.subarray(55 + parent.length), Buffer.from([9, 0, 0, 0, 0])]);
        const disk = files();
        const { project, warnings } = await importPmmProject(data, "/a/s.pmm", defaults, disk);
        expect(warnings).toEqual([]);
        expect(disk.fileExists).toHaveBeenCalledTimes(1);
        expect(project.scene.activeModelInstanceId).toBe("pmm-9");
        expect(project.keyframes.modelAnimations.map(m => m.modelInstanceId)).toEqual(["pmm-0", "pmm-9"]);
        expect(project.keyframes.modelExternalParents[0]).toMatchObject({
            modelInstanceId: "pmm-0", frameNumbers: [0, 30], parentModelInstanceIds: ["pmm-9", null],
            childBoneNames: ["センター", "センター"], parentBoneNames: ["左足ＩＫ", null],
        });
    });

    it("offers relinking, skips missing modern models and requires the legacy model", async () => {
        const disk = { ...files(), fileExists: async () => false };
        const locate = vi.fn(async () => "/fixed/model.pmx");
        const result = await importPmmProject(makePmmFixture(), "/a/s.pmm", defaults, { ...disk, locate });
        expect(locate).toHaveBeenCalledWith("fixture.pmx", ["pmx", "pmd"]);
        expect(result.project.scene.models[0].path).toBe("/fixed/model.pmx");
        const skipped = await importPmmProject(makePmmFixture(), "/a/s.pmm", defaults, disk);
        expect(skipped.project.scene.timelineTarget).toBe("camera");
        expect(skipped.project.keyframes.modelAnimations).toEqual([]);
        expect(skipped.warnings[0]).toContain("fixture.pmx");
        await expect(importPmmProject(makePmmFixture({ legacy: true }), "/a/s.pmm", defaults, disk))
            .rejects.toThrow("requires the original model");
    });

    it("resolves a VAC mesh relative to the descriptor and takes the transform from PMM", async () => {
        const source = makePmmFixture({ accessoryPath: "props/prop.vac" });
        const disk = files();
        disk.readBinaryFile.mockResolvedValue(new TextEncoder().encode("Prop\r\nshapes/prop.x\r\n4.0\r\n"));
        const { project } = await importPmmProject(source, "/a/s.pmm", defaults, disk);
        expect(disk.readBinaryFile).toHaveBeenCalledWith("/a/props/prop.vac");
        expect(project.accessories[0]).toMatchObject({ path: "/a/props/shapes/prop.x", transform: { scale: 2 } });
    });

    it("relocates UserFile references and never probes network shares or URLs", async () => {
        const path = "D:\\Moved\\UserFile\\Scenes\\dance.pmm";
        expect(pmmAssetCandidates(path, "C:\\Old\\UserFile\\Model\\actor.pmx")[0])
            .toBe("D:/Moved/UserFile/Model/actor.pmx");
        const disk = files();
        const source = makePmmFixture({ modelPath: "\\\\server\\share\\a.pmx", accessoryPath: "https://host/a.x" });
        const { warnings } = await importPmmProject(source, path, defaults, disk);
        expect(disk.fileExists).not.toHaveBeenCalled();
        expect(warnings).toHaveLength(2);
    });

    it("rejects corrupt or unsupported projects before using their asset paths", async () => {
        const disk = files();
        const good = makePmmFixture();
        const badCount = good.slice();
        new DataView(badCount.buffer).setInt32(55 + 1 + 5 + 8 + 256 + 1, 0x7fffffff, true);
        const badSignature = good.slice();
        badSignature[23] = 51;
        for (const data of [badCount, badSignature, good.slice(0, 40), good.slice(0, -2)]) {
            await expect(importPmmProject(data, "/a/s.pmm", defaults, disk)).rejects.toThrow(/PMM/);
        }
        expect(disk.fileExists).not.toHaveBeenCalled();
    });
});
