import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { Scene } from "@babylonjs/core/scene";
import { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";
import { expect, it } from "vitest";
import { pmmAccessoryCaster, pmmMaterialLighting, preparePmmDefines, setPmmLightingMode } from "./pmm-material";

it("reads the directional light with and without WebGL uniform buffers", () => {
    expect(pmmMaterialLighting(false, false)).toContain("-vLightData0.xyz");
    expect(pmmMaterialLighting(false, true)).toContain("-light1.vLightData.xyz");
    expect(pmmMaterialLighting(true)).toContain("-light0.vLightData.xyz");
});

it("keeps the PMM model and X effects distinct and disables them for user shaders and ordinary projects", () => {
    const engine = new NullEngine();
    try {
        const scene = new Scene(engine);
        const model = new MmdStandardMaterial("model", scene);
        const accessory = new MmdStandardMaterial("stage", scene);
        setPmmLightingMode(model, "model");
        setPmmLightingMode(accessory, "accessory");
        model.alpha = accessory.alpha = 0.98;
        expect(pmmAccessoryCaster(model)).toBeUndefined();
        expect(pmmAccessoryCaster({ alpha: 0.98 })).toBeUndefined();
        expect(pmmAccessoryCaster(accessory)).toBe("skip");
        accessory.alpha = 0.5;
        expect(pmmAccessoryCaster(accessory)).toBe("solid");
        const defines = new MaterialDefines();
        preparePmmDefines(defines, model, false);
        expect(defines.toString()).toContain("#define PMM_MODEL");
        expect(defines.toString()).not.toContain("PMM_ACCESSORY");
        defines.markAsProcessed();
        preparePmmDefines(defines, model, false);
        expect(defines.isDirty).toBe(false);
        preparePmmDefines(defines, accessory, false);
        expect(defines.isDirty).toBe(true);
        expect(defines.toString()).toContain("#define PMM_ACCESSORY");
        expect(defines.toString()).not.toContain("PMM_MODEL");
        preparePmmDefines(defines, accessory, true);
        expect(defines.toString()).not.toContain("PMM_");
        preparePmmDefines(defines, model, false);
        preparePmmDefines(defines, {}, false);
        expect(defines.toString()).not.toContain("PMM_");
    } finally {
        engine.dispose();
    }
});
