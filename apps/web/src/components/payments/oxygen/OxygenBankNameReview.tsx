import { oxygenBankNameUpdate } from '@baci/shared/oxygen';
import { useState } from 'react';
import { oxygenFieldClass as field } from './oxygen-checkout-styles';

type Identity = { first_name: string; last_name: string };
export function OxygenBankNameReview({
  name,
  identity,
  onUpdateName,
  busy,
}: {
  name: string;
  identity: Identity;
  onUpdateName: (next: Identity) => void;
  busy: boolean;
}) {
  const [review, setReview] = useState(false);
  const suggestion = oxygenBankNameUpdate(
    identity.first_name,
    identity.last_name,
    name
  );
  if (!review && !suggestion) return null;
  return (
    <div data-ph-block className="grid gap-2 text-sm">
      {review ? (
        (['first_name', 'last_name'] as const).map((key) => (
          <label key={key}>
            {key === 'first_name' ? 'Review first name' : 'Review last name'}
            <input
              className={field}
              disabled={busy}
              maxLength={100}
              required
              value={identity[key]}
              onChange={(event) =>
                onUpdateName({
                  ...identity,
                  [key]: event.target.value,
                })
              }
            />
          </label>
        ))
      ) : suggestion ? (
        <>
          <p role="alert">
            Your bank account name ({name}) doesn’t match the name you entered.
            Oxygen requires your name to match your BVN and NIN.
          </p>
          <button
            type="button"
            className="min-h-11 font-semibold underline"
            disabled={busy}
            onClick={() => {
              onUpdateName(suggestion);
              setReview(true);
            }}
          >
            Update name to match bank
          </button>
        </>
      ) : null}
    </div>
  );
}
