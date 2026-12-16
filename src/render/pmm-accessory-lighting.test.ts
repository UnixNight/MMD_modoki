import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { pmmAccessoryLighting } from "./pmm-accessory-lighting";

// As in the radiance shader tests, exercise one channel of the actual shader.
// The only vector operation that combines channels is the supplied N dot L.
function shade(wgsl: boolean, diffuse: number, emissive: number, light: number, ndl: number,
    texture = 1, shadow = 1, specular = 0) {
    const source = pmmAccessoryLighting(wgsl);
    expect(source).toContain("#if defined(PMM_ACCESSORY) && defined(TOON_TEXTURE_COLOR)");
    const scalar = source.replace(/^#.*$/gm, "").replace(/\b(?:float|vec3) (?=pmm)/g, "let ");
    const component = (value: number) => value;
    const pixel = (rgb: number, a: number) => ({ rgb, a });
    const tint = { rgb: light };
    return runInNewContext(scalar + "\ncolor", {
        uniforms: { toonTextureMultiplicativeColor: tint }, toonTextureMultiplicativeColor: tint,
        diffuseColor: diffuse, emissiveColor: emissive, baseColor: { rgb: texture }, finalSpecular: specular,
        normalW: ndl, pmmLightDirection: 1, pmmShadow: shadow, color: { a: 0.75 },
        dot: (a: number, b: number) => a * b, max: Math.max,
        clamp: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)),
        vec3: component, vec3f: component, vec4: pixel, vec4f: pixel,
    }) as { rgb: number; a: number };
}

it.each([true, false])("applies white directional lighting and animated X ambient, WGSL=%s", wgsl => {
    expect(shade(wgsl, 0.8, 0.05, 0, 0.8).rgb).toBeCloseTo(0.45);
    expect(shade(wgsl, 0.8, 0.05, 0.6, 0.8, 1, 0).rgb).toBeCloseTo(0.29);
    expect(shade(wgsl, 0.8, 0.05, 0, -0.8).rgb).toBe(0);
});

it.each([true, false])("keeps lamp emission and modulates the screen after clamping, WGSL=%s", wgsl => {
    expect(shade(wgsl, 0, 0.42, 0, -1)).toEqual({ rgb: 0.42, a: 0.75 });
    expect(shade(wgsl, 1, 0.5, 0.9, 1, 0.25, 1, 0.5).rgb).toBeCloseTo(0.3);
});
