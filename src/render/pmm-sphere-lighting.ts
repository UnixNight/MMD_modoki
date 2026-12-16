// babylon-mmd 1.2 applies diffuseBase to both the lit fragment and its sphere map.
// When PMM material ambient is separate, .sph modulates the already lit color.
// Keep the original expression for additive .spa and the normal editor pipeline.
export function separateSphereLighting(source: string, wgsl: boolean): string {
    const lighting = wgsl
        ? "sphereReflectionColor=vec4f(sphereReflectionColor.rgb*diffuseBase,sphereReflectionColor.a);"
        : "sphereReflectionColor.rgb*=diffuseBase;";
    return source.replace(lighting, `
#if defined(APPLY_AMBIENT_COLOR_TO_DIFFUSE) || defined(SPHERE_TEXTURE_BLEND_MODE_ADD)
${lighting}
#endif
`);
}
