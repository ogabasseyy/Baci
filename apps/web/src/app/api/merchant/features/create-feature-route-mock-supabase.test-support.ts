import { vi } from 'vitest';

export interface FeatureRouteSupabaseTestState {
  insertData: unknown;
  insertError: unknown;
  insertPayload: unknown;
  presenceData: unknown;
  presenceError: unknown;
  rpcCalls: { name: string; args: unknown }[];
  rpcError: { code?: string; message: string } | null;
  selectColumns: string | null;
  selectFilter: { column: string; value: unknown } | null;
  selectLog: string[];
  settingsData: unknown;
  settingsError: unknown;
  throwOnInsert: boolean;
  updateData: unknown;
  updateError: unknown;
  updatePayload: unknown;
  upsertData: unknown;
  upsertError: unknown;
  upsertPayload: unknown;
}

export function createFeatureRouteMockSupabase(
  testState: FeatureRouteSupabaseTestState
) {
  return {
    rpc: vi.fn((name: string, args: unknown) => {
      testState.rpcCalls.push({ name, args });
      if (name === 'get_merchant_integration_secret_presence') {
        return Promise.resolve({
          data: testState.presenceData,
          error: testState.presenceError,
        });
      }
      return Promise.resolve({ data: null, error: testState.rpcError });
    }),
    from: vi.fn((table: string) => {
      if (table === 'merchant_feature_settings') {
        return {
          select: vi.fn((columns: string) => {
            testState.selectColumns = columns;
            testState.selectLog.push(columns);
            return {
              eq: vi.fn((column: string, value: unknown) => {
                testState.selectFilter = { column, value };
                return {
                  single: vi.fn(() =>
                    Promise.resolve({
                      data: testState.settingsData,
                      error: testState.settingsError,
                    })
                  ),
                  maybeSingle: vi.fn(() =>
                    Promise.resolve({
                      data: testState.settingsData,
                      error: testState.settingsError,
                    })
                  ),
                };
              }),
            };
          }),
          insert: vi.fn((payload: unknown) => {
            if (testState.throwOnInsert) {
              throw new Error('GET must not persist default settings');
            }
            testState.insertPayload = payload;
            return {
              select: vi.fn((columns: string) => {
                testState.selectColumns = columns;
                testState.selectLog.push(columns);
                return {
                  single: vi.fn(() =>
                    Promise.resolve({
                      data: testState.insertData,
                      error: testState.insertError,
                    })
                  ),
                };
              }),
            };
          }),
          update: vi.fn((payload: unknown) => {
            testState.updatePayload = payload;
            return {
              eq: vi.fn().mockReturnValue({
                select: vi.fn((columns: string) => {
                  testState.selectColumns = columns;
                  testState.selectLog.push(columns);
                  return {
                    single: vi.fn(() =>
                      Promise.resolve({
                        data: testState.updateData,
                        error: testState.updateError,
                      })
                    ),
                  };
                }),
              }),
            };
          }),
          upsert: vi.fn((payload: unknown) => {
            testState.upsertPayload = payload;
            return {
              select: vi.fn((columns: string) => {
                testState.selectColumns = columns;
                testState.selectLog.push(columns);
                return {
                  single: vi.fn(() =>
                    Promise.resolve({
                      data: testState.upsertData,
                      error: testState.upsertError,
                    })
                  ),
                };
              }),
            };
          }),
        };
      }
      return { select: vi.fn().mockReturnThis() };
    }),
  };
}
