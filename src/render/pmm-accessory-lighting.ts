// MikuDanceStudio's accessory.cpp uses the X diffuse RGB as ambient, subtracts
// 0.3 from the animated light, and pairs a 0.1 diffuse scale with white light
// of strength 10. Only the specular term keeps the 0.1 scale. Clamp the sum
// before the texture multiplication, including for the live screen texture.
export function pmmAccessoryLighting(wgsl: boolean): string {
    const rgb = wgsl ? "vec3f" : "vec3";
    const rgba = wgsl ? "vec4f" : "vec4";
    const light = wgsl ? "uniforms.toonTextureMultiplicativeColor.rgb" : "toonTextureMultiplicativeColor.rgb";
    return `
#if defined(PMM_ACCESSORY) && defined(TOON_TEXTURE_COLOR)
{
    ${wgsl ? "let" : "float"} pmmAccessoryNdl = max(0.0, dot(normalW, pmmLightDirection));
    ${wgsl ? "let" : rgb} pmmAccessoryIrradiance = ${light} + ${rgb}(pmmAccessoryNdl * pmmShadow - 0.3);
    ${wgsl ? "let" : rgb} pmmAccessoryColor = clamp(diffuseColor * pmmAccessoryIrradiance + emissiveColor, ${rgb}(0.0), ${rgb}(1.0));
    color = ${rgba}(pmmAccessoryColor * baseColor.rgb + finalSpecular * 0.1, color.a);
}
#endif
`;
}
