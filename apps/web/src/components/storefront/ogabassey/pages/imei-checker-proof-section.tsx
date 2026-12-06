import { IMEI_CHECKER_PROOF_ITEMS } from './imei-checker-proof-items';

export function ImeiCheckerProofSection() {
  return (
    <div className="imei-checker-proof mx-auto mt-16 max-w-4xl">
      <h2 className="mb-8 text-center text-xl font-bold text-gray-900">
        Why Smart Buyers Always Verify
      </h2>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {IMEI_CHECKER_PROOF_ITEMS.map(({ body, icon: Icon, title }) => (
          <div
            className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm"
            key={title}
          >
            <div className="mb-4 flex size-12 items-center justify-center rounded-xl bg-[var(--store-primary)]/5 text-store-primary">
              <Icon size={24} />
            </div>
            <h3 className="mb-2 font-bold text-gray-900">{title}</h3>
            <p className="text-sm text-gray-500">{body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
