export interface SkillReviewEntry {
  dueAt: string
  intervalIndex: number
}
export type SkillNodeStatus = 'available' | 'locked' | 'in-progress' | 'learned'
export interface SkillNode {
  id: string
  prereqs: string[]
}
export interface SkillProgress {
  status: SkillNodeStatus
  reps: number
  attempts: number
  successes: number
}
