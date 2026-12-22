// The Scan screen's steps, apart from the camera itself so tests can walk them. The camera is
// only asked for after a tap on Scan; a denial leaves the Settings button and the
// type-the-link field; a code that isn't Runout's opens nothing.
import { scanned } from "./links.ts";

/** What the camera module reports about permission. */
export type Permission = { granted: boolean; canAskAgain: boolean };

/** What expo-camera's permission request answers (the fields we read). */
export type PermissionAnswer = { granted: boolean; canAskAgain: boolean; status?: string };

/**
 * expo-camera's answer, as the screen reads it. Only an explicit grant scans. Anything else
 * (denied, a dismissed prompt, "undetermined") is a denial; canAskAgain says whether the
 * phone will show the prompt again or only Settings can turn the camera on.
 */
export function toPermission(answer: PermissionAnswer): Permission {
  const granted = answer.granted === true && (answer.status === undefined || answer.status === "granted");
  return { granted, canAskAgain: answer.canAskAgain === true };
}

/** The camera module the screen uses (components/scan/camera.tsx), or null when the build has none. */
export interface CameraAccess {
  /** Asks the person. The system prompt shows the reason text from app.json. */
  request(): Promise<Permission>;
}

export type Step =
  /** Before any tap: no camera, no prompt. */
  | { step: "ready" }
  | { step: "asking" }
  | { step: "scanning"; notice: string | null }
  /** Denied: the Settings button (and the typed link) is the way on. */
  | { step: "denied"; canAskAgain: boolean }
  /** This build has no camera module (or this device has no camera). */
  | { step: "no-camera" };

export const NOT_RUNOUT = "That isn't a Runout code";

/** Tapped Scan. Returns the step to show while waiting, then the step after the answer. */
export async function tapScan(camera: CameraAccess | null, show: (s: Step) => void): Promise<Step> {
  if (!camera) {
    const next: Step = { step: "no-camera" };
    show(next);
    return next;
  }
  show({ step: "asking" });
  let next: Step;
  try {
    const answer = await camera.request();
    next = answer.granted ? { step: "scanning", notice: null } : { step: "denied", canAskAgain: answer.canAskAgain };
  } catch {
    next = { step: "no-camera" };
  }
  show(next);
  return next;
}

/** A code was read. Open it if it is Runout's; otherwise say so and keep scanning. */
export function codeRead(text: string): { open: string } | { step: Step } {
  const result = scanned(text);
  return result.kind === "open" ? { open: result.path } : { step: { step: "scanning", notice: NOT_RUNOUT } };
}
