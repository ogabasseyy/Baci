# Contabo builder pilot

Run the pilot from its own checked release under `/opt/baci-builder-pilot`. Keep runtime state under `/var/lib/baci-builder-pilot`, with writable subdirectories for the specific service that uses them. The rehearsal account is `baci-builder-pilot`, a non-login system user.

Place `auth.json`, `runtime.json`, and `origin.key` under the root-only `/etc/baci-builder-pilot` directory. Store each with mode `0600` and give each service only the inputs it needs through systemd credentials. Assemble configuration by selecting the required fields from the prior registration files on the host. Keep the existing registration files and Supabase CA intact. Verify the registered upstream callback against the public broker callback before startup.

`pilot.caddy` is a separate ingress fragment. The MCP and broker services bind only to ports 18790 and 18791 on IPv4 loopback. The resource-only origin on port 18792 receives no browser cookies or authorization. Set `BACI_BUILDER_OUTPUT_ORIGIN_KEY` in Caddy's service environment from the dedicated origin credential and install the same value as a Cloudflare Worker secret. Keep it out of the Caddyfile, shell command lines, and logs. The separate Cloudflare Worker serves the sandbox resources. Enable the pilot fragment only after confirming listener readiness, callback registration, DNS and certificates, and the origin's keyed request and cookie handling. Preserve the Caddy configuration for the existing chat service.

Run the offline rehearsal as the pilot account:

```sh
runuser -u baci-builder-pilot -- /opt/baci-builder-pilot/rehearse-rootless.sh
```

The script uses the installed RootlessKit and gVisor binaries to check an offline, non-root OCI guest with a read-only root. RootlessKit uses the host network only for its wrapper. gVisor configures the guest with loopback only. The smoke invocation ignores OCI cgroups. Qualify job lifecycle and resource limits with the selected runner service before accepting builder jobs.

For rollback, remove the pilot ingress import and validate and reload the retained Caddy configuration. Stop the pilot units and disable the Worker relay. Keep private artifact and authorization storage, revocation state, and restrictive database grants. Roll back to an earlier artifact only after checking its storage and authorization compatibility.
