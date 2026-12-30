#!/bin/sh
# Watches a branch on GitHub and asks Dokploy to redeploy when it moves.
#
# Dokploy on this host is only reachable from the LAN, so GitHub cannot call
# its webhook: the polling has to happen from inside. Refs are read from the
# git dumb-HTTP endpoint rather than the REST API, which has no rate limit to
# trip over (the unauthenticated API allows 60 requests an hour, and a one
# minute poll would sit exactly on that ceiling).
#
# Only a commit whose CI run succeeded is deployed. That one question does go to
# the REST API, but just while a new commit waits for its run to finish; a red
# commit is asked about again every RED_RETRY seconds, in case CI is re-run.
set -eu

: "${DOKPLOY_URL:?set DOKPLOY_URL}"
: "${DOKPLOY_API_KEY:?set DOKPLOY_API_KEY}"
: "${COMPOSE_ID:?set COMPOSE_ID}"
REPO="${REPO:-davide97g/finance-davide-ghiotto}"
BRANCH="${BRANCH:-main}"
INTERVAL="${INTERVAL:-60}"
WORKFLOW="${WORKFLOW:-ci.yml}"
RED_RETRY="${RED_RETRY:-900}"
STATE_FILE="${STATE_FILE:-/state/last-deployed-sha}"

log() { echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"; }

remote_sha() {
	curl -fsS --max-time 20 \
		"https://github.com/${REPO}.git/info/refs?service=git-upload-pack" |
		grep -o "[0-9a-f]\{40\} refs/heads/${BRANCH}\$" | head -1 | cut -d' ' -f1
}

# success, failure, cancelled, …; empty while running, or when GitHub is unreachable.
ci_conclusion() {
	curl -fsS --max-time 20 \
		"https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?head_sha=$1&event=push&per_page=1" |
		grep -o '"conclusion": *"[a-z_]*"' | head -1 | sed 's/.*"\([a-z_]*\)"$/\1/'
}

trigger_deploy() {
	curl -fsS --max-time 60 -X POST \
		-H "x-api-key: ${DOKPLOY_API_KEY}" \
		-H 'content-type: application/json' \
		-d "{\"composeId\":\"${COMPOSE_ID}\"}" \
		"${DOKPLOY_URL}/api/compose.deploy"
}

mkdir -p "$(dirname "$STATE_FILE")"
[ -f "$STATE_FILE" ] || : > "$STATE_FILE"

log "watching ${REPO}@${BRANCH} every ${INTERVAL}s (last deployed: $(cat "$STATE_FILE" | cut -c1-7))"

waiting=""
red=""
red_until=0

while true; do
	# A failed poll must never kill the watcher: the network comes back.
	sha="$(remote_sha || true)"
	now="$(date +%s)"
	if [ -z "$sha" ]; then
		log "could not read ${BRANCH} from GitHub, retrying"
	elif [ "$sha" = "$(cat "$STATE_FILE")" ]; then
		:
	elif [ "$sha" = "$red" ] && [ "$now" -lt "$red_until" ]; then
		:
	else
		short="$(echo "$sha" | cut -c1-7)"
		conclusion="$(ci_conclusion "$sha" || true)"
		if [ -z "$conclusion" ]; then
			[ "$waiting" = "$sha" ] || log "${BRANCH} moved to ${short}, waiting for CI"
			waiting="$sha"
		elif [ "$conclusion" != "success" ]; then
			[ "$red" = "$sha" ] || log "CI on ${short}: ${conclusion}, not deploying"
			red="$sha"
			red_until=$((now + RED_RETRY))
		# Dokploy clones the branch, not a commit: deploy only while the green
		# commit is still its head. Otherwise the next tick looks at the new one.
		elif [ "$(remote_sha || true)" != "$sha" ]; then
			log "${BRANCH} moved past ${short}, checking the new commit"
		else
			log "CI green on ${short}, deploying"
			if trigger_deploy >/dev/null; then
				echo "$sha" > "$STATE_FILE"
				log "deploy queued for ${short}"
			else
				# Leave the state file alone so the next tick retries this commit.
				log "deploy request failed, will retry"
			fi
		fi
	fi
	sleep "$INTERVAL"
done
