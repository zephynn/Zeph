import type { ModelView } from "../lib/portfolio";
import { byId } from "./ui";

export interface Pose {
  view: ModelView;
  triangles: number;
  picture: Blob;
}

/**
 * Shows a model so its starting angle can be picked. That angle is also the
 * thumbnail. Null when cancelled. Throws when the file can't be shown, which
 * stops a broken model from ever being uploaded.
 */
export async function pickPose(source: File | string, label: string, view?: ModelView): Promise<Pose | null> {
  const dialog = byId<HTMLDialogElement>("pose-dialog");
  const stage = byId("pose-stage");
  const useBtn = byId<HTMLButtonElement>("pose-use");
  const { createModelViewer } = await import("../lib/model-viewer");

  let viewer;
  try {
    viewer = await createModelViewer(typeof source === "string" ? source : await source.arrayBuffer(), { label, view });
  } catch (error) {
    console.error(error);
    const text = String(error);
    if (text.includes("DRACO")) throw new Error("uses Draco compression. Export it from Blender again with Compression turned off");
    if (text.includes("WebGL")) throw new Error("can't be shown because 3D graphics are off in this browser");
    if (typeof source === "string") throw new Error("couldn't be loaded. Check your connection and try again");
    throw new Error("couldn't be opened. Export it again as glTF Binary (.glb)");
  }

  const open = viewer;
  try {
    byId("pose-title").textContent = label;
    stage.replaceChildren(open.element);
    dialog.returnValue = "";
    useBtn.disabled = false;
    dialog.showModal();
    return await new Promise<Pose | null>((resolve, reject) => {
      const finish = (pose: Pose | null) => {
        useBtn.onclick = null;
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        resolve(pose);
      };
      dialog.onclose = () => finish(null);
      useBtn.onclick = () => {
        useBtn.disabled = true;
        open.capture().then((picture) => finish({ view: open.view(), triangles: open.triangles, picture }), reject);
      };
    });
  } finally {
    if (dialog.open) dialog.close();
    open.dispose();
  }
}
