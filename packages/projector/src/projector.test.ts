import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { EventEnvelope } from '@agy-go/protocol'
import { applyEvent, applyEvents, createInitialViewState } from './projector.js'

function env(seq: number, event: EventEnvelope['event']): EventEnvelope {
  return { seq, ts: '2026-11-30T01:00:00.000Z', sessionId: 's1', event }
}

describe('SessionViewState projector', () => {
  it('merges streaming deltas and deduplicates replayed seqs', () => {
    const events: EventEnvelope[] = [
      env(1, { type: 'user.message', id: 'u1', text: 'hello', source: 'mobile' }),
      env(2, { type: 'turn.start', turn: 1 }),
      env(3, { type: 'assistant.thinking.delta', text: 'plan ' }),
      env(4, { type: 'assistant.thinking.delta', text: 'step' }),
      env(5, { type: 'assistant.text.delta', text: 'Hi ' }),
      env(6, { type: 'assistant.text.delta', text: 'there!' }),
      env(7, { type: 'turn.end', turn: 1, reason: 'completed', usage: { outputTokens: 100 }, decodeMs: 2000 }),
    ]
    let state = applyEvents(createInitialViewState('s1'), events)
    state = applyEvent(state, events[5]!) // duplicate seq must be ignored
    assert.equal(state.rows.length, 3)
    assert.equal(state.rows[1]?.kind === 'thinking' && state.rows[1].text, 'plan step')
    assert.equal(state.rows[2]?.kind === 'assistant' && state.rows[2].text, 'Hi there!')
    assert.equal(state.tps, 50)
    assert.equal(state.status, 'idle')
  })

  it('tracks tool updates and FIFO permission lifecycle', () => {
    const state = applyEvents(createInitialViewState('s1'), [
      env(1, { type: 'tool.call', callId: 'c1', name: 'bash', title: 'Run test', status: 'running' }),
      env(2, {
        type: 'permission.request',
        request: {
          requestId: 'r1',
          toolCallId: 'c1',
          toolName: 'bash',
          title: 'Allow bash?',
          options: [{ optionId: 'allow', label: 'Allow', kind: 'allow-once' }],
        },
      }),
      env(3, { type: 'permission.resolved', requestId: 'r1', outcome: 'allow' }),
      env(4, { type: 'tool.update', callId: 'c1', status: 'completed', outputTail: 'OK' }),
    ])
    assert.equal(state.pendingPermissions.length, 0)
    assert.equal(state.rows[0]?.kind === 'tool' && state.rows[0].status, 'completed')
    assert.equal(state.rows[0]?.kind === 'tool' && state.rows[0].outputTail, 'OK')
  })

  it('replaces streaming text without duplication when replaying compacted startSeq delta', () => {
    const live = applyEvents(createInitialViewState('s1'), [
      env(1, { type: 'turn.start', turn: 1 }),
      env(2, { type: 'assistant.text.delta', text: 'Hel' }),
      env(3, { type: 'assistant.text.delta', text: 'lo' }),
    ])
    const replayed = applyEvents(live, [
      env(5, { type: 'assistant.text.delta', text: 'Hello world!', startSeq: 2 }),
      env(6, { type: 'notice', level: 'info', message: 'done' }),
    ])
    assert.equal(replayed.rows.length, 2)
    assert.equal(replayed.rows[0]?.kind === 'assistant' && replayed.rows[0].text, 'Hello world!')
    assert.equal(replayed.rows[0]?.kind === 'assistant' && replayed.rows[0].streaming, false)
  })
})
