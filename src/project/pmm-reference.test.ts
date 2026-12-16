import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readPmmScene } from "./pmm-scene";

// Optional local interoperability checks. Never follow paths embedded in the samples.
const directory = "local-references/pmm-v1";
const metadata = join(directory, "metadata.json");
for (const [name, models, camera, accessories, extraBones] of [
    ["サンプル（きしめん).pmm", 3, 15, 28, 3851],
    ["サンプル（きしめんAllStar).pmm", 11, 15, 29, 24562],
    ["サンプル（カメラ追従).pmm", 9, 5, 29, 19497],
] as const) {
    const file = join(directory, name);
    it.skipIf(!existsSync(file) || !existsSync(metadata))("reads the MMD 9.32 sample " + name, async () => {
        const tables = JSON.parse(readFileSync(metadata, "utf8"));
        const scene = await readPmmScene(readFileSync(file), async path => {
            const table = tables[path.replace(/^.*[\\/]/, "")];
            return { bones: table.bones, morphs: table.morphs, ikBones: table.ik };
        });
        expect(scene.models).toHaveLength(models);
        expect(scene.models.flatMap(m => m.animation.movableBoneTracks)
            .reduce((n, track) => n + track.frameNumbers.length - 1, 0)).toBe(extraBones);
        expect(scene.light).toHaveLength(19);
        expect(scene.camera).toHaveLength(camera);
        expect(scene.accessories).toHaveLength(accessories);
        if (camera === 5) expect(scene.camera.find(k => k.slot === 3)?.parent).toEqual({ model: 7, bone: 3 });
    });
}

const modern = "local-references/pmm-v2/kagamine.pmm";
it.skipIf(!existsSync(modern))("reads a third-party 0002 project without opening its model", async () => {
    const scene = await readPmmScene(readFileSync(modern), async () => { throw new Error("Expected PMM 0002"); });
    expect(scene.models).toHaveLength(1);
    expect(scene.models[0].bones).toHaveLength(104);
    expect(scene.models[0].animation.morphTracks).toHaveLength(17);
    expect(scene.models[0].animation.propertyTrack.ikBoneNames).toHaveLength(5);
    expect(scene.width).toBe(1920);
});
