import type { SkillNode, SkillNodeStatus, SkillProgress } from "./types";

type ProgressMap = Record<string, SkillProgress>;

/** True iff every prereq of `node` is in the `learned` state. Nodes with no
 *  prereqs are always considered to have their prereqs met. */
export function prereqsMet(node: SkillNode, progress: ProgressMap): boolean {
  return node.prereqs.every((pid) => progress[pid]?.status === "learned");
}

/**
 * Compute the live status of every node from prereqs + progress.
 *
 *   learned     → progress[id].status === "learned"
 *   in-progress → has reps (or persisted "in-progress") but not learned
 *   available   → ALL prereqs learned, not yet started
 *   locked      → some prereq not learned
 *
 * The returned map is keyed by node id and contains an entry for every node in
 * `nodes` (ids not present in `nodes` are ignored even if they appear in progress).
 */
export function resolveStatus(
  nodes: SkillNode[],
  progress: ProgressMap,
): Map<string, SkillNodeStatus> {
  const out = new Map<string, SkillNodeStatus>();
  for (const node of nodes) {
    out.set(node.id, statusOf(node, progress));
  }
  return out;
}

function statusOf(node: SkillNode, progress: ProgressMap): SkillNodeStatus {
  const p = progress[node.id];
  if (p?.status === "learned") return "learned";

  const met = prereqsMet(node, progress);
  // A node can only be in-progress if it's actually reachable. If a prereq is
  // not yet learned the node is locked regardless of stray reps (no phase-jump
  // exploit — see plan §2.2 B2).
  if (!met) return "locked";

  if (p && (p.status === "in-progress" || p.reps > 0)) return "in-progress";
  return "available";
}
/** Minimum success rate to count a node as solidly learned (R3 ~70%). */
export const LEARN_SUCCESS_THRESHOLD = 0.7;
/** Minimum attempts before a verdict/threshold is meaningful (avoid 1/1 = 100%). */
export const MIN_ATTEMPTS_FOR_VERDICT = 3;
/** Success rate (0..1) from a progress snapshot, or null if no attempts logged. */
export function successRate(progress: SkillProgress | undefined): number | null {
  const attempts = progress?.attempts ?? 0;
  if (attempts <= 0) return null;
  const successes = Math.max(0, Math.min(attempts, progress?.successes ?? 0));
  return successes / attempts;
}

/** True iff recent success rate is solidly high enough to count as learned (R3).
 *  When no quality data is recorded at all we DON'T block (back-compat: callers
 *  that never report attempts behave as before). When data IS present it gates. */
export function meetsLearnSuccessRate(progress: SkillProgress | undefined): boolean {
  const rate = successRate(progress);
  if (rate === null) return true; // no quality data → don't gate (legacy callers)
  if ((progress?.attempts ?? 0) < MIN_ATTEMPTS_FOR_VERDICT) return false;
  return rate >= LEARN_SUCCESS_THRESHOLD;
}
