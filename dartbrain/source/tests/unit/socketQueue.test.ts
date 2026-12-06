import { describe, expect, it } from 'vitest';
import { MAX_QUEUED_BYTES, MAX_QUEUED_MESSAGES, QUEUE_COMMAND_TTL_MS, QUEUE_STATE_TTL_MS, SocketQueue } from '../../src/client/lib/socketQueue';

const read = (queue: SocketQueue, now = 0, context = '/lobby/a') => queue.take(context, now).map(value => JSON.parse(value));
describe('reconnect message queue', () => {
  it('coalesces states within ordered-command barriers, preserving valid gameplay setup order', () => {
    const queue = new SocketQueue();
    const add = (message: object) => queue.enqueue(message, '/lobby/a', 0);
    add({ type: 'update_settings', value: 1 });
    add({ type: 'update_settings', value: 2 });
    add({ type: 'add_local_player', playerName: 'A' });
    add({ type: 'update_settings', value: 3 });
    add({ type: 'start_match' });
    expect(read(queue)).toEqual([
      { type: 'update_settings', value: 2 }, { type: 'add_local_player', playerName: 'A' },
      { type: 'update_settings', value: 3 }, { type: 'start_match' },
    ]);
  });
  it.each(['add_dart','correct_dart','set_dart_slot','delete_dart_slot','delete_dart','undo_dart','submit_visit','confirm_board_empty','read_board_clear','scorer_tips','media_signal','camera_control','camera_control_result'])('never replays stale %s after reconnect', type => {
    const queue = new SocketQueue();
    expect(queue.enqueue({ type }, '/match/a', 0)).toBe(false);
    expect(queue.take('/match/a', 1)).toEqual([]);
  });
  it('ages snapshots and commands, and rejects commands from another room', () => {
    const queue = new SocketQueue();
    queue.enqueue({ type: 'scorer_camera', active: true }, '/lobby/a', 0);
    queue.enqueue({ type: 'start_match' }, '/lobby/a', 0);
    expect(read(queue, QUEUE_STATE_TTL_MS)).toEqual([{ type: 'start_match' }]);
    queue.enqueue({ type: 'start_match' }, '/lobby/a', 0);
    expect(read(queue, QUEUE_COMMAND_TTL_MS)).toEqual([]);
    queue.enqueue({ type: 'start_match' }, '/lobby/a', 0);
    expect(read(queue, 1, '/match/b')).toEqual([]);
  });
  it('bounds count and byte size without discarding the accepted ordered prefix', () => {
    const queue = new SocketQueue();
    for (let i=0;i<MAX_QUEUED_MESSAGES;i++) expect(queue.enqueue({ type: 'add_local_player', i }, '/lobby/a', 0)).toBe(true);
    expect(queue.enqueue({ type: 'start_match' }, '/lobby/a', 0)).toBe(false);
    expect(read(queue).map(item=>item.i)).toEqual(Array.from({ length: MAX_QUEUED_MESSAGES }, (_,i)=>i));
    for (let i=0;i<100;i++) queue.enqueue({ type: 'add_local_player', i, data: 'x'.repeat(8000) }, '/lobby/a', 0);
    expect(new TextEncoder().encode(queue.take('/lobby/a',0).join('')).length).toBeLessThanOrEqual(MAX_QUEUED_BYTES);
  });
  it('takes an immutable snapshot, rejects oversized and unserializable messages', () => {
    const queue = new SocketQueue(), message = { type: 'start_match', value: 1 };
    queue.enqueue(message, '/lobby/a', 0); message.value=2;
    expect(read(queue)).toEqual([{ type: 'start_match', value: 1 }]);
    expect(queue.enqueue({ type: 'start_match', data: 'x'.repeat(20_000) }, '/lobby/a')).toBe(false);
    const cyclic: {type:string; self?: object} = {type:'start_match'}; cyclic.self=cyclic;
    expect(queue.enqueue(cyclic, '/lobby/a')).toBe(false);
  });
});
