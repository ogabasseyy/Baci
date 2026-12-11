import type { QuizControlStateStore } from '../../src/control-state';
import { NodeSqliteAdapter } from '../../src/node-sqlite-adapter';
import { ResultShardEngine } from '../../src/result-shard';

export function archiveModerationStorage(
  eventId: string,
  control: QuizControlStateStore,
  onTestFinished: (cleanup: () => void) => void
) {
  const shards = new Map<string, ResultShardEngine>();
  const shardStorage = new Map<string, NodeSqliteAdapter>();
  const getShard = (name: string) => {
    let shard = shards.get(name);
    if (!shard) {
      const storage = new NodeSqliteAdapter();
      onTestFinished(() => storage.close());
      shardStorage.set(name, storage);
      shard = new ResultShardEngine({
        storage,
        controlState: control,
        shardIndex: 0,
      });
      shards.set(name, shard);
    }
    return shard;
  };
  const objects = new Map<string, string>();
  const bucket = {
    put(key: string, value: string) {
      if (!objects.has(key)) objects.set(key, value);
      return Promise.resolve();
    },
    get(key: string) {
      const value = objects.get(key);
      return Promise.resolve(
        value === undefined
          ? null
          : {
              size: Buffer.byteLength(value),
              text: () => Promise.resolve(value),
            }
      );
    },
  };
  const storedUsernames = (attemptId: string) =>
    ['attempt-shard:0', `${eventId}:shard:0`].map(
      (name) =>
        shardStorage
          .get(name)
          ?.exec<{ leaderboard_username: string }>(
            'SELECT leaderboard_username FROM shard_results WHERE attempt_id = ?',
            attemptId
          ).rows[0]?.leaderboard_username
    );
  return { bucket, getShard, objects, storedUsernames };
}
