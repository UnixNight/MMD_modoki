import { expect, test } from "@playwright/test";
import { PNG } from "playwright-core/lib/utilsBundle";
import { existsSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { launchMmdModoki } from "./electron-app.mjs";

// Opt in with MMD_PMM_TAG=before. The MMD distribution and comparison images stay local.
const root = resolve(import.meta.dirname, "../..");
const local = join(root, "local-references");
const tag = process.env.MMD_PMM_TAG;
const filter = process.env.MMD_PMM_SAMPLE?.toLowerCase();
const frames = (process.env.MMD_PMM_FRAMES ?? "0,130,134,300,324,395,502,590,615,700").split(",").map(Number);
test.use({ trace: "off", screenshot: "off" });

// At 615 the half-faded stage used to dither its shadow over the entire
// face. Check a small, flat patch between the eyes and mouth, allowing
// gradients and avoiding a pixel-perfect baseline tied to one GPU.
function faceVariation(png) {
    const { width, height, data } = PNG.sync.read(png);
    let variation = 0, samples = 0;
    for (let y = Math.floor(height * 0.456); y < height * 0.484; ++y) {
        for (let x = Math.floor(width * 0.503); x < width * 0.523; ++x) {
            const green = 4 * (y * width + x) + 1;
            variation += Math.abs(data[green] - data[green + 4]);
            samples++;
        }
    }
    return variation / samples;
}

async function seek(page, frame) {
    const input = page.locator("#current-frame");
    await input.fill(String(frame));
    await input.press("Enter");
    await expect(page.locator("#viewport-seek-current-frame")).toHaveValue(String(frame));
    await page.waitForFunction(() => window.mmdModokiE2e.getFrameGraphPostEffectsState().ready);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

async function pose(page) {
    return page.evaluate(() => {
        const api = window.mmdModokiE2e;
        return {
            frame: Number(document.getElementById("current-frame").value),
            camera: api.getCameraKeyframePose(),
            parent: api.getCameraExternalParent(),
            position: api.getCameraPosition(),
            target: api.getCameraTarget(),
            bones: Array.from({ length: api.getLoadedModelCount() }, (_, model) =>
                Object.fromEntries(["センター", "頭", "左手首", "右手首"].map(name =>
                    [name, api.getModelBoneRenderedPosition(model, name)]))),
        };
    });
}

async function playback(page, key, output) {
    const toggle = page.locator("#viewport-seek-play-toggle");
    await seek(page, 0);
    const start = await pose(page);
    await toggle.click();
    await expect(toggle).toHaveText("⏸");
    // Follow the 30 fps project clock across both camera cuts and the stage fade.
    const stats = await page.evaluate(async targets => {
        const current = document.getElementById("current-frame");
        const samples = [];
        const captures = [];
        const cuts = [];
        const begin = performance.now();
        do {
            await new Promise(requestAnimationFrame);
            const frame = Number(current.value);
            const hair = window.mmdModokiE2e.getModelBoneRenderedPosition(2, "右髪６");
            samples.push({ ms: Math.round(performance.now() - begin), frame, hair });
            const parent = window.mmdModokiE2e.getCameraExternalParent()?.boneName ?? null;
            if (parent !== cuts.at(-1)?.parent) cuts.push({ frame, parent });
            if (frame >= targets[0]) {
                targets.shift();
                captures.push({ frame, png: document.getElementById("render-canvas").toDataURL() });
            }
        } while (document.getElementById("viewport-seek-play-toggle").textContent.trim() === "⏸"
            && performance.now() - begin < 45000);
        const { engine, fps, physicsBackend, isPlaying } = window.mmdModokiDiagnostics.dumpPerformanceSnapshot();
        return { engine, fps, physicsBackend, isPlaying, samples, captures, cuts };
    }, key === "sample" ? [395, 487, 672] : key === "allstar" ? [502] : [134, 324, 590]);
    for (const { frame, png } of stats.captures) {
        await writeFile(join(output, `playing-${frame}.png`), Buffer.from(png.split(",")[1], "base64"));
    }
    delete stats.captures;
    const end = await pose(page);
    await expect(toggle).toHaveText("▶");
    const moved = start.bones.map((bones, i) => Object.entries(bones).some(([name, a]) => {
        const b = end.bones[i][name];
        return a && b && Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 0.001;
    }));
    return { start, end, moved, ...stats };
}

for (const [key, filename, models, accessories] of [
    ["sample", "sample.pmm", 3, 28],
    ["allstar", "sample(AllStar).pmm", 11, 28],
    ["follow_camera", "sample(follow_camera).pmm", 9, 29],
]) {
    if (filter && filter !== key && filter !== filename.toLowerCase()) continue;
    const file = join(local, "mmd-932e", "UserFile", filename);
    test(`MMD 9.32 English project: ${filename}`, async () => {
        test.skip(!tag || !existsSync(file), "Set MMD_PMM_TAG and install the local MMD 9.32 English samples");
        expect(tag).toMatch(/^[\w-][\w.-]*$/);
        expect(frames.every(f => Number.isInteger(f) && f >= 0)).toBe(true);
        test.setTimeout(180_000);
        const output = join(local, "pmm-comparison", tag, key);
        await mkdir(output, { recursive: true });
        const report = { filename, expected: { models, accessories }, dialogs: [], errors: [], console: [], poses: [] };
        const save = () => writeFile(join(output, "report.json"), JSON.stringify(report, null, 2));
        const { app, close, tempDir } = await launchMmdModoki(root);
        try {
            const page = await app.firstWindow();
            page.on("pageerror", e => report.errors.push(e.stack ?? e.message));
            page.on("crash", () => report.errors.push("Renderer crashed"));
            page.on("console", msg => {
                if (["warning", "error"].includes(msg.type()) && report.console.length < 250) {
                    report.console.push(msg.text().slice(0, 2000));
                }
            });
            page.on("dialog", async dialog => {
                report.dialogs.push(dialog.message());
                await dialog.dismiss();
            });
            await page.waitForFunction(() => Boolean(window.mmdModokiE2e));
            await app.evaluate(({ dialog }, path) => {
                dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
            }, file);
            await page.locator('.app-menu-trigger[data-i18n="menu.file"]').click();
            const start = Date.now();
            await page.locator('[data-menu-command="file.loadProject"]').click();
            const status = page.locator("#status-text");
            await expect(status).toHaveText(/^Project (loaded|load failed)/, { timeout: 90_000 });
            report.loadMs = Date.now() - start;
            report.status = await status.textContent();
            report.toasts = await page.locator(".toast").allTextContents();
            expect(report.status, report.toasts.join("\n")).toContain("Project loaded");
            report.scene = await page.evaluate(() => {
                const p = window.mmdModokiE2e.exportProjectState();
                const shadow = window.mmdModokiE2e.getShadowRuntimeDiagnostics();
                return {
                    selfShadow: shadow.lightSamplingEnabled,
                    shadowMode: shadow.effectiveMode,
                    ground: p.lighting.pmmShadows?.ground,
                    frame: p.scene.currentFrame, timeline: p.scene.timelineTarget,
                    models: p.scene.models.map(m => m.path),
                    accessories: (p.accessories ?? []).map(a => a.path),
                    cameraKeys: p.keyframes.cameraAnimation?.frameNumbers.length,
                    lightKeys: p.keyframes.lightAnimation?.frameNumbers.length,
                    firstLight: p.keyframes.lightAnimation?.colors.slice(0, 3),
                    edge: p.effects.modelEdgeWidth, capture: p.accessories?.[0].pmmScreenCaptureMode,
                    stageOpacity: p.keyframes.accessoryTransformAnimations?.[0]?.opacities,
                    lamp: p.accessories?.[17]?.parentBoneName,
                    additive: p.accessories.filter(a => a.additiveBlend).length,
                    audio: p.assets.audioPath, viewport: p.viewport, physics: p.physics,
                };
            });
            await save();
            await page.locator("#info-model-select").selectOption("__camera__");
            for (const frame of frames) {
                await seek(page, frame);
                const path = join(output, `frame-${String(frame).padStart(4, "0")}.png`);
                await page.locator("#render-canvas").screenshot({ path });
                report.poses.push(await pose(page));
                await save();
            }
            report.playback = await playback(page, key, output);
            if (key === "follow_camera") {
                // Save a separate copy while partially faded. Reopen through the same UI.
                await seek(page, 615);
                const saved = join(output, "roundtrip.mmdproj");
                await app.evaluate(({ dialog }, path) => {
                    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
                    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
                }, saved);
                await page.locator('.app-menu-trigger[data-i18n="menu.file"]').click();
                await page.locator('[data-menu-command="file.saveProject"]').click();
                await expect(status).toHaveText("Project saved");
                await seek(page, 0);
                await page.locator('.app-menu-trigger[data-i18n="menu.file"]').click();
                await page.locator('[data-menu-command="file.loadProject"]').click();
                await expect(status).toHaveText("Project loaded", { timeout: 90_000 });
                await expect(page.locator("#current-frame")).toHaveValue("615");
                const restoredFrame = await page.locator("#render-canvas").screenshot({ path: join(output, "roundtrip-0615.png") });
                report.faceVariation = faceVariation(restoredFrame);
                expect.soft(report.faceVariation).toBeLessThan(3);
                report.restored = await page.evaluate(() => {
                    const p = window.mmdModokiE2e.exportProjectState();
                    return {
                        lights: p.accessories.filter(a => a.additiveBlend).length,
                        mode: p.accessories[0].pmmScreenCaptureMode,
                        opacity: p.keyframes.accessoryTransformAnimations[0].opacities,
                        parent: window.mmdModokiE2e.getCameraExternalParent()?.boneName,
                        shadows: p.lighting.shadowEnabled, physics: p.physics.pmmPhysics,
                        end: p.scene.minimumDurationFrame,
                    };
                });
                expect.soft(report.restored).toEqual({
                    lights: 24, mode: 2, opacity: report.scene.stageOpacity, parent: "頭", end: 733,
                    shadows: true, physics: true,
                });
            }
            report.validation = await page.evaluate(() => window.mmdModokiE2e.getWebGpuValidationDiagnostics());
            expect.soft(report.scene.models).toHaveLength(models);
            expect.soft(report.scene.accessories).toHaveLength(accessories);
            expect.soft(report.scene.capture).toBe(key === "sample" ? 1 : 2);
            expect.soft(report.scene.firstLight.map(c => Math.round(127.5 * c))).toEqual([0, 20, 65]);
            expect.soft(report.scene.lamp).toBe("ﾎﾞｰﾝ04");
            expect.soft(report.scene.additive).toBe(24);
            expect.soft(report.scene.physics.gravityAcceleration).toBeCloseTo(98);
            expect.soft(report.scene.physics.pmmPhysics).toBe(true);
            const tips = report.playback.samples.map(s => s.hair);
            expect.soft(tips.every(p => p && [p.x, p.y, p.z].every(Number.isFinite))).toBe(true);
            expect.soft(tips.some(p => p && tips[0] && Math.abs(p.x - tips[0].x) > 0.1)).toBe(true);
            expect.soft(report.scene.selfShadow).toBe(key !== "sample");
            expect.soft(report.scene.ground).toEqual(key === "follow_camera" ? undefined
                : { brightness: key === "sample" ? 0 : 1, blendEnabled: true });
            if (key === "follow_camera") {
                expect.soft(report.playback.cuts.map(cut => cut.parent)).toEqual([null, "上半身", "頭"]);
                const packed = report.scene.stageOpacity;
                expect.soft(packed.encoding).toBe("f32-b64");
                const bytes = Buffer.from(packed.data, "base64");
                expect.soft([0, 4, 8].map(i => bytes.readFloatLE(i))).toEqual([1, 1, 0]);
                for (const p of report.poses.filter(p => p.frame >= 130)) {
                    expect.soft(p.parent?.boneName).toBe(p.frame < 295 ? "上半身" : "頭");
                }
            }
            expect.soft(report.playback.end.frame).toBe(733);
            expect.soft(report.playback.moved.slice(2)).toEqual(Array(models - 2).fill(true));
            expect.soft(report.validation.messages).toEqual([]);
            expect.soft(report.console.filter(m => /GL_INVALID_OPERATION|Unable to compile effect/.test(m))).toEqual([]);
            expect.soft(report.dialogs).toEqual([]);
            expect(report.errors).toEqual([]);
        } catch (error) {
            report.failure = error.stack;
            throw error;
        } finally {
            try {
                const log = join(tempDir, "user-data", "logs", "dev", "main-dev.log");
                if (existsSync(log)) await copyFile(log, join(output, "main.log"));
                await save();
            } finally {
                await close();
            }
        }
    });
}
