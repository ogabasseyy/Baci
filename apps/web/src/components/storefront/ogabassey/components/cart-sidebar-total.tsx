interface CartSidebarTotalProps {
  total: number;
}

export function CartSidebarTotal({ total }: CartSidebarTotalProps) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3 text-lg font-bold tabular-nums">
      <span>Total</span>
      <span>₦{total.toLocaleString('en-NG')}</span>
    </div>
  );
}
