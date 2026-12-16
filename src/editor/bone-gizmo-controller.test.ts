import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { initializeBoneGizmoSystem } from "./bone-gizmo-controller";

it("draws the editor gizmo layers without re-rendering the viewport camera targets", () => {
    const engine = new NullEngine();
    try {
        const scene = new Scene(engine);
        const camera = new FreeCamera("camera", Vector3.Zero(), scene);
        const target = new RenderTargetTexture("scene color", 32, scene);
        const draw = vi.spyOn(target, "render").mockImplementation(() => undefined);
        camera.customRenderTargets.push(target);
        const host = { scene } as Parameters<typeof initializeBoneGizmoSystem>[0];
        initializeBoneGizmoSystem(host);
        const manager = host.boneGizmoManager;
        if (!manager) throw new Error("Gizmo manager was not initialized");
        const overlay = vi.spyOn(manager.utilityLayer.utilityLayerScene, "render");
        const depth = vi.spyOn(manager.keepDepthUtilityLayer.utilityLayerScene, "render");
        scene.render();
        manager.utilityLayer.render();
        expect(overlay).toHaveBeenCalledTimes(2);
        expect(depth).toHaveBeenCalledOnce();
        expect(draw).toHaveBeenCalledOnce();
        expect(camera.customRenderTargets).toEqual([target]);
        manager.dispose();
    } finally {
        engine.dispose();
    }
});
