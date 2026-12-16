import { useState } from 'react';
import { ActivityIndicator, Button } from 'react-native';
import { DraftSelector } from '@/components/customize/DraftSelector';
import { PageEditor } from '@/components/customize/PageEditor';
import { useAuth } from '@/hooks/useAuth';
import { useMerchant } from '@/hooks/useMerchant';
export default function CustomizeScreen() {
  if (process.env.EXPO_PUBLIC_MOBILE_DRAFT !== 'true')
    return <LegacyCustomizeScreen />;
  return <ConnectedCustomizeScreen />;
}
function ConnectedCustomizeScreen() {
  const { user } = useAuth();
  const { merchant, error, refetch } = useMerchant();
  if (!merchant?.id && error)
    return (
      <Button title="Retry loading your store" onPress={() => void refetch()} />
    );
  if (!merchant?.id || !user) return <ActivityIndicator />;
  if (user.id !== merchant.user_id)
    return <LegacyCustomizeScreen unified key={merchant.id} />;
  return (
    <DraftSelector key={merchant.id} merchantId={merchant.id}>
      <LegacyCustomizeScreen unified />
    </DraftSelector>
  );
}
function LegacyCustomizeScreen({ unified = false }: { unified?: boolean }) {
  const [page, select] = useState('home');
  const [pages, remember] = useState(['home', 'about', 'contact']);
  return (
    <PageEditor
      key={page}
      unified={unified}
      page={page}
      pages={pages}
      change={(next) => {
        if (!pages.includes(next)) remember([...pages, next]);
        select(next);
      }}
    />
  );
}
