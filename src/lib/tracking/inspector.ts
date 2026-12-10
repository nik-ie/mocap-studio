// One shared pose tracker for single stills (the checks before an import), made on first use.
import { Tracker } from "./tracker";

let inspector: Promise<Tracker> | null = null;

export function stillTracker(): Promise<Tracker> {
  inspector ??= Tracker.create({ quality: "full", hands: false, mode: "image" }).catch(err => {
    inspector = null;
    throw err;
  });
  return inspector;
}
