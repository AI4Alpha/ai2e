import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calendarWeek, isWeeklyUpdate, weeklyMarker } from '../lib/weekly-dedup.js'

const now = Date.UTC(2026, 10, 20, 18)
const projectId = 'p-workbench'
const update = (body, createdAt = new Date(now).toISOString(), id = projectId) => ({ id: 'update-1', projectId: id, body, createdAt })

test('calendar week uses UTC Monday 00:00 boundaries; marker cannot cross project or actual creation week', () => {
  const week = calendarWeek(now)
  assert.equal(week.key, '2026-11-16')
  assert.equal(week.start, Date.UTC(2026, 10, 16))
  assert.equal(week.end, Date.UTC(2026, 10, 23))
  const body = weeklyMarker(projectId, week)
  assert.equal(isWeeklyUpdate(update(body), projectId, week), true)
  assert.equal(isWeeklyUpdate(update(body, new Date(week.start - 1).toISOString()), projectId, week), false)
  assert.equal(isWeeklyUpdate(update(body, new Date(week.end).toISOString()), projectId, week), false)
  assert.equal(isWeeklyUpdate(update(body, undefined, 'p-other'), projectId, week), false)
  assert.equal(isWeeklyUpdate(update(weeklyMarker('p-other', week)), projectId, week), false)
})
