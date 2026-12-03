export function ImeiCheckerGuidance() {
  return (
    <section className="imei-checker-guidance pb-12 pt-8">
      <div className="rounded-3xl border border-store-border bg-store-background p-6 md:p-8">
        <h2 className="text-xl font-bold text-store-background-text">
          What to confirm before running an IMEI check
        </h2>
        <div className="mt-3 space-y-3 text-sm leading-6 text-store-background-text/70 md:text-base md:leading-7">
          <p>
            An IMEI check helps verify a phone identity before purchase,
            repair, swap or resale. Review the available report for signs of a
            stolen, iCloud-locked, or refurbished &quot;brand new&quot; phone.
            Use the exact IMEI from the device settings, SIM
            tray, retail box or dial screen, and compare the reported model
            with the phone you are inspecting.
          </p>
          <p>
            For used and open-box phones, confirm network status, carrier
            locks, model region, warranty signals and blacklist indicators
            before paying. A clean report is one part of due diligence; also
            inspect the screen, battery, Face ID or fingerprint sensor,
            cameras, charging port and proof of ownership.
          </p>
        </div>
      </div>
    </section>
  );
}
