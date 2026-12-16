import { readPmmModel, type PmmLegacyModel, type PmmModel } from "./pmm-model";
import { MAX_PMM_BYTES, PmmReader } from "./pmm-reader";

function vector(r: PmmReader) { return [r.f32(), r.f32(), r.f32()]; }
function parent(r: PmmReader) { return { model: r.i32(), bone: r.i32() }; }

// Unlike the shared bone/morph tables each global table belongs to one track.
// Recover chronological order even when the slots have gaps or stale links.
function readTrack<T>(r: PmmReader, width: number, read: () => T) {
    const readKey = (slot: number) => {
        const frame = r.frame();
        r.skip(8); // previous, next
        const key = read();
        r.skip(1); // selected
        return { slot, frame, ...key };
    };
    const keys = [readKey(0)];
    const count = r.count(width + 4, 100_000);
    const slots = new Set([0]);
    for (let i = 0; i < count; i++) {
        const slot = r.i32();
        if (slot < 0 || slots.has(slot)) throw new Error("Invalid PMM key ID");
        slots.add(slot);
        keys.push(readKey(slot));
    }
    keys.sort((a, b) => a.frame - b.frame);
    if (keys.some((k, i) => i > 0 && k.frame === keys[i - 1].frame)) throw new Error("Duplicate PMM frame");
    return keys;
}

function readCamera(r: PmmReader, legacy: boolean) {
    const keys = readTrack(r, legacy ? 70 : 78, () => ({
        distance: r.f32(), target: vector(r), rotation: vector(r),
        parent: legacy ? { model: -1, bone: 0 } : parent(r),
        positionCurve: [...r.curve(), ...r.curve(), ...r.curve()],
        rotationCurve: r.curve(), distanceCurve: r.curve(), fovCurve: r.curve(),
        orthographic: Boolean(r.u8()), fov: r.i32(),
    }));
    r.skip(37); // Unregistered viewport state
    return keys;
}

function readAccessory(r: PmmReader, legacy: boolean) {
    const slot = r.u8();
    r.skip(100); // name
    const path = r.string(256);
    const order = r.u8();
    const keys = readTrack(r, 51, () => ({
        visibility: r.u8(), parent: parent(r), position: vector(r),
        rotation: vector(r).map(a => a * 180 / Math.PI), scale: r.f32(), shadow: Boolean(r.u8()),
    }));
    r.skip(38); // Current transform uses a different field order.
    const additive = !legacy && r.u8() === 1;
    return { slot, path, order, keys, additive };
}

function readGravity(r: PmmReader) {
    const acceleration = r.f32();
    r.skip(4); // noise amplitude
    return { acceleration, direction: vector(r), noise: Boolean(r.u8()) };
}

function readShadowTrack(r: PmmReader) {
    // Both values are held until the next key. Distance is MMD's projection
    // scale (UI range = 10000 - distance * 100000), unrelated to Babylon maxZ.
    return readTrack(r, 18, () => ({ mode: r.u8(), distance: r.f32() }));
}

function readSettings(r: PmmReader) {
    const currentFrame = r.frame();
    r.skip(13); // timeline scroll, edit mode, camera follow
    const loop = Boolean(r.u8());
    r.skip(1); // return to start after playback
    const fromCurrentFrame = Boolean(r.u8());
    const start = r.i32(), end = r.i32();
    const audioEnabled = r.u8();
    const audio = r.string(256);
    r.skip(12);
    const video = r.string(256);
    const videoEnabled = r.i32() === 1;
    r.skip(12);
    const image = r.string(256);
    const imageEnabled = Boolean(r.u8());
    r.skip(1);
    const grid = Boolean(r.u8());
    const groundShadowEnabled = Boolean(r.u8());
    r.skip(4); // FPS cap
    const screenCaptureMode = r.i32();
    return { currentFrame, loop, fromCurrentFrame, start, end, grid, groundShadowEnabled, screenCaptureMode,
        audio: audioEnabled ? audio : "", video: videoEnabled ? video : "", image: imageEnabled ? image : "" };
}

function readModernTail(r: PmmReader, modelCount: number) {
    r.skip(4); // accessory split
    const groundShadowBrightness = r.f32();
    const groundShadowBlendEnabled = r.u8() === 1;
    const physics = r.u8();
    const gravity = readGravity(r);
    const gravityKeys = readTrack(r, 34, () => {
        const noise = Boolean(r.u8());
        r.skip(4);
        return { acceleration: r.f32(), direction: vector(r), noise };
    });
    // The View menu switch is independent of the mode on the active key.
    const selfShadowEnabled = Boolean(r.u8());
    const selfShadowDistance = r.f32();
    const selfShadowKeys = readShadowTrack(r);
    r.skip(12); // edge color
    const black = Boolean(r.u8());
    r.skip(8 + 64 + 2); // viewport camera follow, matrix, flags
    const floor = Boolean(r.u8());
    r.skip(4); // jump-to field
    // MMD 9.24+ optionally appends a frame-selection state per model.
    if (r.remaining && r.u8() === 1) r.skip(5 * modelCount);
    return { physics, gravity, gravityKeys, groundShadowBrightness, groundShadowBlendEnabled,
        selfShadowEnabled, selfShadowDistance, selfShadowKeys, black, floor };
}

function readLegacyTail(r: PmmReader, models: PmmModel[], accessories: ReturnType<typeof readAccessory>[], camera: ReturnType<typeof readCamera>) {
    const result: ReturnType<typeof readModernTail> = {
        physics: 0, gravity: { acceleration: 9.8, direction: [0, -1, 0], noise: false },
        gravityKeys: [], groundShadowBrightness: 1, groundShadowBlendEnabled: false,
        selfShadowEnabled: false, selfShadowDistance: 0.01125, selfShadowKeys: [], black: false, floor: true,
    };
    // 0001 grew in stages. Each extension may be absent in older saves.
    const more = () => r.remaining > 0 && r.u8() === 1;
    if (!r.remaining) return result;
    r.skip(4); // accessory split
    result.groundShadowBrightness = r.f32();
    r.skip(models.length); // model blend flags
    for (const accessory of [...accessories].sort((a, b) => a.slot - b.slot)) accessory.additive = r.u8() === 1;
    if (!r.remaining) return result;
    const commonEdgeScale = r.f32();
    for (const model of models) model.edgeScale = commonEdgeScale;
    result.groundShadowBlendEnabled = r.u8() === 1;
    if (!more()) return result;
    // MMD enumerates occupied model slots, independently of draw order.
    const bySlot = [...models].sort((a, b) => a.slot - b.slot);
    for (const model of bySlot) model.edgeScale = r.f32();
    if (!more()) return result;
    result.physics = r.u8();
    result.gravity = readGravity(r);
    if (!more()) return result;
    const mode = r.u8();
    result.selfShadowEnabled = mode !== 0;
    result.selfShadowDistance = r.f32();
    for (const model of bySlot) model.castsShadow = r.u8() === 1;
    // Early saves supplied only the current mode and distance. MMD initializes
    // key zero from those fields, then replaces it if a full track follows.
    result.selfShadowKeys = [{ slot: 0, frame: 0, mode, distance: result.selfShadowDistance }];
    if (!more()) return result;
    result.selfShadowKeys = readShadowTrack(r);
    if (!more()) return result;
    r.skip(12);
    if (!more()) return result;
    result.black = Boolean(r.u8());
    if (!more()) return result;
    const keys = new Map(camera.map(k => [k.slot, k]));
    camera[0].parent = parent(r);
    const count = r.count(12, 100_000);
    for (let i = 0; i < count; i++) {
        const key = keys.get(r.i32());
        const link = parent(r);
        if (key) key.parent = link;
    }
    r.skip(8);
    if (!more()) return result;
    r.skip(66);
    if (!more()) return result;
    result.floor = Boolean(r.u8());
    if (more()) r.skip(models.length);
    return result;
}

export async function readPmmScene(
    bytes: Uint8Array, legacyLayout: (path: string) => Promise<PmmLegacyModel>,
) {
    if (bytes.byteLength > MAX_PMM_BYTES) throw new Error("PMM exceeds the 128 MiB import limit");
    const r = new PmmReader(bytes);
    const signature = r.string(30);
    const legacy = signature === "Polygon Movie maker 0001";
    if (!legacy && signature !== "Polygon Movie maker 0002") {
        throw new Error("Expected a PMM 0001 or 0002 project");
    }
    const width = r.i32(), height = r.i32();
    r.skip(8); // sidebar and current viewport FOV
    const cameraMode = Boolean(r.u8());
    r.skip(legacy ? 5 : 6);
    const selected = r.u8(), count = r.u8();
    if (legacy) r.skip(count * 20);
    const models: PmmModel[] = [];
    for (let i = 0; i < count; i++) {
        let layout: PmmLegacyModel | undefined;
        if (legacy) {
            const start = r.offset;
            r.skip(21);
            layout = await legacyLayout(r.string(256));
            r.seek(start);
        }
        const model = readPmmModel(r, layout);
        if (models.some(m => m.slot === model.slot)) throw new Error("Duplicate PMM model ID");
        models.push(model);
    }
    const camera = readCamera(r, legacy);
    const light = readTrack(r, 37, () => ({ color: vector(r), direction: vector(r) }));
    r.skip(24 + 5); // current light, selected accessory and scroll position
    const accessoryCount = r.u8();
    r.skip(100 * accessoryCount);
    const accessories = Array.from({ length: accessoryCount }, () => readAccessory(r, legacy));
    const settings = readSettings(r);
    const tail = legacy ? readLegacyTail(r, models, accessories, camera) : readModernTail(r, count);
    return { legacy, width, height, cameraMode, selected, models, camera, light, accessories, ...settings, ...tail };
}

export type PmmScene = Awaited<ReturnType<typeof readPmmScene>>;
