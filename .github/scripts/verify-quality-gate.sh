#!/usr/bin/env bash
set -euo pipefail

if [[ "$CHANGES_RESULT" != "success" ]]; then
  echo "changes job result: $CHANGES_RESULT"
  exit 1
fi

# Unrecognised plans would otherwise skip the web shards and fall through to non-web tests.
case "$TEST_PLAN_MODE" in
  full-affected|config-smoke|targeted-web-vitest|targeted-storefront-jest|targeted-web-and-storefront-tests) ;;
  *) echo 'Missing or unknown CI test plan' >&2; exit 1 ;;
esac

# A lint skip is only valid if no lintable web or mobile paths changed.
if [[ ( "$WEB_CHANGED" == "true" || "$MOBILE_ADMIN_CHANGED" == "true" || "$MOBILE_STOREFRONT_CHANGED" == "true" ) && "$TEST_PLAN_MODE" != "config-smoke" && "$LINT_RESULT" == "skipped" ]]; then
  echo "Web or mobile paths changed but the lint gate was skipped"
  exit 1
fi

# Failure/cancellation is always fatal. A skip is only valid outside the selected scope.
require_job() {
  local key="${1}_RESULT"
  if [[ "${!key:-}" != success ]]; then
    echo "Expected $1 to succeed, got ${!key:-missing}"
    exit 1
  fi
}

if [[ "${GITHUB_EVENT_NAME:-}" == pull_request ]]; then
  require_job SILENT_REVERT_GUARD
fi
if [[ "${CHECKOUT_BROWSER_CHANGED:-false}" == true ]]; then
  require_job CHECKOUT_BROWSER
fi
if [[ "${CWV_RUNNER_CHANGED:-false}" == true ]]; then
  require_job CWV_RUNNER_CONTRACTS
fi
if [[ "$WEB_CHANGED" == true || "$MOBILE_ADMIN_CHANGED" == true || "$MOBILE_STOREFRONT_CHANGED" == true ]]; then
  require_job TEST
  if [[ "$TEST_PLAN_MODE" != config-smoke ]]; then
    require_job TYPECHECK
    require_job MISC
  fi
fi
if [[ "$WEB_CHANGED" == true ]]; then
  require_job REPO_SCANS
  if [[ "$TEST_PLAN_MODE" != config-smoke ]]; then require_job TYPECHECK_BUILD; fi
  if [[ "$TEST_PLAN_MODE" == full-affected ]]; then require_job WEB_TEST; fi
fi
if [[ "$TEST_PLAN_MODE" != config-smoke ]]; then
  if [[ "$MOBILE_ADMIN_CHANGED" == true ]]; then require_job MOBILE_QUALITY; fi
  if [[ "$QUIZ_DB_CHANGED" == true ]]; then
    require_job DB_REPLAY
    require_job DISPOSABLE_SQL
  fi
  if [[ "$QUIZ_DB_CHANGED" == true || "${DEPLOY_SCRIPTS_CHANGED:-}" == true ]]; then
    require_job MIGRATION_APPLIER
    require_job MISC
  fi
  if [[ "${PIGGYVEST_RUNBOOK_CHANGED:-}" == true || "${AGENT_GATE_SCRIPTS_CHANGED:-}" == true ]]; then
    require_job MISC
  fi
fi

for result in "${CHECKOUT_BROWSER_RESULT:-skipped}" "$CWV_RUNNER_CONTRACTS_RESULT" "$LINT_RESULT" "$TYPECHECK_RESULT" "${TYPECHECK_BUILD_RESULT:-skipped}" "$TEST_RESULT" "${REPO_SCANS_RESULT:-skipped}" "${MIGRATION_APPLIER_RESULT:-skipped}" "$WEB_TEST_RESULT" "$MISC_RESULT" "$DB_REPLAY_RESULT" "$DISPOSABLE_SQL_RESULT" "$MOBILE_QUALITY_RESULT" "$SILENT_REVERT_GUARD_RESULT" "$QUIZ_APPROVAL_RESULT"; do
  case "$result" in
    success|skipped)
      ;;
    *)
      echo "split quality job failed or was cancelled: $result"
      exit 1
      ;;
  esac
done

echo "Split quality gates passed."
