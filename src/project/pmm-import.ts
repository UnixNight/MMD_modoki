import type { MmdModokiProjectFile, ProjectKeyframeBundle, ProjectModelState, ProjectOutputState } from "../types";
import {
    createLightSceneTrack, evaluateSceneKeyframeTrack, interpolateLightSceneValue, serializeLightSceneTrack,
} from "../editor/scene-keyframe-track";
import { PmmAssets, type PmmFileAccess } from "./pmm-assets";
import { readPmmScene, type PmmScene } from "./pmm-scene";

type Defaults = Pick<MmdModokiProjectFile, "camera" | "viewport" | "lighting" | "physics" | "effects" | "output">;
type Parent = { model: number; bone: number };
const xyz = ([x, y, z]: number[]) => ({ x, y, z });
// Map the normalized PMM light to the editor's 0..2 slider scale.
const lightScale = (channel: number) => 2 * Math.min(1, Math.max(0, channel));
const rgb = ([r, g, b]: number[]) => ({ r: lightScale(r), g: lightScale(g), b: lightScale(b) });
// PMM stores the Gravity panel value. MMD scales it by ten in Bullet.
const gravityAcceleration = (value: number) => Math.max(0, Math.min(200, value * 10));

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
    const { camera, gravityKeys } = scene;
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
        gravityAnimation: gravityKeys.length ? {
            baseAcceleration: gravityAcceleration(gravityKeys[0].acceleration), baseDirection: xyz(gravityKeys[0].direction),
            frameNumbers: gravityKeys.map(k => k.frame),
            accelerations: gravityKeys.map(k => gravityAcceleration(k.acceleration)), directions: gravityKeys.flatMap(k => k.direction),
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
    // The UI reapplies static lighting after seeking, so save the same pose as the track.
    const light = createLightSceneTrack({ color: rgb(scene.light[0].color), direction: xyz(scene.light[0].direction) });
    light.keyframes = scene.light.map(k => ({
        frame: k.frame, value: { color: rgb(k.color), direction: xyz(k.direction) },
    }));
    keyframes.lightAnimation = serializeLightSceneTrack(light);
    const savedLight = evaluateSceneKeyframeTrack(light, scene.currentFrame, interpolateLightSceneValue);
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
        // PMM 0001 includes the PMD vertex lookup table as the first morph.
        // babylon-mmd consumes that table when it builds the actual expressions.
        const animation = scene.legacy && /\.pmd$/i.test(modelPath)
            ? { ...model.animation, morphTracks: model.animation.morphTracks.slice(1) }
            : model.animation;
        keyframes.modelAnimations.push({ modelInstanceId: instanceId, modelPath, animation });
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
    // The View menu switch and the timeline's shadow mode are independent.
    // Their distance is a projection parameter, not Babylon's shadow camera maxZ.
    const shadowKeys = scene.selfShadowKeys;
    const shadowEnabled = scene.selfShadowEnabled && (shadowKeys.length !== 1 || shadowKeys[0].mode !== 0);
    if (shadowKeys.some(k => k.mode === 2 || k.distance !== shadowKeys[0].distance)) {
        warnings.push("MMD self-shadow projection and distance use the editor's shadow camera");
    }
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
        // The editor has one static parent. A hidden key can name a different
        // bone before the accessory first appears (e.g. MMD's stage lamps).
        const visibleParent = keys.find(k => k.visibility & 1)?.parent ?? current.parent;
        const changesParent = keys.some(k => (k.visibility & 1) &&
            (k.parent.model !== visibleParent.model || k.parent.bone !== visibleParent.bone));
        const link = resolveParent(changesParent ? current.parent : visibleParent);
        if (changesParent) warnings.push("Accessory parenting was fixed at the saved frame");
        // Bit zero switches visibility. The upper bits store percentage transparency.
        const visible = (v: number) => (v & 1) === 1;
        const opacities = keys.some(k => k.visibility > 1)
            ? keys.map(k => Math.max(0, 100 - (k.visibility >> 1)) / 100)
            : undefined;
        accessories.push({
            path: accessoryPath, visible: visible(current.visibility), castsShadow: current.shadow,
            additiveBlend: accessory.additive || undefined,
            pmmScreenCaptureMode: scene.screenCaptureMode === 1 || scene.screenCaptureMode === 2
                ? scene.screenCaptureMode : undefined,
            parentModelInstanceId: link.id, parentModelPath: link.path, parentBoneName: link.bone,
            transform: { position: xyz(current.position), rotationDeg: xyz(current.rotation), scale: current.scale },
        });
        keyframes.accessoryTransformAnimations.push({
            frameNumbers: keys.map(k => k.frame), positions: keys.flatMap(k => k.position),
            rotations: keys.flatMap(k => k.rotation), scales: keys.map(k => k.scale),
            visibles: keys.map(k => Number(visible(k.visibility))), baseVisible: visible(keys[0].visibility),
            opacities, baseOpacity: opacities?.[0],
        });
    }
    if (missingParents.size) warnings.push("Some parent models or bones were missing");

    const imported = scene.models.filter(model => models.has(model.slot));
    const selected = imported.find(model => model.slot === scene.selected) ?? imported[0];
    const active = selected && models.get(selected.slot);
    const effects = { ...defaults.effects };
    if (selected) {
        // The editor supports one scene-wide multiplier on each material's edge size.
        effects.modelEdgeWidth = Math.max(0, Math.min(2, selected.edgeScale));
        effects.modelEdgeUniformWidthEnabled = false;
        effects.modelEdgeColorOverrideEnabled = false;
        if (imported.some(model => model.edgeScale !== selected.edgeScale)) {
            warnings.push("Different model edge widths were reduced to the active model's width");
        }
    }
    const video = scene.video ? await assets.resolve("video", scene.video) : null;
    const image = !video && scene.image ? await assets.resolve("image", scene.image) : null;
    const audioPath = scene.audio ? await assets.resolve("audio", scene.audio) : null;
    const output = outputSettings(scene, defaults.output);
    const project: MmdModokiProjectFile = {
        format: "mmd_modoki_project", version: 2, savedAt: new Date().toISOString(),
        scene: {
            models: [...models.values()], materialMode: "mmd-standard", renderOrderMode: "mmd-fixed",
            activeModelInstanceId: active?.instanceId ?? null, activeModelPath: active?.path ?? null,
            currentFrame: scene.currentFrame, timelineTarget: scene.cameraMode || !active ? "camera" : "model",
            minimumDurationFrame: output.endFrame, playbackSpeed: 1,
        },
        assets: { cameraVmdPath: null, audioPath },
        accessories, keyframes, output,
        camera: defaults.camera, effects,
        lighting: {
            ...defaults.lighting, ...savedLight.direction, lightColor: savedLight.color,
            pmmLighting: true, intensity: 1, ambientIntensity: 0, temperatureKelvin: 6500,
            shadowEnabled,
            pmmShadows: {
                ground: scene.groundShadowEnabled ? {
                    brightness: scene.groundShadowBrightness, blendEnabled: scene.groundShadowBlendEnabled,
                } : undefined,
                keys: shadowKeys.length > 1
                    ? shadowKeys.map(k => ({ frame: k.frame, enabled: k.mode !== 0 })) : [],
            },
        },
        physics: {
            ...defaults.physics, pmmPhysics: true, enabled: scene.physics !== 0, floorCollisionEnabled: scene.floor,
            gravityAcceleration: gravityAcceleration(scene.gravity.acceleration), gravityDirection: xyz(scene.gravity.direction),
        },
        viewport: {
            ...defaults.viewport, groundVisible: scene.grid, skydomeVisible: false,
            backgroundBlack: scene.black, backgroundDisplayMode: scene.black ? "black" : "white",
            backgroundVideoPath: video, backgroundImagePath: image, backgroundMediaVisible: Boolean(video || image),
        },
    };
    return { project, warnings: [...new Set(warnings)] };
}
