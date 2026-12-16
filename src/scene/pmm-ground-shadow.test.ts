import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Constants } from "@babylonjs/core/Engines/constants";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { MMD_RENDER_ORDER_ALPHA_INDEX_BASE } from "../shared/mmd-render-order";
import { PmmGroundShadow } from "./pmm-ground-shadow";

const settings = { brightness: 0.5, blendEnabled: true };
const direction = new Vector3(-0.5, -1, 0.5);

it.each([true, false])("projects shared skinned geometry before fixed-order models (reverse depth %s)", reverse => {
    const engine = new NullEngine();
    engine.useReverseDepthBuffer = reverse;
    const scene = new Scene(engine);
    const helper = new PmmGroundShadow(scene);
    try {
        const light = new DirectionalLight("light", direction, scene);
        light.diffuse.set(0.25, 0.5, 1);
        const source = CreateBox("model", {}, scene);
        source.skeleton = new Skeleton("rig", "rig", scene);
        source.morphTargetManager = new MorphTargetManager(scene);
        source.position.set(1, 10, 2);
        helper.sync([source, source], settings, direction);
        expect(scene.meshes).toHaveLength(2);
        const shadow = scene.meshes[1];
        expect(shadow.geometry).toBe(source.geometry);
        expect(shadow.skeleton).toBe(source.skeleton);
        expect(shadow.morphTargetManager).toBe(source.morphTargetManager);
        expect(shadow.alphaIndex).toBeLessThan(MMD_RENDER_ORDER_ALPHA_INDEX_BASE);
        expect(shadow.isPickable).toBe(false);
        const material = shadow.material as StandardMaterial;
        expect(material.forceDepthWrite).toBe(true);
        expect(material.depthFunction).toBe(reverse ? Constants.GREATER : Constants.LESS);
        expect(material.alpha).toBe(0.5);
        expect(material.stencil.enabled).toBe(true);
        expect(material.stencil.mask).toBe(material.stencil.funcRef);
        expect(material.stencil.funcMask).toBe(material.stencil.funcRef);
        expect(material.stencil.func).toBe(Constants.NOTEQUAL);
        expect(material.stencil.backFunc).toBe(Constants.NOTEQUAL);
        expect(material.stencil.opStencilDepthPass).toBe(Constants.REPLACE);
        expect(material.stencil.backOpStencilDepthPass).toBe(Constants.REPLACE);
        expect(material.emissiveColor.asArray()).toEqual([0.125, 0.25, 0.5]);
        const point = Vector3.TransformCoordinates(Vector3.Zero(), shadow.getWorldMatrix());
        expect(point.x).toBeCloseTo(-4);
        expect(point.y).toBeCloseTo(0.1);
        expect(point.z).toBeCloseTo(7);
        source.position.y = 4;
        scene.onBeforeRenderObservable.notifyObservers(scene);
        expect(Vector3.TransformCoordinates(Vector3.Zero(), shadow.getWorldMatrix()).x).toBeCloseTo(-1);
        helper.sync([source], { ...settings, blendEnabled: false }, direction);
        expect(scene.meshes).toHaveLength(2);
        expect(material.alpha).toBe(1);
        helper.sync([source], null, direction);
        expect(scene.meshes).toHaveLength(1);
        expect(source.getTotalVertices()).toBeGreaterThan(0);
        expect(scene.skeletons).toContain(source.skeleton);
    } finally {
        helper.dispose();
        scene.dispose();
        engine.dispose();
    }
});

it("keeps disabled projects untouched and follows light and model visibility changes", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const helper = new PmmGroundShadow(scene);
    try {
        const source = CreateBox("model", {}, scene);
        const update = () => scene.onBeforeRenderObservable.notifyObservers(scene);
        helper.sync([source], null, direction);
        expect(scene.meshes).toHaveLength(1);
        helper.sync([source], settings, direction);
        const shadow = scene.meshes[1];
        helper.setDirection(Vector3.Up());
        update();
        expect(shadow.isVisible).toBe(false);
        helper.setDirection(direction);
        source.isVisible = false;
        update();
        expect(shadow.isVisible).toBe(false);
        source.isVisible = true;
        update();
        expect(shadow.isVisible).toBe(true);
        source.dispose();
        update();
        expect(shadow.isDisposed()).toBe(true);
    } finally {
        helper.dispose();
        scene.dispose();
        engine.dispose();
    }
});
