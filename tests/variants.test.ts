import { it, expect } from 'vitest'
import { variant } from '../src/learning/variants'
import { topics } from '../src/learning/curriculum'
import { gradeExam, examIds } from '../src/learning/path'
it('has exactly one valid answer and three choices across every seed cycle', () => {
  for (const { id } of topics)
    for (let i = 0; i < 420; i++) {
      const q = variant(id, i)
      if (
        new Set(q.options).size !== 3 ||
        !q.options.includes(q.answer) ||
        q.question.includes('undefined')
      )
        throw Error(id + ' ' + i)
    }
  const ids = examIds(-1, 1)
  expect(
    gradeExam(
      -1,
      ids,
      ids.map((id) => variant(id, 34).answer),
      100,
      34,
    ).score,
  ).toBe(100)
  expect(variant(1).question).toBe(topics[1].question)
})
