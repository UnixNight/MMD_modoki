import type { Scene } from "@babylonjs/core/scene";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { logWarn, toLogErrorData } from "../app-logger";

type Mode = 1 | 2;
type Screen = { texture: DynamicTexture; meshes: Set<Mesh> };
const screens = new WeakMap<Scene, Map<Mode, Screen>>();
const size = 512;

export function isPmmScreenReference(name: string | null): boolean {
    return Boolean(name && !name.includes("*") && /(?:^|[\\/])screen\.bmp$/i.test(name.trim()));
}

export function pmmScreenRect(mode: Mode, width: number, height: number) {
    const w = mode === 2 ? Math.min(width, height * 4 / 3) : width;
    const h = mode === 2 ? Math.min(height, width * 3 / 4) : height;
    return { x: (width - w) / 2, y: (height - h) / 2, w, h };
}

function createScreen(scene: Scene, mode: Mode, cache: Map<Mode, Screen>): Screen {
    const engine = scene.getEngine();
    const texture = new DynamicTexture("screen.bmp", size, scene, false, Texture.BILINEAR_SAMPLINGMODE);
    const context = texture.getContext();
    context.fillStyle = "white";
    context.fillRect(0, 0, size, size);
    texture.update(true);
    const meshes = new Set<Mesh>();
    let lastFrame = scene.getFrameId();
    // Babylon submits the completed WebGPU frame before this event, including
    // post effects. A skipped render-loop tick must not replace the last image.
    const observer = engine.onEndFrameObservable.add(() => {
        const frame = scene.getFrameId();
        if (frame === lastFrame || scene.isDisposed) return;
        lastFrame = frame;
        const canvas = engine.getRenderingCanvas();
        if (!canvas?.width || !canvas.height) return;
        if (![...meshes].some(m => m.isEnabled() && m.isVisible && m.visibility > 0)) return;
        const { x, y, w, h } = pmmScreenRect(mode, canvas.width, canvas.height);
        try {
            context.drawImage(canvas, x, y, w, h, 0, 0, size, size);
            texture.update(true);
        } catch (error) {
            engine.onEndFrameObservable.remove(observer);
            logWarn("asset", "PMM screen capture stopped", toLogErrorData(error));
        }
    });
    texture.onDisposeObservable.addOnce(() => {
        engine.onEndFrameObservable.remove(observer);
        cache.delete(mode);
    });
    return { texture, meshes };
}

/** Only PMM projects requesting viewport capture treat screen.bmp as a live texture. */
export function bindPmmScreen(scene: Scene, mode: Mode, meshes: Mesh[], materials: StandardMaterial[]): void {
    const cache = screens.get(scene) ?? new Map<Mode, Screen>();
    screens.set(scene, cache);
    const screen = cache.get(mode) ?? createScreen(scene, mode, cache);
    cache.set(mode, screen);
    for (const material of materials) material.diffuseTexture = screen.texture;
    // .x deletion disposes the mesh hierarchy but leaves its materials alive.
    const owners = meshes.filter(mesh => mesh.material?.hasTexture(screen.texture));
    let remaining = owners.length;
    for (const mesh of owners) {
        screen.meshes.add(mesh);
        mesh.onDisposeObservable.addOnce(() => {
            screen.meshes.delete(mesh);
            if (--remaining === 0) {
                for (const material of materials) {
                    if (material.diffuseTexture === screen.texture) material.diffuseTexture = null;
                }
            }
            if (!screen.meshes.size) screen.texture.dispose();
        });
    }
}
