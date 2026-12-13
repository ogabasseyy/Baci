import { expect, it } from 'vitest';
import { NodeSqliteAdapter } from './node-sqlite-adapter';
import { readScoreboardOutbox } from './room-scoreboard-outbox';

it('drains every submitted attempt but only publishes timely participation once', () => {
  const storage = new NodeSqliteAdapter(':memory:');
  try {
    storage.exec(
      'CREATE TABLE room_attempts(attempt_id TEXT, status TEXT, submitted_at_ms INTEGER)'
    );
    storage.exec('CREATE TABLE room_scoreboard_outbox(attempt_id TEXT)');
    storage.exec('CREATE TABLE room_answers(attempt_id TEXT, timeout INTEGER)');
    storage.exec(`INSERT INTO room_attempts VALUES
      ('empty','submitted',1), ('timeout','submitted',2),
      ('played','submitted',3), ('open','started',NULL)`);
    storage.exec(
      'INSERT INTO room_scoreboard_outbox SELECT attempt_id FROM room_attempts'
    );
    storage.exec(`INSERT INTO room_answers VALUES
      ('timeout',1), ('played',1), ('played',0), ('played',0), ('open',0)`);
    const { pending, competitive } = readScoreboardOutbox(storage);
    expect(pending.map((row) => row.attempt_id)).toEqual([
      'empty',
      'played',
      'timeout',
    ]);
    expect(competitive.map((row) => row.attempt_id)).toEqual(['played']);
  } finally {
    storage.close();
  }
});
