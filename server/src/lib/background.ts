import { waitUntil } from '@vercel/functions';

/**
 * Hosszú feladat indítása a válasz elküldése után (Vercel `waitUntil`, legfeljebb a függvény maxDuration idejéig).
 * Vercelen kívül nem indít semmit, és hamisat ad vissza: a hívó ott megvárja a feladatot.
 */
export function runInBackground(label: string, task: () => Promise<void>): boolean {
  if (!process.env.VERCEL) return false;
  waitUntil(task().catch((e) => console.error(`${label} hiba`, e)));
  return true;
}
