import { DurableObject } from 'cloudflare:workers';
import type { ClaimAction } from './admission-claim-state';
import type {
  AdmissionBindings,
  AdmissionInput,
  AdmissionReply,
} from './edge-admission';

interface Reservation {
  input: Omit<AdmissionInput, 'jti' | 'jtiExpiresAtMs'>;
  token: string;
  admissionId: string;
  deadline: number;
  phase: 'pending' | 'committing' | 'admitted' | 'releasing' | 'released';
}
const fail = (code: string, status = 409) => ({ code, status });
export class CustomerAdmissionDO extends DurableObject<AdmissionBindings> {
  private tail: Promise<unknown> = Promise.resolve();
  private serialize<T>(operation: () => Promise<T>) {
    const job = this.tail.then(operation);
    this.tail = job.catch(() => undefined);
    return job;
  }
  admit(input: AdmissionInput): Promise<AdmissionReply> {
    return this.serialize(() => this.run(input));
  }
  alarm() {
    return this.serialize(async () => {
      const r = await this.ctx.storage.get<Reservation>('reservation');
      if (!r || r.phase === 'admitted' || r.phase === 'released') return;
      // A fresh alarm survives prolonged downstream outages and runtime retry exhaustion.
      await this.ctx.storage.setAlarm(Date.now() + 60_000);
      if (r.phase === 'committing') {
        await this.finish(r);
        return;
      }
      if (r.phase === 'pending' && Date.now() < r.deadline) {
        await this.ctx.storage.setAlarm(r.deadline);
        return;
      }
      await this.release(r);
    });
  }
  private async run(input: AdmissionInput): Promise<AdmissionReply> {
    const { jti, jtiExpiresAtMs, ...identity } = input;
    let r = await this.ctx.storage.get<Reservation>('reservation');
    if (r && r.phase !== 'released' && r.input.deviceHash !== input.deviceHash)
      return fail('QUIZ_DEVICE_MISMATCH');
    if (r?.phase === 'releasing') {
      await this.release(r);
    }
    const freshReservation = !r || r.phase === 'released';
    if (!r || r.phase === 'released') {
      r = {
        input: identity,
        token: crypto.randomUUID(),
        admissionId: crypto.randomUUID(),
        deadline: Date.now() + 60_000,
        phase: 'pending',
      };
      const fresh = r;
      await this.ctx.storage.transaction(async (tx) => {
        await tx.put('reservation', fresh);
        await tx.setAlarm(fresh.deadline);
      });
    }
    const replay = this.env.APP_CHECK_JTI.getByName(
      JSON.stringify([input.eventId, jti])
    );
    if (!(await replay.consume(r.token, jtiExpiresAtMs))) {
      if (freshReservation) {
        r.phase = 'released';
        await this.ctx.storage.put('reservation', r);
      }
      return fail('QUIZ_APP_CHECK_REPLAY', 401);
    }
    if (r.phase === 'pending') {
      const error = await this.claim(r, 'reserve');
      if (error) {
        if (error.status === 409) await this.release(r);
        return error;
      }
      r.phase = 'committing';
      await this.ctx.storage.put('reservation', r);
    }
    if (r.phase === 'committing') {
      try {
        await this.finish(r);
      } catch {
        return fail('QUIZ_ADMISSION_COMMIT_PENDING', 503);
      }
    }
    return {
      admissionId: r.admissionId,
      roomId: r.input.roomId,
      reused: !freshReservation,
    };
  }
  private async finish(r: Reservation) {
    const error = await this.claim(r, 'commit');
    if (error) throw new Error('Admission commit could not complete');
    r.phase = 'admitted';
    await this.ctx.storage.put('reservation', r);
  }
  private async release(r: Reservation) {
    r.phase = 'releasing';
    await this.ctx.storage.put('reservation', r);
    if (await this.claim(r, 'release'))
      throw new Error('Admission release could not complete');
    r.phase = 'released';
    await this.ctx.storage.put('reservation', r);
  }
  private async claim(r: Reservation, action: ClaimAction) {
    const i = r.input;
    const key = (part: string) => JSON.stringify([i.eventId, part]);
    const email = this.env.EMAIL_ADMISSION.getByName(key(i.emailHash));
    const device = this.env.DEVICE_CAP.getByName(key(i.deviceHash));
    const expected =
      action === 'reserve'
        ? 'pending'
        : action === 'commit'
          ? 'committed'
          : 'released';
    if ((await email.change(r.token, action, 1)) !== expected)
      return fail('QUIZ_EMAIL_CLAIMED');
    if ((await device.change(r.token, action, i.deviceCap)) !== expected)
      return fail('QUIZ_DEVICE_CAP');
    if (i.maxEntrants === null) return;
    const room = this.env.ROOM_SLOT.getByName(key(i.roomId));
    let state = await room.change(r.token, action);
    if (state === 'needs-lease' && action === 'reserve') {
      const lease = await this.env.SLOT_ALLOCATOR.getByName(i.eventId).grant(
        i.eventId,
        i.roomId,
        i.maxEntrants
      );
      if (lease === 'retry') return fail('QUIZ_ADMISSION_BUSY', 503);
      if (!lease) return fail('QUIZ_EVENT_FULL');
      state = await room.change(r.token, action, lease);
    }
    if (typeof state === 'object' && action === 'commit') {
      await this.env.SLOT_ALLOCATOR.getByName(i.eventId).settle(
        state.settledLease
      );
      return;
    }
    if (state !== expected) return fail('QUIZ_ADMISSION_BUSY', 503);
  }
}
