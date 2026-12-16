import { describe, expect, it, vi } from 'vitest';
import {
  readWalletDvaProvisionerRuntime,
  WALLET_DVA_PROVISIONER_TLS_SERVER_NAME_PATTERN,
  walletDvaProvisionerRuntimeSchema,
} from './wallet-dva-provisioner-runtime';

const validEnvironment = {
  WALLET_DVA_PROVISIONER_ENABLED: 'true',
  WALLET_DVA_PROVISIONER_DB_CA: 'test-ca',
  WALLET_DVA_PROVISIONER_DB_HOST: 'db.example.test',
  WALLET_DVA_PROVISIONER_DB_NAME: 'postgres',
  WALLET_DVA_PROVISIONER_DB_PASSWORD: 'synthetic-only-password',
  WALLET_DVA_PROVISIONER_DB_PORT: '5432',
};

describe('wallet DVA restricted writer runtime', () => {
  it('stays disabled until its separate runtime contract is configured', () => {
    expect(readWalletDvaProvisionerRuntime({})).toBeNull();
    expect(
      readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_ENABLED: 'false',
      })
    ).toBeNull();
  });

  it('accepts only a complete, fixed-login worker configuration', () => {
    expect(readWalletDvaProvisionerRuntime(validEnvironment)).toEqual({
      database: {
        certificateAuthority: 'test-ca',
        host: 'db.example.test',
        login: 'baci_wallet_dva_provisioner',
        name: 'postgres',
        password: 'synthetic-only-password',
        port: 5432,
      },
    });
    expect(
      readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_DB_PASSWORD: '',
      })
    ).toBeNull();
  });

  it('trims env fields and normalizes escaped PEM newlines in DB CA', () => {
    const parsed = readWalletDvaProvisionerRuntime({
      WALLET_DVA_PROVISIONER_ENABLED: ' true\n',
      WALLET_DVA_PROVISIONER_DB_CA:
        '  -----BEGIN CERTIFICATE-----\\nTEST\\n-----END CERTIFICATE-----\\n ',
      WALLET_DVA_PROVISIONER_DB_HOST: ' pg-relay.usebaci.com \n',
      WALLET_DVA_PROVISIONER_DB_NAME: ' postgres \n',
      WALLET_DVA_PROVISIONER_DB_PASSWORD: ' synthetic-only-password ',
      WALLET_DVA_PROVISIONER_DB_PORT: ' 15432 \n',
      WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME:
        ' db.aivqthbxdshhltbwipbr.supabase.co \n',
    });

    expect(parsed).toEqual({
      database: {
        certificateAuthority:
          '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----',
        host: 'pg-relay.usebaci.com',
        login: 'baci_wallet_dva_provisioner',
        name: 'postgres',
        password: ' synthetic-only-password ',
        port: 15432,
        tlsServerName: 'db.aivqthbxdshhltbwipbr.supabase.co',
      },
    });

    expect(
      readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_DB_CA: '   ',
      })
    ).toBeNull();
    expect(
      readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_DB_PORT: '   ',
      })
    ).toBeNull();
    for (const nonDecimalPort of ['0x1538', '5432.0', '5432e0', '+5432']) {
      expect(
        readWalletDvaProvisionerRuntime({
          ...validEnvironment,
          WALLET_DVA_PROVISIONER_DB_PORT: nonDecimalPort,
        })
      ).toBeNull();
    }
  });

  it('logs sanitized invalidFields only when enabled with invalid config and stays silent when disabled', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      expect(readWalletDvaProvisionerRuntime({})).toBeNull();
      expect(
        readWalletDvaProvisionerRuntime({
          ...validEnvironment,
          WALLET_DVA_PROVISIONER_ENABLED: 'false',
          WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME: 'pg-relay.usebaci.com',
        })
      ).toBeNull();
      expect(errorSpy).not.toHaveBeenCalled();

      expect(
        readWalletDvaProvisionerRuntime({
          ...validEnvironment,
          WALLET_DVA_PROVISIONER_DB_PASSWORD: 'super-secret-password-value',
          WALLET_DVA_PROVISIONER_DB_CA: 'super-secret-ca-value',
          WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME: 'pg-relay.usebaci.com',
        })
      ).toBeNull();
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer runtime configuration invalid',
        {
          invalidFields: ['database.tlsServerName'],
        }
      );

      expect(
        readWalletDvaProvisionerRuntime({
          ...validEnvironment,
          WALLET_DVA_PROVISIONER_DB_PASSWORD: 'super-secret-password-value',
          WALLET_DVA_PROVISIONER_DB_CA: '',
          WALLET_DVA_PROVISIONER_DB_PORT: '0x1538',
        })
      ).toBeNull();
      expect(errorSpy).toHaveBeenCalledTimes(2);
      expect(errorSpy).toHaveBeenLastCalledWith(
        'Wallet DVA writer runtime configuration invalid',
        {
          invalidFields: ['database.certificateAuthority', 'database.port'],
        }
      );

      const serializedLogs = JSON.stringify(errorSpy.mock.calls);
      expect(serializedLogs).not.toContain('super-secret-password-value');
      expect(serializedLogs).not.toContain('super-secret-ca-value');
      expect(serializedLogs).not.toContain('pg-relay.usebaci.com');
      expect(serializedLogs).not.toContain('0x1538');
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('treats blank WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME as unset and rejects invalid values', () => {
    expect(
      WALLET_DVA_PROVISIONER_TLS_SERVER_NAME_PATTERN.test(
        'db.aivqthbxdshhltbwipbr.supabase.co'
      )
    ).toBe(true);

    expect(
      readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME:
          'db.aivqthbxdshhltbwipbr.supabase.co',
      })?.database.tlsServerName
    ).toBe('db.aivqthbxdshhltbwipbr.supabase.co');

    for (const blank of ['', '   ']) {
      const parsed = readWalletDvaProvisionerRuntime({
        ...validEnvironment,
        WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME: blank,
      });
      expect(parsed).not.toBeNull();
      expect(parsed?.database.tlsServerName).toBeUndefined();
    }

    for (const bad of [
      'pg-relay.usebaci.com',
      'db.short.supabase.co',
      'DB.AIVQTHBXDSHHLTBWIPBR.SUPABASE.CO',
      'db.aivqthbxdshhltbwipbr.supabase.co:5432',
    ]) {
      expect(
        readWalletDvaProvisionerRuntime({
          ...validEnvironment,
          WALLET_DVA_PROVISIONER_DB_TLS_SERVER_NAME: bad,
        })
      ).toBeNull();
    }

    expect(
      walletDvaProvisionerRuntimeSchema.safeParse({
        database: {
          certificateAuthority: 'test-ca',
          host: 'pg-relay.usebaci.com',
          login: 'baci_wallet_dva_provisioner',
          name: 'postgres',
          password: 'synthetic-only-password',
          port: 15432,
          tlsServerName: 'pg-relay.usebaci.com',
        },
      }).success
    ).toBe(false);
  });
});
