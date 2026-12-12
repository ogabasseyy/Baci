import { DurableObject } from 'cloudflare:workers';

export class AppCheckJtiDO extends DurableObject {
  consume(token: string, expiresAtMs: number) {
    if (expiresAtMs <= Date.now()) return Promise.resolve(false);
    return this.ctx.storage.transaction(async (tx) => {
      const owner = await tx.get<string>('owner');
      if (owner) return owner === token;
      await tx.put('owner', token);
      await tx.setAlarm(expiresAtMs);
      return true;
    });
  }
  async alarm() {
    await this.ctx.storage.deleteAll();
  }
}
