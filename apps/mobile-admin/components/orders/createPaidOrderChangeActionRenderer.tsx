import { PaidOrderChangeAction } from './PaidOrderChangeAction';

export function createPaidOrderChangeActionRenderer(busy: boolean) {
  return (
    label: string,
    press: () => void,
    disabled = false,
    selected?: boolean,
    key = label
  ) => (
    <PaidOrderChangeAction
      key={key}
      label={label}
      onPress={press}
      disabled={disabled || busy}
      selected={selected}
    />
  );
}
