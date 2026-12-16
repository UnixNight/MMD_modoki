import { expect, it } from "vitest";
import { MmdPluginMaterial as Glsl } from "babylon-mmd/esm/Loader/Shaders/mmdStandard";
import { MmdPluginMaterial as Wgsl } from "babylon-mmd/esm/Loader/ShadersWGSL/mmdStandard";
import { separateSphereLighting } from "./pmm-sphere-lighting";

it.each([true, false])("guards the sphere lighting expression in the installed shader, WGSL=%s", wgsl => {
    const plugin = wgsl ? Wgsl.prototype : Glsl.prototype;
    const code = plugin.getCustomCode("fragment")?.CUSTOM_FRAGMENT_BEFORE_FOG ?? "";
    const guarded = separateSphereLighting(code, wgsl);
    expect(guarded).toContain("#if defined(APPLY_AMBIENT_COLOR_TO_DIFFUSE) || defined(SPHERE_TEXTURE_BLEND_MODE_ADD)");
    expect(guarded).toMatch(/diffuseBase[^;]*;\s*#endif\s*#ifdef SPHERE_TEXTURE_BLEND_MODE_MULTIPLY/);
    expect(guarded).toContain("color*=sphereReflectionColor;");
});
