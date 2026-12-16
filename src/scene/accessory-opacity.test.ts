import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { expect, it } from "vitest";
import { setAccessoryMaterialFade } from "./accessory-opacity";

it("allows mesh opacity to fade opaque and cutout materials without changing their source alpha", () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
        const mesh = new Mesh("stage", scene);
        const modes = [null, Material.MATERIAL_OPAQUE, Material.MATERIAL_ALPHATEST, Material.MATERIAL_ALPHABLEND];
        const materials = modes.map((mode, i) => {
            const material = new StandardMaterial(String(i), scene);
            material.transparencyMode = mode;
            return material;
        });
        materials[3].alpha = 0.75;
        mesh.visibility = 0.5;
        setAccessoryMaterialFade(materials, true);
        expect(materials.every(m => m.needAlphaBlendingForMesh(mesh))).toBe(true);
        expect(materials[2].needAlphaTestingForMesh(mesh)).toBe(true);
        expect(materials[3].alpha).toBe(0.75);
        mesh.visibility = 1;
        setAccessoryMaterialFade(materials, false);
        expect(materials.map(m => m.transparencyMode)).toEqual(modes);
    } finally {
        scene.dispose();
        engine.dispose();
    }
});
