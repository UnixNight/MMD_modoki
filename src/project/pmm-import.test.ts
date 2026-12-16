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
    it.each([0, 1, 2, 3])("handles PMM screen capture mode %i", async mode => {
        const data = Buffer.from(makePmmFixture({ legacy: true, accessoryPath: "stage.x" }));
        data.writeInt32LE(mode, data.length - 4); // PMM 0001 / no extensions
        const { project } = await importPmmProject(data, "/a/s.pmm", defaults, files());
        expect(project.accessories[0].pmmScreenCaptureMode).toBe(mode === 1 || mode === 2 ? mode : undefined);
    });

    it("restores native camera, light, gravity and accessory keys alongside the active model", async () => {
        const disk = files();
        const source = makePmmFixture({ modelPath: "モデル\\試験.pmx", accessoryPath: "prop.x" });
        const { project, warnings } = await importPmmProject(source, "C:\\work\\test.PMM", defaults, disk);
        expect(disk.readBinaryFile).not.toHaveBeenCalled();
        expect(warnings).toEqual([]);
        expect(project.output).toMatchObject({ width: 1280, height: 720, startFrame: 0, endFrame: 30,
            frameRangeMode: "custom", frameStartEnabled: true });
        expect(project.scene).toMatchObject({
            currentFrame: 12, minimumDurationFrame: 30, activeModelPath: "C:/work/モデル/試験.pmx",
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
        expect(project.lighting.pmmLighting).toBe(true);
        expect(project.lighting).toMatchObject({ x: 0, y: -1, z: 0, lightColor: { r: 1, g: 1.5, b: 2 } });
        expect(keys.lightAnimation.baseColor).toEqual({ r: 2, g: 2, b: 2 });
        expect(keys.lightAnimation.colors).toEqual([2, 2, 2, 1, 1.5, 2]);
        expect(keys.lightAnimation.directions).toEqual([-0.5, -1, 0.5, 0, -1, 0]);
        expect(keys.gravityAnimation.frameNumbers).toEqual([0, 12]);
        expect(project.physics.gravityAcceleration).toBe(60);
        expect(project.physics.pmmPhysics).toBe(true);
        expect(keys.gravityAnimation.baseAcceleration).toBeCloseTo(98);
        expect(keys.gravityAnimation.accelerations[0]).toBeCloseTo(98);
        expect(keys.gravityAnimation.accelerations[1]).toBe(60);
        expect(project.accessories[0]).toMatchObject({
            path: "C:/work/prop.x", parentModelInstanceId: "pmm-0", parentBoneName: "センター",
            transform: { scale: 2, position: { x: 4, y: 5, z: 6 } },
        });
        expect(keys.accessoryTransformAnimations[0].rotations[5]).toBeCloseTo(90);
    });

    it("counts the PMD base morph for PMM 0001 parsing but only binds expression tracks", async () => {
        const disk = files();
        const { project } = await importPmmProject(makePmmFixture({ legacy: true }), "/a/s.pmm", defaults, disk);
        expect(disk.readBinaryFile).toHaveBeenCalledWith("/a/fixture.pmd");
        expect(project.physics.gravityAcceleration).toBeCloseTo(98);
        const animation = project.keyframes.modelAnimations[0].animation;
        expect(animation.movableBoneTracks[0].frameNumbers).toEqual([0, 12, 30]);
        expect(animation.morphTracks).toEqual([{ name: "表情テスト", frameNumbers: [0, 12], weights: [0, 0.75] }]);
        expect(animation.propertyTrack.ikBoneNames).toEqual(["左足ＩＫ"]);
        expect(project.keyframes.cameraAnimation.fovs).toEqual([30, 42]);
        expect(project.scene.currentFrame).toBe(12);
    });

    it.each([false, true])("chooses a lamp parent from visible keys (initially visible = %s)", async initiallyVisible => {
        const data = Buffer.from(makePmmFixture({ accessoryPath: "lamp.x" }));
        // As in MMD's sample, the lamp changes parent on the key that shows it.
        const first = data.indexOf("lamp.x") + 256 + 1; // fixed path and render order
        const second = first + 51 + 4 + 4; // initial key, count, additional key ID
        data[first + 12] = Number(initiallyVisible);
        data.writeInt32LE(1, second + 12 + 1 + 4); // second key's parent bone
        data.writeInt32LE(0, second + 51 + 39); // save at frame zero
        const { project, warnings } = await importPmmProject(data, "/a/s.pmm", defaults, files());
        expect(project.accessories[0]).toMatchObject({
            visible: initiallyVisible, parentModelInstanceId: "pmm-0",
            parentBoneName: initiallyVisible ? "センター" : "左足ＩＫ",
        });
        expect(warnings).toEqual(initiallyVisible ? ["Accessory parenting was fixed at the saved frame"] : []);
    });

    it("reads the common PMM 0001 edge width and optional per-model overrides", async () => {
        const source = makePmmFixture({ legacy: true });
        const tail = Buffer.alloc(19); // split + ground shadow + one model flag, common scale, blend, marker, scale
        tail.writeFloatLE(0.75, 9);
        tail[14] = 1;
        const load = async (size: number) => {
            const data = Buffer.concat([source, tail.subarray(0, size)]);
            const { project } = await importPmmProject(data, "/a/s.pmm", defaults, files());
            return project.effects.modelEdgeWidth;
        };
        expect(await load(0)).toBe(1); // original MMD default
        expect(await load(14)).toBe(0.75);
        expect(await load(19)).toBe(0); // explicit zero wins over the common width
    });

    function twoModelProject(selectedScale = 1) {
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
        new DataView(parent.buffer).setFloat32(parent.length - 6, selectedScale, true);
        const header = source.slice(0, 55);
        header[53] = 9;
        header[54] = 2;
        return Buffer.concat([header, child, parent, source.subarray(55 + parent.length), Buffer.from([9, 0, 0, 0, 0])]);
    }

    it("uses the selected model's PMM 0002 edge scale for mixed widths", async () => {
        const { project, warnings } = await importPmmProject(twoModelProject(0.5), "/a/s.pmm", defaults, files());
        expect(project.effects).toMatchObject({ modelEdgeWidth: 0.5, modelEdgeUniformWidthEnabled: false, dofEnabled: false });
        expect(warnings).toContain("Different model edge widths were reduced to the active model's width");
    });

    it("distinguishes copies of the same PMX by slot and resolves a forward parent link", async () => {
        const data = twoModelProject();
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

    it.each([true, false])("retains the accessory additive blend flag, legacy=%s", async legacy => {
        const data = Buffer.from(makePmmFixture({ legacy, accessoryPath: "lamp.x" }));
        // PMM 0001 appends slot flags after the settings. 0002 stores the flag after the current pose.
        const source = legacy ? Buffer.concat([data, Buffer.alloc(9), Buffer.from([1])]) : data;
        if (!legacy) source[source.indexOf("lamp.x") + 256 + 1 + 51 + 4 + 55 + 38] = 1;
        const { project } = await importPmmProject(source, "/a/s.pmm", defaults, files());
        expect(project.accessories[0].additiveBlend).toBe(true);
    });

    it("imports a stage fade without turning off its visibility toggle", async () => {
        const data = Buffer.from(makePmmFixture({ accessoryPath: "stage.x" }));
        const first = data.indexOf("stage.x") + 256 + 1;
        const second = first + 51 + 4 + 4;
        data[second + 12] = 201; // 100% transparent, still visible
        const { project, warnings } = await importPmmProject(data, "/a/s.pmm", defaults, files());
        expect(warnings).toEqual([]);
        expect(project.accessories[0].visible).toBe(true);
        expect(project.keyframes.accessoryTransformAnimations[0]).toMatchObject({
            visibles: [1, 1], opacities: [1, 0], baseOpacity: 1,
        });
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
