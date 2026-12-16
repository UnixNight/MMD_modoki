import { PmxReader } from "babylon-mmd/esm/Loader/Parser/pmxReader";
import type { PmmLegacyModel } from "./pmm-model";
import { PmmReader } from "./pmm-reader";

const extensions = {
    model: ["pmx", "pmd"],
    accessory: ["x", "vac"],
    audio: ["wav", "mp3", "ogg"],
    video: ["avi", "mp4", "webm"],
    image: ["png", "jpg", "jpeg", "bmp", "webp"],
};
type Kind = keyof typeof extensions;

export interface PmmFileAccess {
    fileExists(path: string): Promise<boolean>;
    readBinaryFile(path: string): Promise<Uint8Array | null>;
    locate?(name: string, extensions: string[]): Promise<string | null>;
}

function isLocal(path: string): boolean {
    // Reject UNC / device paths, URLs, drive-relative paths and alternate data streams.
    return !path.startsWith("//") && !/^[a-z]:(?!\/)/i.test(path)
        && !path.replace(/^[a-z]:\//i, "").includes(":");
}

/** Resolve exact files only, without recursively searching unrelated directories. */
export function pmmAssetCandidates(project: string, stored: string): string[] {
    const path = stored.replace(/\\/g, "/");
    const directory = project.replace(/\\/g, "/").replace(/[^/]+$/, "");
    if (!path || !isLocal(path) || !isLocal(directory)) return [];
    const candidates = new Set<string>();
    const tail = path.match(/(?:^|\/)(UserFile\/.+)$/i)?.[1];
    if (tail) {
        // MMD relocates paths by the UserFile subtree when the whole project moves.
        const root = directory.match(/^(.*?)UserFile\//i)?.[1];
        if (root !== undefined) candidates.add(root + tail);
        candidates.add(directory + tail);
        candidates.add(directory + tail.slice("UserFile/".length));
    }
    candidates.add(/^(?:[a-z]:)?\//i.test(path) ? path : directory + path.replace(/^\.\//, ""));
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (name) candidates.add(directory + name);
    return [...candidates];
}

export class PmmAssets {
    private readonly paths = new Map<string, string | null>();

    constructor(private readonly project: string, private readonly files: PmmFileAccess,
        private readonly warnings: string[]) {}

    async resolve(kind: Kind, path: string): Promise<string | null> {
        const key = kind + ":" + path;
        if (this.paths.has(key)) return this.paths.get(key) ?? null;
        const allowed = extensions[kind];
        const valid = (p: string) => allowed.some(ext => p.toLowerCase().endsWith("." + ext));
        const name = path.replace(/^.*[\\/]/, "");
        if (valid(path)) {
            for (const candidate of pmmAssetCandidates(this.project, path)) {
                if (!await this.files.fileExists(candidate)) continue;
                const resolved = await this.resolveMesh(candidate);
                if (!resolved) continue;
                this.paths.set(key, resolved);
                return resolved;
            }
        }
        if (this.files.locate && (kind === "model" || kind === "accessory")) {
            const replacement = await this.files.locate(name, allowed);
            if (replacement && valid(replacement) && isLocal(replacement.replace(/\\/g, "/"))) {
                const resolved = await this.resolveMesh(replacement);
                if (resolved) {
                    this.paths.set(key, resolved);
                    return resolved;
                }
            }
        }
        this.paths.set(key, null);
        this.warnings.push(`Skipped missing or unsupported ${kind}: ${path}`);
        return null;
    }

    // VAC is a text descriptor. PMM's keys already include the accessory transform.
    private async resolveMesh(candidate: string): Promise<string | null> {
        if (!/\.vac$/i.test(candidate)) return candidate;
        const bytes = await this.files.readBinaryFile(candidate);
        if (!bytes) return null;
        const mesh = new TextDecoder("shift_jis").decode(bytes.subarray(0, 1024)).split(/\r?\n/, 2)[1]?.trim();
        if (!mesh || !/\.x$/i.test(mesh)) return null;
        for (const path of pmmAssetCandidates(candidate, mesh)) {
            if (await this.files.fileExists(path)) return path;
        }
        return null;
    }

    async legacyModel(path: string): Promise<PmmLegacyModel> {
        const resolved = await this.resolve("model", path);
        const data = resolved && await this.files.readBinaryFile(resolved);
        if (!data) throw new Error(`PMM 0001 requires the original model ${path.replace(/^.*[\\/]/, "")}`);
        if (/\.pmx$/i.test(resolved)) {
            const model = await PmxReader.ParseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
            return {
                bones: model.bones.map(b => b.name),
                morphs: model.morphs.map(m => m.name),
                ikBones: model.bones.flatMap((b, i) => b.ik ? [i] : []),
            };
        }
        return readPmdLayout(data);
    }
}

// The PMD → PMX conversion drops the base morph and may restructure IK bones.
// PMM 0001 needs the original tables, including the base morph, to size its records.
function readPmdLayout(data: Uint8Array): PmmLegacyModel {
    const r = new PmmReader(data);
    if (r.string(3) !== "Pmd") throw new Error("PMM 0001 requires a valid PMD model");
    r.skip(4 + 20 + 256);
    for (const size of [38, 2, 70]) r.skip(r.count(size, data.length) * size); // vertices, indices, materials
    const bones = Array.from({ length: r.u16() }, () => {
        const name = r.string(20);
        r.skip(19);
        return name;
    });
    const ikBones = Array.from({ length: r.u16() }, () => {
        const index = r.u16();
        r.skip(2);
        r.skip(6 + r.u8() * 2);
        return index;
    });
    const morphs = Array.from({ length: r.u16() }, () => {
        const name = r.string(20);
        r.skip(1 + r.count(16, data.length) * 16);
        return name;
    });
    return { bones, ikBones, morphs };
}
