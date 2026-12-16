const decoder = new TextDecoder("shift_jis");

export const MAX_PMM_BYTES = 128 * 1024 * 1024;

/** PMM stores unaligned, little-endian fields. Never allocate from an unchecked count. */
export class PmmReader {
    private readonly view: DataView;
    private cursor = 0;
    private framesRead = 0;

    constructor(private readonly data: Uint8Array) {
        this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    }

    get offset(): number { return this.cursor; }
    get remaining(): number { return this.data.length - this.cursor; }

    seek(offset: number): void {
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > this.data.length) {
            throw new Error(`Truncated PMM data at byte ${this.cursor}`);
        }
        this.cursor = offset;
    }

    skip(n: number): void { this.seek(this.cursor + n); }

    bytes(n: number): Uint8Array {
        const start = this.cursor;
        this.skip(n);
        return this.data.subarray(start, this.cursor);
    }

    u8(): number { this.skip(1); return this.view.getUint8(this.cursor - 1); }
    u16(): number { this.skip(2); return this.view.getUint16(this.cursor - 2, true); }
    i32(): number { this.skip(4); return this.view.getInt32(this.cursor - 4, true); }

    f32(): number {
        this.skip(4);
        const value = this.view.getFloat32(this.cursor - 4, true);
        if (!Number.isFinite(value)) throw new Error(`Invalid PMM number at byte ${this.cursor - 4}`);
        return value;
    }

    string(n: number): string {
        const field = this.bytes(n);
        const end = field.indexOf(0);
        return decoder.decode(end < 0 ? field : field.subarray(0, end));
    }

    text(): string { return this.string(this.u8()); }

    count(minBytes: number, max = 1_000_000): number {
        const n = this.i32();
        if (n < 0 || n > max || n * minBytes > this.remaining) {
            throw new Error(`Invalid PMM record count at byte ${this.cursor - 4}`);
        }
        return n;
    }

    frame(): number {
        const frame = this.i32();
        if (frame < 0 || frame > 9_999_999) throw new Error("Invalid PMM frame number");
        if (++this.framesRead > 2_000_000) throw new Error("Too many PMM keyframes");
        return frame;
    }

    curve(): number[] {
        // PMM groups coordinates by point, babylon-mmd groups them by axis.
        const x1 = this.u8(), y1 = this.u8(), x2 = this.u8(), y2 = this.u8();
        return [x1, x2, y1, y2];
    }
}
