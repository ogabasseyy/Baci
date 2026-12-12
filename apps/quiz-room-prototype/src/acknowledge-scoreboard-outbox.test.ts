import { expect, it } from 'vitest';
import { acknowledgeScoreboardOutbox } from './acknowledge-scoreboard-outbox';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { readScoreboardOutbox } from './room-scoreboard-outbox';

it('only acknowledges unchanged submissions after a concurrent recovery', () => {
  const storage = new NodeSqliteAdapter(':memory:');
  try {
    storage.exec(
      'CREATE TABLE room_attempts(attempt_id TEXT, status TEXT, submitted_at_ms INTEGER, score INTEGER)'
    );
    storage.exec('CREATE TABLE room_scoreboard_outbox(attempt_id TEXT)');
    storage.exec('CREATE TABLE room_answers(attempt_id TEXT, timeout INTEGER)');
    storage.exec(`INSERT INTO room_attempts VALUES
      ('same','submitted',1,0), ('recovered','submitted',2,0), ('changed','submitted',3,0)`);
    storage.exec(
      'INSERT INTO room_scoreboard_outbox SELECT attempt_id FROM room_attempts'
    );
    const { pending } = readScoreboardOutbox(storage);
    storage.exec("INSERT INTO room_answers VALUES ('recovered',0)");
    storage.exec("UPDATE room_attempts SET score=1 WHERE attempt_id='changed'");
    acknowledgeScoreboardOutbox(storage, pending);
    expect(
      readScoreboardOutbox(storage).pending.map((row) => row.attempt_id)
    ).toEqual(['changed', 'recovered']);
  } finally {
    storage.close();
  }
});
