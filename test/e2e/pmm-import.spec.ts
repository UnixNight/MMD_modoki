import { expect, test } from "@playwright/test";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { makePmmFixture } from "../fixtures/pmm";

test("open a PMM, edit its motion, and reopen the native save without overwriting the PMM", async () => {
    const { launchMmdModoki, selectCenterBone, selectTimelineTrack } = await import("./electron-app.mjs");
    const root = resolve(__dirname, "../..");
    const { app, tempDir, close } = await launchMmdModoki(root);
    try {
        const modelPath = "試験.pmx";
        const accessoryPath = "triangle.x";
        await copyFile(join(root, "test/fixtures/external-parent/expression-test.pmx"), join(tempDir, modelPath));
        await copyFile(join(root, "test/fixtures/accessory/simple-triangle.x"), join(tempDir, accessoryPath));
        const source = join(tempDir, "test.PMM");
        const invalid = join(tempDir, "truncated.pmm");
        const native = join(tempDir, "edited.mmdproj");
        const bytes = makePmmFixture({ modelPath, accessoryPath, includeIk: false });
        await writeFile(source, bytes);
        await writeFile(invalid, bytes.subarray(0, 100));

        const page = await app.firstWindow();
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        await page.waitForFunction(() => Boolean(window.mmdModokiE2e));
        const status = page.locator("#status-text");
        const frame = page.locator("#current-frame");
        const selection = page.locator("#info-model-select");
        const x = page.locator('#bone-controls input[data-control-key="tx"]');
        const fileMenu = async (command: string) => {
            await page.locator('.app-menu-trigger[data-i18n="menu.file"]').click();
            await page.locator(`[data-menu-command="${command}"]`).click();
        };
        const open = async (file: string) => {
            await app.evaluate(({ dialog }, path) => {
                dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
            }, file);
            await fileMenu("file.loadProject");
        };

        await open(source);
        await expect(status).toContainText("Project loaded");
        await expect(frame).toHaveValue("12");
        await selection.selectOption("__accessory__:0");
        await expect.poll(async () => Number(await page.locator("#accessory-pos-x").inputValue())).toBe(4);
        await selection.selectOption("__camera__");
        await selectTimelineTrack(page, "camera", "Camera");
        await expect.poll(async () => Number(await x.inputValue())).toBe(5);
        await selection.selectOption("0");
        await selectCenterBone(page);
        await expect.poll(async () => Number(await x.inputValue())).toBe(3);
        await expect.poll(() => page.evaluate(() => window.mmdModokiE2e.getTimelineTracks()))
            .toContainEqual({ category: "root", name: "センター", frames: [0, 12, 30] });

        await x.fill("7");
        await x.press("Enter");
        await page.locator("#btn-bone-keyframe").click();
        await open(invalid);
        await expect(status).toHaveText("Project load failed");
        await expect(frame).toHaveValue("12");
        await expect.poll(async () => Number(await x.inputValue())).toBe(7);

        await app.evaluate(({ dialog }, path) => {
            dialog.showSaveDialog = async () => ({ canceled: false, filePath: path });
        }, native);
        await fileMenu("file.saveProject");
        await expect(status).toHaveText("Project saved");
        expect(await readFile(source)).toEqual(Buffer.from(bytes));
        const saved = JSON.parse(await readFile(native, "utf8"));
        expect(saved.format).toBe("mmd_modoki_project");
        expect(saved.lighting.pmmLighting).toBe(true);
        expect(saved.lighting.pmmShadows.ground).toEqual({ brightness: 0.5, blendEnabled: false });
        expect(saved.physics.pmmPhysics).toBe(true);
        expect(saved.lighting).toMatchObject({ x: 0, y: -1, z: 0 });
        expect(saved.output).toMatchObject({ width: 1280, height: 720, frameRangeMode: "custom", endFrame: 30 });
        expect(saved.keyframes.modelAnimations[0].animation.morphTracks).toContainEqual(
            expect.objectContaining({ name: "表情テスト" }),
        );
        await frame.fill("0");
        await frame.press("Enter");
        await expect(frame).toHaveValue("0");
        await open(native);
        await expect(status).toContainText("Project loaded");
        const restored = await page.evaluate(() => window.mmdModokiE2e.exportProjectState());
        expect(restored.lighting.pmmLighting).toBe(true);
        expect(restored.lighting.pmmShadows).toEqual(saved.lighting.pmmShadows);
        expect(restored.physics.pmmPhysics).toBe(true);
        await expect(frame).toHaveValue("12");
        await selection.selectOption("0");
        await selectCenterBone(page);
        await expect.poll(async () => Number(await x.inputValue())).toBe(7);
        expect(errors).toEqual([]);
    } finally {
        await close();
    }
});

test("drop a PMM 0001 with a PMX name table into an occupied window", async () => {
    const { launchMmdModoki, selectCenterBone } = await import("./electron-app.mjs");
    const root = resolve(__dirname, "../..");
    const { app, tempDir, close } = await launchMmdModoki(root);
    try {
        const modelPath = "expression-test.pmx";
        await copyFile(join(root, "test/fixtures/external-parent", modelPath), join(tempDir, modelPath));
        const path = join(tempDir, "legacy.pmm");
        await writeFile(path, makePmmFixture({ legacy: true, includeIk: false, modelPath }));
        const page = await app.firstWindow();
        await page.waitForFunction(() => Boolean(window.mmdModokiE2e));
        const light = page.locator("#light-direction-x + .range-number-input");
        await light.fill("0.5");
        await light.press("Enter");
        await page.evaluate(() => {
            const input = document.createElement("input");
            input.type = "file";
            input.id = "pmm-file";
            input.hidden = true;
            document.body.append(input);
        });
        const input = page.locator("#pmm-file");
        await input.setInputFiles(path);
        const next = app.waitForEvent("window");
        await input.evaluate((element: HTMLInputElement) => {
            const transfer = new DataTransfer();
            transfer.items.add(element.files[0]);
            document.getElementById("render-canvas").dispatchEvent(
                new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
            );
        });
        const imported = await next;
        await expect(imported.locator("#current-frame")).toHaveValue("12");
        await expect(imported.locator("#info-model-select")).toHaveValue("0");
        await selectCenterBone(imported);
        const x = imported.locator('#bone-controls input[data-control-key="tx"]');
        await expect.poll(async () => Number(await x.inputValue())).toBe(3);
        await expect(light).toHaveValue("0.5");
    } finally {
        await close();
    }
});
