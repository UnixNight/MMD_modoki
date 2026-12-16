import type { MmdModokiProjectFile, ProjectKeyframeBundle, ProjectModelState, ProjectOutputState } from "../types";
import { PmmAssets, type PmmFileAccess } from "./pmm-assets";
import { readPmmScene, type PmmScene } from "./pmm-scene";

type Defaults = Pick<MmdModokiProjectFile, "camera" | "viewport" | "lighting" | "physics" | "effects" | "output">;
type Parent = { model: number; bone: number };
const xyz = ([x, y, z]: number[]) => ({ x, y, z });
const rgb = ([r, g, b]: number[]) => ({ r, g, b });

function outputSettings(scene: PmmScene, defaults?: ProjectOutputState): ProjectOutputState {
    const width = scene.width > 0 ? scene.width : defaults?.width ?? 1920;
    const height = scene.height > 0 ? scene.height : defaults?.height ?? 1080;
    const ratio = [[16, 9], [9, 16], [4, 3], [3, 4], [1, 1]].find(([x, y]) => x * height === y * width);
    const hasRange = scene.start >= 0 && scene.end > scene.start && scene.end <= 9_999_999;
    const size = Math.max(width, height);
    return {
        qualityScale: 1, ...defaults, width, height, lockAspect: false,
        aspectPreset: ratio?.join(":") ?? "viewport",
        sizePreset: [1280, 1920, 2560, 3840, 7680].includes(size) ? String(size) : defaults?.sizePreset ?? "1920",
        playbackLoopEnabled: scene.loop, frameRangeMode: hasRange ? "custom" : "timeline",
        frameStartEnabled: hasRange && !scene.fromCurrentFrame,
        startFrame: hasRange ? scene.start : undefined, endFrame: hasRange ? scene.end : undefined,
    };
}

function sceneTracks(scene: PmmScene): ProjectKeyframeBundle {
    const { camera, light, gravityKeys } = scene;
    return {
        modelAnimations: [],
        cameraAnimation: {
            frameNumbers: camera.map(k => k.frame),
            positions: camera.flatMap(k => k.target), rotations: camera.flatMap(k => k.rotation),
            distances: camera.map(k => k.distance), fovs: camera.map(k => k.fov),
            positionInterpolations: camera.flatMap(k => k.positionCurve),
            rotationInterpolations: camera.flatMap(k => k.rotationCurve),
            distanceInterpolations: camera.flatMap(k => k.distanceCurve),
            fovInterpolations: camera.flatMap(k => k.fovCurve),
        },
        lightAnimation: {
            baseColor: rgb(light[0].color), baseDirection: xyz(light[0].direction),
            frameNumbers: light.map(k => k.frame),
            colors: light.flatMap(k => k.color), directions: light.flatMap(k => k.direction),
        },
        gravityAnimation: gravityKeys.length ? {
            baseAcceleration: gravityKeys[0].acceleration, baseDirection: xyz(gravityKeys[0].direction),
            frameNumbers: gravityKeys.map(k => k.frame),
            accelerations: gravityKeys.map(k => k.acceleration), directions: gravityKeys.flatMap(k => k.direction),
        } : null,
    };
}

/** Build the same editable state as a native project, before clearing the open scene. */
export async function importPmmProject(
    bytes: Uint8Array, path: string, defaults: Defaults, files: PmmFileAccess,
): Promise<{ project: MmdModokiProjectFile; warnings: string[] }> {
    const warnings: string[] = [];
    const assets = new PmmAssets(path, files, warnings);
    const scene = await readPmmScene(bytes, p => assets.legacyModel(p));
    const keyframes = sceneTracks(scene);
    const models = new Map<number, ProjectModelState>();
    for (const model of scene.models) {
        const modelPath = await assets.resolve("model", model.path);
        if (!modelPath) continue;
        // Slots are sparse, and two instances may use exactly the same file.
        const instanceId = `pmm-${model.slot}`;
        models.set(model.slot, {
            // A disabled mesh stays hidden even when its visibility track turns back on.
            // Use the registered keys instead of the transient PMM checkbox.
            path: modelPath, instanceId, visible: true, castsShadow: model.castsShadow,
            motionImports: [], renderOrder: model.renderOrder,
        });
        keyframes.modelAnimations.push({ modelInstanceId: instanceId, modelPath, animation: model.animation });
    }

    const tables = new Map(scene.models.map(m => [m.slot, m.bones]));
    const missingParents = new Set<number>();
    function resolveParent(link: Parent) {
        const model = models.get(link.model);
        const bone = tables.get(link.model)?.[link.bone];
        if (model && bone) return { id: model.instanceId, path: model.path, bone };
        if (link.model >= 0) missingParents.add(link.model);
        return { id: null, path: null, bone: null };
    }

    keyframes.modelExternalParents = [];
    for (const model of scene.models) {
        const child = models.get(model.slot);
        if (!child || !model.parents.length) continue;
        const keys = model.parents.filter((k, i, all) => model.bones[k.childBone]
            && (i === 0 || k.frame !== all[i - 1].frame));
        if (keys.length < model.parents.length) warnings.push("Some model parent links could not be represented");
        const links = keys.map(resolveParent);
        keyframes.modelExternalParents.push({
            modelInstanceId: child.instanceId, modelPath: child.path, frameNumbers: keys.map(k => k.frame),
            childBoneNames: keys.map(k => model.bones[k.childBone]),
            parentModelInstanceIds: links.map(p => p.id), parentModelPaths: links.map(p => p.path),
            parentBoneNames: links.map(p => p.bone),
        });
    }
    const cameraLinks = scene.camera.map(k => resolveParent(k.parent));
    if (cameraLinks.some(link => link.id)) {
        keyframes.cameraExternalParents = {
            frameNumbers: scene.camera.map(k => k.frame), modelInstanceIds: cameraLinks.map(p => p.id),
            modelPaths: cameraLinks.map(p => p.path), boneNames: cameraLinks.map(p => p.bone),
        };
    }
    if (scene.camera.some(k => k.orthographic)) warnings.push("Orthographic camera keys use perspective");
    if (scene.shadowKeys) warnings.push("Animated MMD self-shadow settings were skipped");
    if (scene.gravity.noise || scene.gravityKeys.some(k => k.noise)) warnings.push("Gravity noise was skipped");

    const accessories: MmdModokiProjectFile["accessories"] = [];
    keyframes.accessoryTransformAnimations = [];
    for (const accessory of scene.accessories.sort((a, b) => a.order - b.order)) {
        const accessoryPath = await assets.resolve("accessory", accessory.path);
        if (!accessoryPath) continue;
        const { keys } = accessory;
        let current = keys[0];
        for (const key of keys) {
            if (key.frame > scene.currentFrame) break;
            current = key;
        }
        const link = resolveParent(current.parent);
        if (keys.some(k => k.parent.model !== current.parent.model || k.parent.bone !== current.parent.bone)) {
            warnings.push("Accessory parenting was fixed at the saved frame");
        }
        if (keys.some(k => k.visibility > 1)) warnings.push("Accessory opacity was reduced to visibility");
        const visible = (v: number) => (v & 1) === 1 && (v >> 1) < 100;
        accessories.push({
            path: accessoryPath, visible: visible(current.visibility), castsShadow: current.shadow,
            parentModelInstanceId: link.id, parentModelPath: link.path, parentBoneName: link.bone,
            transform: { position: xyz(current.position), rotationDeg: xyz(current.rotation), scale: current.scale },
        });
        keyframes.accessoryTransformAnimations.push({
            frameNumbers: keys.map(k => k.frame), positions: keys.flatMap(k => k.position),
            rotations: keys.flatMap(k => k.rotation), scales: keys.map(k => k.scale),
            visibles: keys.map(k => Number(visible(k.visibility))), baseVisible: visible(keys[0].visibility),
        });
    }
    if (missingParents.size) warnings.push("Some parent models or bones were missing");

    const active = models.get(scene.selected) ?? models.values().next().value;
    const video = scene.video ? await assets.resolve("video", scene.video) : null;
    const image = !video && scene.image ? await assets.resolve("image", scene.image) : null;
    const audioPath = scene.audio ? await assets.resolve("audio", scene.audio) : null;
    const project: MmdModokiProjectFile = {
        format: "mmd_modoki_project", version: 2, savedAt: new Date().toISOString(),
        scene: {
            models: [...models.values()], materialMode: "mmd-standard", renderOrderMode: "mmd-fixed",
            activeModelInstanceId: active?.instanceId ?? null, activeModelPath: active?.path ?? null,
            currentFrame: scene.currentFrame, timelineTarget: scene.cameraMode || !active ? "camera" : "model",
            playbackSpeed: 1,
        },
        assets: { cameraVmdPath: null, audioPath },
        accessories, keyframes, output: outputSettings(scene, defaults.output),
        camera: defaults.camera, effects: defaults.effects,
        lighting: { ...defaults.lighting, ...xyz(scene.light[0].direction), lightColor: rgb(scene.light[0].color) },
        physics: {
            ...defaults.physics, enabled: scene.physics !== 0, floorCollisionEnabled: scene.floor,
            gravityAcceleration: scene.gravity.acceleration, gravityDirection: xyz(scene.gravity.direction),
        },
        viewport: {
            ...defaults.viewport, groundVisible: scene.grid, skydomeVisible: false,
            backgroundBlack: scene.black, backgroundDisplayMode: scene.black ? "black" : "white",
            backgroundVideoPath: video, backgroundImagePath: image, backgroundMediaVisible: Boolean(video || image),
        },
    };
    return { project, warnings: [...new Set(warnings)] };
}
