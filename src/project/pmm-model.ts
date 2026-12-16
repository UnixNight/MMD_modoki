import type { ProjectSerializedModelAnimation } from "../types";
import type { PmmReader } from "./pmm-reader";

/** PMM 0001 needs the original PMD tables, including the base morph. */
export type PmmLegacyModel = { bones: string[]; morphs: string[]; ikBones: number[] };

export type PmmModel = {
    slot: number;
    path: string;
    bones: string[];
    renderOrder: number;
    edgeScale: number;
    castsShadow: boolean;
    animation: ProjectSerializedModelAnimation;
    parents: { frame: number; childBone: number; model: number; bone: number }[];
};

// MMD x64 key pools (MikuDanceStudio/include/mikudancestudio/model.hpp).
const BONE_KEYS = 600_000;
const MORPH_KEYS = 20_000;
const DISPLAY_KEYS = 1_000;

/**
 * PMM stores a head per name and one shared table of additional, numbered
 * records. Follow next links, not file order. Only index offsets so a large
 * motion does not need another in-memory copy of every key and its curves.
 */
function readKeyTable(
    r: PmmReader, heads: number, width: number, capacity: number,
    visit: (index: number, frame: number) => void,
): void {
    const start = r.offset;
    r.skip(heads * width);
    const count = r.count(4 + width, capacity - heads);
    const offsets = new Map<number, number>();
    for (let i = 0; i < count; i++) {
        const id = r.i32();
        if (id < heads || id >= capacity || offsets.has(id)) throw new Error("Invalid PMM model key ID");
        offsets.set(id, r.offset);
        r.skip(width);
    }
    const end = r.offset;
    for (let index = 0; index < heads; index++) {
        r.seek(start + index * width);
        let lastFrame = -1;
        for (;;) {
            const frame = r.frame();
            if (frame <= lastFrame) throw new Error("Invalid PMM model frame order");
            lastFrame = frame;
            r.skip(4); // Previous link is unused for the head.
            const next = r.i32();
            visit(index, frame);
            if (next === 0) break;
            const offset = offsets.get(next);
            if (offset === undefined) throw new Error("Broken PMM model key chain");
            offsets.delete(next); // Also catches cycles and links shared by two names.
            r.seek(offset);
        }
    }
    if (offsets.size) throw new Error("Unlinked PMM model keys");
    r.seek(end);
}

function readBoneTracks(r: PmmReader, bones: string[], legacy: boolean) {
    // PMM stores translation and all four curves even for stationary bones.
    // Keep them editable without having to open a referenced PMX first.
    const tracks = bones.map(name => ({
        name, frameNumbers: new Array<number>(), positions: new Array<number>(),
        positionInterpolations: new Array<number>(), rotations: new Array<number>(),
        rotationInterpolations: new Array<number>(), physicsToggles: new Array<number>(),
    }));
    readKeyTable(r, bones.length, legacy ? 57 : 58, BONE_KEYS, (index, frame) => {
        const track = tracks[index];
        track.frameNumbers.push(frame);
        track.positionInterpolations.push(...r.curve(), ...r.curve(), ...r.curve());
        track.rotationInterpolations.push(...r.curve());
        track.positions.push(r.f32(), r.f32(), r.f32());
        track.rotations.push(r.f32(), r.f32(), r.f32(), r.f32());
        r.skip(1); // Key selection
        const physicsDisabled = !legacy && Boolean(r.u8());
        track.physicsToggles.push(physicsDisabled ? 0 : 1);
    });
    return tracks;
}

function readMorphTracks(r: PmmReader, morphs: string[]) {
    const tracks = morphs.map(name => ({ name, frameNumbers: new Array<number>(), weights: new Array<number>() }));
    readKeyTable(r, morphs.length, 17, MORPH_KEYS, (index, frame) => {
        tracks[index].frameNumbers.push(frame);
        tracks[index].weights.push(r.f32());
        r.skip(1);
    });
    return tracks;
}

function readDisplayTrack(r: PmmReader, ikBoneNames: string[], selectors: number[]) {
    const parents: PmmModel["parents"] = [];
    const frameNumbers: number[] = [];
    const visibles: number[] = [];
    const ikStates = ikBoneNames.map(() => new Array<number>());
    const width = 14 + ikBoneNames.length + 8 * selectors.length;
    let activeChild = -1;
    readKeyTable(r, 1, width, DISPLAY_KEYS, (_, frame) => {
        frameNumbers.push(frame);
        visibles.push(r.u8() ? 1 : 0);
        for (const states of ikStates) states.push(r.u8() ? 1 : 0);
        let firstChild = -1;
        for (const childBone of selectors) {
            const model = r.i32();
            const bone = r.i32();
            if (childBone < 0 || model < 0) continue; // Empty selector, no parent or ground.
            if (firstChild < 0) firstChild = childBone;
            parents.push({ frame, childBone, model, bone });
        }
        if (activeChild >= 0 && firstChild < 0) {
            parents.push({ frame, childBone: activeChild, model: -1, bone: 0 });
        }
        activeChild = firstChild;
        r.skip(1);
    });
    return { propertyTrack: { frameNumbers, visibles, ikBoneNames, ikStates }, parents };
}

export function readPmmModel(r: PmmReader, legacy?: PmmLegacyModel): PmmModel {
    const slot = r.u8();
    const name = legacy ? r.string(20) : r.text();
    const englishName = legacy ? "" : r.text();
    const path = r.string(256);
    if (!legacy) r.skip(1); // Display group count, repeated before expansion flags
    const bones = legacy?.bones ?? Array.from({ length: r.count(1 + 58 + 31, 65535) }, () => r.text());
    const morphs = legacy?.morphs ?? Array.from({ length: r.count(1 + 17 + 4, MORPH_KEYS) }, () => r.text());
    // Include the initial key and current state in each minimum byte count.
    const ikBones = legacy?.ikBones ?? Array.from({ length: r.count(4 + 1 + 1, 65535) }, () => r.i32());
    const selectors = legacy ? [] : Array.from({ length: r.count(4 + 8 + 16, bones.length + 1) }, () => r.i32());
    const ikBoneNames = ikBones.map(index => {
        if (bones[index] === undefined) throw new Error("Invalid PMM IK bone index");
        return bones[index];
    });
    const renderOrder = r.u8();
    r.skip(1); // Current display checkbox, independent of the registered visibility keys
    r.skip(5 * 4); // Selected bone and four selected morphs
    r.skip(r.u8() + 8); // Group expansion flags, scroll and last frame
    const movableBoneTracks = readBoneTracks(r, bones, Boolean(legacy));
    const morphTracks = readMorphTracks(r, morphs);
    const { propertyTrack, parents } = readDisplayTrack(r, ikBoneNames, selectors);

    // The current pose is an editor snapshot, separate from registered keys.
    r.skip(bones.length * (legacy ? 34 : 31) + morphs.length * 4 + ikBones.length + selectors.length * 16);
    let edgeScale = 1; // MMD default for PMM 0001 without optional outline settings
    let castsShadow = true;
    if (!legacy) {
        r.skip(1); // Additive blending
        edgeScale = r.f32();
        castsShadow = r.u8() === 1; // Per-model self-shadow, independent of projected ground shadows
        r.skip(1); // Calculation order
    }
    return {
        slot, path, bones, renderOrder, edgeScale, castsShadow, parents,
        animation: { name: name || englishName || "PMM", boneTracks: [], movableBoneTracks, morphTracks, propertyTrack },
    };
}
