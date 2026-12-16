import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import type { MmdStandardMaterial } from "babylon-mmd/esm/Loader/mmdStandardMaterial";
import { pmmAccessoryLighting } from "./pmm-accessory-lighting";

type Mode = "model" | "accessory";
const modes = new WeakMap<object, Mode>();

export function setPmmLightingMode(material: MmdStandardMaterial, mode: Mode): void {
    modes.set(material, mode);
    material.applyAmbientColorToDiffuse = false;
}

// MMD's X shadow pass skips subsets with the reserved diffuse alpha 0.98.
// All other subsets cast independently of the animated accessory opacity.
export function pmmAccessoryCaster(material: { alpha: number } | null): "skip" | "solid" | undefined {
    if (!material || modes.get(material) !== "accessory") return undefined;
    return Math.fround(material.alpha) === Math.fround(0.98) ? "skip" : "solid";
}

/** Include the mode in Babylon's effect key so an X and a PMD can use the same textures. */
export function preparePmmDefines(defines: MaterialDefines, material: object | undefined, custom: boolean): void {
    const mode = material && !custom ? modes.get(material) : undefined;
    if (!mode && !defines.PMM_MODEL && !defines.PMM_ACCESSORY) return;
    if (defines.PMM_MODEL === (mode === "model") && defines.PMM_ACCESSORY === (mode === "accessory")) return;
    const first = defines.PMM_MODEL === undefined;
    defines.PMM_MODEL = mode === "model";
    defines.PMM_ACCESSORY = mode === "accessory";
    if (first) defines.rebuild();
    defines.markAsUnprocessed();
}

// In an MMD scene only the directional light casts shadows. Babylon averages
// visibility over all lights (including the hemisphere). Recover that one term.
// PMM uses a signed dot mapped to the full ramp. Babylon loads the BMP inverted.
export function pmmMaterialLighting(wgsl: boolean, uniformBuffers = true): string {
    const light = (index: number) => wgsl || uniformBuffers ? `light${index}.vLightData` : `vLightData${index}`;
    const rgb = wgsl ? "vec3f" : "vec3";
    const rgba = wgsl ? "vec4f" : "vec4";
    const v = wgsl ? "let" : rgb;
    const f = wgsl ? "let" : "float";
    const ambient = wgsl ? "uniforms.vAmbientColor" : "vAmbientColor";
    const sample = (y: string) => wgsl
        ? `textureSample(toonSampler,toonSamplerSampler,vec2f(0.5,${y})).rgb`
        : `texture2D(toonSampler,vec2(0.5,${y})).rgb`;
    return `
#if defined(PMM_MODEL) || defined(PMM_ACCESSORY)
#ifdef DIRLIGHT0
${v} pmmLightDirection = normalize(-${light(0)}.xyz);
#elif defined(DIRLIGHT1)
${v} pmmLightDirection = normalize(-${light(1)}.xyz);
#else
${v} pmmLightDirection = ${rgb}(0.0,1.0,0.0);
#endif
${f} pmmShadow = clamp(1.0 - (1.0 - aggShadow) * numLights, 0.0, 1.0);
#ifdef PMM_MODEL
${v} pmmBase = clamp(diffuseColor * diffuseBase + ${ambient} + emissiveColor, ${rgb}(0.0), ${rgb}(1.0));
#ifdef TOON_TEXTURE
${f} pmmToonY = clamp(0.5 + 0.5 * dot(normalW, pmmLightDirection), 0.0, 1.0);
${v} pmmRamp = mix(${sample("0.0")}, ${sample("pmmToonY")}, pmmShadow);
#else
${v} pmmRamp = ${rgb}(1.0);
#endif
color = ${rgba}(pmmBase * baseColor.rgb * pmmRamp, color.a);
#endif
${pmmAccessoryLighting(wgsl)}
#endif
`;
}

export function pmmAfterSphere(wgsl: boolean): string {
    // D3D's fixed-function specular highlight is added after modulating textures.
    return `\n#ifdef PMM_MODEL\ncolor = ${wgsl ? "vec4f" : "vec4"}(color.rgb + finalSpecular, color.a);\n#endif\n`;
}
