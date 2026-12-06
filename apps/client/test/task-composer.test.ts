import { it } from 'node:test';
import assert from 'node:assert/strict';
import { taskComposers } from '../src/task-composer.ts';

it('a send finishing after task navigation preserves the replacement draft and other tasks', () => {
  let state = taskComposers({}, { type: 'edit', taskId: 'a', text: 'Sent message' });
  state = taskComposers(state, { type: 'sending', taskId: 'a' });
  state = taskComposers(state, { type: 'edit', taskId: 'b', text: 'Other task draft' });
  state = taskComposers(state, { type: 'edit', taskId: 'a', text: 'New unsent draft' });
  assert.equal(state.a.sending, true);
  state = taskComposers(state, { type: 'saved', taskId: 'a', text: 'Sent message' });
  state = taskComposers(state, { type: 'finished', taskId: 'a', error: '' });
  assert.equal(state.a.text, 'New unsent draft');
  assert.equal(state.a.version, 0);
  assert.equal(state.a.sending, false);
  assert.equal(state.b.text, 'Other task draft');
});

it('a send finishing while another task is open clears only the unchanged submitted draft', () => {
  let state = taskComposers({}, { type: 'edit', taskId: 'a', text: 'Sent message' });
  state = taskComposers(state, { type: 'sending', taskId: 'a' });
  state = taskComposers(state, { type: 'edit', taskId: 'b', text: 'Other task draft' });
  state = taskComposers(state, { type: 'sending', taskId: 'b' });
  state = taskComposers(state, { type: 'saved', taskId: 'a', text: 'Sent message' });
  state = taskComposers(state, { type: 'finished', taskId: 'a', error: '' });
  assert.equal(state.a.text, '');
  assert.equal(state.a.version, 1);
  assert.equal(state.b.text, 'Other task draft');
  assert.equal(state.b.sending, true);
  assert.equal(state.b.version, 0);
});

it('a failed send retains its task draft and error until retry; a refresh failure keeps a saved draft cleared', () => {
  let state = taskComposers({}, { type: 'edit', taskId: 'a', text: 'Retry me' });
  state = taskComposers(state, { type: 'sending', taskId: 'a' });
  state = taskComposers(state, { type: 'finished', taskId: 'a', error: 'Queue write failed' });
  assert.equal(state.a.text, 'Retry me');
  assert.equal(state.a.error, 'Queue write failed');
  assert.equal(state.a.sending, false);
  state = taskComposers(state, { type: 'sending', taskId: 'a' });
  assert.equal(state.a.error, '');
  state = taskComposers(state, { type: 'saved', taskId: 'a', text: 'Retry me' });
  state = taskComposers(state, { type: 'finished', taskId: 'a', error: 'Refresh failed' });
  assert.equal(state.a.text, '');
  assert.equal(state.a.version, 1);
  assert.equal(state.a.error, 'Refresh failed');
});
