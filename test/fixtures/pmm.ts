import iconv from "iconv-lite";

function fixtureWriter() {
    const data = Buffer.alloc(4096);
    let offset = 0;
    const byte = (...values: number[]) => {
        for (const value of values) offset = data.writeUInt8(value, offset);
    };
    const int = (...values: number[]) => {
        for (const value of values) offset = data.writeInt32LE(value, offset);
    };
    const short = (...values: number[]) => {
        for (const value of values) offset = data.writeInt16LE(value, offset);
    };
    const float = (...values: number[]) => {
        for (const value of values) offset = data.writeFloatLE(value, offset);
    };
    function text(value: string, width?: number) {
        const bytes = iconv.encode(value, "cp932");
        if (width === undefined) byte(bytes.length);
        else if (bytes.length >= width) throw new Error("PMM fixture string is too long");
        data.set(bytes, offset);
        offset += width ?? bytes.length;
    }
    return { byte, short, int, float, text, finish: () => Uint8Array.from(data.subarray(0, offset)) };
}

/** Minimal PMD 1.0 with the name tables needed by PMM 0001. No geometry. */
export function makePmdFixture(): Uint8Array {
    const { byte, short, int, float, text, finish } = fixtureWriter();
    byte(0x50, 0x6d, 0x64); // Pmd
    float(1);
    text("試験", 20);
    text("", 256);
    int(0, 0, 0); // vertices, indices, materials
    short(2);
    for (const [index, name] of ["センター", "左足ＩＫ"].entries()) {
        text(name, 20);
        short(-1, 0);
        byte(index + 1);
        short(0);
        float(0, index, 0);
    }
    short(1, 1, 0); // IK count, controller, target
    byte(0);
    short(1);
    float(0.1);
    short(2);
    for (const [index, name] of ["base", "表情テスト"].entries()) {
        text(name, 20);
        int(0);
        byte(index === 0 ? 0 : 4);
    }
    byte(0, 0); // display frames
    int(0);
    return finish();
}

/** Independent sample following MikuDanceStudio's src/io/pmm_save.cpp and pmm_load_v1.cpp. */
export function makePmmFixture({
    legacy = false,
    modelPath = legacy ? "fixture.pmd" : "fixture.pmx",
    accessoryPath,
    includeIk = true,
    withParent = false,
}: { legacy?: boolean; modelPath?: string; accessoryPath?: string; includeIk?: boolean; withParent?: boolean } = {}): Uint8Array {
    const { byte, int, float, text, finish } = fixtureWriter();
    if (legacy && withParent) throw new Error("PMM 0001 does not store model parent keys");
    function curves(count: number) {
        for (let i = 0; i < count; i++) byte(12 + i, 25, 90, 110);
    }

    text(legacy ? "Polygon Movie maker 0001" : "Polygon Movie maker 0002", 30);
    int(1280, 720, 300);
    float(42);
    byte(0, 1, 1, 1, 1, 1); // panel flags
    if (!legacy) byte(1);
    byte(0, 1); // selected slot, model count
    if (legacy) text("試験", 20); // model list
    byte(0);
    text("試験", legacy ? 20 : undefined);
    if (!legacy) text("Fixture");
    text(modelPath, 256);
    if (!legacy) {
        byte(1);
        int(includeIk ? 2 : 1);
        text("センター");
        if (includeIk) text("左足ＩＫ");
        int(1);
        text("表情テスト");
        int(Number(includeIk));
        if (includeIk) int(1);
        if (withParent) int(2, -1, 0);
        else int(0);
    }
    byte(0, 1);
    int(0, -1, -1, -1, 0);
    byte(1, 1);
    int(0, 30);

    function bone(frame: number, prev: number, next: number, x: number, y = 0, z = 0) {
        int(frame, prev, next);
        curves(4);
        float(x, y, z, 0, 0, 0, 1);
        byte(1);
        if (!legacy) byte(Number(frame === 12));
    }
    // Sparse records are saved by slot, not by frame. The first chain is 0 → 7 → 3.
    bone(0, 0, 7, 0);
    if (includeIk) bone(0, 0, 0, 0);
    int(2, 3);
    bone(30, 7, 0, 6);
    int(7);
    bone(12, 0, 3, 3, 2, 1);
    if (legacy) {
        int(0, 0, 0); // PMD base morph or the PMX fixture's first morph
        float(0);
        byte(1);
    }
    int(0, 0, legacy ? 2 : 1); // expression
    float(0);
    byte(1);
    int(1, legacy ? 2 : 1, 12, legacy ? 1 : 0, 0);
    float(0.75);
    byte(1);
    int(0, 0, 1); // visibility and IK
    byte(1);
    if (includeIk) byte(1);
    if (withParent) int(-1, 0, 9, 1);
    byte(1);
    int(1, 1, 30, 0, 0);
    byte(0);
    if (includeIk) byte(0);
    if (withParent) int(-1, 0, -1, 0);
    byte(1);
    function pose(x: number, y: number, z: number) {
        float(x, y, z);
        if (legacy) float(0);
        float(0, 0, 0, 1);
        if (!legacy) byte(Number(x !== 0));
        byte(0, 0);
    }
    pose(3, 2, 1);
    if (includeIk) pose(0, 0, 0);
    if (legacy) float(0);
    float(0.75);
    if (includeIk) byte(1);
    if (withParent) int(0, 0, -1, 0, 0, 30, 9, 1);
    if (!legacy) {
        byte(0);
        float(1);
        byte(1, 0);
    }

    // All remaining tracks except self-shadow have one extra key at frame 12.
    function track(write: (atTwelve: boolean) => void) {
        int(0, 0, 1);
        write(false);
        int(1, 1, 12, 0, 0);
        write(true);
    }
    track(atTwelve => {
        if (atTwelve) float(-30, 5, 8, 1, 0.25, -0.5, 0);
        else float(-40, 0, 10, 0, 0, 0, 0);
        if (!legacy) int(-1, 0);
        curves(6);
        byte(0);
        int(atTwelve ? 42 : 30);
        byte(0);
    });
    float(5, 8, 1, 0, 0, -30, 0.25, -0.5, 0);
    byte(0);
    track(atTwelve => {
        if (atTwelve) float(0.5, 0.75, 1, 0, -1, 0);
        else float(1, 1, 1, -0.5, -1, 0.5);
        byte(0);
    });
    float(0.5, 0.75, 1, 0, -1, 0);
    byte(accessoryPath ? 0 : 255);
    int(0);
    byte(accessoryPath ? 1 : 0);
    if (accessoryPath) {
        text("Prop", 100);
        byte(0);
        text("Prop", 100);
        text(accessoryPath, 256);
        byte(0);
        track(atTwelve => {
            byte(1);
            int(0, 0);
            if (atTwelve) float(4, 5, 6, 0, 0, Math.PI / 2, 2);
            else float(0, 0, 0, 0, 0, 0, 1);
            byte(1, 0);
        });
        byte(1);
        int(0, 0);
        float(0, 0, Math.PI / 2, 2, 4, 5, 6);
        byte(1);
        if (!legacy) byte(0);
    }

    int(12, 0, 30, 0); // playback
    byte(0, 0, 0, 0);
    int(0, 30);
    byte(0);
    text("", 256); // WAV
    int(0, 0);
    float(1);
    text("", 256); // AVI
    int(0, 0, 0);
    float(1);
    text("", 256); // background image
    byte(0, 0, 1, 1);
    float(30);
    int(0); // capture mode, PMM 0001 may end here
    if (legacy) return finish();
    int(0);
    float(0.5);
    byte(0, 0);
    float(6, 0, 0, -1, 0);
    byte(0);
    track(atTwelve => {
        byte(0);
        int(0);
        float(atTwelve ? 6 : 9.8, 0, -1, 0);
        byte(0);
    });
    byte(1); // self-shadow
    float(0.01125);
    int(0, 0, 0);
    byte(1);
    float(0.01125);
    byte(0);
    int(0);
    int(0, 0, 0); // outline, background, camera parent and matrix
    byte(0);
    int(-1, 0);
    for (let i = 0; i < 16; i++) float(Number(i % 5 === 0));
    byte(0, 0, 1);
    int(12);
    byte(1, 0);
    int(0);
    return finish();
}
