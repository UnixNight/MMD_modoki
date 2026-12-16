import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { loadXIntoScene } from "../x-file-loader";
import { isPmmScreenReference, pmmScreenRect } from "./pmm-screen";

it("recognizes standalone screen.bmp and crops a 4:3 rectangle only in mode 2", () => {
    expect(isPmmScreenReference("tex\\SCREEN.BMP")).toBe(true);
    expect(isPmmScreenReference("other-screen.bmp")).toBe(false);
    expect(isPmmScreenReference("screen.bmp*env.spa")).toBe(false);
    expect(pmmScreenRect(1, 1600, 900)).toEqual({ x: 0, y: 0, w: 1600, h: 900 });
    expect(pmmScreenRect(2, 1600, 900)).toEqual({ x: 200, y: 0, w: 1200, h: 900 });
    expect(pmmScreenRect(2, 800, 800)).toEqual({ x: 0, y: 100, w: 800, h: 600 });
});

it("lights an X floor from above in PMM mode and keeps authored normals", async () => {
    const engine = new NullEngine();
    try {
        const scene = new Scene(engine);
        vi.spyOn(engine, "createCanvas").mockImplementation(() => ({
            getContext: () => ({ fillRect: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }) }),
        }) as unknown as ReturnType<NullEngine["createCanvas"]>);
        const normal = async (pmm: boolean, explicit = "") => {
            const source = `xof 0303txt 0032
            Mesh Floor { 3; 0;0;0;, 0;0;1;, 1;0;0;; 1; 3;0,1,2;; ${explicit} }`;
            const floor = await loadXIntoScene(scene, source, "file:///sample/", undefined, pmm);
            return Array.from(floor.meshes[0].getVerticesData("normal") ?? []).slice(0, 3);
        };
        expect(await normal(true)).toEqual([0, 1, 0]);
        expect(await normal(false)).toEqual([0, -1, 0]);
        expect(await normal(true, "MeshNormals { 1; 1;0;0;; 1; 3;0,0,0;; }")).toEqual([1, 0, 0]);
    } finally {
        engine.dispose();
    }
});

it("shares screen capture between X accessories and releases it with the last mesh", async () => {
    const engine = new NullEngine();
    try {
        const scene = new Scene(engine);
        const canvas = { width: 1600, height: 900 } as HTMLCanvasElement;
        const drawImage = vi.fn();
        const context = { drawImage, fillRect: vi.fn(), createLinearGradient: () => ({ addColorStop: vi.fn() }) };
        vi.spyOn(engine, "createCanvas").mockImplementation((width, height) =>
            ({ width, height, getContext: () => context }) as unknown as ReturnType<NullEngine["createCanvas"]>);
        vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(canvas);
        const frame = vi.spyOn(scene, "getFrameId").mockReturnValue(0);
        const source = `xof 0303txt 0032
        Mesh Screen {
            3; 0;0;0;, 1;0;0;, 0;1;0;; 1; 3;0,1,2;;
            MeshMaterialList { 1; 1; 0;;
                Material { 1;1;1;1;; 0; 0;0;0;; 0;0;0;; TextureFilename { "screen.bmp"; } }
            }
        }`;
        const a = await loadXIntoScene(scene, source, "file:///sample/", 2);
        const b = await loadXIntoScene(scene, source, "file:///sample/", 2);
        expect(a.pmmScreenCaptureMode).toBe(2);
        const screens = () => scene.textures.filter(t => t.name === "screen.bmp");
        expect(screens()).toHaveLength(1);
        frame.mockReturnValue(1);
        engine.endFrame();
        engine.endFrame();
        expect(drawImage).toHaveBeenCalledTimes(1);
        expect(drawImage).toHaveBeenCalledWith(canvas, 200, 0, 1200, 900, 0, 0, 512, 512);
        a.meshes[0].dispose();
        expect(screens()).toHaveLength(1);
        b.meshes[0].dispose();
        expect(screens()).toHaveLength(0);
        frame.mockReturnValue(2);
        engine.endFrame();
        expect(drawImage).toHaveBeenCalledTimes(1);
    } finally {
        engine.dispose();
    }
});
