import type { BatchHandoffReceipt } from '@/schemas/jumia/verified-batch-handoff';

export function BatchHandoffReceiptView({
  receipt,
}: {
  receipt: BatchHandoffReceipt;
}) {
  return (
    <div role="status">
      <p>
        {receipt.replayed ? 'Existing batch' : 'Staged new batch'}{' '}
        {receipt.batchId}. Current status: {receipt.status}.
      </p>
      <p>This action did not send a feed to Jumia.</p>
    </div>
  );
}
