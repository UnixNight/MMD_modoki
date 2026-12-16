import { Material } from "@babylonjs/core/Materials/material";

// Babylon 9.2 checks explicit transparency modes before mesh.visibility.
// Retain the original cutout threshold and restore each mode after the fade.
const originalModes = new WeakMap<Material, number>();

export function setAccessoryMaterialFade(materials: readonly Material[], fading: boolean): void {
    for (const material of materials) {
        const mode = material.transparencyMode;
        if (fading) {
            if (mode !== Material.MATERIAL_OPAQUE && mode !== Material.MATERIAL_ALPHATEST) continue;
            originalModes.set(material, mode);
            material.transparencyMode = mode === Material.MATERIAL_ALPHATEST
                ? Material.MATERIAL_ALPHATESTANDBLEND : Material.MATERIAL_ALPHABLEND;
        } else {
            const original = originalModes.get(material);
            if (original === undefined) continue;
            material.transparencyMode = original;
            originalModes.delete(material);
        }
    }
}
