import { test } from "node:test";
import assert from "node:assert/strict";
import { actionCard, DECISION_VERB, signBody } from "./speyblAi";

// Reference value from: printf '%s' '1700000000.{"text":"ahoj"}' | openssl dgst -sha256 -hmac secret
test("signBody matches HMAC-SHA256 of '<timestamp>.<body>' (backend must compute the same)", () => {
  assert.equal(
    signBody("1700000000", '{"text":"ahoj"}', "secret"),
    "3e0a6f7ed2c9f5bce8eaba312e760e1b191f0a89d9ab3f2eeebac37e3f91e61b"
  );
});

test("actionCard buttons carry only { actionId, decision } (card stays in Teams history)", () => {
  const card = actionCard({ id: 42, summary: "Zapsat dovolenou", expires_at: "2026-11-28 12:00:00" });
  assert.deepEqual(
    card.actions.map((a) => a.data),
    [{ actionId: 42, decision: "confirm" }, { actionId: 42, decision: "reject" }]
  );
  assert.ok(card.actions.every((a) => a.verb === DECISION_VERB));
});
