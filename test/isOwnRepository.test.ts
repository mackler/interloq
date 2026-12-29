import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwnRepository } from "../src/amendment.ts";
import type * as S from "../src/schema.ts";

const labels = { unrefined: "u", refined: "r", implementing: "i", implemented: "d", deployed: "p" } as const;
const github = (owner: string, repo: string): S.TrackerConfig => ({ kind: "github", owner, repo, labels, prepareLabel: null, obsoleteLabel: null }) as unknown as S.TrackerConfig;

test("only the GitHub tracker mackler/interloq is Interloq's own repository", () => {
  assert.equal(isOwnRepository(github("mackler", "interloq")), true);
  assert.equal(isOwnRepository(github("mackler", "other")), false);
  assert.equal(isOwnRepository({ kind: "gitlab", project: "adammackler/iou-notes", labels: {}, prepareLabel: null, obsoleteLabel: null } as unknown as S.TrackerConfig), false);
  assert.equal(isOwnRepository(null), false);
});
