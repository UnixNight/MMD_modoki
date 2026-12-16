import { Observable } from "@babylonjs/core/Misc/observable";
import type { IMmdRuntimeAnimatable } from "babylon-mmd/esm/Runtime/IMmdRuntimeAnimatable";

/** Contributes an editor-only animation duration without overriding model/audio duration. */
export class EffectInstanceRuntimeDuration implements IMmdRuntimeAnimatable {
    readonly onAnimationDurationChangedObservable = new Observable<number>();
    private duration = 0;
    get animationFrameTimeDuration(): number { return this.duration; }
    // The buffered WASM runtime presents the previous request. This is the
    // actual time supplied to the camera, which can differ from currentFrameTime.
    evaluatedFrame = 0;
    animate(frameTime: number): void { this.evaluatedFrame = Math.floor(frameTime); }
    setDuration(frames: number): void {
        const next = Math.max(0, Math.floor(frames));
        if (next === this.duration) return;
        this.duration = next;
        this.onAnimationDurationChangedObservable.notifyObservers(next);
    }
}
