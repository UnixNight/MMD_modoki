import { Constants } from "@babylonjs/core/Engines/constants";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Observer } from "@babylonjs/core/Misc/observable";
import type { Scene } from "@babylonjs/core/scene";
import { MMD_RENDER_ORDER_ALPHA_INDEX_BASE } from "../shared/mmd-render-order";

type Direction = { x: number; y: number; z: number };
type Settings = { brightness: number; blendEnabled: boolean };

/** MMD's projected silhouettes are independent of the self-shadow map. */
export class PmmGroundShadow {
    private readonly projections = new Map<Mesh, Mesh>();
    private readonly plane = Matrix.Identity();
    private material: StandardMaterial | null = null;
    private observer: Observer<Scene> | null = null;
    private downward = false;
    private brightness = 1;

    constructor(private readonly scene: Scene) {}

    sync(meshes: readonly Mesh[], settings: Settings | null, direction: Direction): void {
        const sources = new Set(meshes.filter(mesh => !mesh.isDisposed() && mesh.geometry && mesh.getTotalVertices()));
        if (!settings || !sources.size) {
            this.dispose();
            return;
        }
        if (!this.material) {
            const material = new StandardMaterial("pmmGroundShadow", this.scene);
            material.disableLighting = true;
            material.backFaceCulling = false;
            material.transparencyMode = Material.MATERIAL_ALPHABLEND;
            // Overlapping triangles on a sloped plane can still round to
            // different depths. Mark the first passing fragment on either face,
            // leaving other stencil bits alone. Depth-only targets still use
            // the strict depth comparison.
            const stencil = material.stencil;
            stencil.enabled = true;
            stencil.mask = stencil.funcMask = stencil.funcRef = 0x80;
            stencil.func = stencil.backFunc = Constants.NOTEQUAL;
            stencil.opStencilDepthPass = stencil.backOpStencilDepthPass = Constants.REPLACE;
            material.forceDepthWrite = true;
            material.depthFunction = this.scene.getEngine().useReverseDepthBuffer ? Constants.GREATER : Constants.LESS;
            this.material = material;
            this.observer = this.scene.onBeforeRenderObservable.add(() => this.update());
        }
        this.brightness = Math.min(2, Math.max(0, settings.brightness));
        this.material.alpha = settings.blendEnabled ? 0.5 : 1;
        for (const [source, mesh] of this.projections) {
            if (sources.has(source)) continue;
            mesh.dispose();
            this.projections.delete(source);
        }
        for (const source of sources) {
            const geometry = source.geometry;
            if (!geometry || this.projections.has(source)) continue;
            const mesh = new Mesh("pmmGroundShadow:" + source.name, this.scene);
            geometry.applyToMesh(mesh);
            mesh.material = this.material;
            mesh.isPickable = false;
            mesh.alwaysSelectAsActiveMesh = true;
            mesh.useVertexColors = false;
            mesh.alphaIndex = MMD_RENDER_ORDER_ALPHA_INDEX_BASE - 1;
            // Let Babylon's normal morph and skinning path run before the
            // projected world transform. CPU-skinned buffers are already posed.
            mesh.numBoneInfluencers = source.numBoneInfluencers;
            mesh.skeleton = source.computeBonesUsingShaders ? source.skeleton : null;
            mesh.morphTargetManager = source.morphTargetManager;
            this.projections.set(source, mesh);
        }
        this.setDirection(direction);
        this.update();
    }

    setDirection({ x, y, z }: Direction): void {
        this.downward = y < -1e-6 && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
        if (!this.downward) return;
        // MMD projects onto y=0 then lifts the result by 0.1 world units.
        Matrix.FromValuesToRef(
            1, 0, 0, 0,
            -x / y, 0, -z / y, 0,
            0, 0, 1, 0,
            0, 0.1, 0, 1, this.plane,
        );
    }

    private update(): void {
        if (!this.material) return;
        const light = this.scene.lights.find(l => l instanceof DirectionalLight);
        const tint = this.material.emissiveColor;
        if (light) light.diffuse.scaleToRef(this.brightness, tint);
        else tint.set(this.brightness, this.brightness, this.brightness);
        for (const [source, mesh] of this.projections) {
            if (source.isDisposed()) {
                mesh.dispose();
                this.projections.delete(source);
                continue;
            }
            mesh.isVisible = this.downward && source.isEnabled() && source.isVisible &&
                source.visibility > 0 && (source.material?.alpha ?? 1) > 0;
            if (!mesh.isVisible) continue;
            mesh.layerMask = source.layerMask;
            mesh.renderingGroupId = source.renderingGroupId;
            const world = mesh.getWorldMatrix();
            source.computeWorldMatrix(true).multiplyToRef(this.plane, world);
            mesh.freezeWorldMatrix(world);
        }
    }

    dispose(): void {
        if (this.observer) this.scene.onBeforeRenderObservable.remove(this.observer);
        this.observer = null;
        for (const mesh of this.projections.values()) mesh.dispose();
        this.projections.clear();
        this.material?.dispose();
        this.material = null;
    }
}
